// src/lib/bridgeLiquidity.ts
var MAX_SPLIT_TXS = 10;
function pickAutoRoute(routes2, amount) {
  if (routes2.length === 0) return -1;
  let best = -1;
  for (let i = 0; i < routes2.length; i++) {
    const r = routes2[i];
    if (r.failed) continue;
    const unknownCap = r.capMax == null || r.capMax === 0n;
    if (amount > 0n && !unknownCap && amount > r.capMax) continue;
    if (best < 0 || r.speed < routes2[best].speed) best = i;
  }
  if (best >= 0) return best;
  best = 0;
  for (let i = 1; i < routes2.length; i++) if (routes2[i].speed < routes2[best].speed) best = i;
  return best;
}
function planSplit(amount, chunkMax, minChunk = 0n, maxParts = MAX_SPLIT_TXS) {
  if (amount <= 0n || chunkMax <= 0n) return { ok: false, parts: 0, chunks: [], reason: "no_cap" };
  if (amount <= chunkMax) return { ok: false, parts: 1, chunks: [amount], reason: "not_needed" };
  const parts = Number((amount + chunkMax - 1n) / chunkMax);
  if (parts > maxParts) return { ok: false, parts, chunks: [], reason: "too_many_parts" };
  const n = BigInt(parts);
  const base = amount / n;
  let remainder = amount % n;
  const chunks = [];
  for (let i = 0; i < parts; i++) {
    let chunk = base;
    if (remainder > 0n) {
      chunk += 1n;
      remainder -= 1n;
    }
    if (chunk < minChunk) return { ok: false, parts, chunks: [], reason: "below_minimum" };
    chunks.push(chunk);
  }
  return { ok: true, parts, chunks };
}
function splitEtaMs(parts, fillTimeSec) {
  return Math.max(20, fillTimeSec) * 1e3 + Math.max(0, parts - 1) * 12e3;
}

// scripts/bridge-liquidity-check.ts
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
var J = (x) => JSON.stringify(x, (_k, v) => typeof v === "bigint" ? v.toString() : v);
var E = (n) => BigInt(Math.round(n * 1e6)) * 10n ** 12n;
var plan = planSplit(E(0.02), E(5e-3), E(38e-7), MAX_SPLIT_TXS);
check("0.02 over 0.005 cap plans 4 parts", plan.ok && plan.parts === 4 && plan.chunks.length === 4, J(plan));
check("every chunk stays inside the cap and above the min", plan.ok && plan.chunks.every((c) => c <= E(5e-3) && c >= E(38e-7)), J(plan.chunks));
check("chunks sum back to the amount", plan.ok && plan.chunks.reduce((a, b) => a + b, 0n) === E(0.02), J(plan.chunks));
plan = planSplit(E(7.2), E(5e-3), E(38e-7), MAX_SPLIT_TXS);
check("7.2 ETH is refused as an impractical split", !plan.ok && plan.reason === "too_many_parts" && plan.parts === 1440, J(plan));
plan = planSplit(E(7.2), E(7.2), 0n, MAX_SPLIT_TXS);
check("amount within cap needs no split", !plan.ok && plan.reason === "not_needed" && plan.parts === 1, J(plan));
plan = planSplit(10n, 4n, 1n, 10);
check("remainder is preserved", plan.ok && plan.chunks.reduce((a, b) => a + b, 0n) === 10n && plan.chunks.every((c) => c <= 4n), J(plan.chunks));
var routes = [
  { speed: 0, capMax: E(5e-3) },
  // Across
  { speed: 3, capMax: null }
  // OP portal, no cap
];
check("small amount stays on the fast route", pickAutoRoute(routes, E(1e-3)) === 0);
check("larger amount switches to the portal with liquidity", pickAutoRoute(routes, E(0.02)) === 1);
check("empty amount picks the fastest route", pickAutoRoute(routes, 0n) === 0);
check("failed fastest route falls back", pickAutoRoute([{ speed: 0, capMax: null, failed: true }, routes[1]], E(1e-3)) === 1);
check("no fitting route still returns the fastest for an explanation", pickAutoRoute([{ speed: 0, capMax: E(5e-3) }], E(0.02)) === 0);
check("unknown cap is treated as eligible until probed", pickAutoRoute([{ speed: 0 }, { speed: 3, capMax: null }], E(0.02)) === 0);
check("split ETA includes signing time", splitEtaMs(4, 10) === 56e3 && splitEtaMs(1, 10) === 2e4, String(splitEtaMs(4, 10)));
console.log(`
=== ${pass}/${pass + fail} liquidity checks passed ===`);
process.exit(fail ? 1 : 0);
