import { createPublicClient, http, parseAbi, type Address } from 'viem'
import { CHAINS } from '../src/config/chains'
import { TOKENS } from '../src/config/tokens'

const v3Events = parseAbi([
  'event PoolCreated(address indexed token0, address indexed token1, uint24 indexed fee, int24 tickSpacing, address pool)',
])
const v2Events = parseAbi([
  'event PairCreated(address indexed token0, address indexed token1, address pair, uint256)',
])

const targets = process.argv.slice(2).map(Number)
const chains = targets.length ? CHAINS.filter((c) => targets.includes(c.id)) : CHAINS.filter((c) => c.uniswap || c.dexV2?.length)

async function main() {
  for (const chain of chains) {
    const link = TOKENS.find((t) => t.chainId === chain.id && t.symbol === 'LINK')
    if (!link) continue
    const client = createPublicClient({ transport: http(chain.viem.rpcUrls.default.http[0], { timeout: 30_000, retryCount: 1 }) })
    const found: unknown[] = []
    if (chain.uniswap) {
      for (const side of ['token0', 'token1'] as const) {
        try {
          const logs = await client.getLogs({
            address: chain.uniswap.factory as Address,
            event: v3Events[0],
            args: { [side]: link.address } as never,
            fromBlock: 0n,
            toBlock: 'latest',
          })
          for (const l of logs) {
            const a = l.args as { token0: string; token1: string; fee: number; pool: string }
            found.push({ kind: 'v3', fee: a.fee, pool: a.pool, other: a.token0.toLowerCase() === link.address.toLowerCase() ? a.token1 : a.token0, block: String(l.blockNumber) })
          }
        } catch (e) {
          found.push({ error: (e as Error).message.slice(0, 100), side })
        }
      }
    }
    for (const dex of chain.dexV2 ?? []) {
      for (const side of ['token0', 'token1'] as const) {
        try {
          const logs = await client.getLogs({
            address: dex.factory as Address,
            event: v2Events[0],
            args: { [side]: link.address } as never,
            fromBlock: 0n,
            toBlock: 'latest',
          })
          for (const l of logs) {
            const a = l.args as { token0: string; token1: string; pair: string }
            found.push({ kind: 'v2', dex: dex.name, pair: a.pair, other: a.token0.toLowerCase() === link.address.toLowerCase() ? a.token1 : a.token0, block: String(l.blockNumber) })
          }
        } catch (e) {
          found.push({ error: (e as Error).message.slice(0, 100), side, dex: dex.name })
        }
      }
    }
    console.error('=== ', chain.key, found.length)
    console.log(JSON.stringify({ chainId: chain.id, key: chain.key, found }, null, 1))
  }
}
main().catch((e) => { console.error(e); process.exit(1) })
