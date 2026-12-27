/**
 * Wallet-side RPC health.
 *
 * The site can reach a chain while the wallet's own copy of that chain's RPC is dead — a stale
 * built-in network (Rabby's Arc Testnet pointed at NXDOMAIN .arc.network hosts) or a custom RPC the
 * user forgot about. The page then quotes fine, but the wallet shows Unknown token / Network fee — /
 * Failed to fetch and disables Confirm. Detect that before opening a wallet prompt and hand the user
 * the exact fix instead of a raw wallet error.
 */
import { useSyncExternalStore } from 'react'

export type WalletBrandKey = 'rabby' | 'metamask' | 'okx' | 'generic'

export interface WalletRpcFailure {
  chainId: number
  chainName: string
  chainSymbol: string
  explorerUrl?: string
  rpcUrl: string
  fallbackRpc?: string
  walletName: string
  walletKey: WalletBrandKey
  detail: string
}

let failure: WalletRpcFailure | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export class WalletRpcError extends Error {
  readonly failure: WalletRpcFailure

  constructor(f: WalletRpcFailure) {
    super(`Your wallet can't reach ${f.chainName}. Open the RPC fix guide.`)
    this.name = 'WalletRpcError'
    this.failure = f
  }
}

export function reportWalletRpcFailure(f: WalletRpcFailure) {
  failure = f
  emit()
}

export function clearWalletRpcFailure() {
  failure = null
  emit()
}

export function useWalletRpcFailure(): WalletRpcFailure | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => failure,
    () => failure,
  )
}
