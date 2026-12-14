// src/lib/inflows.ts
var MAX_EVENTS = 400;
var MERGE_MS = 60 * 6e4;
var keyOf = (h2) => `${h2.networkKey}:${(h2.address ?? "native").toLowerCase()}`;
function diffInflows(prev, next, at, valueNow, acct) {
  if (!prev) return [];
  const before = /* @__PURE__ */ new Map();
  for (const h2 of prev) {
    if (h2.amount != null) before.set(keyOf(h2), h2.amount);
  }
  const out = [];
  for (const h2 of next) {
    if (h2.amount == null || h2.amount <= 0n) continue;
    const previous = before.get(keyOf(h2));
    if (previous == null) continue;
    if (h2.amount <= previous) continue;
    const delta = h2.amount - previous;
    out.push({
      t: at,
      anchor: at,
      v: valueNow,
      acct,
      symbol: h2.symbol,
      address: h2.address,
      networkKey: h2.networkKey,
      chainId: h2.chainId ?? null,
      delta: delta.toString(),
      decimals: h2.decimals,
      count: 1,
      items: [{ t: at, delta: delta.toString(), v: valueNow, chainId: h2.chainId ?? void 0, networkKey: h2.networkKey, address: h2.address }]
    });
  }
  return out;
}
function mergeInflows(existing, incoming) {
  const merged2 = [...existing].sort((a, b) => a.t - b.t);
  for (const e of incoming) {
    const same = merged2.filter(
      (m) => (m.acct ?? "") === (e.acct ?? "") && m.symbol.toUpperCase() === e.symbol.toUpperCase()
    );
    const last = same[same.length - 1];
    if (!last) {
      merged2.push({ ...e, anchor: e.t, count: e.count ?? 1 });
      continue;
    }
    const previous = last.items ?? [{ t: last.t, delta: last.delta, v: last.v, networkKey: last.networkKey, address: last.address }];
    const duplicate = previous.some(
      (it) => Math.abs(it.t - e.t) < 2e3 && (it.networkKey ?? "") === e.networkKey && it.delta === e.delta
    );
    if (duplicate) continue;
    const gate = last.anchor ?? last.t;
    if (e.t - gate < MERGE_MS) {
      const idx = merged2.indexOf(last);
      const previousItems = last.items ?? [{ t: last.t, delta: last.delta, v: last.v }];
      const nextItems = e.items ?? [{ t: e.t, delta: e.delta, v: e.v }];
      merged2[idx] = {
        ...last,
        t: e.t,
        anchor: e.t,
        v: e.v,
        delta: (BigInt(last.delta) + BigInt(e.delta)).toString(),
        count: (last.count ?? 1) + (e.count ?? 1),
        items: [...previousItems, ...nextItems]
      };
      continue;
    }
    merged2.push({ ...e, anchor: e.t, count: e.count ?? 1, items: e.items });
  }
  return merged2.sort((a, b) => a.t - b.t).slice(-MAX_EVENTS);
}
var BASE_KEY = "ebt.holdingsBaseline.v1";
function loadBaselines() {
  try {
    const raw = localStorage.getItem(BASE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}
var toStored = (h2) => ({ ...h2, amount: h2.amount == null ? null : h2.amount.toString() });
var fromStored = (h2) => ({
  ...h2,
  amount: h2.amount == null ? null : BigInt(h2.amount)
});
function loadBaseline(acct) {
  if (!acct) return null;
  const all = loadBaselines();
  const list = all[acct];
  if (!Array.isArray(list)) return null;
  try {
    return list.map(fromStored);
  } catch {
    return null;
  }
}
function saveBaseline(acct, holdings) {
  if (!acct) return;
  const all = loadBaselines();
  const previous = all[acct] ?? [];
  const now2 = Date.now();
  const merged2 = /* @__PURE__ */ new Map();
  for (const h2 of previous) if (now2 - (h2.seenAt ?? now2) < 24 * 36e5) merged2.set(keyOf(h2), h2);
  for (const h2 of holdings) {
    if (h2.amount != null && h2.amount > 0n) merged2.set(keyOf(h2), { ...toStored(h2), seenAt: now2 });
  }
  all[acct] = [...merged2.values()];
  try {
    localStorage.setItem(BASE_KEY, JSON.stringify(all));
  } catch {
  }
}

// scripts/inflows-check.ts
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
var h = (networkKey, symbol, amount, address = null) => ({
  networkKey,
  address,
  symbol,
  amount,
  decimals: 18,
  chainId: Number(networkKey.split(":")[1]) || null
});
var now = 18e11;
var ev = diffInflows([h("eip155:1", "TSLA", 100n)], [h("eip155:1", "TSLA", 150n)], now, 1e4, "acct");
check("rise produces one event", ev.length === 1 && ev[0].delta === "50" && ev[0].symbol === "TSLA", JSON.stringify(ev));
ev = diffInflows([h("eip155:1", "ETH", 1n)], [h("eip155:1", "ETH", 1n), h("eip155:1", "AMZN", 7n, "0x00000000000000000000000000000000000000aa")], now, 1e4, "acct");
check("first-seen token is discovery, not a receive", ev.length === 0, JSON.stringify(ev));
ev = diffInflows([h("eip155:1", "ETH", 1n)], [h("eip155:1", "ETH", 1n), h("eip155:137", "USDC", 9n)], now, 1e4, "acct");
check("new chain is discovery", ev.length === 0, JSON.stringify(ev));
check("null baseline produces nothing", diffInflows(null, [h("eip155:1", "ETH", 5n)], now, 1e4, "acct").length === 0);
var merged = mergeInflows([], diffInflows([h("eip155:1", "TSLA", 1n)], [h("eip155:1", "TSLA", 2n)], now, 1, "acct"));
merged = mergeInflows(merged, diffInflows([h("eip155:1", "TSLA", 2n)], [h("eip155:1", "TSLA", 3n)], now + 10 * 6e4, 1, "acct"));
check("second claim inside the hour increments count", merged.length === 1 && merged[0].count === 2, JSON.stringify(merged));
check("merged bubble rides the newest arrival", merged[0]?.t === now + 10 * 6e4 && merged[0]?.v === 1, JSON.stringify({ t: merged[0]?.t, v: merged[0]?.v }));
check("every arrival is kept for the popover", (merged[0]?.items?.length ?? 0) === 2, JSON.stringify(merged[0]?.items));
merged = mergeInflows(merged, diffInflows([h("eip155:1", "TSLA", 3n)], [h("eip155:1", "TSLA", 4n)], now + 70 * 6e4, 1, "acct"));
check("a later hour gets its own bubble", merged.length === 2, JSON.stringify(merged.map((m) => m.count)));
var bulk = mergeInflows([], diffInflows([h("eip155:1", "TSLA", 0n)], [h("eip155:1", "TSLA", 1n)], now, 1, "acct"));
for (let i = 2; i <= 100; i++) {
  bulk = mergeInflows(bulk, diffInflows([h("eip155:1", "TSLA", BigInt(i - 1))], [h("eip155:1", "TSLA", BigInt(i))], now + i * 6e4, 1, "acct"));
}
check("100 claims in an hour = one bubble, count 100", bulk.length === 1 && bulk[0].count === 100, JSON.stringify(bulk.map((b) => b.count)));
var store = /* @__PURE__ */ new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => {
    store.set(k, v);
  },
  removeItem: (k) => {
    store.delete(k);
  },
  clear: () => store.clear(),
  key: () => null,
  length: 0
};
saveBaseline("acct", [h("eip155:1", "TSLA", 10n, "0x00000000000000000000000000000000000000bb")]);
saveBaseline("acct", [h("eip155:1", "AMZN", 5n, "0x00000000000000000000000000000000000000cc")]);
var base = loadBaseline("acct");
{
  const at = now;
  const a = diffInflows([h("eip155:1", "LINK", 0n, "0x0"), h("eip155:10", "LINK", 0n, "0x1")], [h("eip155:1", "LINK", 25n, "0x0"), h("eip155:10", "LINK", 25n, "0x1")], at, 1e3, "acct");
  const m = mergeInflows([], a);
  check("same-scan multi-chain claims merge into one bubble", m.length === 1 && m[0].count === 2 && (m[0].items?.length ?? 0) === 2, JSON.stringify({ a: a.length, m }));
}
check("baseline merges chains instead of dropping them", base.length === 2, JSON.stringify(base.map((b) => b.symbol)));
check("baseline is per wallet set", loadBaseline("other") === null);
console.log(`
=== ${pass}/${pass + fail} inflow checks passed ===`);
process.exit(fail ? 1 : 0);
