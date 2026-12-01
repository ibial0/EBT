import { createPublicClient, http, parseAbi, type Address } from 'viem'
import { CHAINS } from '../src/config/chains'
import { TOKENS } from '../src/config/tokens'
const erc20 = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)'])
const ids = new Set<number>()
for (const c of CHAINS) if (TOKENS.some((t) => t.chainId === c.id && t.symbol === 'LINK')) ids.add(c.id)
async function main() {
  for (const id of ids) {
    const c = CHAINS.find((x) => x.id === id)!
    const link = TOKENS.find((t) => t.chainId === id && t.symbol === 'LINK')!
    const client = createPublicClient({ transport: http(c.viem.rpcUrls.default.http[0], { timeout: 15_000, retryCount: 0 }) })
    let sym = 'ERR', dec = 0, code = false
    try {
      code = (await client.getCode({ address: link.address as Address })) !== '0x'
      if (code) {
        sym = await client.readContract({ address: link.address as Address, abi: erc20, functionName: 'symbol' }).catch((e) => 'REVERT')
        dec = await client.readContract({ address: link.address as Address, abi: erc20, functionName: 'decimals' }).catch(() => 0)
      }
    } catch (e) { sym = 'RPC_ERR' }
    const ok = code && sym === 'LINK'
    console.log((ok ? 'OK  ' : 'BAD ') + c.key.padEnd(20) + link.address + ' sym=' + sym + ' dec=' + dec + ' code=' + code)
  }
}
main()
