/**
 * Across Protocol relayer fill tracker.
 * Polls the open-CORS Across Testnet indexer for deposit fill status and updates
 * local activity once the destination relayer transaction completes.
 */
import { fetchAcrossDepositStatus, fetchAcrossStatus } from './across'
import { finalizeFromSteps, getActivity, listActivity, updateStep, updateActivity, appendStep } from './activity'
import { getAccount, getPublicClient } from 'wagmi/actions'
import { wagmiConfig } from './wallet'
import { parseAbi } from 'viem'

const running = new Map<string, number>()
const erc20BalAbi = parseAbi(['function balanceOf(address) view returns (uint256)'])
const NATIVE_ADDR = '0x0000000000000000000000000000000000000000'

async function batchBalance(item: ReturnType<typeof getActivity>): Promise<bigint | null> {
  if (!item) return null
  const client = getPublicClient(wagmiConfig, { chainId: item.toChainId as never })
  if (!client) return null
  const recipient = String(item.meta?.recipient ?? item.owner ?? '') as `0x${string}`
  if (!recipient) return null
  const out = item.tokenOut
  if (!out || !out.address || out.address.toLowerCase() === NATIVE_ADDR || out.address === 'native') {
    return client.getBalance({ address: recipient }).catch(() => null)
  }
  return client
    .readContract({ address: out.address as `0x${string}`, abi: erc20BalAbi, functionName: 'balanceOf', args: [recipient] })
    .then((v) => v as bigint)
    .catch(() => null)
}

function sleep(ms: number) {
  return new Promise((r) => window.setTimeout(r, ms))
}

function parseDepositIds(item: ReturnType<typeof getActivity>): number[] {
  try {
    const raw = item?.meta?.depositIds
    if (typeof raw !== 'string') return []
    const arr = JSON.parse(raw)
    return Array.isArray(arr) ? arr.map(Number).filter((n) => Number.isFinite(n)) : []
  } catch {
    return []
  }
}

function flushTicks(id: string, tick: string[], note?: string) {
  const item = getActivity(id)
  if (!item) return
  const filled = tick.reduce((a, c) => a + (c === '1' ? 1 : 0), 0)
  const failed = tick.reduce((a, c) => a + (c === '2' ? 1 : 0), 0)
  const steps = item.steps.map((s) =>
    s.key.startsWith('arrive')
      ? {
          ...s,
          status: (filled + failed === tick.length ? (filled > 0 ? 'done' : 'failed') : 'active') as 'done' | 'failed' | 'active',
          note: note ?? `${filled} of ${tick.length} filled${failed ? ` · ${failed} failed` : ''}.`,
          updatedAt: Date.now(),
        }
      : s,
  )
  updateActivity(id, {
    meta: { ...item.meta, tickState: tick.join(''), filledCount: filled, failedCount: failed },
    steps,
  })
}

/**
 * Poll every pending deposit inside a batched split. Updates are flushed while responses arrive
 * so the tick row fills progressively instead of jumping at the end.
 */
async function sweepDepositTicks(id: string, item: NonNullable<ReturnType<typeof getActivity>>, ids: number[], tick: string[]) {
  const pending: number[] = []
  for (let i = 0; i < tick.length; i++) if (tick[i] === '0') pending.push(i)
  if (pending.length === 0) return
  let cursor = 0
  let dirty = false
  let lastFlush = Date.now()
  const flush = (force = false) => {
    if (!dirty) return
    if (!force && Date.now() - lastFlush < 450) return
    lastFlush = Date.now()
    dirty = false
    flushTicks(id, tick)
  }
  const workers = Array.from({ length: Math.min(10, pending.length) }, async () => {
    while (true) {
      const slot = cursor++
      if (slot >= pending.length) break
      const idx = pending[slot]
      const st = await fetchAcrossDepositStatus(item.fromChainId, ids[idx]).catch(() => ({ state: 'pending' as const }))
      if (st.state === 'filled') {
        tick[idx] = '1'
        dirty = true
      } else if (st.state === 'expired') {
        tick[idx] = '2'
        dirty = true
      }
      flush()
    }
  })
  await Promise.all(workers)
  flush(true)
}

/** One activity can stand for a batched split: per-deposit ticks, with balance as a fallback. */
export async function pollAcrossBatchOnce(id: string): Promise<'pending' | 'complete' | 'failed' | 'idle'> {
  const item = getActivity(id)
  if (!item || item.provider !== 'across' || !item.meta?.acrossBatch) return 'idle'
  if (item.status === 'cancelled') return 'idle'
  const arrive = item.steps.find((s) => s.key.startsWith('arrive'))
  if (!arrive) return 'idle'
  if (arrive.status === 'done' && item.status === 'complete') return 'complete'

  const ids = parseDepositIds(item)
  const hasTicks = ids.length > 0 && typeof item.meta.tickState === 'string' && item.meta.tickState.length === ids.length
  if (hasTicks) {
    const tick = (item.meta.tickState as string).split('')
    await sweepDepositTicks(id, item, ids, tick)

    // Balance is the truth for delivery. If the indexer lags, the number of deposits whose value
    // has already landed is derivable from the balance rise (deposits are equal-sized chunks).
    const expected = BigInt(String(item.meta.expectedOut ?? '0'))
    const baseline = BigInt(String(item.meta.baseline ?? '0'))
    const now = await batchBalance(item)
    if (now != null && expected > 0n) {
      const delta = now > baseline ? now - baseline : 0n
      const landed = Number((delta * BigInt(ids.length)) / expected)
      let filled = tick.reduce((a, c) => a + (c === '1' ? 1 : 0), 0)
      for (let i = 0; i < tick.length && filled < Math.min(ids.length, landed); i++) {
        if (tick[i] === '0') {
          tick[i] = '1'
          filled++
        }
      }
      flushTicks(id, tick)
    }

    const filled = tick.reduce((a, c) => a + (c === '1' ? 1 : 0), 0)
    const failed = tick.reduce((a, c) => a + (c === '2' ? 1 : 0), 0)
    const left = tick.length - filled - failed
    if (left === 0) {
      // Let the final tick animation paint before the card leaves the pending list.
      await sleep(700)
      flushTicks(
        id,
        tick,
        `${filled} of ${tick.length} filled${failed ? ` · ${failed} expired/refunded` : ''}.`,
      )
      finalizeFromSteps(id)
      return filled > 0 ? 'complete' : 'failed'
    }
    return 'pending'
  }

  // Legacy batch records without decoded deposit ids: fall back to the destination balance.
  const expected = BigInt(String(item.meta.expectedOut ?? '0'))
  const baseline = BigInt(String(item.meta.baseline ?? '0'))
  const now = await batchBalance(item)
  if (now == null) {
    updateStep(id, arrive.key, { status: 'active', note: 'Waiting for the destination RPC to answer.' })
    return 'pending'
  }
  if (expected > 0n && now >= baseline + expected) {
    const n = Number(item.meta.batchDeposits ?? 0)
    if (n > 0 && !hasTicks) {
      flushTicks(id, '1'.repeat(n).split(''), `${n} of ${n} filled.`)
    }
    updateStep(id, arrive.key, { status: 'done', note: 'Filled on the destination.' })
    finalizeFromSteps(id)
    return 'complete'
  }
  updateStep(id, arrive.key, { status: 'active', note: 'Waiting for the Across relayer to fill these deposits.' })
  return 'pending'
}

export function startAcrossBatchTracking(id: string, opts?: { maxMinutes?: number; onDone?: (s: 'complete' | 'failed') => void }) {
  const existing = running.get(id)
  if (existing) window.clearTimeout(existing)
  const deadline = Date.now() + (opts?.maxMinutes ?? 60) * 60_000
  let delay = 3500
  const tick = async () => {
    try {
      const state = await pollAcrossBatchOnce(id)
      if (state === 'complete' || state === 'failed' || state === 'idle') {
        running.delete(id)
        opts?.onDone?.(state === 'complete' ? 'complete' : 'failed')
        return
      }
    } catch {
      /* transient */
    }
    if (Date.now() > deadline) {
      running.delete(id)
      const item = getActivity(id)
      if (item) {
        const key = item.steps.find((s) => s.key.startsWith('arrive'))?.key
        if (key) updateStep(id, key, { note: 'Still awaiting fills after 60 min. Check the destination balance or Across activity.' })
      }
      return
    }
    delay = Math.min(Math.round(delay * 1.15), 15_000)
    running.set(id, window.setTimeout(tick, delay))
  }
  running.set(id, window.setTimeout(tick, 1500))
}

export function isAcrossTracking(id: string) {
  return running.has(id)
}

export async function pollAcrossOnce(id: string): Promise<'pending' | 'complete' | 'failed' | 'idle'> {
  const item = getActivity(id)
  if (!item || item.provider !== 'across') return 'idle'

  const depStep = item.steps.find((s) => s.key.startsWith('leg') && s.hash)
  if (!depStep?.hash) return 'idle'
  const originChainId = depStep.chainId ?? item.fromChainId

  const arriveKey = item.steps.find((s) => s.key.startsWith('arrive'))?.key ?? 'arrive0'
  const arrive = item.steps.find((s) => s.key === arriveKey)
  if (arrive?.status === 'done' && item.status === 'complete') return 'complete'

  const st = await fetchAcrossStatus(originChainId, depStep.hash)
  if (!arrive) {
    appendStep(id, arriveKey, {
      label: 'Relayer fill on destination',
      status: 'active',
      chainId: item.toChainId,
      note: 'Waiting for Across relayer.',
    })
  }

  if (st.state === 'filled') {
    updateStep(id, arriveKey, {
      status: 'done',
      hash: st.fillTx,
      chainId: item.toChainId,
      note: 'Filled by Across relayer.',
    })
    finalizeFromSteps(id)
    return 'complete'
  }
  if (st.state === 'expired') {
    updateStep(id, arriveKey, { status: 'failed', note: st.detail })
    finalizeFromSteps(id)
    return 'failed'
  }
  updateStep(id, arriveKey, { status: 'active', note: st.detail })
  return 'pending'
}

export function startAcrossTracking(id: string, opts?: { maxMinutes?: number; onDone?: (s: 'complete' | 'failed') => void }) {
  const existing = running.get(id)
  if (existing) window.clearTimeout(existing)

  const deadline = Date.now() + (opts?.maxMinutes ?? 20) * 60_000
  let delay = 3000

  const tick = async () => {
    try {
      const state = await pollAcrossOnce(id)
      if (state === 'complete' || state === 'failed' || state === 'idle') {
        running.delete(id)
        opts?.onDone?.(state === 'complete' ? 'complete' : 'failed')
        return
      }
    } catch {
      /* transient network error */
    }
    if (Date.now() > deadline) {
      running.delete(id)
      const item = getActivity(id)
      if (item) {
        const key = item.steps.find((s) => s.key.startsWith('arrive'))?.key ?? 'arrive0'
        updateStep(id, key, { note: 'Still awaiting fill after 20 min. Re-check status from Activity.' })
      }
      return
    }
    delay = Math.min(delay * 1.25, 20_000)
    running.set(id, window.setTimeout(tick, delay))
  }

  running.set(id, window.setTimeout(tick, 1500))
}

export function resumeAcrossTracking() {
  const owner = (getAccount(wagmiConfig).address ?? '').toLowerCase()
  if (!owner) return
  for (const item of listActivity()) {
    if ((item.owner ?? '').toLowerCase() !== owner) continue
    if (item.provider !== 'across' || item.status === 'complete' || item.status === 'cancelled') continue
    const depStep = item.steps.find((s) => s.key.startsWith('leg') && s.hash)
    if (!depStep?.hash) continue
    if (item.meta?.acrossBatch) startAcrossBatchTracking(item.id)
    else startAcrossTracking(item.id)
  }
}
