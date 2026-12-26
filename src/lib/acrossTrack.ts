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

function tickCounts(tick: string[]) {
  let filled = 0
  let failed = 0
  for (const c of tick) {
    if (c === '1') filled++
    else if (c === '2') failed++
  }
  return { filled, failed, pending: tick.length - filled - failed }
}

function flushTicks(id: string, tick: string[], note?: string) {
  const item = getActivity(id)
  if (!item) return
  const { filled, failed } = tickCounts(tick)
  const steps = item.steps.map((s) =>
    s.key.startsWith('arrive')
      ? {
          ...s,
          status: (filled + failed === tick.length ? (filled > 0 ? 'done' : 'failed') : 'active') as
            | 'done'
            | 'failed'
            | 'active',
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

const sweeping = new Set<string>()

/**
 * Query per-deposit statuses in the background. Runs independently of the balance pulse so a big
 * sweep never blocks tick progress; results are merged into whatever tickState is current.
 */
async function runStatusSweep(id: string) {
  if (sweeping.has(id)) return
  const first = getActivity(id)
  if (!first) return
  const ids = parseDepositIds(first)
  const ts0 = typeof first.meta?.tickState === 'string' ? first.meta.tickState : ''
  if (!ids.length || ids.length !== ts0.length) return
  const pendingIdx: number[] = []
  for (let i = 0; i < ts0.length; i++) if (ts0[i] === '0') pendingIdx.push(i)
  if (!pendingIdx.length) return
  sweeping.add(id)
  let cursor = 0
  const results = new Map<number, '1' | '2'>()
  let lastFlush = Date.now()
  const flushResults = (force = false) => {
    if (results.size === 0) return
    if (!force && Date.now() - lastFlush < 400) return
    lastFlush = Date.now()
    const cur = getActivity(id)
    if (!cur) return
    const curTs = typeof cur.meta?.tickState === 'string' ? cur.meta.tickState : ''
    if (!curTs) return
    const next = curTs.split('')
    let changed = false
    for (const [idx, val] of results) {
      if (idx < next.length && next[idx] === '0') {
        next[idx] = val
        changed = true
      }
    }
    results.clear()
    if (changed) flushTicks(id, next)
  }
  try {
    const workers = Array.from({ length: Math.min(12, pendingIdx.length) }, async () => {
      while (true) {
        const slot = cursor++
        if (slot >= pendingIdx.length) break
        const cur = getActivity(id)
        if (!cur || cur.status === 'cancelled') return
        const idx = pendingIdx[slot]
        const curTs = typeof cur.meta?.tickState === 'string' ? cur.meta.tickState : ''
        if (curTs[idx] !== '0') continue
        const st = await fetchAcrossDepositStatus(first.fromChainId, ids[idx]).catch(
          () => ({ state: 'pending' as const }),
        )
        if (st.state === 'filled') results.set(idx, '1')
        else if (st.state === 'expired') results.set(idx, '2')
        flushResults()
      }
    })
    await Promise.all(workers)
    flushResults(true)
  } finally {
    sweeping.delete(id)
  }
}

/** One activity can stand for a batched split: per-deposit ticks, with balance as the live truth. */
export async function pollAcrossBatchOnce(id: string): Promise<'pending' | 'complete' | 'failed' | 'idle'> {
  const item = getActivity(id)
  if (!item || item.provider !== 'across' || !item.meta?.acrossBatch) return 'idle'
  if (item.status === 'cancelled') return 'idle'
  const arrive = item.steps.find((s) => s.key.startsWith('arrive'))
  if (!arrive) return 'idle'
  if (arrive.status === 'done' && item.status === 'complete') return 'complete'

  const ids = parseDepositIds(item)
  const hasTicks =
    ids.length > 0 &&
    typeof item.meta.tickState === 'string' &&
    item.meta.tickState.length === ids.length
  if (hasTicks) {
    let tick = (item.meta.tickState as string).split('')

    // 1. Destination balance is the fastest truth: each landed deposit raises it immediately.
    const expected = BigInt(String(item.meta.expectedOut ?? '0'))
    const baseline = BigInt(String(item.meta.baseline ?? '0'))
    const now = await batchBalance(item)
    if (now != null && expected > 0n) {
      const delta = now > baseline ? now - baseline : 0n
      const landed = Math.min(ids.length, Number((delta * BigInt(ids.length)) / expected))
      let filled = tickCounts(tick).filled
      if (landed > filled) {
        const next = tick.slice()
        for (let i = 0; i < next.length && filled < landed; i++) {
          if (next[i] === '0') {
            next[i] = '1'
            filled++
          }
        }
        tick = next
        flushTicks(id, tick)
      }
    }

    const { filled, failed, pending } = tickCounts(tick)
    if (pending === 0) {
      flushTicks(id, tick, `${filled} of ${tick.length} filled${failed ? ` · ${failed} expired/refunded` : ''}.`)
      finalizeFromSteps(id)
      return filled > 0 ? 'complete' : 'failed'
    }

    // 2. Status sweep runs in the background for expiry/fill detail; never blocks the pulse.
    void runStatusSweep(id)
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
    if (n > 0) flushTicks(id, '1'.repeat(n).split(''), `${n} of ${n} filled.`)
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
  let delay = 1600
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
    delay = Math.min(Math.round(delay * 1.08), 5000)
    running.set(id, window.setTimeout(tick, delay))
  }
  running.set(id, window.setTimeout(tick, 1200))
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
