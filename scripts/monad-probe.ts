import { createPublicClient, http, parseAbi, type Address } from 'viem'
import { monadTestnet } from 'viem/chains'
import { TOKENS } from '../src/config/tokens'

const f3 = parseAbi(['function getPool(address,address,uint24) view returns (address)'])
const poolAbi = parseAbi(['function liquidity() view returns (uint128)', 'function token0() view returns (address)', 'function token1() view returns (address)'])
const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)', 'function symbol() view returns (string)', 'function decimals() view returns (uint8)'])

const factory = '0x961235a9020B05C44DF1026D956D1F4D78014276' as Address
const tiers = [100, 500, 3000, 10000]

async function main() {
  const client = createPublicClient({ transport: http(monadTestnet.rpcUrls.default.http[0], { timeout: 30_000, retryCount: 2 }) })
  console.log('rpc', monadTestnet.rpcUrls.default.http[0], 'block', await client.getBlockNumber())
  const code = await client.getCode({ address: factory })
  console.log('factory bytes', code ? (code.length - 2) / 2 : 0)
  const tokens = TOKENS.filter((t) => t.chainId === 10143)
  for (const a of tokens) {
    const sym = await client.readContract({ address: a.address as Address, abi: erc20, functionName: 'symbol' }).catch(() => '?')
    const dec = await client.readContract({ address: a.address as Address, abi: erc20, functionName: 'decimals' }).catch(() => 0)
    console.log('token', a.symbol, '=>', sym, dec, a.address)
  }
  for (let i = 0; i < tokens.length; i++) {
    for (let j = i + 1; j < tokens.length; j++) {
      for (const fee of tiers) {
        const p = (await client.readContract({ address: factory, abi: f3, functionName: 'getPool', args: [tokens[i].address as Address, tokens[j].address as Address, fee] }).catch(() => null)) as Address | null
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
          console.log('pool', tokens[i].symbol, tokens[j].symbol, fee, p, 'liq', liq, 'r0', r0, 'r1', r1, 't0', t0, 't1', t1)
        }
      }
    }
  }
}
main().catch((e) => { console.error(e); process.exit(1) })
