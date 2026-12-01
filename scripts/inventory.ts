import { CHAINS } from '../src/config/chains'
import { TOKENS } from '../src/config/tokens'
import { poolsForChain } from '../src/config/pools'

console.log('id	key	swap	LINK	pools	linkPools')
for (const c of CHAINS) {
  const link = TOKENS.find((t) => t.chainId === c.id && t.symbol === 'LINK')
  const pools = poolsForChain(c.id)
  const lp = link ? pools.filter((p) => [p.token0, p.token1].some((a) => a.toLowerCase() === link.address.toLowerCase())) : []
  const swap = c.uniswap ? 'uniswapV3' : c.dexV2?.length ? 'dexV2' : '-'
  console.log([c.id, c.key, swap, link ? link.address : 'NO_LINK', pools.length, lp.length].join('\t'))
}
