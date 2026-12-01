/**
 * LINK coverage on the swap surface.
 * Every swap chain carries the testnet LINK token; a chain only counts as tradeable when a
 * verified pool (v3) or pair (v2) actually holds LINK. Run: npm run test:link
 */
import { SWAP_CHAINS } from '../src/config/chains'
import { TOKENS } from '../src/config/tokens'
import { poolsForChain } from '../src/config/pools'
import { V2_PAIRS } from '../src/lib/dexV2'

let pass = 0
let fail = 0
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log('PASS ', name) }
  else { fail++; console.log('FAIL ', name, detail ? '| ' + detail : '') }
}

const linkOf = (id) => TOKENS.find((t) => t.chainId === id && t.symbol === 'LINK')
const hasV3 = (id, link) => poolsForChain(id).some((p) => [p.token0, p.token1].some((a) => a.toLowerCase() === link.address.toLowerCase()))
const hasV2 = (id, link) => V2_PAIRS.some((p) => p.chainId === id && [p.token0, p.token1].some((a) => a.toLowerCase() === link.address.toLowerCase()))

const market = []
for (const c of SWAP_CHAINS) {
  if (!c.viem) continue
  const link = linkOf(c.id)
  check(`${c.name}: LINK token configured`, Boolean(link))
  if (!link) continue
  check(`${c.name}: LINK has 18 decimals`, link.decimals === 18, String(link.decimals))
  check(`${c.name}: LINK address is well formed`, /^0x[0-9a-fA-F]{40}$/.test(link.address))
  if (hasV3(c.id, link) || hasV2(c.id, link)) market.push(c.key)
}

const expected = ['sepolia', 'arbitrumSepolia', 'baseSepolia', 'unichainSepolia', 'avalancheFuji', 'bscTestnet']
check('tradeable LINK markets match verified set', JSON.stringify(market.sort()) === JSON.stringify(expected.sort()), market.join(','))

// A pool row must never point at an address that is not the chain's LINK token.
for (const id of [11155111, 84532, 421614, 1301, 97]) {
  const link = linkOf(id)
  if (!link) continue
  const bad = poolsForChain(id).filter((p) => {
    const touchesLink = [p.token0, p.token1].some((a) => a.toLowerCase() === link.address.toLowerCase())
    return touchesLink && !/^0x[0-9a-fA-F]{40}$/.test(p.address)
  })
  check(`chain ${id}: LINK pools have valid addresses`, bad.length === 0, bad.map((p) => p.address).join(','))
}

console.log(`\nLINK tradeable on: ${market.join(', ')}`)
console.log(`\n=== ${pass}/${pass + fail} LINK checks passed ===`)
process.exit(fail ? 1 : 0)
