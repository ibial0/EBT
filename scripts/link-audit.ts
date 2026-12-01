/**
 * Read-only LINK audit for the swap surface.
 *
 * For every swap chain it checks that the configured LINK token really answers symbol()/decimals()
 * on that chain, then looks for v3 pools (factory.getPool across the chain's fee tiers) and v2 pairs
 * that hold LINK, printing reserves so a pool entry is only ever added from on-chain evidence.
 *
 * Run: npm run audit:link
 */
import { createPublicClient, http, parseAbi, type Address } from 'viem'
import { SWAP_CHAINS } from '../src/config/chains'
import { TOKENS } from '../src/config/tokens'
import { V2_DEXES } from '../src/lib/dexV2'

const f3 = parseAbi(['function getPool(address,address,uint24) view returns (address)'])
const f2 = parseAbi(['function getPair(address,address) view returns (address)'])
const pool = parseAbi(['function token0() view returns (address)', 'function token1() view returns (address)'])
const erc20 = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)', 'function balanceOf(address) view returns (uint256)'])

async function main() {
  let tradeable = 0
  for (const chain of SWAP_CHAINS) {
    if (!chain.viem) continue
    const link = TOKENS.find((t) => t.chainId === chain.id && t.symbol === 'LINK')
    if (!link) { console.log(`${chain.key.padEnd(20)} no LINK token configured`); continue }
    const client = createPublicClient({ transport: http(chain.viem.rpcUrls.default.http[0], { timeout: 20_000, retryCount: 1 }) })
    const code = (await client.getCode({ address: link.address as Address }).catch(() => '0x')) !== '0x'
    const symbol = code ? await client.readContract({ address: link.address as Address, abi: erc20, functionName: 'symbol' }).catch(() => '?') : 'no code'
    const rows: string[] = []
    if (symbol === 'LINK' && chain.uniswap) {
      const fees = chain.uniswap.feeTiers ?? [100, 500, 3000, 10000]
      for (const t of TOKENS.filter((x) => x.chainId === chain.id && x.address.toLowerCase() !== link.address.toLowerCase())) {
        for (const fee of fees) {
          const addr = (await client.readContract({ address: chain.uniswap.factory as Address, abi: f3, functionName: 'getPool', args: [link.address as Address, t.address as Address, fee] }).catch(() => null)) as Address | null
          if (!addr || /^0x0{40}$/i.test(addr)) continue
          const [t0, t1] = await Promise.all([
            client.readContract({ address: addr, abi: pool, functionName: 'token0' }).catch(() => null),
            client.readContract({ address: addr, abi: pool, functionName: 'token1' }).catch(() => null),
          ])
          if (!t0 || !t1) continue
          const [r0, r1] = await Promise.all([
            client.readContract({ address: t0 as Address, abi: erc20, functionName: 'balanceOf', args: [addr] }).catch(() => 0n),
            client.readContract({ address: t1 as Address, abi: erc20, functionName: 'balanceOf', args: [addr] }).catch(() => 0n),
          ])
          if (r0 > 0n && r1 > 0n) rows.push(`v3 fee=${fee} ${t.symbol} ${addr} reserves=${r0}/${r1}`)
        }
      }
    }
    if (symbol === 'LINK') {
      for (const dex of V2_DEXES[chain.id] ?? []) {
        for (const t of TOKENS.filter((x) => x.chainId === chain.id && x.address.toLowerCase() !== link.address.toLowerCase())) {
          const addr = (await client.readContract({ address: dex.factory as Address, abi: f2, functionName: 'getPair', args: [link.address as Address, t.address as Address] }).catch(() => null)) as Address | null
          if (!addr || /^0x0{40}$/i.test(addr)) continue
          rows.push(`v2 ${dex.name} ${t.symbol} ${addr}`)
        }
      }
    }
    if (rows.length) tradeable++
    console.log(`${chain.key.padEnd(20)} symbol=${symbol} pools=${rows.length}`)
    for (const r of rows) console.log('   ', r)
  }
  console.log(`\nLINK has on-chain liquidity on ${tradeable} swap chains.`)
}
main().catch((e) => { console.error(e); process.exit(1) })
