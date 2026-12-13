/** Chart math that must be testable without a browser. */
export interface ChartPoint {
  t: number
  v: number
}

/** Linear value of the drawn line at time `t` (clamped to the endpoints). */
export function lineValueAt(points: ChartPoint[], t: number): number {
  if (points.length === 0) return 0
  if (t <= points[0].t) return points[0].v
  for (let i = 1; i < points.length; i++) {
    if (t <= points[i].t) {
      const a = points[i - 1]
      const b = points[i]
      const k = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t)
      return a.v + (b.v - a.v) * k
    }
  }
  return points[points.length - 1].v
}

/**
 * Height a receive bubble must sit at.
 *
 * A balance can be detected before the next portfolio reading records the higher total, so the line
 * at the arrival timestamp still shows the pre-arrival value. Anchoring the bubble to the first
 * reading at/after the arrival puts it on the money the receive produced; `observed` is the total
 * captured at detection and covers the case where no later reading exists yet.
 */
export function bubbleValueAt(points: ChartPoint[], at: number, observed = 0): number {
  if (points.length === 0) return observed
  const after = points.find((p) => p.t >= at - 1_000)
  const base = after ? after.v : points[points.length - 1].v
  return Math.max(base, observed)
}


/** The recorded reading a receive should be pinned to: the first point at/after it, else the last. */
export function bubbleAnchor(points: ChartPoint[], at: number): ChartPoint | null {
  if (points.length === 0) return null
  const after = points.find((p) => p.t >= at - 1_000)
  return after ?? points[points.length - 1]
}
