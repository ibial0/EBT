/** Chart placement checks. Run: npm run test:chart */
import { bubbleAnchor, lineValueAt } from '../src/lib/chartMath'

let pass = 0, fail = 0
const check = (name: string, ok: boolean, detail = '') => {
  if (ok) { pass++; console.log('PASS ', name) } else { fail++; console.log('FAIL ', name, detail ? '| ' + detail : '') }
}
const p = (t: number, v: number) => ({ t, v })
const series = [p(0, 1000), p(60_000, 1000), p(180_000, 1200), p(240_000, 1180)]

check('line interpolates between readings', lineValueAt(series, 120_000) === 1100, String(lineValueAt(series, 120_000)))
check('line clamps before the first point', lineValueAt(series, -5) === 1000)
check('line clamps after the last point', lineValueAt(series, 999_999) === 1180)

// A receive observed at t=120k, whose first later reading is 1200: bubble must sit at 1200, not 1100.
const a = bubbleAnchor(series, 120_000)
check('bubble anchors to the first reading after the arrival', a?.t === 180_000 && a?.v === 1200, JSON.stringify(a))
check('bubble before the first point anchors there', bubbleAnchor(series, -5)?.v === 1000)
check('bubble after the last point anchors to the last', bubbleAnchor(series, 999_999)?.v === 1180)
check('no series means no anchor', bubbleAnchor([], 1) === null)

console.log(`\n=== ${pass}/${pass + fail} chart checks passed ===`)
process.exit(fail ? 1 : 0)
