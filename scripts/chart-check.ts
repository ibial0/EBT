/** Chart placement checks. Run: npm run test:chart */
import { bubbleValueAt, lineValueAt } from '../src/lib/chartMath'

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
check('bubble uses the first reading after the arrival', bubbleValueAt(series, 120_000) === 1200, String(bubbleValueAt(series, 120_000)))
// Detection total may already be higher than the next reading (price lag): keep the higher number.
check('bubble keeps the observed total if higher', bubbleValueAt(series, 120_000, 1210) === 1210)
// No later reading: fall back to the last line value, or the observed total.
check('bubble falls back to the last value', bubbleValueAt(series, 300_000, 0) === 1180)
check('bubble uses observed when nothing was drawn', bubbleValueAt([], 1, 5000) === 5000)

console.log(`\n=== ${pass}/${pass + fail} chart checks passed ===`)
process.exit(fail ? 1 : 0)
