// src/lib/chartMath.ts
function lineValueAt(points, t) {
  if (points.length === 0) return 0;
  if (t <= points[0].t) return points[0].v;
  for (let i = 1; i < points.length; i++) {
    if (t <= points[i].t) {
      const a = points[i - 1];
      const b = points[i];
      const k = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
      return a.v + (b.v - a.v) * k;
    }
  }
  return points[points.length - 1].v;
}
function bubbleValueAt(points, at, observed = 0) {
  if (points.length === 0) return observed;
  const after = points.find((p2) => p2.t >= at - 1e3);
  const base = after ? after.v : points[points.length - 1].v;
  return Math.max(base, observed);
}

// scripts/chart-check.ts
var pass = 0;
var fail = 0;
var check = (name, ok, detail = "") => {
  if (ok) {
    pass++;
    console.log("PASS ", name);
  } else {
    fail++;
    console.log("FAIL ", name, detail ? "| " + detail : "");
  }
};
var p = (t, v) => ({ t, v });
var series = [p(0, 1e3), p(6e4, 1e3), p(18e4, 1200), p(24e4, 1180)];
check("line interpolates between readings", lineValueAt(series, 12e4) === 1100, String(lineValueAt(series, 12e4)));
check("line clamps before the first point", lineValueAt(series, -5) === 1e3);
check("line clamps after the last point", lineValueAt(series, 999999) === 1180);
check("bubble uses the first reading after the arrival", bubbleValueAt(series, 12e4) === 1200, String(bubbleValueAt(series, 12e4)));
check("bubble keeps the observed total if higher", bubbleValueAt(series, 12e4, 1210) === 1210);
check("bubble falls back to the last value", bubbleValueAt(series, 3e5, 0) === 1180);
check("bubble uses observed when nothing was drawn", bubbleValueAt([], 1, 5e3) === 5e3);
console.log(`
=== ${pass}/${pass + fail} chart checks passed ===`);
process.exit(fail ? 1 : 0);
