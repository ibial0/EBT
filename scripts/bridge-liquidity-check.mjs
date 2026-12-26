// src/lib/bridgeLiquidity.ts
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
function planSplit(amount, chunkMax, minChunk = 0n) {
  if (amount <= 0n || chunkMax <= 0n) return { ok: false, parts: 0, chunks: [], reason: "no_cap" };
  if (amount <= chunkMax) return { ok: false, parts: 1, chunks: [amount], reason: "not_needed" };
  const parts = Number((amount + chunkMax - 1n) / chunkMax);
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
function maxDepositsPerBatch(gasLimit, gasPerDeposit = 120000n, byteBudget = 128120, bytesPerDeposit = 640) {
  if (gasLimit <= 0n || gasPerDeposit <= 0n) return 1;
  const budget = gasLimit * 6n / 10n;
  const byGas = budget / gasPerDeposit;
  const byBytes = BigInt(Math.max(1, Math.floor((byteBudget - 120) / Math.max(1, bytesPerDeposit))));
  const n = byGas < byBytes ? byGas : byBytes;
  if (n < 1n) return 1;
  if (n > 2000n) return 2e3;
  return Number(n);
}
function batchCounts(parts, maxPerBatch) {
  if (parts <= 0) return [];
  const per = Math.max(1, Math.floor(maxPerBatch));
  const out = [];
  let left = parts;
  while (left > 0) {
    const take = Math.min(per, left);
    out.push(take);
    left -= take;
  }
  return out;
}
function splitEtaMs(batches, fillTimeSec, extraTxs = 0) {
  const txs = Math.max(1, batches + Math.max(0, extraTxs));
  return Math.max(20, fillTimeSec) * 1e3 + (txs - 1) * 12e3;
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
var plan = planSplit(E(0.02), E(5e-3), E(38e-7));
check("0.02 over 0.005 cap plans 4 parts", plan.ok && plan.parts === 4 && plan.chunks.length === 4, J(plan));
check("every chunk stays inside the cap and above the min", plan.ok && plan.chunks.every((c) => c <= E(5e-3) && c >= E(38e-7)), J(plan.chunks));
check("chunks sum back to the amount", plan.ok && plan.chunks.reduce((a, b) => a + b, 0n) === E(0.02), J(plan.chunks));
plan = planSplit(E(7.2), E(5e-3), E(38e-7));
check("7.2 ETH plans every deposit instead of refusing", plan.ok && plan.parts === 1440 && plan.chunks.length === 1440, J({ ok: plan.ok, parts: plan.parts }));
plan = planSplit(E(7.2), E(7.2), 0n);
check("amount within cap needs no split", !plan.ok && plan.reason === "not_needed" && plan.parts === 1, J(plan));
plan = planSplit(10n, 4n, 1n);
check("remainder is preserved", plan.ok && plan.chunks.reduce((a, b) => a + b, 0n) === 10n && plan.chunks.every((c) => c <= 4n), J(plan.chunks));
check("Sepolia fits 200 deposits per batch under the 128KB tx limit", maxDepositsPerBatch(200000000n) === 200 && J(batchCounts(197, 200)) === "[197]" && J(batchCounts(198, 200)) === "[198]");
check("1,440 deposits become eight 200-deposit batches", batchCounts(1440, 200).length === 8 && batchCounts(1440, 200).reduce((a, b) => a + b, 0) === 1440);
check("OP Sepolia is also capped by the tx byte limit at 200", maxDepositsPerBatch(40000000n) === 200);
check("batch sizes always sum to the parts", batchCounts(1440, 200).reduce((a, b) => a + b, 0) === 1440);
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
check("split ETA counts batches, not deposits", splitEtaMs(1, 10) === 2e4 && splitEtaMs(2, 10) === 32e3 && splitEtaMs(1, 10, 1) === 32e3, String(splitEtaMs(2, 10)));
console.log(`
=== ${pass}/${pass + fail} liquidity checks passed ===`);
process.exit(fail ? 1 : 0);
