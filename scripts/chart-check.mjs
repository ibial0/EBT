// src/lib/chartMath.ts
function lineValueAt(points, t) {
  if (points.length === 0) return 0;
  if (t <= points[0].t) return points[0].v;
  for (let i = 1; i < points.length; i++) {
    if (t <= points[i].t) {
      const a2 = points[i - 1];
      const b = points[i];
      const k = b.t === a2.t ? 0 : (t - a2.t) / (b.t - a2.t);
      return a2.v + (b.v - a2.v) * k;
    }
  }
  return points[points.length - 1].v;
}
function bubbleAnchor(points, at) {
  if (points.length === 0) return null;
  const after = points.find((p2) => p2.t >= at - 1e3);
  return after ?? points[points.length - 1];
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
var a = bubbleAnchor(series, 12e4);
check("bubble anchors to the first reading after the arrival", a?.t === 18e4 && a?.v === 1200, JSON.stringify(a));
check("bubble before the first point anchors there", bubbleAnchor(series, -5)?.v === 1e3);
check("bubble after the last point anchors to the last", bubbleAnchor(series, 999999)?.v === 1180);
check("no series means no anchor", bubbleAnchor([], 1) === null);
console.log(`
=== ${pass}/${pass + fail} chart checks passed ===`);
process.exit(fail ? 1 : 0);
