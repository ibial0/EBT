import { createPublicClient, http, parseAbiItem, type Address } from 'viem'
import { CHAINS } from '../src/config/chains'
const transfer = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)')
const wallet = '0x17078d3B7F67f7207719B7E0f91656644425E58e' as Address
const jobs: Array<[number, Address]> = [
  [98867, '0xB97e3665AEAF96BDD6b300B2e0C93C662104A068'],
  [9746, '0xe5e3a4fF1773d043a387b16Ceb3c91cC49bAFD54'],
]
async function main() {
  for (const [id, token] of jobs) {
    const c = CHAINS.find(x => x.id === id)!
    const client = createPublicClient({ transport: http(c.viem.rpcUrls.default.http[0], { timeout: 30000, retryCount: 1 }) })
    const bal = await client.readContract({ address: token, abi: parseAbiItem('function balanceOf(address) view returns (uint256)'), functionName: 'balanceOf', args: [wallet] }).catch(e => 'ERR ' + (e as Error).message.slice(0,40))
    console.log(c.key, 'balance', bal?.toString?.() ?? bal)
    const latest = await client.getBlockNumber()
    for (const span of [20000n, 200000n, 1000000n]) {
      try {
        const logs = await client.getLogs({ address: token, event: transfer, args: { to: wallet }, fromBlock: latest > span ? latest - span : 0n, toBlock: latest })
        console.log('  span', span.toString(), 'logs', logs.length)
        for (const l of logs.slice(-4)) {
          const blk = await client.getBlock({ blockNumber: l.blockNumber! }).catch(()=>null)
          console.log('   from', l.args.from, 'value', l.args.value?.toString(), 'tx', l.transactionHash, 'at', blk ? new Date(Number(blk.timestamp)*1000).toISOString() : '?')
        }
        if (logs.length) break
      } catch (e) { console.log('  span', span.toString(), 'ERR', (e as Error).message.split('\n')[0].slice(0,100)) }
    }
  }
}
main()
