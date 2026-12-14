import { createPublicClient, http, parseAbiItem, type Address, type Hex } from 'viem'
import { getChain } from '../config/chains'
import type { InflowEvent } from './inflows'

const transferEvent = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)')

/**
 * Balance diffs only prove that money arrived between two scans; they cannot tell *when* the
 * transfer landed. For ERC-20 arrivals we can recover the real block timestamp (and hash) from the
 * token's own Transfer logs, so the popover lists claims in the order they actually happened
 * instead of stamping every chain with the same scan time.
 */
export async function resolveInflowTimes(events: InflowEvent[], owner: string): Promise<boolean> {
  let changed = false
  const ownerLc = owner.toLowerCase() as Address
  for (const event of events) {
    for (const item of event.items ?? []) {
      if (item.ts || !item.address || !item.chainId) continue
      const cfg = getChain(item.chainId)
      const url = cfg?.viem.rpcUrls.default.http[0]
      if (!url) continue
      try {
        const client = createPublicClient({ transport: http(url, { timeout: 8_000, retryCount: 1 }) })
        const latest = await client.getBlockNumber()
        const logs = await client.getLogs({
          address: item.address as Address,
          event: transferEvent,
          args: { to: ownerLc },
          fromBlock: latest > 5_000n ? latest - 5_000n : 0n,
          toBlock: latest,
        })
        const delta = BigInt(item.delta)
        const match = logs
          .filter((l) => l.args.value === delta)
          .sort((a, b) => Number((b.blockNumber ?? 0n) - (a.blockNumber ?? 0n)))[0]
        if (!match?.blockNumber) continue
        const block = await client.getBlock({ blockNumber: match.blockNumber })
        item.ts = Number(block.timestamp) * 1000
        item.tx = match.transactionHash as Hex
        changed = true
      } catch {
        /* the scan timestamp stays as the honest fallback */
      }
    }
  }
  return changed
}
