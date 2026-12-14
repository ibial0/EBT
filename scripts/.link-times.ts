import { createPublicClient, http, parseAbiItem, type Address } from 'viem'
import { CHAINS } from '../src/config/chains'
const transfer = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)')
const wallet = '0x17078d3B7F67f7207719B7E0f91656644425E58e' as Address
const jobs: Array<[number, Address]> = [
  [97, '0x84b9B910527Ad5C03A9Ca831909E21e236EA7b06'],
  [84532, '0xE4aB69C077896252FAFBD49EFD26B5D171A32410'],
  [421614, '0xb1D4538B4571d411F07960EF2838Ce337FE1E80E'],
  [11155420, '0xE4aB69C077896252FAFBD49EFD26B5D171A32410'],
  [43113, '0x0b9d5D9136855f6FEc3c0993feE6E9CE8a297846'],
  [11155111, '0x779877A7B0D9E8603169DdbD7836e478b4624789'],
]
async function main() {
  for (const [id, token] of jobs) {
    const c = CHAINS.find(x => x.id === id)!
    const client = createPublicClient({ transport: http(c.viem.rpcUrls.default.http[0], { timeout: 25000, retryCount: 1 }) })
    const latest = await client.getBlockNumber()
    let found = 0
    for (const span of [5000n, 30000n, 120000n]) {
      try {
        const logs = await client.getLogs({ address: token, event: transfer, args: { to: wallet }, fromBlock: latest > span ? latest - span : 0n, toBlock: latest })
        for (const l of logs.slice(-5)) {
          if (l.args.value !== 25000000000000000000n) continue
          const blk = await client.getBlock({ blockNumber: l.blockNumber! })
          console.log(JSON.stringify({ id, short: c.short, from: l.args.from, ts: new Date(Number(blk.timestamp)*1000).toISOString(), tx: l.transactionHash }))
          found++
        }
        if (found) break
      } catch (e) { console.log(JSON.stringify({ id, short: c.short, err: (e as Error).message.split('\n')[0].slice(0,80) })) }
    }
    if (!found) console.log(JSON.stringify({ id, short: c.short, none: true }))
  }
}
main()
