/**
 * Live CCIP audit: quotes the CCIP fee through the same library the Bridge uses.
 * Run: npm run audit:ccip
 */
import { createPublicClient, http, formatUnits, type Address } from 'viem'
import { getChain } from '../src/config/chains'
import { ccipFor } from '../src/config/ccip'
import { quoteCcipFee } from '../src/lib/ccip'

const SAMPLES: Array<[number, number]> = [
  [11155111, 84532],
  [84532, 11155111],
  [421614, 11155111],
  [97, 421614],
  [1301, 43113],
  [296, 11155111],
]

async function main() {
  const recipient = '0x0000000000000000000000000000000000000001' as Address
  for (const [fromId, toId] of SAMPLES) {
    const from = getChain(fromId)!
    const to = getChain(toId)!
    const cfg = ccipFor(fromId)!
    const client = createPublicClient({ transport: http(from.viem.rpcUrls.default.http[0], { timeout: 25_000, retryCount: 1 }) })
    try {
      const fee = await quoteCcipFee(client, fromId, toId, cfg.bnm, 10n ** 18n, recipient)
      console.log(`${from.short.padEnd(14)} → ${to.short.padEnd(14)} 1 CCIP-BnM  fee ${formatUnits(fee, 18)} ${from.viem.nativeCurrency.symbol}`)
    } catch (e) {
      console.log(`${from.short.padEnd(14)} → ${to.short.padEnd(14)} FAILED: ${(e as Error).message.slice(0, 90)}`)
    }
  }
}
main().catch((e) => { console.error(e); process.exit(1) })
