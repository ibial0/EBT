import { createPublicClient, http, parseAbi, type Address } from 'viem'
import { CHAINS } from '../src/config/chains'

const registryAbi = parseAbi(['function getPool(address) view returns (address)'])
const poolAbi = parseAbi(['function isSupportedChain(uint64) view returns (bool)', 'function getRemoteToken(uint64) view returns (bytes)'])
const routerAbi = parseAbi([
  'struct EVMTokenAmount { address token; uint256 amount; }',
  'struct EVM2AnyMessage { bytes receiver; bytes data; EVMTokenAmount[] tokenAmounts; address feeToken; bytes extraArgs; }',
  'function getFee(uint64 destinationChainSelector, EVM2AnyMessage message) view returns (uint256 fee)',
])

type Cfg = { key: string; id: number; router: Address; selector: bigint; registry: Address; bnm: Address }
const CFG: Cfg[] = [
  { key: 'sepolia', id: 11155111, router: '0x0BF3dE8c5D3e8A2B34D2BEeB17ABfCeBaf363A59', selector: 16015286601757825753n, registry: '0x95F29FEE11c5C55d26cCcf1DB6772DE953B37B82', bnm: '0xFd57b4ddBf88a4e07fF4e34C487b99af2Fe82a05' },
  { key: 'baseSepolia', id: 84532, router: '0xD3b06cEbF099CE7DA4AcCf578aaebFDBd6e88a93', selector: 10344971235874465080n, registry: '0x736D0bBb318c1B27Ff686cd19804094E66250e17', bnm: '0x88A2d74F47a237a62e7A51cdDa67270CE381555e' },
  { key: 'arbitrumSepolia', id: 421614, router: '0x2a9C5afB0d0e4BAb2BCdaE109EC4b0c4Be15a165', selector: 3478487238524512106n, registry: '0x8126bE56454B628a88C17849B9ED99dd5a11Bd2f', bnm: '0xA8C0c11bf64AF62CDCA6f93D3769B88BdD7cb93D' },
  { key: 'optimismSepolia', id: 11155420, router: '0x114A20A10b43D4115e5aeef7345a1A71d2a60C57', selector: 5224473277236331295n, registry: '0x1d702b1FA12F347f0921C722f9D9166F00DEB67A', bnm: '0x8aF4204e30565DF93352fE8E1De78925F6664dA7' },
  { key: 'avalancheFuji', id: 43113, router: '0xF694E193200268f9a4868e4Aa017A0118C9a8177', selector: 14767482510784806043n, registry: '0xA92053a4a3922084d992fD2835bdBa4caC6877e6', bnm: '0xD21341536c5cF5EB1bcb58f6723cE26e8D8E90e4' },
  { key: 'bscTestnet', id: 97, router: '0xE1053aE1857476f36A3C62580FF9b016E8EE8F6f', selector: 13264668187771770619n, registry: '0xF8f2A4466039Ac8adf9944fD67DBb3bb13888f2B', bnm: '0xbFA2ACd33ED6EEc0ed3Cc06bF1ac38d22b36B9e9' },
  { key: 'seiTestnet', id: 1328, router: '0x59F5222c5d77f8D3F56e34Ff7E75A05d2cF3a98A', selector: 1216300075444106652n, registry: '0xDF27EE0050C2D3831089B14aCC465aBF9fD12C64', bnm: '0x3Dddf2d054DDDB80B6Ad463237a074A147Ea2a37' },
  { key: 'unichainSepolia', id: 1301, router: '0x5b7D7CDf03871dc9Eb00830B027e70A75bd3DC95', selector: 14135854469784514356n, registry: '0xf2d17820416B692c52515A828B8A26d2f22cafce', bnm: '0xfE71882442C3Ab1C0651f2675a5c77285D415405' },
  { key: 'robinhoodTestnet', id: 46630, router: '0x30D197C6F5bE050D5525dD94d01760FaCdB67e7C', selector: 2032988798112970440n, registry: '0xad4c7a1430D140Fc5121C0697B2f7Efc655c0070', bnm: '0x2ad603bBe7DfffE7A50740F28d4fFf89a0Db7167' },
  { key: 'hederaTestnet', id: 296, router: '0x802C5F84eAD128Ff36fD6a3f8a418e339f467Ce4', selector: 222782988166878823n, registry: '0xA6643e4f53ceABad16970e8592D4eF7fea49260a', bnm: '0xF8238FD7Dd2bEbEDaa65c3974175d98e6110bEb1' },
]

async function main() {
  const pools: Record<string, Address | null> = {}
  for (const c of CFG) {
    const chain = CHAINS.find((x) => x.id === c.id)!
    const client = createPublicClient({ transport: http(chain.viem.rpcUrls.default.http[0], { timeout: 25_000, retryCount: 1 }) })
    const p = (await client.readContract({ address: c.registry, abi: registryAbi, functionName: 'getPool', args: [c.bnm] }).catch(() => null)) as Address | null
    pools[c.key] = p && !/^0x0{40}$/i.test(p) ? p : null
  }
  console.log('pools', JSON.stringify(pools, null, 0))
  for (const c of CFG) {
    const p = pools[c.key]
    if (!p) { console.log(c.key.padEnd(18), 'NO POOL'); continue }
    const chain = CHAINS.find((x) => x.id === c.id)!
    const client = createPublicClient({ transport: http(chain.viem.rpcUrls.default.http[0], { timeout: 25_000, retryCount: 1 }) })
    const supported: string[] = []
    for (const d of CFG) {
      if (d.key === c.key) continue
      const ok = await client.readContract({ address: p, abi: poolAbi, functionName: 'isSupportedChain', args: [d.selector] }).catch(() => false)
      if (ok) supported.push(d.key)
    }
    // quote one lane fee in native, 0.001 BnM
    const dest = CFG.find((x) => supported.includes(x.key))
    let fee = '-'
    if (dest) {
      const msg = {
        receiver: '0x0000000000000000000000000000000000000001' as Address,
        data: '0x' as `0x${string}`,
        tokenAmounts: [{ token: c.bnm, amount: 10n ** 15n }],
        feeToken: '0x0000000000000000000000000000000000000000' as Address,
        extraArgs: '0x' as `0x${string}`,
      }
      const f = await client.readContract({ address: c.router, abi: routerAbi, functionName: 'getFee', args: [dest.selector, msg] }).catch((e) => null)
      fee = f != null ? f.toString() : 'revert'
    }
    console.log(c.key.padEnd(18), 'pool', p.slice(0, 10), 'supports:', supported.join(' '), '| fee', fee)
  }
}
main().catch((e) => { console.error(e); process.exit(1) })
