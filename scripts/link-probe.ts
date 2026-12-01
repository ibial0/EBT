import { createPublicClient, http, parseAbi, type Address } from 'viem'
import { CHAINS } from '../src/config/chains'
import { TOKENS } from '../src/config/tokens'

const f3 = parseAbi(['function getPool(address,address,uint24) view returns (address)'])
const f2 = parseAbi(['function getPair(address,address) view returns (address)'])
const poolAbi = parseAbi(['function liquidity() view returns (uint128)', 'function token0() view returns (address)', 'function token1() view returns (address)'])
const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)'])

const ids = process.argv.slice(2).map(Number)
const tiers = [100, 500, 2500, 3000, 10000]

async function main() {
  for (const id of ids) {
    const chain = CHAINS.find((c) => c.id === id)!
    const link = TOKENS.find((t) => t.chainId === id && t.symbol === 'LINK')!
    const client = createPublicClient({ transport: http(chain.viem.rpcUrls.default.http[0], { timeout: 25_000, retryCount: 1 }) })
    console.log(`\n## ${chain.key} (${id}) link=${link.address} tokens=${TOKENS.filter(t=>t.chainId===id).map(t=>t.symbol).join(',')}`)
    for (const token of TOKENS.filter((t) => t.chainId === id && t.address.toLowerCase() !== link.address.toLowerCase())) {
      if (chain.uniswap) {
        for (const fee of tiers) {
          const p = (await client.readContract({ address: chain.uniswap.factory as Address, abi: f3, functionName: 'getPool', args: [link.address as Address, token.address as Address, fee] }).catch(() => null)) as Address | null
          if (p && !/^0x0{40}$/i.test(p)) {
            const [liq, t0, t1] = await Promise.all([
              client.readContract({ address: p, abi: poolAbi, functionName: 'liquidity' }).catch(() => 0n),
              client.readContract({ address: p, abi: poolAbi, functionName: 'token0' }).catch(() => null),
              client.readContract({ address: p, abi: poolAbi, functionName: 'token1' }).catch(() => null),
            ])
            let r0 = 0n, r1 = 0n
            if (t0 && t1) {
              r0 = await client.readContract({ address: t0 as Address, abi: erc20, functionName: 'balanceOf', args: [p] }).catch(() => 0n)
              r1 = await client.readContract({ address: t1 as Address, abi: erc20, functionName: 'balanceOf', args: [p] }).catch(() => 0n)
            }
            console.log(`  v3 fee=${fee} with=${token.symbol} pool=${p} liq=${liq} r0=${r0} r1=${r1}`)
          }
        }
      }
      for (const dex of chain.dexV2 ?? []) {
        const p = (await client.readContract({ address: dex.factory as Address, abi: f2, functionName: 'getPair', args: [link.address as Address, token.address as Address] }).catch(() => null)) as Address | null
        if (p && !/^0x0{40}$/i.test(p)) {
          const [t0, t1] = await Promise.all([
            client.readContract({ address: p, abi: poolAbi, functionName: 'token0' }).catch(() => null),
            client.readContract({ address: p, abi: poolAbi, functionName: 'token1' }).catch(() => null),
          ])
          let r0 = 0n, r1 = 0n
          if (t0 && t1) {
            r0 = await client.readContract({ address: t0 as Address, abi: erc20, functionName: 'balanceOf', args: [p] }).catch(() => 0n)
            r1 = await client.readContract({ address: t1 as Address, abi: erc20, functionName: 'balanceOf', args: [p] }).catch(() => 0n)
          }
          console.log(`  v2 ${dex.name} with=${token.symbol} pair=${p} r0=${r0} r1=${r1}`)
        }
      }
    }
  }
}
main().catch((e) => { console.error(e); process.exit(1) })
