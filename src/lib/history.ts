/**
 * Portfolio value history.
 *
 * There is no backend and no indexer, so the only honest chart is one built from the wallet's
 * own visits: every time the portfolio loads we append one point to localStorage (at most one
 * per hour). The chart therefore starts empty and fills in as the app is used — it never invents
 * a past it did not observe.
 */
export interface HistoryPoint {
  t: number
  v: number
  /** Which set of connected wallets the reading came from; totals from two different sets
   *  must never share one line, or disconnecting a wallet looks like a loss. */
  acct?: string
}

const KEY = 'ebt.portfolioHistory'
const HOUR = 3_600_000
const KEEP_DAYS = 90
/** One minute: a fresh balance moves the line at the next settled scan, not an hour later. */
const BUCKET = 60_000
const MAX_POINTS = 4_000

export function loadHistory(): HistoryPoint[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const arr = JSON.parse(raw) as unknown
    if (!Array.isArray(arr)) return []
    const cutoff = Date.now() - KEEP_DAYS * 24 * HOUR
    return (arr as HistoryPoint[])
      .filter((p) => p && typeof p.t === 'number' && typeof p.v === 'number' && p.t >= cutoff)
      .sort((a, b) => a.t - b.t)
  } catch {
    return []
  }
}

export function recordSnapshot(value: number, at = Date.now(), acct?: string): HistoryPoint[] {
  const points = loadHistory()
  const owner = acct ?? points[points.length - 1]?.acct
  // A reading belongs to the wallet set it was read from. Keep every set in the store, but never
  // compare one set's total with another's: the chart filters by `acct` before drawing.
  const own = owner ? points.filter((p) => p.acct === owner) : points
  const last = own[own.length - 1]
  let next: HistoryPoint[]
  if (last && Math.floor(at / BUCKET) === Math.floor(last.t / BUCKET)) {
    // Same minute: move this set's newest point to the latest value so the right edge follows
    // the wallet instead of freezing the first reading of the minute.
    const idx = points.lastIndexOf(last)
    next = [...points.slice(0, idx), { t: at, v: value, acct: owner }, ...points.slice(idx + 1)]
  } else {
    next = [...points, { t: at, v: value, acct: owner }]
  }
  next.sort((a, b) => a.t - b.t)
  if (next.length > MAX_POINTS) next = next.slice(-MAX_POINTS)
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    /* storage is optional */
  }
  return next
}

/** Readings recorded with one wallet set; a line never mixes two sets. */
export function historyFor(points: HistoryPoint[], acct: string): HistoryPoint[] {
  if (!acct) return points
  return points.filter((p) => p.acct === acct)
}

export function sliceRange(points: HistoryPoint[], range: '1D' | '1W' | '1M'): HistoryPoint[] {
  const span = range === '1D' ? 24 * HOUR : range === '1W' ? 7 * 24 * HOUR : 30 * 24 * HOUR
  const from = Date.now() - span
  const kept = points.filter((p) => p.t >= from)
  // keep one trailing point from before the window so the line reaches the left edge
  const before = points.filter((p) => p.t < from).slice(-1)
  return [...before, ...kept]
}
