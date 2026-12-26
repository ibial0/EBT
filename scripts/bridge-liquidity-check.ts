/**
 * Bridge liquidity / split checks. Run: npm run test:liquidity
 */
import { pickAutoRoute, planSplit, splitEtaMs, MAX_SPLIT_TXS } from '../src/lib/bridgeLiquidity'

let pass = 0
let fail = 0
const check = (name: string, ok: boolean, detail = '') => {
  if (ok) { pass++; console.log('PASS ', name) }
  else { fail++; console.log('FAIL ', name, detail ? '| ' + detail : '') }
}

const J = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))
const E = (n: number) => BigInt(Math.round(n * 1e6)) * 10n ** 12n

// Fast route's cap is real: 0.02 ETH over a 0.005 cap splits into 4 bounded bridges.
let plan = planSplit(E(0.02), E(0.005), E(0.0000038), MAX_SPLIT_TXS)
check('0.02 over 0.005 cap plans 4 parts', plan.ok && plan.parts === 4 && plan.chunks.length === 4, J(plan))
check('every chunk stays inside the cap and above the min', plan.ok && plan.chunks.every((c) => c <= E(0.005) && c >= E(0.0000038)), J(plan.chunks))
check('chunks sum back to the amount', plan.ok && plan.chunks.reduce((a, b) => a + b, 0n) === E(0.02), J(plan.chunks))

// 7.2 ETH at 0.005 per bridge would need 1,440 signatures: refuse to call that a feature.
plan = planSplit(E(7.2), E(0.005), E(0.0000038), MAX_SPLIT_TXS)
check('7.2 ETH is refused as an impractical split', !plan.ok && plan.reason === 'too_many_parts' && plan.parts === 1440, J(plan))

// No cap means the fast route keeps the whole amount.
plan = planSplit(E(7.2), E(7.2), 0n, MAX_SPLIT_TXS)
check('amount within cap needs no split', !plan.ok && plan.reason === 'not_needed' && plan.parts === 1, J(plan))

// Uneven amounts distribute the remainder instead of losing wei.
plan = planSplit(10n, 4n, 1n, 10)
check('remainder is preserved', plan.ok && plan.chunks.reduce((a, b) => a + b, 0n) === 10n && plan.chunks.every((c) => c <= 4n), J(plan.chunks))

// Choose the fastest route that fits the amount.
const routes = [
  { speed: 0, capMax: E(0.005) }, // Across
  { speed: 3, capMax: null },     // OP portal, no cap
]
check('small amount stays on the fast route', pickAutoRoute(routes, E(0.001)) === 0)
check('larger amount switches to the portal with liquidity', pickAutoRoute(routes, E(0.02)) === 1)
check('empty amount picks the fastest route', pickAutoRoute(routes, 0n) === 0)
check('failed fastest route falls back', pickAutoRoute([{ speed: 0, capMax: null, failed: true }, routes[1]], E(0.001)) === 1)
check('no fitting route still returns the fastest for an explanation', pickAutoRoute([{ speed: 0, capMax: E(0.005) }], E(0.02)) === 0)
check('unknown cap is treated as eligible until probed', pickAutoRoute([{ speed: 0 }, { speed: 3, capMax: null }], E(0.02)) === 0)

// ETA grows by one signature per extra bridge and never shrinks below the fill time.
check('split ETA includes signing time', splitEtaMs(4, 10) === 56000 && splitEtaMs(1, 10) === 20000, String(splitEtaMs(4, 10)))

console.log(`\n=== ${pass}/${pass + fail} liquidity checks passed ===`)
process.exit(fail ? 1 : 0)
