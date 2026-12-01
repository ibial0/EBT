import { CHAINS } from '../src/config/chains'
import { TOKENS } from '../src/config/tokens'
import { poolsForChain } from '../src/config/pools'
import { v2PairsForChain } from '../src/lib/dexV2'
for (const c of CHAINS) {
  const link = TOKENS.find((t) => t.chainId === c.id && t.symbol === 'LINK')
  if (!link) continue
  const inPools = poolsForChain(c.id).some((p) => [p.token0, p.token1].some((a) => a.toLowerCase() === link.address.toLowerCase()))
  const inV2 = v2PairsForChain(c.id).some((p) => [p.token0, p.token1].some((a) => a.toLowerCase() === link.address.toLowerCase()))
  console.log(c.key.padEnd(20), link.address, inPools ? 'V3' : '', inV2 ? 'V2' : '')
}
