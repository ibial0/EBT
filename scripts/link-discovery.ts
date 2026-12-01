import { createPublicClient, http, parseAbi, type Address } from 'viem'
import { CHAINS, SWAP_CHAINS } from '../src/config/chains'
import { TOKENS } from '../src/config/tokens'

const factoryV3 = parseAbi(['function getPool(address,address,uint24) view returns (address)'])
const factoryV2 = parseAbi(['function getPair(address,address) view returns (address)'])
const poolAbi = parseAbi([
  'function liquidity() view returns (uint128)',
  'function token0() view returns (address)',
  'function token1() view returns (address)',
])
const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)', 'function symbol() view returns (string)', 'function decimals() view returns (uint8)'])

const out: unknown[] = []

async function main() {
  for (const chain of SWAP_CHAINS) {
    const link = TOKENS.find((t) => t.chainId === chain.id && t.symbol === 'LINK')
    if (!link) continue
    const rpc = chain.viem.rpcUrls.default.http[0]
    const client = createPublicClient({ transport: http(rpc, { timeout: 25_000, retryCount: 1 }) })
    const row: Record<string, unknown> = { chainId: chain.id, key: chain.key, link: link.address }
    try {
      const code = await client.getCode({ address: link.address as Address })
      row.linkCode = code && code !== '0x'
      if (row.linkCode) {
        const sym = await client.readContract({ address: link.address as Address, abi: erc20, functionName: 'symbol' }).catch(() => null)
        const dec = await client.readContract({ address: link.address as Address, abi: erc20, functionName: 'decimals' }).catch(() => null)
        row.linkSymbol = sym
        row.linkDecimals = dec
      }
    } catch (e) {
      row.linkError = (e as Error).message.slice(0, 80)
    }

    const pools: unknown[] = []
    const others = TOKENS.filter((t) => t.chainId === chain.id && t.address.toLowerCase() !== link.address.toLowerCase())
    const jobs: Array<Promise<void>> = []
    for (const token of others) {
      if (chain.uniswap) {
        const fees = (chain.uniswap as { feeTiers?: number[] }).feeTiers ?? [100, 500, 3000, 10000]
        for (const fee of fees) {
          jobs.push(async () => {
            try {
              const pool = (await client.readContract({
                address: chain.uniswap!.factory as Address,
                abi: factoryV3,
                functionName: 'getPool',
                args: [link.address as Address, token.address as Address, fee],
              })) as Address
              if (!pool || /^0x0{40}$/i.test(pool)) return
              const [liq, t0, t1] = await Promise.all([
                client.readContract({ address: pool, abi: poolAbi, functionName: 'liquidity' }).catch(() => 0n),
                client.readContract({ address: pool, abi: poolAbi, functionName: 'token0' }).catch(() => null),
                client.readContract({ address: pool, abi: poolAbi, functionName: 'token1' }).catch(() => null),
              ])
              if (!t0 || !t1) return
              const [r0, r1] = await Promise.all([
                client.readContract({ address: t0 as Address, abi: erc20, functionName: 'balanceOf', args: [pool] }).catch(() => 0n),
                client.readContract({ address: t1 as Address, abi: erc20, functionName: 'balanceOf', args: [pool] }).catch(() => 0n),
              ])
              pools.push({ kind: 'v3', fee, address: pool, token0: t0, token1: t1, liquidity: String(liq), r0: String(r0), r1: String(r1), with: token.symbol })
            } catch { /* rpc hiccup */ }
          })
        }
      }
      if (chain.dexV2) {
        for (const dex of chain.dexV2) {
          jobs.push(async () => {
            try {
              const pair = (await client.readContract({
                address: dex.factory as Address,
                abi: factoryV2,
                functionName: 'getPair',
                args: [link.address as Address, token.address as Address],
              })) as Address
              if (!pair || /^0x0{40}$/i.test(pair)) return
              const [t0, t1] = await Promise.all([
                client.readContract({ address: pair, abi: poolAbi, functionName: 'token0' }).catch(() => null),
                client.readContract({ address: pair, abi: poolAbi, functionName: 'token1' }).catch(() => null),
              ])
              if (!t0 || !t1) return
              const [r0, r1] = await Promise.all([
                client.readContract({ address: t0 as Address, abi: erc20, functionName: 'balanceOf', args: [pair] }).catch(() => 0n),
                client.readContract({ address: t1 as Address, abi: erc20, functionName: 'balanceOf', args: [pair] }).catch(() => 0n),
              ])
              pools.push({ kind: 'v2', dex: dex.name, address: pair, token0: t0, token1: t1, r0: String(r0), r1: String(r1), with: token.symbol })
            } catch { /* rpc hiccup */ }
          })
        }
      }
    }
    // bounded concurrency
    const queue = jobs.slice()
    const workers = Array.from({ length: 6 }, async () => {
      for (;;) {
        const job = queue.shift()
        if (!job) return
        await job()
      }
    })
    await Promise.all(workers)
    row.pools = pools.filter((p) => {
      const q = p as { r0: string; r1: string; liquidity?: string }
      return (q.liquidity ? BigInt(q.liquidity) > 0n : true) && BigInt(q.r0) > 0n && BigInt(q.r1) > 0n
    })
    out.push(row)
    console.error('scanned', chain.key, (row.pools as unknown[]).length)
  }
  console.log(JSON.stringify(out, null, 1))
}

main().catch((e) => { console.error(e); process.exit(1) })
