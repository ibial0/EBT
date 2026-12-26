/**
 * Across Protocol relayer fill tracker.
 * Polls the open-CORS Across Testnet indexer for deposit fill status and updates
 * local activity once the destination relayer transaction completes.
 */
import { fetchAcrossStatus } from './across'
import { finalizeFromSteps, getActivity, listActivity, updateStep, appendStep } from './activity'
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

/** One activity can stand for a batched split: completion is when the destination balance rises. */
export async function pollAcrossBatchOnce(id: string): Promise<'pending' | 'complete' | 'failed' | 'idle'> {
  const item = getActivity(id)
  if (!item || item.provider !== 'across' || !item.meta?.acrossBatch) return 'idle'
  const arrive = item.steps.find((s) => s.key.startsWith('arrive'))
  if (!arrive) return 'idle'
  if (arrive.status === 'done' && item.status === 'complete') return 'complete'
  const expected = BigInt(String(item.meta.expectedOut ?? '0'))
  const baseline = BigInt(String(item.meta.baseline ?? '0'))
  const now = await batchBalance(item)
  if (now == null) {
    updateStep(id, arrive.key, { status: 'active', note: 'Waiting for the destination RPC to answer.' })
    return 'pending'
  }
  if (expected > 0n && now >= baseline + expected) {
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
  let delay = 4000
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
    delay = Math.min(Math.round(delay * 1.2), 20_000)
    running.set(id, window.setTimeout(tick, delay))
  }
  running.set(id, window.setTimeout(tick, 4000))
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
