/**
 * Bridge route selection and fast-split planning.
 *
 * A relayer's per-bridge liquidity cap is real and changes over time. The bridge screen must pick
 * the fastest route that can actually move the entered amount, and when the fastest route is capped
 * it may split the amount into several bounded bridges — never silently keep a route that will fail.
 */

export const MAX_SPLIT_TXS = 10

export type RouteCap = bigint | null | undefined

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
  reason?: 'too_many_parts' | 'below_minimum' | 'no_cap' | 'not_needed'
}

/**
 * Split an amount into equal bounded chunks. Each chunk stays within the relayer cap and above the
 * route minimum; more than MAX_SPLIT_TXS wallet signatures is not a serious product option.
 */
export function planSplit(amount: bigint, chunkMax: bigint, minChunk: bigint = 0n, maxParts = MAX_SPLIT_TXS): SplitPlan {
  if (amount <= 0n || chunkMax <= 0n) return { ok: false, parts: 0, chunks: [], reason: 'no_cap' }
  if (amount <= chunkMax) return { ok: false, parts: 1, chunks: [amount], reason: 'not_needed' }
  const parts = Number((amount + chunkMax - 1n) / chunkMax)
  if (parts > maxParts) return { ok: false, parts, chunks: [], reason: 'too_many_parts' }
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

/** Human estimate for sequential signatures plus the last fill. */
export function splitEtaMs(parts: number, fillTimeSec: number): number {
  return Math.max(20, fillTimeSec) * 1000 + Math.max(0, parts - 1) * 12_000
}
