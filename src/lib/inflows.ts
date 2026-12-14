/**
 * Observed token inflows.
 *
 * There is no indexer behind this app, so an inflow is only recorded when *this browser*
 * saw a balance rise between two completed scans. A token we have never seen before is
 * discovery finishing, not a receive, so it never draws a bubble by itself.
 *
 * One bubble per token per hour: the first arrival draws it immediately, and any further
 * arrivals push the hour forward, so a bubble only appears again after a full quiet hour
 * followed by a new arrival. Different tokens get their own bubbles.
 */
const KEY = 'ebt.chartInflows.v2'
const MAX_EVENTS = 400
/** A token needs a full hour since its previous arrival before it earns another bubble. */
const MERGE_MS = 60 * 60_000

export interface InflowEvent {
  /** when the bubble was drawn */
  t: number
  /** when this token last arrived — the hourly gate is measured from here */
  anchor?: number
  /** portfolio value at that moment (diagnostic); the bubble is drawn on the line instead */
  v: number
  /** wallet set that observed the arrival, so one wallet's bubbles never appear on another's line */
  acct?: string
  symbol: string
  /** ERC-20 address, or null for a native balance */
  address: string | null
  networkKey: string
  chainId: number | null
  /** raw amount added, for the tooltip */
  delta: string
  decimals: number
  /** how many arrivals this bubble represents inside its hour */
  count?: number
  /** each observed arrival inside the hour, oldest first, for the bubble popover */
  items?: Array<{ t: number; delta: string; v: number; chainId?: number; networkKey?: string; address?: string | null; ts?: number; tx?: string }>
}

export interface FlatHolding {
  networkKey: string
  address: string | null
  symbol: string
  amount: bigint | null
  decimals: number
  chainId?: number | null
}

const keyOf = (h: FlatHolding) => `${h.networkKey}:${(h.address ?? 'native').toLowerCase()}`

export function loadInflows(): InflowEvent[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const arr = JSON.parse(raw) as unknown
    if (!Array.isArray(arr)) return []
    return (arr as InflowEvent[]).filter(
      (e) => e && typeof e.t === 'number' && typeof e.v === 'number' && typeof e.symbol === 'string',
    )
  } catch {
    return []
  }
}

export function saveInflows(events: InflowEvent[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(events.slice(-MAX_EVENTS)))
  } catch {
    /* storage is optional */
  }
}

/** Balances that strictly rose since the previous completed scan, timestamped now. */
export function diffInflows(
  prev: FlatHolding[] | null,
  next: FlatHolding[],
  at: number,
  valueNow: number,
  acct?: string,
): InflowEvent[] {
  if (!prev) return []
  const before = new Map<string, bigint>()
  for (const h of prev) {
    if (h.amount != null) before.set(keyOf(h), h.amount)
  }
  const out: InflowEvent[] = []
  for (const h of next) {
    if (h.amount == null || h.amount <= 0n) continue
    const previous = before.get(keyOf(h))
    // Only a balance that we have measured before can prove a rise. A token seen for the first
    // time is discovery (an explorer or RPC coming back), not a receive: treating it as one is how
    // 50 LINK that had been sitting in the wallet since November appeared as a fresh arrival.
    if (previous == null) continue
    if (h.amount <= previous) continue
    const delta = h.amount - previous
    out.push({
      t: at,
      anchor: at,
      v: valueNow,
      acct,
      symbol: h.symbol,
      address: h.address,
      networkKey: h.networkKey,
      chainId: h.chainId ?? null,
      delta: delta.toString(),
      decimals: h.decimals,
      count: 1,
      items: [{ t: at, delta: delta.toString(), v: valueNow, chainId: h.chainId ?? undefined, networkKey: h.networkKey, address: h.address }],
    })
  }
  return out
}

/**
 * Appends events, keeping one bubble per token per hour.
 *
 * The key is the symbol alone: the same token arriving on five chains inside an hour is one
 * arrival, so it stays one bubble. A repeat inside the hour draws nothing and only moves the
 * gate forward, so bubbles cannot pile up while a user keeps claiming.
 */
export function mergeInflows(existing: InflowEvent[], incoming: InflowEvent[]): InflowEvent[] {
  const merged = [...existing].sort((a, b) => a.t - b.t)
  for (const e of incoming) {
    const same = merged.filter(
      (m) => (m.acct ?? '') === (e.acct ?? '') && m.symbol.toUpperCase() === e.symbol.toUpperCase(),
    )
    const last = same[same.length - 1]
    if (!last) {
      merged.push({ ...e, anchor: e.t, count: e.count ?? 1 })
      continue
    }
    // The same scan can report one arrival twice (same chain, same amount, same instant); those
    // are duplicates. But different chains claiming the same token inside one scan share the scan
    // timestamp too, and those MUST merge into the hourly bubble instead of being skipped.
    const previous = last.items ?? [{ t: last.t, delta: last.delta, v: last.v, networkKey: last.networkKey, address: last.address }]
    const duplicate = previous.some(
      (it) => Math.abs(it.t - e.t) < 2_000 && (it.networkKey ?? '') === e.networkKey && it.delta === e.delta,
    )
    if (duplicate) continue
    const gate = last.anchor ?? last.t
    if (e.t - gate < MERGE_MS) {
      // Same token inside the hour: one bubble. It rides the newest arrival (the line's head),
      // the badge counts the arrivals, and every arrival stays available for the popover.
      const idx = merged.indexOf(last)
      const previousItems = last.items ?? [{ t: last.t, delta: last.delta, v: last.v }]
      const nextItems = e.items ?? [{ t: e.t, delta: e.delta, v: e.v }]
      merged[idx] = {
        ...last,
        t: e.t,
        anchor: e.t,
        v: e.v,
        delta: (BigInt(last.delta) + BigInt(e.delta)).toString(),
        count: (last.count ?? 1) + (e.count ?? 1),
        items: [...previousItems, ...nextItems],
      }
      continue
    }
    merged.push({ ...e, anchor: e.t, count: e.count ?? 1, items: e.items })
  }
  return merged.sort((a, b) => a.t - b.t).slice(-MAX_EVENTS)
}


/* ───────────── persistent holdings baseline ─────────────
 * The diff above only works when two scans can be compared. The Portfolio page remounts whenever
 * the user visits Faucets, so an in-memory baseline is empty exactly when the claims happen.
 * Persisting the last settled holdings per wallet set lets the first scan after a claim compare
 * against what was there before.
 */
const BASE_KEY = 'ebt.holdingsBaseline.v1'

type BaselineMap = Record<string, FlatHolding[]>

function loadBaselines(): BaselineMap {
  try {
    const raw = localStorage.getItem(BASE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as BaselineMap) : {}
  } catch {
    return {}
  }
}

type StoredHolding = Omit<FlatHolding, 'amount'> & { amount: string | null; seenAt?: number }

const toStored = (h: FlatHolding): StoredHolding => ({ ...h, amount: h.amount == null ? null : h.amount.toString() })
const fromStored = (h: StoredHolding): FlatHolding => ({
  ...h,
  amount: h.amount == null ? null : BigInt(h.amount),
})

export function loadBaseline(acct: string): FlatHolding[] | null {
  if (!acct) return null
  const all = loadBaselines() as unknown as Record<string, StoredHolding[]>
  const list = all[acct]
  if (!Array.isArray(list)) return null
  try {
    return list.map(fromStored)
  } catch {
    return null
  }
}

/** Merge the settled scan into the stored baseline: a token missing because a chain timed out keeps
 *  its old amount instead of looking like a drop followed by a fake arrival. */
export function saveBaseline(acct: string, holdings: FlatHolding[]) {
  if (!acct) return
  const all = loadBaselines()
  const previous = (all[acct] ?? []) as unknown as StoredHolding[]
  const now = Date.now()
  const merged = new Map<string, StoredHolding>()
  // Keep a token that a timed-out chain failed to report, but only for a day: after that, its old
  // amount is stale and would hide a smaller later claim.
  for (const h of previous) if (now - (h.seenAt ?? now) < 24 * 3_600_000) merged.set(keyOf(h as unknown as FlatHolding), h)
  for (const h of holdings) {
    if (h.amount != null && h.amount > 0n) merged.set(keyOf(h), { ...toStored(h), seenAt: now })
  }
  all[acct] = [...merged.values()] as unknown as FlatHolding[]
  try {
    localStorage.setItem(BASE_KEY, JSON.stringify(all))
  } catch {
    /* storage is optional */
  }
}
