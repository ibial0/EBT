import { createConfig, http } from 'wagmi'
import { injected, walletConnect } from 'wagmi/connectors'
import { getAccount, switchChain } from 'wagmi/actions'
import type { Chain } from 'viem'
import { CHAINS, VIEM_CHAINS, getChain } from '../config/chains'
import { WalletRpcError, reportWalletRpcFailure, type WalletBrandKey, type WalletRpcFailure } from './walletHealth'

export { RPC } from '../config/rpc'
import { RPC } from '../config/rpc'

/**
 * WalletConnect (QR / mobile pairing) is opt-in: it needs a project id from
 * cloud.reown.com. Drop it in `.env.local` as VITE_WALLETCONNECT_PROJECT_ID and the
 * "WalletConnect — QR Code" row appears in the picker; without it that row is simply
 * not shown, because a QR button that cannot pair would be a lie.
 */
export const WC_PROJECT_ID = String(
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_WALLETCONNECT_PROJECT_ID ?? '',
).trim()

export const wagmiConfig = createConfig({
  chains: VIEM_CHAINS as unknown as readonly [Chain, ...Chain[]],
  connectors: [
    injected({ shimDisconnect: true }),
    ...(WC_PROJECT_ID
      ? [walletConnect({ projectId: WC_PROJECT_ID, showQrModal: true })]
      : []),
  ],
  transports: Object.fromEntries(
    CHAINS.map((c) => [c.id, http(RPC[c.id] ?? c.viem.rpcUrls.default.http[0], { batch: true, retryCount: 2 })]),
  ),
  ssr: false,
})

declare module 'wagmi' {
  interface Register {
    config: typeof wagmiConfig
  }
}

export const WALLETCONNECT_NOTE =
  'Injected EVM wallets only (MetaMask, Rabby, Coinbase Wallet browser extension…). WalletConnect needs a third-party Project ID, which we deliberately do not require.'


/**
 * Puts the wallet on `chainId` before a transaction is built.
 *
 * The bug this exists for: `useChainId()` reports the *config* chain, which stays on the
 * last allowlisted testnet even when the wallet itself sits on Ethereum mainnet. The old
 * check therefore passed, and wagmi threw "current chain of the connector (id: 1) does not
 * match the connection's chain" only once the user pressed Confirm. Here we read the
 * connector's own chain, ask the wallet to switch, and wait until it actually reports the
 * target chain — so the failure is a clear message before any signing prompt.
 */
interface InjectedLike {
  request?: (a: { method: string; params?: unknown[] }) => Promise<unknown>
  isRabby?: boolean
  isMetaMask?: boolean
  isOkxWallet?: boolean
  isOKExWallet?: boolean
  isOkexWallet?: boolean
  isCoinbaseWallet?: boolean
}

function walletBrand(provider: InjectedLike | undefined): { name: string; key: WalletBrandKey } {
  if (provider?.isRabby) return { name: 'Rabby', key: 'rabby' }
  if (provider?.isOkxWallet || provider?.isOKExWallet || provider?.isOkexWallet) return { name: 'OKX Wallet', key: 'okx' }
  if (provider?.isCoinbaseWallet) return { name: 'Coinbase Wallet', key: 'generic' }
  if (provider?.isMetaMask) return { name: 'MetaMask', key: 'metamask' }
  return { name: 'Your wallet', key: 'generic' }
}

async function getInjectedProvider(connector: unknown): Promise<InjectedLike | undefined> {
  try {
    const c = connector as { getProvider?: () => Promise<unknown> } | undefined
    return (await c?.getProvider?.()) as InjectedLike | undefined
  } catch {
    return undefined
  }
}

/**
 * Ask the wallet itself for a block number. That call travels through the wallet's own saved RPC
 * for the chain (not the site's), which is exactly the thing that breaks: a stale Arc RPC inside
 * Rabby shows "Unknown / Network fee — / Failed to fetch" even though the quote worked.
 *
 * Only network-shaped failures block the flow; a wallet that does not implement the method, or a
 * user rejection, is not evidence of a dead RPC and is ignored.
 */
async function assertWalletRpc(provider: InjectedLike | undefined, chainId: number): Promise<void> {
  if (!provider?.request) return
  const target = getChain(chainId)
  if (!target) return
  try {
    await Promise.race([
      provider.request({ method: 'eth_blockNumber' }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('wallet RPC timeout')), 6_000)),
    ])
  } catch (e) {
    const msg = String((e as Error)?.message ?? e)
    if (/method not found|not supported|unsupported|-32601|user rejected|user denied|rejected the request/i.test(msg)) return
    if (!/failed to fetch|fetch failed|network|timeout|timed out|failed|econn|enotfound|http|rpc|disconnected|unavailable|could not detect/i.test(msg)) return
    const brand = walletBrand(provider)
    const rpcUrl = RPC[chainId] ?? target.viem.rpcUrls.default.http[0] ?? ''
    const fallbackRpc = target.viem.rpcUrls.default.http.find((u) => u && u !== rpcUrl)
    const failure: WalletRpcFailure = {
      chainId,
      chainName: target.name,
      chainSymbol: target.viem.nativeCurrency.symbol,
      explorerUrl: target.viem.blockExplorers?.default?.url,
      rpcUrl,
      fallbackRpc,
      walletName: brand.name,
      walletKey: brand.key,
      detail: msg.slice(0, 160),
    }
    reportWalletRpcFailure(failure)
    throw new WalletRpcError(failure)
  }
}

export async function ensureWalletChain(chainId: number): Promise<void> {
  const account = getAccount(wagmiConfig)
  if (!account.isConnected) throw new Error('Connect a wallet first.')

  const target = CHAINS.find((c) => c.id === chainId)
  const label = target?.name ?? `chain ${chainId}`

  /**
   * The store only tracks chains that exist in `config.chains`. A wallet sitting on
   * mainnet therefore looks "stuck" on the last testnet, so ask the provider itself
   * which chain it is really on.
   */
  const providerChainId = async (): Promise<number | undefined> => {
    const provider = await getInjectedProvider(account.connector)
    try {
      const hex = await provider?.request?.({ method: 'eth_chainId' })
      if (typeof hex === 'string' && hex.startsWith('0x')) return Number.parseInt(hex, 16)
    } catch {
      /* provider may refuse while locked — fall through to the store value */
    }
    return getAccount(wagmiConfig).chainId
  }

  if ((await providerChainId()) !== chainId) {
    try {
      await switchChain(wagmiConfig, { chainId: chainId as never })
    } catch (e) {
      const msg = (e as Error).message ?? ''
      if (/reject|denied|cancel/i.test(msg)) {
        throw new Error(`Switch the network in your wallet to ${label} to continue.`)
      }
      throw new Error(`Could not switch to ${label}: ${msg.slice(0, 120)}`)
    }

    // The wallet acknowledges the switch before its provider state settles; wait for it.
    const deadline = Date.now() + 5_000
    let onChain = false
    while (Date.now() < deadline) {
      if ((await providerChainId()) === chainId) {
        onChain = true
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
    if (!onChain) {
      throw new Error(
        `Your wallet is still on another network. Switch it to ${label} in the wallet, then retry.`,
      )
    }
  }

  // On-chain but unreachable from the wallet is the Rabby-Arc failure mode: catch it here.
  await assertWalletRpc(await getInjectedProvider(account.connector), chainId)
}
