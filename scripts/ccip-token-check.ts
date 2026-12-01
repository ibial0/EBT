import { createPublicClient, http, parseAbi, type Address } from 'viem'
import { CHAINS } from '../src/config/chains'
const erc20 = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)', 'function name() view returns (string)'])
const M: Array<[number, Address]> = [
  [11155111, '0xFd57b4ddBf88a4e07fF4e34C487b99af2Fe82a05'],
  [84532, '0x88A2d74F47a237a62e7A51cdDa67270CE381555e'],
  [421614, '0xA8C0c11bf64AF62CDCA6f93D3769B88BdD7cb93D'],
  [11155420, '0x8aF4204e30565DF93352fE8E1De78925F6664dA7'],
  [43113, '0xD21341536c5cF5EB1bcb58f6723cE26e8D8E90e4'],
  [97, '0xbFA2ACd33ED6EEc0ed3Cc06bF1ac38d22b36B9e9'],
  [1328, '0x3Dddf2d054DDDB80B6Ad463237a074A147Ea2a37'],
  [1301, '0xfE71882442C3Ab1C0651f2675a5c77285D415405'],
  [46630, '0x2ad603bBe7DfffE7A50740F28d4fFf89a0Db7167'],
  [296, '0xF8238FD7Dd2bEbEDaa65c3974175d98e6110bEb1'],
]
async function main() {
  for (const [id, addr] of M) {
    const c = CHAINS.find((x) => x.id === id)!
    const client = createPublicClient({ transport: http(c.viem.rpcUrls.default.http[0], { timeout: 20_000, retryCount: 1 }) })
    const code = (await client.getCode({ address: addr }).catch(() => '0x')) !== '0x'
    const sym = code ? await client.readContract({ address: addr, abi: erc20, functionName: 'symbol' }).catch(() => '?') : 'nocode'
    const dec = code ? await client.readContract({ address: addr, abi: erc20, functionName: 'decimals' }).catch(() => 0) : 0
    const name = code ? await client.readContract({ address: addr, abi: erc20, functionName: 'name' }).catch(() => '?') : ''
    console.log(`${c.key.padEnd(18)} ${addr} ${sym} ${dec} ${name}`)
  }
}
main()
