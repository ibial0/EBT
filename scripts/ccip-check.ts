/**
 * Chainlink CCIP wiring checks. Verifies the configured chains, that every router/registry/bnm
 * address lines up with the token registry, and that the route engine only offers CCIP-BnM on
 * lanes that were confirmed on-chain. Run: npm run test:ccip
 */
import { CCIP_CHAINS, CCIP_LANES, ccipFor, ccipLane } from '../src/config/ccip'
import { TOKENS, findToken } from '../src/config/tokens'
import { directRoutes } from '../src/lib/routes'

let pass = 0
let fail = 0
const check = (name: string, ok: boolean, detail = '') => {
  if (ok) { pass++; console.log('PASS ', name) }
  else { fail++; console.log('FAIL ', name, detail ? '| ' + detail : '') }
}
const isAddr = (a: string) => /^0x[0-9a-fA-F]{40}$/.test(a)
const isBytes32ish = (a: string) => /^0x[0-9a-fA-F]{40}$/.test(a)

check('10 CCIP chains configured', CCIP_CHAINS.length === 10, String(CCIP_CHAINS.length))
check('chain ids unique', new Set(CCIP_CHAINS.map((c) => c.chainId)).size === CCIP_CHAINS.length)
check('selectors unique', new Set(CCIP_CHAINS.map((c) => c.selector.toString())).size === CCIP_CHAINS.length)
for (const c of CCIP_CHAINS) {
  check(`chain ${c.chainId}: router address`, isAddr(c.router), c.router)
  check(`chain ${c.chainId}: registry address`, isAddr(c.tokenAdminRegistry), c.tokenAdminRegistry)
  check(`chain ${c.chainId}: bnm address`, isAddr(c.bnm), c.bnm)
  const tk = TOKENS.find((t) => t.chainId === c.chainId && t.address.toLowerCase() === c.bnm.toLowerCase())
  check(`chain ${c.chainId}: CCIP-BnM token registered`, Boolean(tk) && tk!.symbol === 'CCIP-BnM' && tk!.decimals === 18, tk ? `${tk.symbol}/${tk.decimals}` : 'missing')
}

check('lane sepolia → base exists', ccipLane(11155111, 84532))
check('lane base → sepolia exists', ccipLane(84532, 11155111))
check('lane sei → sepolia does not exist', !ccipLane(1328, 11155111))
check('lane hedera → bsc does not exist', !ccipLane(296, 97))
for (const [a, b] of CCIP_LANES) {
  check(`lane ${a}→${b}: both chains configured`, Boolean(ccipFor(a)) && Boolean(ccipFor(b)))
}

const bnm = findToken(11155111, ccipFor(11155111)!.bnm)!
const routes = directRoutes(11155111, 84532, bnm)
const ccipRoute = routes.find((r) => r.legs.some((l) => l.kind === 'ccip'))
check('Sepolia → Base offers a CCIP route', Boolean(ccipRoute))
check('CCIP route needs approve + send', Boolean(ccipRoute) && ccipRoute!.txCount === 2, String(ccipRoute?.txCount))
check('CCIP route output is CCIP-BnM on Base', Boolean(ccipRoute) && ccipRoute!.outToken.symbol === 'CCIP-BnM')
check('CCIP route label names the protocol', Boolean(ccipRoute) && /Chainlink CCIP/.test(ccipRoute!.label), ccipRoute?.label)

const noLane = directRoutes(11155111, 11124, bnm)
check('no CCIP route where no lane exists', !noLane.some((r) => r.legs.some((l) => l.kind === 'ccip')))

console.log(`\n=== ${pass}/${pass + fail} CCIP checks passed ===`)
process.exit(fail ? 1 : 0)
