import { parseAbi } from 'viem'
import type { Address } from './chains'

/**
 * Auto-Sweep: per-source, fixed-destination ERC-20 sweeper.
 *
 * A source wallet configures one destination and gives the contract a revocable ERC-20
 * allowance; the EBT keeper (and any wallet, since sweep is permissionless) can then move the
 * approved token balance to that fixed destination. Pausing is enforced on-chain via the
 * contract's active flag. Only ERC-20 assets are supported by this contract.
 */
export const AUTO_SWEEP_ABI = parseAbi([
  'function configure(address destination, bool active)',
  'function setActive(bool active)',
  'function sweep(address source, address token) returns (uint256 amount)',
  'function configOf(address source) view returns (address destination, bool active)',
  'function sourceCount() view returns (uint256)',
  'function sourceAt(uint256 index) view returns (address)',
  'event Configured(address indexed source, address indexed destination, bool active)',
  'event ActiveChanged(address indexed source, bool active)',
  'event Swept(address indexed source, address indexed token, address indexed destination, uint256 amount)',
])

export interface AutoSweepDeployment {
  address: Address
  /** Deployment block, used as the lower bound for event queries. */
  block: bigint
  deployedAt: string
}

/**
 * Filled by scripts/auto-sweep-deploy.mjs after each testnet deployment. A chain absent here
 * does not offer Auto-Sweep yet; the UI names the reason instead of showing a dead form.
 */
export const AUTO_SWEEP_DEPLOYMENTS: Record<number, AutoSweepDeployment> = {
  11155111: {
    address: '0x1d4007076525cbe9c6caee749508c90e5b5f3914',
    block: 12426858n,
    deployedAt: '2026-12-28',
  },
  84532: {
    address: '0x1f97408210984cb7ae162316d4235b84567fc7e4',
    block: 77500308n,
    deployedAt: '2026-12-28',
  },
  421614: {
    address: '0xe1b6502e95ce548e2a0e45ed06abb22a9d1b4caf',
    block: 341702846n,
    deployedAt: '2026-12-28',
  },
}

/** Ongoing allowance needed for future incoming tokens; the UI calls this out explicitly. */
export const AUTO_SWEEP_ALLOWANCE = 2n ** 256n - 1n

/** True when a source contract is deployed on this chain. */
export function autoSweepAvailable(chainId: number): boolean {
  return Boolean(AUTO_SWEEP_DEPLOYMENTS[chainId])
}

export function autoSweepDeployment(chainId: number): AutoSweepDeployment | undefined {
  return AUTO_SWEEP_DEPLOYMENTS[chainId]
}

export function autoSweepChains(): number[] {
  return Object.keys(AUTO_SWEEP_DEPLOYMENTS)
    .map(Number)
    .sort((a, b) => a - b)
}
