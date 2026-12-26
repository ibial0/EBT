/**
 * Bridge route selection and fast-split planning.
 *
 * A relayer's per-bridge liquidity cap is real and changes over time. The bridge screen must pick
 * the fastest route that can actually move the entered amount. A capped route stays usable: the
 * amount is split into bounded deposits, and the deposits are batched into as few transactions as
 * the source chain's block gas limit allows.
 */

/** Parts above this count are flagged as impractical in the split confirmation dialog. Not a cap. */
export const IMPRACTICAL_SPLIT_PARTS = 10

export interface AutoRouteInput {
  speed: number
  capMax?: bigint | null
  failed?: boolean
}

/** Fastest route whose cap covers the amount; unknown caps stay eligible until the probe answers. */
export function pickAutoRoute(routes: AutoRouteInput[], amount: bigint): number {
  if (routes.length === 0) return -1
  let best = -1
  for (let i = 0; i < routes.length; i++) {
    const r = routes[i]
    if (r.failed) continue
    const unknownCap = r.capMax == null || r.capMax === 0n
    if (amount > 0n && !unknownCap && amount > r.capMax!) continue
    if (best < 0 || r.speed < routes[best].speed) best = i
  }
  if (best >= 0) return best
  // No route fits: keep the fastest one so the screen can explain the cap and the alternative.
  best = 0
  for (let i = 1; i < routes.length; i++) if (routes[i].speed < routes[best].speed) best = i
  return best
}

export interface SplitPlan {
  ok: boolean
  parts: number
  chunks: bigint[]
  reason?: 'below_minimum' | 'no_cap' | 'not_needed'
}

/**
 * Split an amount into equal bounded chunks. Each chunk stays within the relayer cap and above the
 * route minimum. There is deliberately no part-count cap: even an impractical split is a choice
 * the confirmation dialog explains, not one the code silently refuses.
 */
export function planSplit(amount: bigint, chunkMax: bigint, minChunk: bigint = 0n): SplitPlan {
  if (amount <= 0n || chunkMax <= 0n) return { ok: false, parts: 0, chunks: [], reason: 'no_cap' }
  if (amount <= chunkMax) return { ok: false, parts: 1, chunks: [amount], reason: 'not_needed' }
  const parts = Number((amount + chunkMax - 1n) / chunkMax)
  const n = BigInt(parts)
  const base = amount / n
  let remainder = amount % n
  const chunks: bigint[] = []
  for (let i = 0; i < parts; i++) {
    let chunk = base
    if (remainder > 0n) {
      chunk += 1n
      remainder -= 1n
    }
    if (chunk < minChunk) return { ok: false, parts, chunks: [], reason: 'below_minimum' }
    chunks.push(chunk)
  }
  return { ok: true, parts, chunks }
}

/**
 * How many Across deposits fit in one transaction. Measured on Sepolia: a native deposit is about
 * 93k gas inside Multicall3.aggregate3Value (~66k marginal in a batch); 120k per deposit plus a 60%
 * block budget leaves a wide safety margin.
 */
export function maxDepositsPerBatch(
  gasLimit: bigint,
  gasPerDeposit = 120_000n,
  byteBudget = 126_800,
  bytesPerDeposit = 640,
): number {
  if (gasLimit <= 0n || gasPerDeposit <= 0n) return 1
  const budget = (gasLimit * 6n) / 10n
  const byGas = budget / gasPerDeposit
  const byBytes = BigInt(Math.max(1, Math.floor((byteBudget - 120) / Math.max(1, bytesPerDeposit))))
  const n = byGas < byBytes ? byGas : byBytes
  if (n < 1n) return 1
  if (n > 2000n) return 2000
  return Number(n)
}

/** Group `parts` deposits into batch sizes that each fit one transaction. */
export function batchCounts(parts: number, maxPerBatch: number): number[] {
  if (parts <= 0) return []
  const per = Math.max(1, Math.floor(maxPerBatch))
  const out: number[] = []
  let left = parts
  while (left > 0) {
    const take = Math.min(per, left)
    out.push(take)
    left -= take
  }
  return out
}

/** Human estimate: fill time plus one signature per extra batch (and an optional approval tx). */
export function splitEtaMs(batches: number, fillTimeSec: number, extraTxs = 0): number {
  const txs = Math.max(1, batches + Math.max(0, extraTxs))
  return Math.max(20, fillTimeSec) * 1000 + (txs - 1) * 12_000
}
