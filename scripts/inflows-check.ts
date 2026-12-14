/**
 * Inflow detection checks: what becomes a bubble, what stays discovery, and the hourly count.
 * Run: npm run test:inflows
 */
import { diffInflows, mergeInflows, loadBaseline, saveBaseline, type FlatHolding } from '../src/lib/inflows'

let pass = 0
let fail = 0
const check = (name: string, ok: boolean, detail = '') => {
  if (ok) { pass++; console.log('PASS ', name) }
  else { fail++; console.log('FAIL ', name, detail ? '| ' + detail : '') }
}

const h = (networkKey: string, symbol: string, amount: bigint, address: string | null = null): FlatHolding => ({
  networkKey, address, symbol, amount, decimals: 18, chainId: Number(networkKey.split(':')[1]) || null,
})

const now = 1_800_000_000_000

// 1. a balance that rose produces one bubble with the delta
let ev = diffInflows([h('eip155:1', 'TSLA', 100n)], [h('eip155:1', 'TSLA', 150n)], now, 10_000, 'acct')
check('rise produces one event', ev.length === 1 && ev[0].delta === '50' && ev[0].symbol === 'TSLA', JSON.stringify(ev))

// 2. a token seen for the first time is discovery, never a receive (no false bubbles)
ev = diffInflows([h('eip155:1', 'ETH', 1n)], [h('eip155:1', 'ETH', 1n), h('eip155:1', 'AMZN', 7n, '0x00000000000000000000000000000000000000aa')], now, 10_000, 'acct')
check('first-seen token is discovery, not a receive', ev.length === 0, JSON.stringify(ev))

// 3. a brand-new chain in the scan is discovery: no bubbles at all
ev = diffInflows([h('eip155:1', 'ETH', 1n)], [h('eip155:1', 'ETH', 1n), h('eip155:137', 'USDC', 9n)], now, 10_000, 'acct')
check('new chain is discovery', ev.length === 0, JSON.stringify(ev))

// 4. no previous baseline means no event (first visit)
check('null baseline produces nothing', diffInflows(null, [h('eip155:1', 'ETH', 5n)], now, 10_000, 'acct').length === 0)

// 5. same token twice inside the hour = one bubble, count 2
let merged = mergeInflows([], diffInflows([h('eip155:1', 'TSLA', 1n)], [h('eip155:1', 'TSLA', 2n)], now, 1, 'acct'))
merged = mergeInflows(merged, diffInflows([h('eip155:1', 'TSLA', 2n)], [h('eip155:1', 'TSLA', 3n)], now + 10 * 60_000, 1, 'acct'))
check('second claim inside the hour increments count', merged.length === 1 && merged[0].count === 2, JSON.stringify(merged))
check('merged bubble rides the newest arrival', merged[0]?.t === now + 10 * 60_000 && merged[0]?.v === 1, JSON.stringify({ t: merged[0]?.t, v: merged[0]?.v }))
check('every arrival is kept for the popover', (merged[0]?.items?.length ?? 0) === 2, JSON.stringify(merged[0]?.items))

// 6. an hour later it earns a second bubble
merged = mergeInflows(merged, diffInflows([h('eip155:1', 'TSLA', 3n)], [h('eip155:1', 'TSLA', 4n)], now + 70 * 60_000, 1, 'acct'))
check('a later hour gets its own bubble', merged.length === 2, JSON.stringify(merged.map((m) => m.count)))

// 6b. one hundred claims inside the same hour stay one bubble with count 100
let bulk = mergeInflows([], diffInflows([h('eip155:1', 'TSLA', 0n)], [h('eip155:1', 'TSLA', 1n)], now, 1, 'acct'))
for (let i = 2; i <= 100; i++) {
  bulk = mergeInflows(bulk, diffInflows([h('eip155:1', 'TSLA', BigInt(i - 1))], [h('eip155:1', 'TSLA', BigInt(i))], now + i * 60_000, 1, 'acct'))
}
check('100 claims in an hour = one bubble, count 100', bulk.length === 1 && bulk[0].count === 100, JSON.stringify(bulk.map((b) => b.count)))

// 7. baseline persistence (localStorage shim)
const store = new Map<string, string>()
;(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, v) },
  removeItem: (k: string) => { store.delete(k) },
  clear: () => store.clear(),
  key: () => null,
  length: 0,
} as Storage
saveBaseline('acct', [h('eip155:1', 'TSLA', 10n, '0x00000000000000000000000000000000000000bb')])
saveBaseline('acct', [h('eip155:1', 'AMZN', 5n, '0x00000000000000000000000000000000000000cc')])
const base = loadBaseline('acct')!
// 8. one scan, same token, different chains: one bubble with both arrivals (not a dropped duplicate)
{
  const at = now
  const a = diffInflows([h('eip155:1', 'LINK', 0n, '0x0'), h('eip155:10', 'LINK', 0n, '0x1')], [h('eip155:1', 'LINK', 25n, '0x0'), h('eip155:10', 'LINK', 25n, '0x1')], at, 1000, 'acct')
  const m = mergeInflows([], a)
  check('same-scan multi-chain claims merge into one bubble', m.length === 1 && m[0].count === 2 && (m[0].items?.length ?? 0) === 2, JSON.stringify({ a: a.length, m }))
}
check('baseline merges chains instead of dropping them', base.length === 2, JSON.stringify(base.map((b) => b.symbol)))
check('baseline is per wallet set', loadBaseline('other') === null)

console.log(`\n=== ${pass}/${pass + fail} inflow checks passed ===`)
process.exit(fail ? 1 : 0)
