import type { Address } from 'viem'

/**
 * Chainlink CCIP on testnets — verified 2026-12-01.
 *
 * Routers and chain selectors come from the CCIP directory; every lane below was confirmed by
 * calling `pool.isSupportedChain(destSelector)` on the source chain's TokenPool for CCIP-BnM,
 * and `router.isChainSupported(destSelector)` on the router. Fees are quoted live with
 * `router.getFee()` in the source chain's native token.
 */
export interface CcipChainCfg {
  chainId: number
  /** CCIP chain selector (uint64) */
  selector: bigint
  router: Address
  tokenAdminRegistry: Address
  /** CCIP-BnM token on this chain (18 decimals, burn & mint) */
  bnm: Address
}

export const CCIP_CHAINS: CcipChainCfg[] = [
  { chainId: 11155111, selector: 16015286601757825753n, router: '0x0BF3dE8c5D3e8A2B34D2BEeB17ABfCeBaf363A59', tokenAdminRegistry: '0x95F29FEE11c5C55d26cCcf1DB6772DE953B37B82', bnm: '0xFd57b4ddBf88a4e07fF4e34C487b99af2Fe82a05' },
  { chainId: 84532, selector: 10344971235874465080n, router: '0xD3b06cEbF099CE7DA4AcCf578aaebFDBd6e88a93', tokenAdminRegistry: '0x736D0bBb318c1B27Ff686cd19804094E66250e17', bnm: '0x88A2d74F47a237a62e7A51cdDa67270CE381555e' },
  { chainId: 421614, selector: 3478487238524512106n, router: '0x2a9C5afB0d0e4BAb2BCdaE109EC4b0c4Be15a165', tokenAdminRegistry: '0x8126bE56454B628a88C17849B9ED99dd5a11Bd2f', bnm: '0xA8C0c11bf64AF62CDCA6f93D3769B88BdD7cb93D' },
  { chainId: 11155420, selector: 5224473277236331295n, router: '0x114A20A10b43D4115e5aeef7345a1A71d2a60C57', tokenAdminRegistry: '0x1d702b1FA12F347f0921C722f9D9166F00DEB67A', bnm: '0x8aF4204e30565DF93352fE8E1De78925F6664dA7' },
  { chainId: 43113, selector: 14767482510784806043n, router: '0xF694E193200268f9a4868e4Aa017A0118C9a8177', tokenAdminRegistry: '0xA92053a4a3922084d992fD2835bdBa4caC6877e6', bnm: '0xD21341536c5cF5EB1bcb58f6723cE26e8D8E90e4' },
  { chainId: 97, selector: 13264668187771770619n, router: '0xE1053aE1857476f36A3C62580FF9b016E8EE8F6f', tokenAdminRegistry: '0xF8f2A4466039Ac8adf9944fD67DBb3bb13888f2B', bnm: '0xbFA2ACd33ED6EEc0ed3Cc06bF1ac38d22b36B9e9' },
  { chainId: 1328, selector: 1216300075444106652n, router: '0x59F5222c5d77f8D3F56e34Ff7E75A05d2cF3a98A', tokenAdminRegistry: '0xDF27EE0050C2D3831089B14aCC465aBF9fD12C64', bnm: '0x3Dddf2d054DDDB80B6Ad463237a074A147Ea2a37' },
  { chainId: 1301, selector: 14135854469784514356n, router: '0x5b7D7CDf03871dc9Eb00830B027e70A75bd3DC95', tokenAdminRegistry: '0xf2d17820416B692c52515A828B8A26d2f22cafce', bnm: '0xfE71882442C3Ab1C0651f2675a5c77285D415405' },
  { chainId: 46630, selector: 2032988798112970440n, router: '0x30D197C6F5bE050D5525dD94d01760FaCdB67e7C', tokenAdminRegistry: '0xad4c7a1430D140Fc5121C0697B2f7Efc655c0070', bnm: '0x2ad603bBe7DfffE7A50740F28d4fFf89a0Db7167' },
  { chainId: 296, selector: 222782988166878823n, router: '0x802C5F84eAD128Ff36fD6a3f8a418e339f467Ce4', tokenAdminRegistry: '0xA6643e4f53ceABad16970e8592D4eF7fea49260a', bnm: '0xF8238FD7Dd2bEbEDaa65c3974175d98e6110bEb1' },
]

export function ccipFor(chainId: number): CcipChainCfg | undefined {
  return CCIP_CHAINS.find((c) => c.chainId === chainId)
}

/** Directional CCIP-BnM lanes confirmed on-chain (source pool supports the destination selector). */
export const CCIP_LANES: ReadonlyArray<readonly [number, number]> = [
  [11155111, 84532], [11155111, 421614], [11155111, 11155420], [11155111, 43113], [11155111, 97], [11155111, 1328], [11155111, 1301], [11155111, 46630], [11155111, 296],
  [84532, 11155111], [84532, 421614], [84532, 11155420], [84532, 43113], [84532, 97],
  [421614, 11155111], [421614, 84532], [421614, 11155420], [421614, 43113], [421614, 97], [421614, 1301], [421614, 46630],
  [11155420, 11155111], [11155420, 84532], [11155420, 421614], [11155420, 43113], [11155420, 97], [11155420, 296],
  [43113, 11155111], [43113, 84532], [43113, 421614], [43113, 11155420], [43113, 97], [43113, 1328], [43113, 1301],
  [97, 11155111], [97, 84532], [97, 421614], [97, 11155420], [97, 43113], [97, 1301], [97, 46630],
  [1328, 43113],
  [1301, 421614], [1301, 43113], [1301, 97],
  [46630, 11155111], [46630, 421614], [46630, 97],
  [296, 11155111], [296, 11155420],
]

export function ccipLane(fromId: number, toId: number): boolean {
  return CCIP_LANES.some(([a, b]) => a === fromId && b === toId)
}
