import { useEffect, useMemo, useState, useRef } from 'react'
import { AppLink } from '../components/AppLink'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ArrowDownUp, Check, ChevronDown, Info, Loader2, Plus, Route as RouteIcon, UserRoundPlus, Wallet, X } from 'lucide-react'
import { encodeFunctionData, formatUnits } from 'viem'
import { useAccount, useChainId, useSwitchChain } from 'wagmi'
import { getPublicClient, getWalletClient } from 'wagmi/actions'
import { CHAINS, getChain, type Address } from '../config/chains'
import { NON_EVM_NETWORKS, getNetwork, type NetworkEntry } from '../config/networks'
import { WETH, isNativeToken, nativeToken, tokensForChain, type TokenCfg } from '../config/tokens'
import { useSearchParams } from 'react-router-dom'
import {
  initiateWithdrawEth,
  rememberWithdrawal,
} from '../lib/orbitWithdraw'
import { buildStargateEthSend, quoteStargateEth, stargateEthPool } from '../lib/stargate'
import { executeCcipBridge, quoteCcipFee } from '../lib/ccip'
import { lastSelection } from '../lib/lastSelection'
import { claimOrbitActivity } from '../lib/claim'
import { activityForOwner } from '../lib/activity'
import {
  WORMHOLE_BRIDGE,
  buildCompleteTransfer,
  buildTokenTransfer,
  erc20Abi as wormholeErc20Abi,
  fetchVaa,
  sequenceFromLogs,
  wormholeBridgeFor,
} from '../lib/wormholeBridge'
import { Card, Button, Badge, Row, notify, ChainLogo, NetworkLogo, TokenIcon, Spinner, Modal } from '../components/ui'
import {
  NON_EVM_BRIDGE_ENDPOINTS,
  quoteNonEvmCctp,
  type NonEvmBridgeEndpoint,
} from '../lib/nonEvmBridge'
import { loadNonEvmPortfolio } from '../lib/nonEvmPortfolio'
import { WALLET_FAMILIES, openWalletModal, useNonEvmWallets } from '../lib/walletsMulti'
import { ChainChip, ChainSelect } from '../components/ChainSelect'
import { ConnectButton } from '../components/Layout'
import { Timeline } from '../components/Timeline'
import { addActivity, updateStep, updateActivity, finalizeFromSteps, getActivity, useActivity, cancelActivity, type ActivityItem } from '../lib/activity'
import { fetchCctpFees, maxFeeFor } from '../lib/cctp'
import { quoteBest, applySlippage, erc20Abi, erc20Allowance } from '../lib/uniswap'
import { quoteBestV2, executeV2Swap } from '../lib/dexV2'
import { executeCctpBridge, executeOpDeposit, executeOrbitDeposit } from '../lib/bridgeExec'
import { executeSwap } from '../lib/swapExec'
import { ACROSS_ETH_CHAINS, ACROSS_WETH, ACROSS_SPOKE_POOLS, fetchAcrossFee, fetchAcrossLimits, acrossChunkCap, executeAcrossBridge, buildAcrossDepositCalldata, buildAcrossBatchTx, depositIdsFromLogs, type AcrossLimits } from '../lib/across'
import { startTracking } from '../lib/tracker'
import { startDepositTracking } from '../lib/depositTrack'
import { startOrbitTracking } from '../lib/orbitTrack'
import { startAcrossTracking, startAcrossBatchTracking } from '../lib/acrossTrack'
import { ORBIT_ETH_NATIVE, orbitBridgeFor } from '../config/orbit'
import { fmt, safeParseUnits, shortAddr } from '../lib/format'
import { checkGas, prepareTx, walletSender } from '../lib/tx'
import { decodeTxError } from '../lib/errors'
import { ensureWalletChain, wagmiConfig } from '../lib/wallet'
import { findRoutes, nativeSymbolOf, noRouteReason, reachableDestTokens, usableSourceTokens, type RouteCandidate, type RouteLeg } from '../lib/routes'
import { TokenPicker, syntheticChainForNetwork, type PickerGroup } from '../components/TokenPicker'
import { pickAutoRoute, planSplit, splitEtaMs, batchCounts, maxDepositsPerBatch, IMPRACTICAL_SPLIT_PARTS } from '../lib/bridgeLiquidity'

const NATIVE = '0x0000000000000000000000000000000000000000'

/** Arbitrum bridge portal slugs, used for chains whose exit is a canonical withdrawal. */
const PORTAL_SLUG: Record<number, string> = { 46630: 'robinhood-chain-testnet', 11155111: 'sepolia' }
const keyOf = (chainId: number, address: string) => `${chainId}:${address.toLowerCase()}`

interface ExtraBridgeChain {
  synthId: number
  network: NetworkEntry
  endpoint?: NonEvmBridgeEndpoint
  tokens: TokenCfg[]
}

const EXTRA_BRIDGE_DEFS: Array<{ synthId: number; networkId: string; extraTokens: Array<{ symbol: string; name: string; address: string; decimals: number; color: string }> }> = [
  {
    synthId: -101,
    networkId: 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
    extraTokens: [
      { symbol: 'USDC', name: 'USD Coin (Circle Devnet)', address: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU', decimals: 6, color: '#2775ca' },
      { symbol: 'EURC', name: 'Euro Coin (Circle Devnet)', address: 'HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr', decimals: 6, color: '#1a5cff' },
      { symbol: 'SOL', name: 'Solana (Native)', address: 'So11111111111111111111111111111111111111112', decimals: 9, color: '#9945ff' },
    ],
  },
  {
    synthId: -102,
    networkId: 'sui:69WiPg3DAQiwdxfncX6wYQ2siKwAe6L9BZthQea3JNMD',
    extraTokens: [
      { symbol: 'USDC', name: 'USD Coin (Circle Testnet)', address: '0xa1ec7fc00a6f40db9693ad1415d0c193ad3906494428cf252621037bd7117e29::usdc::USDC', decimals: 6, color: '#2775ca' },
      { symbol: 'SUI', name: 'Sui (Native)', address: '0x2::sui::SUI', decimals: 9, color: '#4da2ff' },
    ],
  },
  {
    synthId: -103,
    networkId: 'aptos:2',
    extraTokens: [
      { symbol: 'USDC', name: 'USD Coin (Aptos FA)', address: '0x69091fbab5f7d635ee7ac5098cf0c1efbe31d68fec0f2cd565e8d168daf52832', decimals: 6, color: '#2775ca' },
      { symbol: 'APT', name: 'Aptos Coin (Native)', address: '0x1::aptos_coin::AptosCoin', decimals: 8, color: '#38bdf8' },
    ],
  },
  {
    synthId: -104,
    networkId: 'starknet:SN_SEPOLIA',
    extraTokens: [
      { symbol: 'USDC', name: 'USD Coin (Starknet Sepolia)', address: '0x0512feAc6339Ff7889822cb5aA2a86C848e9D392bB0E3E237C008674feeD8343', decimals: 6, color: '#2775ca' },
      { symbol: 'STRK', name: 'Starknet Token', address: '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d', decimals: 18, color: '#8b5cf6' },
      { symbol: 'ETH', name: 'Ether (Starknet Sepolia)', address: '0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7', decimals: 18, color: '#627eea' },
    ],
  },
  {
    synthId: -105,
    networkId: 'stellar:testnet',
    extraTokens: [
      { symbol: 'USDC', name: 'USD Coin (Stellar Testnet)', address: 'USDC-GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5', decimals: 7, color: '#2775ca' },
      { symbol: 'EURC', name: 'Euro Coin (Stellar Testnet)', address: 'EURC-GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO', decimals: 7, color: '#1a5cff' },
      { symbol: 'XLM', name: 'Lumens (Native)', address: 'native', decimals: 7, color: '#cbd5e1' },
    ],
  },
  {
    synthId: -106,
    networkId: 'algorand:testnet-v1.0',
    extraTokens: [
      { symbol: 'USDC', name: 'USD Coin (Algorand ASA 10458941)', address: '10458941', decimals: 6, color: '#2775ca' },
      { symbol: 'ALGO', name: 'Algorand (Native)', address: 'native', decimals: 6, color: '#94a3b8' },
    ],
  },
  {
    synthId: -107,
    networkId: 'near:testnet',
    extraTokens: [
      { symbol: 'USDC', name: 'USD Coin (NEAR Testnet)', address: '3e2210e1184b45b64c8a434c0a7e7b23cc04ea7eb7a6c3c32520d03d4afcb8af', decimals: 6, color: '#2775ca' },
      { symbol: 'NEAR', name: 'NEAR (Native)', address: 'native', decimals: 24, color: '#00ec97' },
    ],
  },
  {
    synthId: -108,
    networkId: 'cosmos:grand-1',
    extraTokens: [
      { symbol: 'USDC', name: 'USD Coin (Noble Testnet)', address: 'uusdc', decimals: 6, color: '#2775ca' },
    ],
  },
  {
    synthId: -109,
    networkId: 'polkadot:westend-asset-hub',
    extraTokens: [
      { symbol: 'USDC', name: 'USD Coin (Polkadot Asset Hub)', address: '1337', decimals: 6, color: '#2775ca' },
      { symbol: 'WND', name: 'Westend (Native)', address: 'native', decimals: 12, color: '#e6007a' },
    ],
  },
  {
    synthId: -110,
    networkId: 'xrpl:1',
    extraTokens: [
      { symbol: 'USDC', name: 'USD Coin (XRPL Testnet)', address: 'rHuGNhqTG32mfmAvWA8hUyWRLV3tCSwKQt', decimals: 6, color: '#2775ca' },
      { symbol: 'XRP', name: 'XRP (Native)', address: 'native', decimals: 6, color: '#cbd5e1' },
    ],
  },
]

const EXTRA_BRIDGE_MAP = new Map<number, ExtraBridgeChain>(
  EXTRA_BRIDGE_DEFS.flatMap((d) => {
    const net = getNetwork(d.networkId)
    if (!net) return []
    const ep = NON_EVM_BRIDGE_ENDPOINTS.find((e) => e.network.id === d.networkId)
    const tokens: TokenCfg[] = d.extraTokens.map((t) => ({
      chainId: d.synthId,
      address: t.address as Address,
      symbol: t.symbol,
      name: t.name,
      decimals: t.decimals,
      kind: t.symbol === 'USDC' ? 'usdc' : 'token',
      color: t.color,
      verified: true,
    }))
    return [[d.synthId, { synthId: d.synthId, network: net, endpoint: ep, tokens }]]
  }),
)

const EXTRA_BRIDGE_LIST: ExtraBridgeChain[] = [...EXTRA_BRIDGE_MAP.values()]
const EXTRA_SYNTH_BY_NETWORK_ID = new Map<string, number>(EXTRA_BRIDGE_LIST.map((x) => [x.network.id, x.synthId]))

function symbolOn(chainId: number, address: string): TokenCfg {
  return (
    tokensForChain(chainId).find((t) => t.address.toLowerCase() === address.toLowerCase()) ?? {
      chainId,
      address: address as Address,
      symbol: address.toLowerCase() === NATIVE ? (getChain(chainId)?.viem.nativeCurrency.symbol ?? 'ETH') : '?',
      name: '',
      decimals: 18,
      kind: 'token',
      color: '#475569',
      verified: false,
    }
  )
}

function legLabel(_index: number, leg: RouteLeg): string {
  if (leg.kind === 'swap') {
    const a = symbolOn(leg.chainId, leg.tokenIn)
    const b = symbolOn(leg.chainId, leg.tokenOut)
    return `Swap ${a.symbol} → ${b.symbol} on ${getChain(leg.chainId)?.short}`
  }
  if (leg.kind === 'cctp') return `Bridge USDC ${getChain(leg.from)?.short} → ${getChain(leg.to)?.short}`
  if (leg.kind === 'ccip') return `Bridge ${symbolOn(leg.from, leg.token).symbol} ${getChain(leg.from)?.short} → ${getChain(leg.to)?.short}`
  if (leg.kind === 'across') {
    const sym = leg.isNative ? nativeSymbolOf(leg.from) : symbolOn(leg.from, leg.inToken).symbol
    return `Across ${sym} ${getChain(leg.from)?.short} → ${getChain(leg.to)?.short}`
  }
  return `Bridge ${nativeSymbolOf(leg.from)} ${getChain(leg.from)?.short} → ${getChain(leg.to)?.short}`
}

/** Visual route: source -> protocol -> destination, with real icons across both EVM and non-EVM networks. */
/** Short provider name for a route: what the pill in the path graphic shows. */
function routeShortName(legs: RouteLeg[], idx: number): string {
  const b = legs.find((l) => l.kind !== 'swap')
  switch (b?.kind) {
    case 'across':
      return 'Across v3'
    case 'wormhole':
      return 'Wormhole'
    case 'ccip':
      return 'Chainlink CCIP'
    case 'stargate':
      return 'Stargate v2'
    case 'cctp':
      return 'Circle CCTP v2'
    case 'portal':
      return 'OP Portal'
    case 'arbitrum':
      return 'Arbitrum Inbox'
    case 'lifi':
      return b.tool || 'LI.FI'
    case 'relay':
      return 'Relay'
    default:
      return `Route ${idx + 1}`
  }
}

/** One-line expectation for the picker under the name. */
function routeHint(legs: RouteLeg[]): string {
  const b = legs.find((l) => l.kind !== 'swap')
  switch (b?.kind) {
    case 'across':
      return 'Fast relayer, ~15–30 s'
    case 'wormhole':
      return 'Guardian VAA, ~5–20 min'
    case 'ccip':
      return 'Burn & mint, automatic delivery'
    case 'stargate':
      return 'LayerZero delivery, ~1–2 min'
    case 'cctp':
      return 'Burn, attest, then mint'
    case 'portal':
      return 'Canonical deposit, ~3–15 min'
    case 'arbitrum':
      return 'Retryable ticket, a few minutes'
    case 'lifi':
      return 'Aggregated bridge, one signature'
    case 'relay':
      return 'Intent-based fast fill'
    default:
      return legs.some((l) => l.kind === 'swap') ? 'Includes a swap' : ''
  }
}

function waitLabel(ms: number) {
  const total = Math.max(0, Math.round(ms / 1000))
  if (total < 60) return `${total}s`
  const m = Math.floor(total / 60)
  const sec = total % 60
  return sec ? `${m}m ${sec}s` : `${m}m`
}

function RoutePath({
  fromId,
  toId,
  source,
  dest,
  legs,
  overrideLabel,
  choices,
  choiceIndex,
  onChoose,
}: {
  fromId: number
  toId: number
  source?: TokenCfg | null
  dest?: TokenCfg | null
  legs?: RouteLeg[]
  overrideLabel?: string
  choices?: Array<{ label: string; hint?: string }>
  choiceIndex?: number
  onChoose?: (index: number) => void
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  const fromChain = fromId > 0 ? getChain(fromId) : undefined
  const toChain = toId > 0 ? getChain(toId) : undefined
  const fromExtra = fromId < 0 ? EXTRA_BRIDGE_MAP.get(fromId) : undefined
  const toExtra = toId < 0 ? EXTRA_BRIDGE_MAP.get(toId) : undefined

  const bridgeLeg = legs?.find((l) => l.kind !== 'swap')
  const hasSwap = Boolean(legs?.some((l) => l.kind === 'swap'))
  const baseLabel =
    overrideLabel ??
    (bridgeLeg?.kind === 'cctp'
      ? 'CCTP v2'
      : bridgeLeg?.kind === 'across'
        ? 'Across v3'
        : bridgeLeg?.kind === 'wormhole'
          ? 'Wormhole'
          : bridgeLeg?.kind === 'stargate'
          ? 'Stargate v2'
          : bridgeLeg?.kind === 'portal'
          ? 'OP portal'
          : bridgeLeg?.kind === 'arbitrum'
            ? 'Arbitrum'
            : bridgeLeg?.kind === 'ccip'
              ? 'Chainlink CCIP'
              : 'route')
  const label = !overrideLabel && hasSwap && bridgeLeg ? `${baseLabel} + Swap` : baseLabel

  return (
    <div className="relative grid grid-cols-[minmax(0,1fr)_96px_minmax(0,1fr)] items-center gap-3">
      <div className="flex min-w-0 items-center gap-2.5">
        {fromExtra ? (
          <NetworkLogo network={fromExtra.network} size={36} />
        ) : fromChain ? (
          <ChainLogo chain={fromChain} size={36} />
        ) : null}
        <div className="min-w-0">
          <div className="display truncate text-[16px] leading-6 text-t1">{source?.symbol ?? '—'}</div>
          <div className="truncate text-[10px] leading-4 text-t2">{fromExtra?.network.short ?? fromChain?.short}</div>
        </div>
      </div>

      <div>
        <div className="relative h-8" aria-hidden>
          <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-line-strong" />
        </div>
        {choices && choices.length > 1 && onChoose ? (
          <div ref={wrapRef} className="absolute left-1/2 top-1/2 z-30 -translate-x-1/2 -translate-y-1/2">
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-haspopup="listbox"
              aria-expanded={open}
              aria-label="Choose a bridge route"
              className={`flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.08em] transition-colors ${
                open
                  ? 'border-accent/60 bg-ink-900 text-t1'
                  : 'border-line-strong bg-ink-900 text-t2 hover:border-accent/50 hover:text-t1'
              }`}
            >
              {label}
              <ChevronDown size={10} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
            </button>
            {open && (
              <div
                role="listbox"
                aria-label="Bridge routes"
                className="absolute left-1/2 top-full z-40 mt-2 max-h-[240px] w-[292px] -translate-x-1/2 overflow-y-auto rounded-lg border border-line-strong bg-ink-800 p-1 shadow-[0_16px_40px_rgba(0,0,0,0.55)]"
              >
                {choices.map((c, i) => {
                  const active = (choiceIndex ?? 0) === i
                  return (
                    <button
                      key={`${c.label}-${i}`}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => {
                        onChoose(i)
                        setOpen(false)
                      }}
                      className={`flex w-full items-start justify-between gap-2 rounded-md px-2.5 py-2 text-left transition-colors ${
                        active ? 'bg-accent/10 text-t1' : 'text-t2 hover:bg-ink-700 hover:text-t1'
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-[11.5px] font-medium">{c.label}</span>
                        {c.hint && <span className="mt-0.5 block whitespace-normal text-[10px] leading-4 text-t3">{c.hint}</span>}
                      </span>
                      {active && <Check size={12} className="mt-0.5 shrink-0 text-accent" />}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        ) : (
          <span className="absolute left-1/2 top-1/2 z-30 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border border-line-strong bg-ink-900 px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.08em] text-t2">
            {label}
          </span>
        )}
      </div>

      <div className="flex min-w-0 items-center justify-end gap-2.5">
        <div className="min-w-0 text-right">
          <div className="display truncate text-[16px] leading-6 text-t1">{dest?.symbol ?? '—'}</div>
          <div className="truncate text-[10px] leading-4 text-t2">{toExtra?.network.short ?? toChain?.short}</div>
        </div>
        {toExtra ? (
          <NetworkLogo network={toExtra.network} size={36} />
        ) : toChain ? (
          <ChainLogo chain={toChain} size={36} />
        ) : null}
      </div>
    </div>
  )
}

/** Waits for the destination balance to rise: that is what "delivered" means on-chain. */
async function pollStargateArrival(
  activityId: string,
  step: string,
  chainId: number,
  recipient: Address,
  baseline: bigint,
): Promise<void> {
  const client = getPublicClient(wagmiConfig, { chainId: chainId as never })
  if (!client) return
  const deadline = Date.now() + 15 * 60 * 1000
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 6000))
    const now = await client.getBalance({ address: recipient }).catch(() => null)
    if (now != null && now > baseline) {
      updateStep(activityId, step, { status: 'done', note: 'Delivered by LayerZero.' })
      finalizeFromSteps(activityId)
      notify('Stargate delivered the transfer on the destination.', 'success')
      return
    }
  }
  updateStep(activityId, step, {
    status: 'active',
    note: 'Still waiting for LayerZero delivery. It can take a few minutes on testnet.',
  })
}

/** Waits for the guardian VAA, then claims it on the destination with a second signature. */
const wormholeClaimsInFlight = new Set<string>()

async function claimWormholeTransfer(args: {
  activityId: string
  step: string
  sourceChainId: number
  toChainId: number
  bridge: Address
  emitter: Address
  sequence: string
}): Promise<void> {
  const { activityId, step, toChainId } = args
  if (wormholeClaimsInFlight.has(activityId)) return
  wormholeClaimsInFlight.add(activityId)
  const deadline = Date.now() + 45 * 60 * 1000
  const srcWh = WORMHOLE_BRIDGE[args.sourceChainId]?.wormholeChainId
  if (!srcWh) return
  while (Date.now() < deadline) {
    const vaa = await fetchVaa(srcWh, args.emitter, args.sequence)
    if (vaa) {
      try {
        await ensureWalletChain(toChainId)
        const wallet = await getWalletClient(wagmiConfig, { chainId: toChainId as never })
        const client = getPublicClient(wagmiConfig, { chainId: toChainId as never })
        if (!wallet || !client) throw new Error('Connect the wallet on the destination chain to claim.')
        const built = buildCompleteTransfer({ bridge: args.bridge, vaa })
        const tx = await prepareTx(client, getChain(toChainId)!, {
          to: built.to,
          data: built.data,
          value: 0n,
          account: wallet.account.address,
        })
        const hash = await walletSender(wallet).sendTransaction(tx)
        updateStep(activityId, step, { status: 'active', hash, note: 'VAA signed. Claim submitted.' })
        const rc = await client.waitForTransactionReceipt({ hash })
        if (rc.status === 'success') {
          updateStep(activityId, step, { status: 'done', hash })
          finalizeFromSteps(activityId)
          notify('Wormhole delivered the USDC on the destination.', 'success')
        } else {
          updateStep(activityId, step, { status: 'active', hash, note: 'Claim reverted. Retry from Activity.' })
        }
      } catch (e) {
        updateStep(activityId, step, {
          status: 'active',
          note: e instanceof Error ? e.message : 'Claim failed. Retry from Activity.',
        })
      }
      wormholeClaimsInFlight.delete(activityId)
      return
    }
    await new Promise((r) => setTimeout(r, 20000))
  }
  wormholeClaimsInFlight.delete(activityId)
  updateStep(activityId, step, {
    status: 'active',
    note: 'The guardians have not signed the VAA yet. Reopen the app to retry the claim.',
  })
}

/** Which protocol actually moves the asset (swap legs are just the on-ramp). */
const routeProvider = (r: RouteCandidate) => {
  const b = r.legs.find((l) => l.kind !== 'swap')
  if (!b) return 'direct'
  return b.kind === 'lifi' ? `lifi:${b.tool}` : b.kind
}
/** Lower is faster. Used to auto-pick the quickest portal for a pair. */
const routeSpeed = (r: RouteCandidate) => {
  const k = r.legs.find((l) => l.kind !== 'swap')?.kind
  if (k === 'across') return 0
  if (k === 'stargate' || k === 'relay') return 1
  if (k === 'cctp' || k === 'lifi') return 2
  if (k === 'portal') return 3
  if (k === 'arbitrum') return 4
  if (k === 'wormhole') return 5
  return 6
}

export default function Bridge() {
  const { address, isConnected } = useAccount()
  const chainId = useChainId()
  const { switchChainAsync } = useSwitchChain()
  const nonEvmWallets = useNonEvmWallets()

  // Chains can be deep-linked: /bridge?from=46630&to=11155111 opens that pair directly.
  const [searchParams, setSearchParams] = useSearchParams()
  const paramId = (key: string, fallback: number) => {
    const n = Number(searchParams.get(key))
    // Only chains we actually support: a crafted ?from=999999 must not reach mustChain().
    if (!Number.isFinite(n) || n <= 0 || !Number.isInteger(n) || !getChain(n)) return fallback
    return n
  }
  const [fromId, setFromId] = useState(() => paramId('from', lastSelection.bridge()?.fromId ?? 11155111))
  const [toId, setToId] = useState(() => paramId('to', lastSelection.bridge()?.toId ?? 84532))

  const [sourceId, setSourceId] = useState(() => lastSelection.bridge()?.sourceId ?? keyOf(11155111, NATIVE))
  const [destId, setDestId] = useState(() => lastSelection.bridge()?.destId ?? keyOf(84532, NATIVE))
  // A deep link may carry the pair once; strip it so a later reload starts from the defaults.
  useEffect(() => {
    if (!searchParams.has('from') && !searchParams.has('to')) return
    const next = new URLSearchParams(searchParams)
    next.delete('from')
    next.delete('to')
    setSearchParams(next, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Resume any Wormhole claim that was still waiting for its VAA when the tab was closed —
  // only for the wallet that is connected now.
  useEffect(() => {
    if (!address) return
    for (const a of activityForOwner(address)) {
      if (a.provider !== 'wormhole' || a.status === 'complete') continue
      const meta = a.meta as
        | { whEmitter?: string; whSequence?: string; whSource?: number; whBridge?: string; whDestBridge?: string }
        | undefined
      const step = a.steps.find((s) => s.key.startsWith('arrive'))?.key
      if (!meta?.whEmitter || !meta.whSequence || !meta.whSource || !step) continue
      const destBridge = (meta.whDestBridge ?? WORMHOLE_BRIDGE[a.toChainId]?.bridge) as Address | undefined
      if (!destBridge) continue
      void claimWormholeTransfer({
        activityId: a.id,
        step,
        sourceChainId: meta.whSource,
        toChainId: a.toChainId,
        bridge: destBridge,
        emitter: meta.whEmitter as Address,
        sequence: meta.whSequence,
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address])

  // Keep the pair the user picked when they visit Portfolio/Swap and come back. A reload clears it.
  useEffect(() => {
    lastSelection.setBridge({ fromId, toId, sourceId, destId })
  }, [fromId, toId, sourceId, destId])
  const [amount, setAmount] = useState('')
  const [fast, setFast] = useState(true)
  const [slippageBps, setSlippageBps] = useState(100)
  const [recipient, setRecipient] = useState('')
  const [editRecipient, setEditRecipient] = useState(false)
  const [, setAmountFocused] = useState(false)
  const [chipsOpen, setChipsOpen] = useState(false)
  const amountRef = useRef<HTMLInputElement>(null)
  const chipsTimer = useRef<number | null>(null)
  const openChips = () => {
    if (chipsTimer.current) {
      window.clearTimeout(chipsTimer.current)
      chipsTimer.current = null
    }
    setChipsOpen(true)
  }
  const scheduleChipsClose = () => {
    if (chipsTimer.current) window.clearTimeout(chipsTimer.current)
    chipsTimer.current = window.setTimeout(() => setChipsOpen(false), 180)
  }
  const [pick, setPick] = useState<'from' | 'to' | 'source' | 'dest' | null>(null)
  const [routeIdx, setRouteIdx] = useState(0)
  const [manualProvider, setManualProvider] = useState<string | null>(null)
  const [splitOpen, setSplitOpen] = useState(false)
  const [splitProgress, setSplitProgress] = useState<{ done: number; total: number; batch?: number; batches?: number } | null>(null)
  const [splitError, setSplitError] = useState<string | null>(null)
  const [splitDone, setSplitDone] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [activeId, setActiveId] = useState<string | undefined>()
  // A transfer's progress belongs to the wallet that started it: switching or disconnecting hides it.
  useEffect(() => {
    setActiveId(undefined)
  }, [address])

  const fromExtra = fromId < 0 ? EXTRA_BRIDGE_MAP.get(fromId) : undefined
  const toExtra = toId < 0 ? EXTRA_BRIDGE_MAP.get(toId) : undefined
  const isNonEvmBridge = Boolean(fromExtra || toExtra)

  const from = fromId > 0 ? getChain(fromId) : undefined
  const to = toId > 0 ? getChain(toId) : undefined
  const fromShort = fromExtra?.network.short ?? from?.short ?? 'Source'
  const toShort = toExtra?.network.short ?? to?.short ?? 'Destination'

  // Auto-select connected destination non-EVM wallet when bridging EVM -> Non-EVM (or Non-EVM -> Non-EVM)
  const connectedToNonEvmAddr = toExtra && toExtra.network.walletFamily !== 'evm'
    ? nonEvmWallets[toExtra.network.walletFamily]?.address ?? ''
    : ''
  const defaultRecipient = toExtra ? connectedToNonEvmAddr : (address ?? '')
  const effectiveRecipient = editRecipient ? recipient.trim() : defaultRecipient

  // Load connected non-EVM balances for picker + source balance display
  const connectedFamilies = Object.keys(nonEvmWallets)
  const nonEvmPortfolioQ = useQuery({
    queryKey: ['bridge-nonevm-bal', connectedFamilies.map((f) => `${f}:${nonEvmWallets[f as keyof typeof nonEvmWallets]?.address ?? ''}`).join(',')],
    queryFn: () => loadNonEvmPortfolio(nonEvmWallets),
    enabled: connectedFamilies.length > 0,
    staleTime: 20_000,
    retry: 0,
  })
  const nonEvmBalMapBySynth = useMemo(() => {
    const out = new Map<number, Record<string, bigint | null>>()
    for (const h of nonEvmPortfolioQ.data ?? []) {
      const sid = EXTRA_SYNTH_BY_NETWORK_ID.get(h.networkId)
      if (sid == null) continue
      const def = EXTRA_BRIDGE_MAP.get(sid)
      const map: Record<string, bigint | null> = {}
      const natDef = def?.tokens.find((tk) => tk.symbol === h.network.nativeCurrency.symbol)
      if (natDef) map[natDef.address.toLowerCase()] = h.native
      for (const tk of h.tokens) {
        map[tk.address.toLowerCase()] = tk.balance
        const symMatch = def?.tokens.find((x) => x.symbol === tk.symbol)
        if (symMatch) map[symMatch.address.toLowerCase()] = tk.balance
      }
      out.set(sid, map)
    }
    return out
  }, [nonEvmPortfolioQ.data])

  /**
   * Route reachability is the expensive part of this page (a search over every token
   * pair), so it is computed after the first paint instead of inside it. The page shows
   * its normal token list immediately and the "route available" ordering settles a
   * moment later — no more ~700ms blank before the panel appears.
   */
  const [reachableSources, setReachableSources] = useState<TokenCfg[]>([])
  useEffect(() => {
    if (isNonEvmBridge) {
      setReachableSources([])
      return
    }
    let alive = true
    const id = window.setTimeout(() => {
      if (alive) setReachableSources(usableSourceTokens(fromId, toId))
    }, 0)
    return () => {
      alive = false
      window.clearTimeout(id)
    }
  }, [isNonEvmBridge, fromId, toId])

  const sourceOptions = useMemo(() => {
    if (fromExtra) return fromExtra.tokens
    const all = [nativeToken(fromId), ...tokensForChain(fromId)]
    if (toExtra) return all
    const ok = new Set(reachableSources.map((t) => t.address.toLowerCase()))
    return [...all].sort((a, b) => Number(ok.has(b.address.toLowerCase())) - Number(ok.has(a.address.toLowerCase())))
  }, [fromId, fromExtra, toExtra, reachableSources])

  const sourceNotes = useMemo(() => {
    const out: Record<string, string> = {}
    if (fromExtra) {
      const hasDomain = fromExtra.endpoint?.cctpDomain != null
      for (const t of fromExtra.tokens) {
        if (!hasDomain) {
          out[t.address.toLowerCase()] = 'Circle Iris Sandbox does not support CCTP v2 for this domain yet.'
        } else if (t.symbol !== 'USDC') {
          out[t.address.toLowerCase()] = `Only Circle USDC bridges from ${fromExtra.network.short} via CCTP v2.`
        }
      }
      return out
    }
    if (toExtra) {
      const hasDomain = Boolean(from?.cctpDomain != null && from?.usdc) && toExtra.endpoint?.cctpDomain != null
      for (const t of sourceOptions) {
        if (t.symbol !== 'USDC' || !hasDomain) {
          out[t.address.toLowerCase()] = hasDomain
            ? `Routes to ${toExtra.network.short} use Circle CCTP v2 USDC.`
            : `${fromShort} or ${toExtra.network.short} does not have an active CCTP v2 domain pair.`
        }
      }
      return out
    }
    const ok = new Set(reachableSources.map((t) => t.address.toLowerCase()))
    for (const t of sourceOptions) {
      if (!ok.has(t.address.toLowerCase())) out[t.address.toLowerCase()] = noRouteReason(fromId, toId, t)
    }
    return out
  }, [sourceOptions, reachableSources, fromId, toId, fromExtra, toExtra, from, fromShort])

  const source = useMemo(
    () =>
      sourceOptions.find((t) => keyOf(fromId, t.address) === sourceId) ??
      (isNonEvmBridge ? sourceOptions.find((t) => t.symbol === 'USDC') : reachableSources[0]) ??
      sourceOptions[0],
    [sourceOptions, sourceId, fromId, isNonEvmBridge, reachableSources],
  )

  const [reachableDests, setReachableDests] = useState<TokenCfg[]>([])
  useEffect(() => {
    if (isNonEvmBridge || !source) {
      setReachableDests([])
      return
    }
    let alive = true
    const token = source
    const id = window.setTimeout(() => {
      if (alive) setReachableDests(reachableDestTokens(fromId, toId, token))
    }, 0)
    return () => {
      alive = false
      window.clearTimeout(id)
    }
  }, [isNonEvmBridge, fromId, toId, source])
  const destOptions = useMemo(() => {
    if (toExtra) return toExtra.tokens
    const all = [nativeToken(toId), ...tokensForChain(toId)]
    if (fromExtra) return all
    const ok = new Set(reachableDests.map((t) => t.address.toLowerCase()))
    return [...all].sort((a, b) => Number(ok.has(b.address.toLowerCase())) - Number(ok.has(a.address.toLowerCase())))
  }, [toId, toExtra, fromExtra, reachableDests])

  const dest = useMemo(
    () =>
      destOptions.find((t) => keyOf(toId, t.address) === destId) ??
      (isNonEvmBridge ? destOptions.find((t) => t.symbol === 'USDC') : reachableDests[0]) ??
      destOptions[0],
    [destOptions, destId, toId, isNonEvmBridge, reachableDests],
  )

  const routes = useMemo(() => {
    const all = isNonEvmBridge || !source || !dest ? [] : findRoutes(fromId, toId, source, dest)
    // The same portal can be produced twice (e.g. a direct leg plus a swap-wrapped twin); keep one.
    const seen = new Set<string>()
    return all.filter((r) => {
      const key = `${routeProvider(r)}|${r.inToken.address.toLowerCase()}>${r.outToken.address.toLowerCase()}|${r.legs.map((l) => l.kind).join('>')}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }, [isNonEvmBridge, fromId, toId, source, dest])
  const pairKey = `${fromId}:${source?.address ?? ''}>${toId}:${dest?.address ?? ''}`
  // A manual pick lasts for this pair until the user changes it, changes pair, leaves the page or
  // reloads; only then does the fastest fitting route take over again.
  useEffect(() => {
    setManualProvider(null)
  }, [pairKey])
  const route: RouteCandidate | null = routes[routeIdx] ?? routes[0] ?? null

  // Live Across relayer limits for every route in the list (null for portals with no such cap).
  const routeCapsQuery = useQuery({
    queryKey: ['bridge-route-caps', pairKey, routes.map((r) => r.id).join('|')],
    queryFn: async (): Promise<Array<AcrossLimits | null>> =>
      Promise.all(
        routes.map(async (r) => {
          const leg = r.legs.find((l) => l.kind === 'across')
          if (!leg || leg.kind !== 'across') return null
          try {
            return await fetchAcrossLimits({
              fromId: leg.from,
              toId: leg.to,
              inputToken: leg.inToken,
              outputToken: leg.outToken,
            })
          } catch {
            return null
          }
        }),
      ),
    enabled: routes.length > 0 && !isNonEvmBridge,
    staleTime: 10_000,
    refetchInterval: 30_000,
    retry: 0,
  })
  const routeCaps = routeCapsQuery.data
  const hasCctpLeg = route
    ? route.legs.some((l) => l.kind === 'cctp')
    : Boolean((fromExtra?.endpoint?.cctpDomain ?? from?.cctpDomain) != null && (toExtra?.endpoint?.cctpDomain ?? to?.cctpDomain) != null)
  const hasAcrossLeg = Boolean(route?.legs.some((l) => l.kind === 'across'))
  const hasCcipLeg = Boolean(route?.legs.some((l) => l.kind === 'ccip'))

  // Check if non-EVM CCTP v2 route applies
  const srcDomain = fromExtra ? fromExtra.endpoint?.cctpDomain : (from?.usdc ? from.cctpDomain : undefined)
  const dstDomain = toExtra ? toExtra.endpoint?.cctpDomain : (to?.usdc ? to.cctpDomain : undefined)
  const nonEvmCctpEligible =
    isNonEvmBridge &&
    fromId !== toId &&
    srcDomain != null &&
    dstDomain != null &&
    source?.symbol === 'USDC' &&
    dest?.symbol === 'USDC'

  const nonEvmBlockerReason = useMemo(() => {
    if (!isNonEvmBridge) return null
    if (fromId === toId) return 'Source and destination network must be different.'
    if (fromExtra?.network.key === 'suiTestnet' || toExtra?.network.key === 'suiTestnet') {
      return 'Sui Testnet (CCTP Domain 8): Circle Iris Sandbox /v2/burn/USDC/fees currently returns HTTP 400 (Invalid source/destination domain id) for Domain 8.'
    }
    if (srcDomain == null || dstDomain == null) {
      return `No live CCTP v2 domain route connects ${fromShort} and ${toShort}.`
    }
    if (source?.symbol !== 'USDC' || dest?.symbol !== 'USDC') {
      return `Cross-ecosystem routes between ${fromShort} and ${toShort} only support Circle USDC via CCTP v2.`
    }
    return null
  }, [isNonEvmBridge, fromId, toId, fromExtra, toExtra, srcDomain, dstDomain, fromShort, toShort, source?.symbol, dest?.symbol])

  useEffect(() => {
    if (source && !sourceOptions.some((t) => t.address.toLowerCase() === source.address.toLowerCase())) {
      const first = (isNonEvmBridge ? sourceOptions.find((t) => t.symbol === 'USDC') : reachableSources[0]) ?? sourceOptions[0]
      if (first) setSourceId(keyOf(fromId, first.address))
    }
  }, [fromId, sourceOptions, source, isNonEvmBridge, reachableSources])

  useEffect(() => {
    if (dest && !destOptions.some((t) => t.address.toLowerCase() === dest.address.toLowerCase())) {
      const first = (isNonEvmBridge ? destOptions.find((t) => t.symbol === 'USDC') : reachableDests[0]) ?? destOptions[0]
      if (first) setDestId(keyOf(toId, first.address))
    }
  }, [toId, destOptions, dest, isNonEvmBridge, reachableDests])

  const sourceClient = useMemo(
    () => (fromId > 0 ? getPublicClient(wagmiConfig, { chainId: fromId as never }) : undefined),
    [fromId],
  )

  const sourceBalance = useQuery({
    queryKey: ['bridge-src-bal', fromId, source?.address, address],
    queryFn: async () => {
      if (!sourceClient || !address || !source) return null
      if (source.address.toLowerCase() === NATIVE) return sourceClient.getBalance({ address: address as Address })
      try {
        return (await sourceClient.readContract({
          address: source.address,
          abi: wormholeErc20Abi,
          functionName: 'balanceOf',
          args: [address as Address],
        })) as bigint
      } catch {
        return null
      }
    },
    enabled: Boolean(fromId > 0 && sourceClient && address && source),
    refetchInterval: 20_000,
  })

  const nonEvmSrcBal =
    fromExtra && source
      ? (nonEvmBalMapBySynth.get(fromExtra.synthId)?.[source.address.toLowerCase()] ?? null)
      : null

  const srcGas = useQuery({
    queryKey: ['gas-src', fromId, address],
    queryFn: () => (sourceClient && from && address ? checkGas(sourceClient, from, address as Address) : null),
    enabled: Boolean(fromId > 0 && from && sourceClient && address),
    refetchInterval: 20_000,
  })

  const fees = useQuery({
    queryKey: ['cctp-fees', srcDomain, dstDomain],
    queryFn: () => fetchCctpFees(srcDomain!, dstDomain!),
    enabled: Boolean(srcDomain != null && dstDomain != null && srcDomain !== dstDomain),
    staleTime: 45_000,
    retry: 2,
  })

  const amountIn = safeParseUnits(amount, source?.decimals ?? 18)
  const balance = fromExtra ? nonEvmSrcBal : (sourceBalance.data ?? null)
  const sourceWalletConnected = fromExtra
    ? Boolean(nonEvmWallets[fromExtra.network.walletFamily as keyof typeof nonEvmWallets]?.address)
    : isConnected
  const insufficient = sourceWalletConnected && source != null && amountIn > 0n && balance != null && balance < amountIn

  const nonEvmCctpQuote = useQuery({
    queryKey: ['nonevm-cctp-quote', srcDomain, dstDomain, amount],
    queryFn: () =>
      quoteNonEvmCctp({
        sourceDomain: srcDomain!,
        destDomain: dstDomain!,
        sourceName: fromShort,
        destName: toShort,
        amountDecimal: amount,
      }),
    enabled: Boolean(nonEvmCctpEligible && Number(amount) > 0),
    staleTime: 25_000,
    retry: 0,
  })

  const estimate = useQuery({
    queryKey: ['route-est', route?.id, fromId, toId, source?.address, dest?.address, amountIn.toString(), fast],
    queryFn: async () => {
      if (!route || !source || !dest || amountIn <= 0n) return null
      let current = amountIn
      const lines: Array<{ leg: string; detail: string }> = []
      for (let i = 0; i < route.legs.length; i++) {
        const leg = route.legs[i]
        if (leg.kind === 'swap') {
          const chain = getChain(leg.chainId)!
          const client = getPublicClient(wagmiConfig, { chainId: leg.chainId as never })!
          if (chain.uniswap) {
            const q = await quoteBest(client, chain, leg.tokenIn, leg.tokenOut, current)
            if (!q) return { amountOut: 0n, lines, failed: `No pool offers this swap on ${chain.short} right now.` }
            current = q.amountOut
            lines.push({
              leg: legLabel(i, leg),
              detail: `Pool fee is inside the quote${q.priceImpactBps ? `, price impact ${q.priceImpactBps}bps` : ''}.`,
            })
          } else if (chain.dexV2?.length) {
            const inTok = symbolOn(leg.chainId, leg.tokenIn)
            const outTok = symbolOn(leg.chainId, leg.tokenOut)
            const q = await quoteBestV2(client, chain.id, leg.tokenIn, leg.tokenOut, current, inTok.decimals, outTok.decimals)
            if (!q) return { amountOut: 0n, lines, failed: `No V2 pool offers this swap on ${chain.short} right now.` }
            current = q.amountOut
            lines.push({
              leg: legLabel(i, leg),
              detail: `${q.route}${q.priceImpactBps ? `, impact ${q.priceImpactBps}bps` : ''}.`,
            })
          } else {
            return { amountOut: 0n, lines, failed: `No verified DEX on ${chain.short}.` }
          }
        } else if (leg.kind === 'cctp') {
          const bps = fast ? (fees.data?.fastBps ?? 0) : (fees.data?.standardBps ?? 0)
          const fee = maxFeeFor(current, bps)
          current = current > fee ? current - fee : 0n
          lines.push({ leg: legLabel(i, leg), detail: `Circle CCTP v2, max protocol fee ${fmt(fee, 6, 6)} USDC.` })
        } else if (leg.kind === 'ccip') {
          const ccipClient = getPublicClient(wagmiConfig, { chainId: leg.from as never })
          if (!ccipClient) return { amountOut: 0n, lines, failed: 'No RPC client for the CCIP source chain.' }
          try {
            const fee = await quoteCcipFee(ccipClient, leg.from, leg.to, leg.token, current, effectiveRecipient as Address)
            lines.push({
              leg: legLabel(i, leg),
              detail: `Chainlink CCIP fee ${fmt(fee, 18, 6)} ${nativeSymbolOf(leg.from)}, paid in the same transaction. CCIP mints on ${getChain(leg.to)?.short ?? 'the destination'} automatically.`,
            })
            return { amountOut: current, lines, ccipFee: fee }
          } catch (e) {
            return { amountOut: 0n, lines, failed: e instanceof Error ? e.message : 'CCIP quote unavailable right now.' }
          }
        } else if (leg.kind === 'across') {
          const inTok = symbolOn(leg.from, leg.inToken)
          const sym = leg.isNative ? nativeSymbolOf(leg.from) : inTok.symbol
          try {
            const aq = await fetchAcrossFee({
              fromId: leg.from,
              toId: leg.to,
              inputToken: leg.inToken,
              outputToken: leg.outToken,
              amount: current,
              decimals: inTok.decimals,
              symbol: sym,
            })
            current = aq.outputAmount
            lines.push({
              leg: legLabel(i, leg),
              detail: `Across v3 relayer fee ${fmt(aq.totalFee, inTok.decimals, 6)} ${sym} (~${aq.estimatedFillTimeSec}s fill).`,
            })
          } catch (e) {
            return { amountOut: 0n, lines, failed: e instanceof Error ? e.message : 'Across quote unavailable right now.' }
          }
        } else if (leg.kind === 'wormhole') {
          lines.push({
            leg: legLabel(i, leg),
            detail: 'Wormhole: native USDC on both sides. Guardians sign a VAA (usually 1–15 min), then the claim is signed for you.',
          })
        } else if (leg.kind === 'stargate') {
          const sg = stargateEthPool(leg.from, leg.to)
          if (!sg) return { amountOut: 0n, lines, failed: 'Stargate has no pool for this pair.' }
          const srcClient = getPublicClient(wagmiConfig, { chainId: leg.from as never })
          if (!srcClient) return { amountOut: 0n, lines, failed: 'No RPC for the source chain.' }
          try {
            const fee = await quoteStargateEth(srcClient, sg.pool, sg.dstEid, effectiveRecipient as Address, current)
            lines.push({
              leg: legLabel(i, leg),
              detail: `Stargate v2 messaging fee ${fmt(fee, 18, 6)} ${nativeSymbolOf(leg.from)}, LayerZero delivers in ~1–2 min.`,
            })
          } catch (e) {
            return { amountOut: 0n, lines, failed: e instanceof Error ? e.message : 'Stargate quote unavailable right now.' }
          }
        } else if (leg.kind === 'arbitrum') {
          lines.push({ leg: legLabel(i, leg), detail: 'Canonical Arbitrum Orbit retryable ticket.' })
        } else {
          lines.push({ leg: legLabel(i, leg), detail: 'Canonical OP Stack deposit, no protocol fee.' })
        }
      }
      return { amountOut: current, lines }
    },
    enabled: Boolean(!isNonEvmBridge && route && source && dest && amountIn > 0n),
    staleTime: 10_000,
    retry: 0,
  })

  // Auto-select: fastest route whose live cap covers the entered amount. A manual pick wins
  // unless the pair changes (and can deliberately select a capped fast route to use split).
  useEffect(() => {
    if (!routes.length) return
    if (manualProvider) {
      const idx = routes.findIndex((r) => routeProvider(r) === manualProvider)
      if (idx >= 0) {
        if (idx !== routeIdx) setRouteIdx(idx)
        return
      }
    }
    const idx = pickAutoRoute(
      routes.map((r, i) => ({
        speed: routeSpeed(r),
        capMax: routeCaps?.[i]?.maxDeposit ?? null,
      })),
      amountIn,
    )
    if (idx >= 0 && idx !== routeIdx) setRouteIdx(idx)
  }, [routes, routeCaps, amountIn, manualProvider, routeIdx])

  const activeRouteIdx = routes[routeIdx] ? routeIdx : 0
  const selectedAcrossLeg = route?.legs.find((l) => l.kind === 'across')
  const selectedCap =
    selectedAcrossLeg?.kind === 'across' ? routeCaps?.[activeRouteIdx] ?? null : null
  const selectedCapDecimals =
    selectedAcrossLeg?.kind === 'across'
      ? selectedAcrossLeg.isNative
        ? 18
        : symbolOn(selectedAcrossLeg.from, selectedAcrossLeg.inToken).decimals
      : source?.decimals ?? 18
  const selectedCapSymbol =
    selectedAcrossLeg?.kind === 'across'
      ? selectedAcrossLeg.isNative
        ? nativeSymbolOf(selectedAcrossLeg.from)
        : symbolOn(selectedAcrossLeg.from, selectedAcrossLeg.inToken).symbol
      : source?.symbol ?? ''
  const selectedChunkCap = selectedCap ? acrossChunkCap(selectedCap) : 0n
  const overFastCap = Boolean(selectedCap && amountIn > selectedCap.maxDeposit)
  const splitPlan =
    overFastCap && selectedCap && selectedChunkCap > 0n
      ? planSplit(amountIn, selectedChunkCap, selectedCap.minDeposit)
      : null
  const canSplit = Boolean(
    splitPlan?.ok && route && route.legs.length === 1 && selectedAcrossLeg?.kind === 'across',
  )

  const splitQuote = useQuery({
    queryKey: [
      'bridge-split-quote',
      route?.id,
      amountIn.toString(),
      selectedChunkCap.toString(),
      canSplit ? splitPlan?.parts ?? 0 : 0,
      effectiveRecipient,
    ],
    queryFn: async () => {
      if (!selectedAcrossLeg || selectedAcrossLeg.kind !== 'across' || !splitPlan?.ok) return null
      const client = getPublicClient(wagmiConfig, { chainId: selectedAcrossLeg.from as never })
      if (!client) throw new Error('No RPC for the source chain.')
      const inTok = symbolOn(selectedAcrossLeg.from, selectedAcrossLeg.inToken)
      const sym = selectedAcrossLeg.isNative ? nativeSymbolOf(selectedAcrossLeg.from) : inTok.symbol
      const block = await client.getBlock()
      const perBatch = maxDepositsPerBatch(block.gasLimit)
      const batchList = batchCounts(splitPlan.parts, perBatch)

      // Quote each distinct chunk size once: a 197-way equal split is one API call, not 197.
      const unique = [...new Set(splitPlan.chunks.map((c) => c.toString()))].map((x) => BigInt(x))
      const fetched = await Promise.all(
        unique.map((chunk) =>
          fetchAcrossFee({
            fromId: selectedAcrossLeg.from,
            toId: selectedAcrossLeg.to,
            inputToken: selectedAcrossLeg.inToken,
            outputToken: selectedAcrossLeg.outToken,
            amount: chunk,
            decimals: inTok.decimals,
            symbol: sym,
          }),
        ),
      )
      const byAmount = new Map(fetched.map((q, i) => [unique[i].toString(), q]))
      const items = splitPlan.chunks.map((c) => {
        const q = byAmount.get(c.toString())!
        return { out: q.outputAmount, fee: q.totalFee }
      })
      let needsApproval = false
      if (!selectedAcrossLeg.isNative && address) {
        const spender = ACROSS_SPOKE_POOLS[selectedAcrossLeg.from]
        if (spender) {
          const allowance = await erc20Allowance(client, selectedAcrossLeg.inToken, address as Address, spender)
          needsApproval = allowance < amountIn
        }
      }
      return {
        parts: splitPlan.parts,
        chunks: splitPlan.chunks,
        items,
        totalOut: items.reduce((a, x) => a + x.out, 0n),
        totalFee: items.reduce((a, x) => a + x.fee, 0n),
        fillSec: Math.max(10, ...fetched.map((q) => q.estimatedFillTimeSec)),
        batches: batchList,
        batchTotal: batchList.length,
        maxPerBatch: perBatch,
        needsApproval,
      }
    },
    enabled: Boolean(canSplit && amountIn > 0n),
    staleTime: 8000,
    retry: 0,
  })
  let alternativeIdx = -1
  for (let i = 0; i < routes.length; i++) {
    if (i === activeRouteIdx) continue
    const cap = routeCaps?.[i]?.maxDeposit
    if (cap && amountIn > cap) continue
    if (alternativeIdx < 0 || routeSpeed(routes[i]) < routeSpeed(routes[alternativeIdx])) alternativeIdx = i
  }
  const alternativeRoute = alternativeIdx >= 0 ? routes[alternativeIdx] : null
  const alternativeName = alternativeRoute ? routeShortName(alternativeRoute.legs, alternativeIdx) : ''
  // A new amount or pair starts a fresh split; a partial split can be resumed until then.
  useEffect(() => {
    setSplitDone(0)
    setSplitError(null)
  }, [amountIn, fromId, toId, sourceId, destId])
  useEffect(() => {
    if (!overFastCap) setSplitOpen(false)
  }, [overFastCap])
  const splitReady = Boolean(canSplit && splitQuote.data && !splitQuote.isError)
  const splitImpractical = Boolean(splitPlan?.ok && splitPlan.parts > IMPRACTICAL_SPLIT_PARTS)
  const splitEta = splitQuote.data
    ? splitEtaMs(splitQuote.data.batchTotal, splitQuote.data.fillSec, splitQuote.data.needsApproval ? 1 : 0)
    : 0
  const splitNeedsApprovalNow = Boolean(splitQuote.data?.needsApproval && splitDone === 0)
  const splitWalletTxs = splitQuote.data ? splitQuote.data.batchTotal + (splitNeedsApprovalNow ? 1 : 0) : 0
  const splitRemainingParts = splitPlan?.ok ? Math.max(0, splitPlan.parts - splitDone) : 0
  const splitRemaining = splitQuote.data ? splitQuote.data.items.slice(splitDone) : []
  const splitRemainingOut = splitRemaining.reduce((a, x) => a + x.out, 0n)
  const splitRemainingFee = splitRemaining.reduce((a, x) => a + x.fee, 0n)
  const splitRemainingBatches = splitQuote.data
    ? batchCounts(splitRemainingParts, splitQuote.data.maxPerBatch).length
    : 0
  const splitRemainingEta = splitQuote.data
    ? splitEtaMs(splitRemainingBatches, splitQuote.data.fillSec, splitQuote.data.needsApproval && splitDone === 0 ? 1 : 0)
    : 0
  // A failed single quote returns 0: show the split total instead of a false zero when over the cap.
  const displayOut: bigint | null = overFastCap ? splitQuote.data?.totalOut ?? null : estimate.data?.amountOut ?? null

  /** Unified allowlisted chains (EVM + all non-EVM networks) in one all-chains picker */
  const allGroups = useMemo<PickerGroup[]>(() => {
    const coreEvmIds = new Set([11155111, 84532, 421614, 11155420, 1301, 43113, 80002])
    const buildEvm = (c: (typeof CHAINS)[number]): PickerGroup | null => {
      const native = nativeToken(c.id)
      const erc20 = tokensForChain(c.id).filter((t) => t.address !== native.address)
      const list = c.nativeIsUsdc && erc20.length > 0 ? erc20 : [native, ...erc20]
      if (list.length === 0) return null
      return { chain: c, tokens: list, notes: c.id === fromId ? sourceNotes : undefined }
    }

    const coreEvm = CHAINS.filter((c) => coreEvmIds.has(c.id))
      .map(buildEvm)
      .filter((g): g is PickerGroup => Boolean(g))
    const restEvm = CHAINS.filter((c) => !coreEvmIds.has(c.id))
      .map(buildEvm)
      .filter((g): g is PickerGroup => Boolean(g))

    const extra: PickerGroup[] = EXTRA_BRIDGE_LIST.map((x) => {
      const fam = x.network.walletFamily
      const connected = fam === 'evm' || Boolean(nonEvmWallets[fam]?.address)
      return {
        chain: syntheticChainForNetwork(x.network, x.synthId),
        network: x.network,
        tokens: x.tokens,
        notes: x.synthId === fromId ? sourceNotes : undefined,
        nonEvmBalances: nonEvmBalMapBySynth.get(x.synthId),
        walletConnected: connected,
      }
    })

    return [...coreEvm, ...extra, ...restEvm]
  }, [sourceNotes, fromId, nonEvmBalMapBySynth, nonEvmWallets])

  function requireBridgeWallet(net: NetworkEntry | undefined, onConnectedAction: () => void): boolean {
    if (!net || net.walletFamily === 'evm') return true
    const fam = net.walletFamily
    if (nonEvmWallets[fam]?.address) return true
    openWalletModal({
      focusFamily: fam,
      networkName: net.name,
      reason: `Connect a ${WALLET_FAMILIES[fam].label} wallet to use ${net.name} on Bridge.`,
      onConnected: onConnectedAction,
    })
    return false
  }

  const allPickerChains = useMemo(() => allGroups.map((g) => g.chain), [allGroups])

  /** Going back out of an Orbit chain is a canonical withdrawal, not a one-shot bridge. */
  const orbitWithdrawLink = useMemo(() => {
    const cfg = orbitBridgeFor(fromId)
    if (!cfg || cfg.parentChainId !== toId) return null
    const src = PORTAL_SLUG[fromId]
    const dst = PORTAL_SLUG[toId]
    return `https://portal.arbitrum.io/bridge${src && dst ? `?sourceChain=${src}&destinationChain=${dst}` : ''}`
  }, [fromId, toId])

  const activity = activeId ? getActivity(activeId) : undefined
  const activityOwned = activity && address && activity.owner?.toLowerCase() === address.toLowerCase() ? activity : undefined

  async function ensureChain(id: number) {
    await ensureWalletChain(id)
  }

  async function run() {
    let createdId: string | null = null
    if (!address) return notify('Connect a wallet first.', 'error')
    if (!from || !to) return notify('Switch to EVM networks to execute on-chain.', 'error')
    if (!source || !dest) return notify('Pick a source and destination asset.', 'error')
    if (!route) return notify('No bridge route available for this token pair.', 'error')
    if (!/^0x[0-9a-fA-F]{40}$/.test(effectiveRecipient)) return notify('Recipient is not a valid EVM address.', 'error')
    if (amountIn <= 0n) return notify('Enter an amount.', 'error')
    if (insufficient) return notify(`Not enough ${source.symbol} on ${from.short}.`, 'error')

    setBusy('start')
    try {
      await ensureChain(fromId)
      const steps = route.legs.flatMap((leg, i) => {
        const base = {
          key: `leg${i}`,
          label: legLabel(i, leg),
          status: 'pending' as const,
          chainId: leg.kind === 'swap' ? leg.chainId : leg.from,
        }
        if (leg.kind === 'portal' || leg.kind === 'arbitrum' || leg.kind === 'across' || leg.kind === 'stargate' || leg.kind === 'wormhole' || leg.kind === 'ccip') {
          return [
            base,
            {
              key: `arrive${i}`,
              label: leg.kind === 'across' ? `Relayer fill on ${getChain(leg.to)?.short ?? 'dest'}` : leg.kind === 'stargate' ? `LayerZero delivery to ${getChain(leg.to)?.short ?? 'dest'}` : leg.kind === 'wormhole' ? `Wormhole claim on ${getChain(leg.to)?.short ?? 'dest'}` : leg.kind === 'ccip' ? `CCIP execution on ${getChain(leg.to)?.short ?? 'dest'}` : `Arrives on ${getChain(leg.to)?.short ?? 'L2'}`,
              status: 'pending' as const,
              chainId: leg.to,
              note: leg.kind === 'across' ? 'Waiting for Across relayer to fill the intent.' : leg.kind === 'stargate' ? 'Waiting for LayerZero to deliver to the destination pool.' : leg.kind === 'wormhole' ? 'Waiting for the guardians to sign the VAA, then the claim is signed.' : leg.kind === 'ccip' ? 'The CCIP network executes the message and mints on the destination; no claim signature.' : 'Waiting for the sequencer to include the deposit.',
            },
          ]
        }
        return [base]
      })
      const item = addActivity({
        kind: route.legs.length > 1 ? 'bridge' : route.legs[0].kind === 'portal' ? 'deposit' : 'bridge',
        provider: route.legs.some((l) => l.kind === 'ccip')
          ? 'ccip'
          : route.legs.some((l) => l.kind === 'cctp')
          ? 'cctp'
          : route.legs.some((l) => l.kind === 'across')
            ? 'across'
            : route.legs.some((l) => l.kind === 'stargate')
              ? 'stargate'
              : route.legs.some((l) => l.kind === 'wormhole')
                ? 'wormhole'
              : route.legs.some((l) => l.kind === 'arbitrum')
              ? 'orbit'
              : 'opstack',
        fromChainId: fromId,
        toChainId: toId,
        owner: address,
        tokenIn: { symbol: source.symbol, address: source.address, decimals: source.decimals },
        tokenOut: { symbol: dest.symbol, address: dest.address, decimals: dest.decimals },
        amountIn: amount,
        amountOut: estimate.data ? fmt(estimate.data.amountOut, dest.decimals, 6) : '',
        status: 'pending',
        meta: {
          routeType: route.type,
          routeLabel: route.label,
          txCount: route.txCount,
          recipient: effectiveRecipient,
          etaMs: route.legs.reduce(
            (a, l) => a + (l.kind === 'portal' ? 180000 : l.kind === 'arbitrum' ? 600000 : l.kind === 'cctp' ? 120000 : l.kind === 'ccip' ? 300000 : l.kind === 'across' ? 20000 : 30000),
            0,
          ),
        },
        steps,
      })
      createdId = item.id
      setActiveId(item.id)

      let current = amountIn
      for (let i = 0; i < route.legs.length; i++) {
        const leg = route.legs[i]
        const chain = getChain(leg.kind === 'swap' ? leg.chainId : leg.from)!
        await ensureChain(chain.id)
        const client = getPublicClient(wagmiConfig, { chainId: chain.id as never })!
        const wallet = await getWalletClient(wagmiConfig, { chainId: chain.id as never })
        const sender = walletSender(wallet)

        if (leg.kind === 'swap') {
          updateStep(item.id, `leg${i}`, { status: 'active' })
          const prevLeg = i > 0 ? route.legs[i - 1] : null
          const prevDeliveredNative =
            i === 0
              ? isNativeToken(source)
              : prevLeg?.kind === 'portal' ||
                prevLeg?.kind === 'arbitrum' ||
                (prevLeg?.kind === 'across' &&
                  ACROSS_ETH_CHAINS.has(prevLeg.to) &&
                  prevLeg.outToken.toLowerCase() === (ACROSS_WETH[prevLeg.to] ?? '').toLowerCase())
          const nextLeg = i < route.legs.length - 1 ? route.legs[i + 1] : null
          const wantNativeOut =
            i === route.legs.length - 1
              ? isNativeToken(dest)
              : nextLeg?.kind === 'portal' ||
                nextLeg?.kind === 'arbitrum' ||
                (nextLeg?.kind === 'across' && nextLeg.isNative)
          const wethAddr = WETH[chain.id]?.toLowerCase()
          const isWrappedIn = leg.tokenIn.toLowerCase() === NATIVE || (Boolean(wethAddr) && leg.tokenIn.toLowerCase() === wethAddr)
          const isWrappedOut = leg.tokenOut.toLowerCase() === NATIVE || (Boolean(wethAddr) && leg.tokenOut.toLowerCase() === wethAddr)
          const nativeIn = prevDeliveredNative && isWrappedIn
          const nativeOut = wantNativeOut && isWrappedOut

          if (chain.uniswap) {
            const q = await quoteBest(client, chain, leg.tokenIn, leg.tokenOut, current)
            if (!q) throw new Error(`No pool offers this swap on ${chain.short} right now.`)
            const inTok = symbolOn(leg.chainId, leg.tokenIn)
            const outTok = symbolOn(leg.chainId, leg.tokenOut)
            await executeSwap({
              chain,
              account: address as Address,
              tokenIn: {
                address: nativeIn ? null : (leg.tokenIn as Address),
                symbol: inTok.symbol,
                decimals: inTok.decimals,
              },
              tokenOut: {
                address: nativeOut ? null : (leg.tokenOut as Address),
                symbol: outTok.symbol,
                decimals: outTok.decimals,
              },
              amountIn: current,
              amountOutMinimum: applySlippage(q.amountOut, slippageBps),
              fee: q.fee,
              wallet: sender,
              publicClient: client as never,
              onStep: (_step, state, hash) =>
                updateStep(item.id, `leg${i}`, { status: state === 'active' ? 'active' : state === 'done' ? 'done' : 'failed', hash }),
            })
            current = q.amountOut
          } else if (chain.dexV2?.length) {
            const inTok = symbolOn(leg.chainId, leg.tokenIn)
            const outTok = symbolOn(leg.chainId, leg.tokenOut)
            const q = await quoteBestV2(client, chain.id, leg.tokenIn, leg.tokenOut, current, inTok.decimals, outTok.decimals)
            if (!q) throw new Error(`No V2 pool offers this swap on ${chain.short} right now.`)
            await executeV2Swap({
              chain,
              account: address as Address,
              tokenIn: nativeIn ? null : (leg.tokenIn as Address),
              tokenOut: nativeOut ? null : (leg.tokenOut as Address),
              amountIn: current,
              amountOutMinimum: applySlippage(q.amountOut, slippageBps),
              quote: q,
              wallet: sender,
              publicClient: client,
              onStep: (_step, state, hash) =>
                updateStep(item.id, `leg${i}`, { status: state === 'active' ? 'active' : state === 'done' ? 'done' : 'failed', hash }),
            })
            current = q.amountOut
          } else {
            throw new Error(`No verified DEX on ${chain.short}.`)
          }
        } else if (leg.kind === 'cctp') {
          const bps = fast ? (fees.data?.fastBps ?? 0) : (fees.data?.standardBps ?? 0)
          const maxFee = maxFeeFor(current, bps)
          await executeCctpBridge({
            fromChainId: leg.from,
            toChainId: leg.to,
            amount: current,
            fast,
            maxFee,
            recipient: effectiveRecipient as Address,
            wallet: sender,
            client,
            onStep: (_step, state, hash) =>
              updateStep(item.id, `leg${i}`, { status: state === 'active' ? 'active' : state === 'done' ? 'done' : 'failed', hash }),
          })
          current = current > maxFee ? current - maxFee : 0n
        } else if (leg.kind === 'ccip') {
          await executeCcipBridge({
            fromChainId: leg.from,
            toChainId: leg.to,
            token: leg.token,
            amount: current,
            recipient: effectiveRecipient as Address,
            wallet: sender,
            client,
            onStep: (_step, state, hash) =>
              updateStep(item.id, `leg${i}`, { status: state === 'active' ? 'active' : state === 'done' ? 'done' : 'failed', hash }),
          })
          updateStep(item.id, `arrive${i}`, { status: 'active', note: 'Sent. The CCIP network is executing the message and mints on the destination automatically.' })
        } else if (leg.kind === 'across') {
          const inTok = symbolOn(leg.from, leg.inToken)
          const sym = leg.isNative ? nativeSymbolOf(leg.from) : inTok.symbol
          const res = await executeAcrossBridge({
            fromChainId: leg.from,
            toChainId: leg.to,
            inputToken: leg.inToken,
            outputToken: leg.outToken,
            amount: current,
            isNative: leg.isNative,
            decimals: inTok.decimals,
            symbol: sym,
            depositor: address as Address,
            recipient: effectiveRecipient as Address,
            wallet: sender,
            client,
            onStep: (_step, state, hash) =>
              updateStep(item.id, `leg${i}`, { status: state === 'active' ? 'active' : state === 'done' ? 'done' : 'failed', hash }),
          })
          current = res.outputAmount
          updateStep(item.id, `arrive${i}`, { status: 'active', note: 'Across deposit confirmed. Waiting for relayer fill.' })
          startAcrossTracking(item.id, {
            onDone: (st) => notify(st === 'complete' ? 'Across relayer filled the transfer on destination.' : 'Across intent expired before fill.', st === 'complete' ? 'success' : 'error'),
          })
        } else if (leg.kind === 'stargate') {
          const dstClient = getPublicClient(wagmiConfig, { chainId: leg.to as never })
          if (!dstClient) throw new Error('No RPC for the destination chain.')
          const baseline = await dstClient.getBalance({ address: effectiveRecipient as Address }).catch(() => 0n)
          const sg = stargateEthPool(leg.from, leg.to)
          if (!sg) throw new Error('Stargate has no pool for this pair.')
          const fee = await quoteStargateEth(client, sg.pool, sg.dstEid, effectiveRecipient as Address, current)
          const built = buildStargateEthSend({
            pool: sg.pool,
            dstEid: sg.dstEid,
            to: effectiveRecipient as Address,
            amount: current,
            nativeFee: fee,
            refund: address as Address,
          })
          const tx = await prepareTx(client, getChain(leg.from)!, {
            to: built.to,
            data: built.data,
            value: built.value,
            account: address as Address,
          })
          const hash = await sender.sendTransaction(tx)
          updateStep(item.id, `leg${i}`, { status: 'active', hash })
          const rc = await client.waitForTransactionReceipt({ hash })
          if (rc.status !== 'success') throw new Error('The Stargate transfer reverted on the source chain.')
          updateStep(item.id, `leg${i}`, { status: 'done', hash })
          updateStep(item.id, `arrive${i}`, {
            status: 'active',
            note: 'Stargate accepted the transfer. LayerZero is delivering it to the destination pool.',
          })
          void pollStargateArrival(item.id, `arrive${i}`, leg.to, effectiveRecipient as Address, baseline)
        } else if (leg.kind === 'wormhole') {
          const wh = wormholeBridgeFor(leg.from, leg.to)
          if (!wh) throw new Error('Wormhole has no bridge for this pair.')
          const dstClient = getPublicClient(wagmiConfig, { chainId: leg.to as never })
          if (!dstClient) throw new Error('No RPC for the destination chain.')
          const baseline = await dstClient
            .readContract({
              address: route.outToken.address,
              abi: wormholeErc20Abi,
              functionName: 'balanceOf',
              args: [effectiveRecipient as Address],
            })
            .catch(() => 0n)
          const allowance = await client.readContract({
            address: leg.token,
            abi: wormholeErc20Abi,
            functionName: 'allowance',
            args: [address as Address, wh.bridge],
          })
          if (allowance < current) {
            const approveTx = await prepareTx(client, getChain(leg.from)!, {
              to: leg.token,
              data: encodeFunctionData({ abi: wormholeErc20Abi, functionName: 'approve', args: [wh.bridge, current] }),
              value: 0n,
              account: address as Address,
            })
            const approveHash = await sender.sendTransaction(approveTx)
            updateStep(item.id, `leg${i}`, {
              status: 'active',
              hash: approveHash,
              note: 'Approving USDC for the Wormhole Token Bridge.',
            })
            const approveRc = await client.waitForTransactionReceipt({ hash: approveHash })
            if (approveRc.status !== 'success') throw new Error('The USDC approval reverted.')
          }
          const built = buildTokenTransfer({
            bridge: wh.bridge,
            token: leg.token,
            amount: current,
            recipientChain: wh.recipientChain,
            recipient: effectiveRecipient as Address,
          })
          const tx = await prepareTx(client, getChain(leg.from)!, {
            to: built.to,
            data: built.data,
            value: built.value,
            account: address as Address,
          })
          const hash = await sender.sendTransaction(tx)
          updateStep(item.id, `leg${i}`, { status: 'active', hash })
          const rc = await client.waitForTransactionReceipt({ hash })
          if (rc.status !== 'success') throw new Error('The Wormhole transfer reverted on the source chain.')
          updateStep(item.id, `leg${i}`, { status: 'done', hash })
          const seq = sequenceFromLogs(
            rc.logs.map((l) => ({ topics: l.topics, data: l.data })),
            wh.bridge,
          )
          if (!seq) throw new Error('The Wormhole message id was not found in the receipt.')
          updateActivity(item.id, {
            meta: {
              ...(item.meta ?? {}),
              whEmitter: seq.emitter,
              whSequence: seq.sequence,
              whSource: leg.from,
              whBridge: wh.bridge,
              whDestBridge: wh.destBridge,
            },
          })
          updateStep(item.id, `arrive${i}`, {
            status: 'active',
            note: 'Transfer accepted. Waiting for the Wormhole guardians to sign the VAA.',
          })
          void claimWormholeTransfer({
            activityId: item.id,
            step: `arrive${i}`,
            sourceChainId: leg.from,
            toChainId: leg.to,
            bridge: wh.destBridge,
            emitter: seq.emitter,
            sequence: seq.sequence,
          })
        } else if (leg.kind === 'arbitrum') {
          const cfg = orbitBridgeFor(leg.to)
          if (!cfg) throw new Error(`Missing Arbitrum Orbit bridge config for ${getChain(leg.to)?.short ?? leg.to}.`)
          const l2 = getPublicClient(wagmiConfig, { chainId: leg.to as never })
          if (!l2) throw new Error(`RPC client unavailable for ${getChain(leg.to)?.short ?? leg.to}.`)
          const before = await l2.getBalance({ address: effectiveRecipient as Address }).catch(() => 0n)
          updateActivity(item.id, { meta: { ...(item.meta ?? {}), orbitExpected: String(current), orbitBaseline: String(before) } })
          await executeOrbitDeposit({
            cfg,
            recipient: effectiveRecipient as Address,
            mint: current,
            wallet: sender,
            l1Client: client,
            l2Client: l2,
            onStep: (step, state, hash) =>
              updateStep(item.id, step === 'arrive' ? `arrive${i}` : `leg${i}`, {
                status: state === 'active' ? 'active' : state === 'done' ? 'done' : 'failed',
                hash,
              }),
          })
          updateStep(item.id, `arrive${i}`, { status: 'active', note: 'Retryable ticket submitted. Waiting for the sequencer to redeem it.' })
          startOrbitTracking(item.id, l2, { maxMinutes: 60 })
        } else {
          await executeOpDeposit({
            fromChain: getChain(leg.from)!,
            toChainId: leg.to,
            recipient: effectiveRecipient as Address,
            mint: current,
            wallet: sender,
            client,
            onStep: (_step, state, hash) =>
              updateStep(item.id, `leg${i}`, { status: state === 'active' ? 'active' : state === 'done' ? 'done' : 'failed', hash }),
          })
          const l2 = getPublicClient(wagmiConfig, { chainId: leg.to as never })
          if (l2) {
            updateStep(item.id, `arrive${i}`, { status: 'active' })
            startDepositTracking(item.id, { l1: client, l2 }, {
              onDone: (st) => notify(st === 'complete' ? 'Deposit included on the destination chain.' : 'The deposit was included but reverted.', st === 'complete' ? 'success' : 'error'),
            })
          }
        }
        finalizeFromSteps(item.id)
      }

      const last = route.legs[route.legs.length - 1]
      if (last.kind === 'cctp') {
        updateStep(item.id, `leg${route.legs.length - 1}`, {
          status: 'active',
          note: 'Burn done. Circle is attesting, the mint is a second signature.',
        })
        startTracking(item.id, {
          onDone: (s) => {
            if (s === 'complete') notify('Attestation ready, finish the mint on the destination.', 'success')
          },
        })
      }
      finalizeFromSteps(item.id)
      sourceBalance.refetch()
      notify('Transfer submitted. Each step is a signature you approve.', 'success')
    } catch (e) {
      const d = decodeTxError(e, chainId)
      const id = createdId ?? activeId
      if (d.kind === 'rejected') {
        if (id) cancelActivity(id)
        notify('Signature cancelled, the transfer was stopped.', 'info')
      } else {
        notify(`${d.title}: ${d.detail}`, 'error')
        if (id) finalizeFromSteps(id)
      }
    } finally {
      setBusy(null)
    }
  }

  /** Canonical withdrawal for a parent-settled Orbit chain: the bridge button starts it here. */
  async function runWithdraw() {
    if (!isCanonicalWithdraw || amountIn <= 0n || !address) return
    setBusy('start')
    const human = formatUnits(amountIn, 18)
    try {
      // Sign first; only a real transaction becomes activity. A dismissed prompt must not leave
      // a phantom "in flight" bridge sitting in the ledger for days.
      const hash = await initiateWithdrawEth(fromId, amountIn)
      const item = addActivity({
        kind: 'bridge',
        provider: 'orbit',
        fromChainId: fromId,
        toChainId: toId,
        owner: address,
        tokenIn: { symbol: source?.symbol ?? 'ETH', decimals: 18 },
        amountIn: human,
        amountOut: human,
        status: 'pending',
        steps: [
          { key: 'withdraw', label: `Withdraw on ${fromShort}`, status: 'done', chainId: fromId, hash },
          { key: 'confirm', label: `Wait for ${toShort} confirmation`, status: 'active', chainId: toId },
          { key: 'claim', label: `Claim on ${toShort}`, status: 'pending', chainId: toId },
        ],
        meta: { routeType: 'orbit-withdraw', routeLabel: 'Canonical withdrawal', txCount: 2, etaMs: 2700000 },
      })
      rememberWithdrawal({ txHash: hash, fromId, toId, amount: human, createdAt: Date.now(), activityId: item.id })
      notify(`Withdrawal started. Claim it from Activity once ${toShort} confirms.`, 'success')
      setAmount('')
    } catch (e) {
      const d = decodeTxError(e, fromId)
      notify(`${d.title}: ${d.detail}`, 'error')
    } finally {
      setBusy(null)
    }
  }

  /** Fast split: bounded Across deposits, batched into one signature per transaction. */
  async function runSplit() {
    if (!address || !from || !to || !source || !dest || !route || !splitPlan?.ok || !splitQuote.data) return
    const leg = route.legs[0]
    if (route.legs.length !== 1 || leg.kind !== 'across') return
    if (!/^0x[0-9a-fA-F]{40}$/.test(effectiveRecipient)) return notify('Recipient is not a valid EVM address.', 'error')
    if (amountIn <= 0n) return notify('Enter an amount.', 'error')
    if (insufficient) return notify(`Not enough ${source.symbol} on ${from.short}.`, 'error')
    const spokePool = ACROSS_SPOKE_POOLS[leg.from]
    if (!spokePool) return notify('Across has no verified SpokePool on this chain.', 'error')

    setSplitError(null)
    setBusy('split')
    const parts = splitPlan.parts
    const allChunks = splitPlan.chunks
    const doneBefore = splitDone
    let doneCount = doneBefore
    let batchesSent = 0
    setSplitProgress({ done: doneBefore, total: parts })

    try {
      await ensureChain(fromId)
      const client = getPublicClient(wagmiConfig, { chainId: fromId as never })
      if (!client) throw new Error('No RPC for the source chain.')
      const dstClient = getPublicClient(wagmiConfig, { chainId: toId as never })
      const wallet = await getWalletClient(wagmiConfig, { chainId: fromId as never })
      const sender = walletSender(wallet)
      const inTok = symbolOn(leg.from, leg.inToken)
      const sym = leg.isNative ? nativeSymbolOf(leg.from) : inTok.symbol

      const remaining = allChunks.slice(doneBefore)
      const block = await client.getBlock()
      const perBatch = maxDepositsPerBatch(block.gasLimit)
      const counts = batchCounts(remaining.length, perBatch)
      const totalBatches = counts.length

      // One quote per distinct chunk size; every deposit in the batch shares quote terms.
      const unique = [...new Set(remaining.map((c) => c.toString()))].map((x) => BigInt(x))
      const fetched = await Promise.all(
        unique.map((chunk) =>
          fetchAcrossFee({
            fromId: leg.from,
            toId: leg.to,
            inputToken: leg.inToken,
            outputToken: leg.outToken,
            amount: chunk,
            decimals: inTok.decimals,
            symbol: sym,
          }),
        ),
      )
      const byAmount = new Map(fetched.map((q, i) => [unique[i].toString(), q]))

      // ERC-20 input needs one approval for the remaining total; native ETH needs none (the
      // SpokePool wraps each msg.value inside Multicall3.aggregate3Value).
      if (!leg.isNative) {
        const totalRemaining = remaining.reduce((a, c) => a + c, 0n)
        const allowance = await erc20Allowance(client, leg.inToken, address as Address, spokePool)
        if (allowance < totalRemaining) {
          setSplitProgress({ done: doneBefore, total: parts, batch: 0, batches: totalBatches })
          const approveData = encodeFunctionData({
            abi: erc20Abi,
            functionName: 'approve',
            args: [spokePool, totalRemaining],
          })
          const approveTx = await prepareTx(client, from, {
            to: leg.inToken,
            data: approveData,
            value: 0n,
            account: address as Address,
          })
          const approveHash = await sender.sendTransaction(approveTx)
          const approveRc = await client.waitForTransactionReceipt({ hash: approveHash })
          if (approveRc.status !== 'success') throw new Error('Token approval reverted on the source chain.')
        }
      }

      let chunkOffset = 0
      for (let b = 0; b < counts.length; b++) {
        const batchChunks = remaining.slice(chunkOffset, chunkOffset + counts[b])
        chunkOffset += counts[b]
        setSplitProgress({ done: doneCount, total: parts, batch: b + 1, batches: totalBatches })

        const deposits = batchChunks.map((chunk) => {
          const q = byAmount.get(chunk.toString())!
          const built = buildAcrossDepositCalldata({
            spokePool,
            depositor: address as Address,
            recipient: effectiveRecipient as Address,
            inputToken: leg.inToken,
            outputToken: leg.outToken,
            inputAmount: chunk,
            outputAmount: q.outputAmount,
            destinationChainId: leg.to,
            exclusiveRelayer: q.exclusiveRelayer,
            quoteTimestamp: q.quoteTimestamp,
            fillDeadline: q.fillDeadline,
            exclusivityDeadline: q.exclusivityDeadline,
            isNative: leg.isNative,
          })
          return { data: built.data, amount: chunk }
        })
        const batchTx = buildAcrossBatchTx({ isNative: leg.isNative, spokePool, deposits })
        const batchOutput = batchChunks.reduce((a, c) => a + byAmount.get(c.toString())!.outputAmount, 0n)
        const batchAmount = batchChunks.reduce((a, c) => a + c, 0n)

        // Baseline is read immediately before the batch, because the destination balance is what
        // proves delivery for a transaction carrying many deposits.
        let baseline: bigint | null = null
        if (dstClient) {
          if (isNativeToken(dest)) {
            baseline = await dstClient.getBalance({ address: effectiveRecipient as Address }).catch(() => null)
          } else {
            baseline = await dstClient
              .readContract({
                address: dest.address,
                abi: erc20Abi,
                functionName: 'balanceOf',
                args: [effectiveRecipient as Address],
              })
              .then((v) => v as bigint)
              .catch(() => null)
          }
        }
        if (baseline == null) throw new Error('Could not read the destination balance before sending.')

        const tx = await prepareTx(client, from, {
          to: batchTx.to,
          data: batchTx.data,
          value: batchTx.value,
          account: address as Address,
        })
        const hash = await sender.sendTransaction(tx)
        // The popup closes as soon as the wallet returns a hash; receipt waiting, tracking and the
        // tick animation continue in the background on the right rail.
        if (b === 0) setSplitOpen(false)

        const metaBase = {
          routeType: 'direct',
          routeLabel: `Across v3 split ${b + 1}/${totalBatches}`,
          txCount: batchChunks.length,
          recipient: effectiveRecipient,
          etaMs: 60000,
          acrossBatch: true,
          animating: true,
          baseline: baseline.toString(),
          expectedOut: batchOutput.toString(),
          batchDeposits: batchChunks.length,
          splitIndex: doneCount + batchChunks.length,
          splitTotal: parts,
          tickState: '0'.repeat(batchChunks.length),
          filledCount: 0,
          failedCount: 0,
        } as Record<string, string | number | boolean | null>

        const item = addActivity({
          kind: 'bridge',
          provider: 'across',
          fromChainId: leg.from,
          toChainId: leg.to,
          owner: address,
          tokenIn: { symbol: source.symbol, address: source.address, decimals: source.decimals },
          tokenOut: { symbol: dest.symbol, address: dest.address, decimals: dest.decimals },
          amountIn: fmt(batchAmount, inTok.decimals, 6),
          amountOut: fmt(batchOutput, dest.decimals, 6),
          status: 'pending',
          meta: metaBase,
          steps: [
            {
              key: 'leg0',
              label: `Across split ${b + 1}/${totalBatches}: ${fromShort} → ${toShort} · ${batchChunks.length} deposits`,
              status: 'active',
              chainId: leg.from,
              hash,
            },
            {
              key: 'arrive0',
              label: `Relayer fills ${b + 1}/${totalBatches} on ${toShort}`,
              status: 'active',
              chainId: leg.to,
              note: `Waiting for the Across relayer to fill ${batchChunks.length} deposits.`,
            },
          ],
        })

        const rc = await client.waitForTransactionReceipt({ hash })
        if (rc.status !== 'success') {
          updateStep(item.id, 'leg0', { status: 'failed', hash, note: 'Reverted on the source chain.' })
          updateStep(item.id, 'arrive0', { status: 'skipped', note: 'Nothing was sent.' })
          finalizeFromSteps(item.id)
          throw new Error('The batched Across transaction reverted on the source chain.')
        }
        batchesSent++
        doneCount += batchChunks.length
        const depositIds = depositIdsFromLogs(rc.logs, spokePool)
        const fresh = getActivity(item.id)
        if (fresh) {
          updateActivity(item.id, {
            meta: {
              ...fresh.meta,
              ...(depositIds.length === batchChunks.length ? { depositIds: JSON.stringify(depositIds) } : {}),
            },
            steps: fresh.steps.map((st) => (st.key === 'leg0' ? { ...st, status: 'done' as const, hash } : st)),
          })
        }
        setSplitDone(doneCount)
        startAcrossBatchTracking(item.id, {
          onDone: (st) =>
            notify(
              st === 'complete'
                ? `Split batch ${b + 1}/${totalBatches} filled on ${toShort}.`
                : `Split batch ${b + 1}/${totalBatches} expired before fill.`,
              st === 'complete' ? 'success' : 'error',
            ),
        })
        setSplitProgress({ done: doneCount, total: parts, batch: b + 1, batches: totalBatches })
      }

      sourceBalance.refetch()
      notify(
        `${remaining.length} Across deposits sent in ${totalBatches} transaction${totalBatches === 1 ? '' : 's'}. Each deposit fills independently.`,
        'success',
      )
      setAmount('')
      setSplitDone(0)
      setSplitError(null)
      setSplitOpen(false)
    } catch (e) {
      const d = decodeTxError(e, chainId)
      const msg =
        doneCount > doneBefore
          ? `Stopped after ${batchesSent} transaction${batchesSent === 1 ? '' : 's'} (${doneCount - doneBefore} deposits): ${d.title}. ${d.detail}`
          : `${d.title}: ${d.detail}`
      setSplitError(msg)
      notify(msg, 'error')
      sourceBalance.refetch()
    } finally {
      setBusy(null)
      setSplitProgress(null)
    }
  }

  /** Cancel from an impractical split lands on the route that can actually move the amount. */
  function switchToAlternative() {
    if (alternativeIdx < 0) return false
    const picked = routes[alternativeIdx]
    if (!picked) return false
    setManualProvider(routeProvider(picked))
    setRouteIdx(alternativeIdx)
    setSplitOpen(false)
    return true
  }

  function closeSplit() {
    // Closing or cancelling never changes the route the user chose.
    setSplitOpen(false)
  }

  const hasRoute = Boolean(route) && Boolean(dest)
  /** Robinhood-like Orbit chains settle on their parent: value leaves by withdrawal, not a bridge. */
  const isCanonicalWithdraw = orbitBridgeFor(fromId)?.parentChainId === toId && Boolean(orbitBridgeFor(fromId)?.outbox)
  /**
   * Parent -> Orbit deposit needs an EthInbox. Chains that deploy an ERC20Inbox price the retryable
   * ticket in their own gas token, so a plain ETH deposit simply does not exist there.
   */
  const depositNeedsGasToken = (() => {
    const cfg = orbitBridgeFor(toId)
    return Boolean(cfg) && cfg!.parentChainId === fromId && !ORBIT_ETH_NATIVE.has(toId)
  })()
  const nonEvmOutAmt = nonEvmCctpEligible && nonEvmCctpQuote.data
    ? (fast ? nonEvmCctpQuote.data.fastOut : nonEvmCctpQuote.data.standardOut)
    : null

  const validNonEvmRecipient =
    !toExtra?.endpoint || effectiveRecipient === ''
      ? null
      : toExtra.endpoint.recipientPattern.test(effectiveRecipient)

  return (
    <div className="flex min-h-0 flex-col gap-4 lg:h-[calc(100dvh-7rem)] lg:flex-none">
      {/* console pages keep the nav as the visible title; the outline still needs a heading */}
      <h1 className="sr-only">Bridge</h1>
      <div className="grid w-full min-h-0 flex-1 gap-7 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] lg:items-stretch">
        <Card className="flex h-full min-h-0 min-w-0 flex-col p-5">
          <div className="relative flex flex-1 flex-col gap-3">
            <div
              onMouseDown={(e) => {
                if ((e.target as HTMLElement).closest('button')) return
                e.preventDefault()
                amountRef.current?.focus()
              }}
              className="flex min-h-[140px] flex-1 flex-col justify-center rounded-[16px] border border-line-strong bg-ink-850 p-5"
            >
              <div className="mb-2 flex items-center">
                <span className="col-head">You send</span>
              </div>
              <div className="flex items-center gap-3" onFocus={openChips} onBlur={scheduleChipsClose}>
                <input
                  ref={amountRef}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))}
                  placeholder="0.0"
                  inputMode="decimal"
                  onFocus={() => setAmountFocused(true)}
                  onBlur={() => setAmountFocused(false)}
                  className="input figure-num text-[50px] leading-[58px] tracking-[-0.02em]"
                />
                <div className="relative flex shrink-0 flex-col items-center gap-1.5">
                  <button
                    onClick={() => setPick('source')}
                    className="flex h-16 shrink-0 items-center gap-2.5 rounded-full border border-line-strong bg-ink-700 pl-2 pr-4 transition-colors hover:border-accent/50 hover:bg-ink-600"
                  >
                    {source ? (
                      <TokenIcon
                        symbol={source.symbol}
                        size={38}
                        chainId={fromId > 0 ? fromId : undefined}
                        address={fromId > 0 ? source.address : undefined}
                        verified={source.verified}
                      />
                    ) : null}
                    <span className="display text-[16px] text-t1">{source?.symbol ?? 'select'}</span>
                    <ChevronDown size={15} className="text-t2" />
                  </button>
                  <span className="mono text-[11px] leading-none text-t2">
                    {!sourceWalletConnected
                      ? '-'
                      : (fromExtra ? nonEvmPortfolioQ.isLoading : sourceBalance.isLoading)
                        ? '…'
                        : balance == null
                          ? 'n/a'
                          : fmt(balance, source?.decimals ?? 18, 4)}
                  </span>
                  <div
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={openChips}
                    style={{ display: chipsOpen ? 'flex' : 'none' }}
                    className="absolute right-0 top-full z-30 mt-3 items-center gap-1.5 rounded-lg border border-line bg-ink-850 px-2 py-1.5 shadow-lg"
                  >
                    {[25, 50, 75].map((pct) => (
                      <button
                        key={pct}
                        onClick={() => {
                          if (balance == null || !source) return
                          const raw = (balance * BigInt(pct)) / 100n
                          const keep = source.address.toLowerCase() === NATIVE ? balance / 50n : 0n
                          setAmount(formatUnits(raw > keep ? raw - keep : 0n, source.decimals))
                        }}
                        className="mono rounded border border-line px-1.5 py-[2px] text-[10px] leading-none text-t3 transition-colors hover:border-line-strong hover:text-t1"
                      >
                        {pct}%
                      </button>
                    ))}
                    <button
                      onClick={() => {
                        if (balance == null || !source) return
                        if (source.address.toLowerCase() === NATIVE) {
                          const keep = balance / 50n
                          setAmount(formatUnits(balance > keep ? balance - keep : 0n, source.decimals))
                        } else {
                          setAmount(formatUnits(balance, source.decimals))
                        }
                      }}
                      className="mono rounded border border-line px-1.5 py-[2px] text-[10px] leading-none text-t2 transition-colors hover:border-accent/50 hover:text-accent"
                    >
                      MAX
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <button
              onClick={() => {
                const srcToken = source
                const dstToken = dest
                setFromId(toId)
                setToId(fromId)
                if (dstToken) setSourceId(keyOf(toId, dstToken.address))
                if (srcToken) setDestId(keyOf(fromId, srcToken.address))
              }}
              className="absolute left-1/2 top-1/2 z-10 grid h-12 w-12 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-line-strong bg-ink-800 text-t1 transition-all duration-150 hover:scale-110 hover:border-accent/60 hover:text-accent"
              title="Swap direction"
            >
              <ArrowDownUp size={14} />
            </button>

            <div className="flex flex-1 flex-col justify-center rounded-[16px] border border-line-strong bg-ink-850 p-5">
              <div className="mb-2 flex items-center">
                <span className="col-head">You receive</span>
              </div>
              <div className="flex items-center gap-3">
                <div className="input figure-num flex-1 truncate text-[50px] leading-[58px] tracking-[-0.02em] text-t1">
                  {isNonEvmBridge ? (
                    nonEvmOutAmt != null ? (
                      nonEvmOutAmt.toFixed(6)
                    ) : (
                      <span className="text-t3">0.0</span>
                    )
                  ) : dest && displayOut != null ? (
                    fmt(displayOut, dest.decimals, 6)
                  ) : isCanonicalWithdraw && amountIn > 0n ? (
                    // the withdrawal returns the same asset 1:1 (gas is paid on the source chain)
                    fmt(amountIn, 18, 6)
                  ) : overFastCap ? (
                    <span className="text-t3">—</span>
                  ) : (
                    <span className="text-t3">0.0</span>
                  )}
                </div>
                <div className="flex shrink-0 flex-col items-center gap-1.5">
                  <button
                    onClick={() => setPick('dest')}
                    className="flex h-16 shrink-0 items-center gap-2.5 rounded-full border border-line-strong bg-ink-700 pl-2 pr-4 transition-colors hover:border-accent/50 hover:bg-ink-600"
                  >
                    {dest ? (
                      <TokenIcon
                        symbol={dest.symbol}
                        size={38}
                        chainId={toId > 0 ? toId : undefined}
                        address={toId > 0 ? dest.address : undefined}
                        verified={dest.verified}
                      />
                    ) : null}
                    <span className="display text-[16px] text-t1">{dest?.symbol ?? 'pick'}</span>
                    <ChevronDown size={15} className="text-t2" />
                  </button>
                  <div className="mt-1 flex h-6 items-center justify-center">
                    {!isNonEvmBridge && isCanonicalWithdraw && amountIn > 0n && (
                      <span className="drop-in flex items-center gap-1 text-[15px] font-semibold text-pos">
                        <Plus size={13} strokeWidth={2.5} />
                        {fmt(amountIn, 18, 4)}
                      </span>
                    )}
                    {!isNonEvmBridge && amountIn > 0n && estimate.data && dest && (
                      <span className="drop-in flex items-center gap-1 text-[15px] font-semibold text-pos">
                        <Plus size={13} strokeWidth={2.5} />
                        {fmt(estimate.data.amountOut, dest.decimals, 4)}
                      </span>
                    )}
                    {isNonEvmBridge && amountIn > 0n && nonEvmOutAmt != null && dest && (
                      <span className="drop-in flex items-center gap-1 text-[15px] font-semibold text-pos">
                        <Plus size={13} strokeWidth={2.5} />
                        {nonEvmOutAmt.toFixed(4)}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {isNonEvmBridge ? (
            nonEvmBlockerReason ? (
              <div className="mt-3 rounded-lg border border-neg/25 bg-neg/8 px-3 py-2.5">
                <div className="text-[12px] font-medium text-neg">
                  No route from {fromShort} to {toShort} for {source?.symbol ?? 'this asset'}.
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-t2">{nonEvmBlockerReason}</p>
              </div>
            ) : (
              <div className="mt-3 rounded-xl border border-line-strong bg-ink-850 p-3">
                <RoutePath
                  fromId={fromId}
                  toId={toId}
                  source={source}
                  dest={dest}
                  overrideLabel="CCTP v2"
                />
              </div>
            )
          ) : depositNeedsGasToken ? (
            <div
              key={`${fromId}-${toId}`}
              className="notice-in mt-3 rounded-xl border border-line-strong bg-ink-850 px-5 py-5 text-center"
            >
              <p className="text-[13px] font-semibold text-t1">ETH cannot be deposited into {toShort}</p>
              <p className="mx-auto mt-2 max-w-[380px] text-[11.5px] leading-relaxed text-t2">
                {to?.short ?? toShort} is an Orbit chain whose gas token is{' '}
                {to?.viem.nativeCurrency.symbol ?? 'its own token'}, not ETH. Its inbox prices retryable tickets in that
                token, so a plain ETH deposit does not exist there. The reverse direction does work:
                {' '}
                {toShort} to {fromShort} is a canonical withdrawal and the value can be claimed here once the rollup
                confirms.
              </p>
            </div>
          ) : !route && isCanonicalWithdraw ? (
            <div className="mt-3 rounded-xl border border-line-strong bg-ink-850 p-4">
              <RoutePath
                fromId={fromId}
                toId={toId}
                source={source}
                dest={dest}
                overrideLabel="Canonical withdrawal"
              />
              <p className="mt-3 border-t border-line pt-3 text-[11.5px] leading-relaxed text-t2">
                {fromShort} is an Orbit chain that settles on {toShort}, so this is a withdrawal rather than a
                fast bridge: the rollup confirms your message on {toShort} (≈ tens of minutes on this testnet)
                and the value is then claimable from Activity. Nothing is lost while it waits.
              </p>
            </div>
          ) : !route ? (
            <div className="mt-3 rounded-lg border border-neg/25 bg-neg/8 px-3 py-2.5">
              <div className="text-[12px] font-medium text-neg">
                No route from {fromShort} to {toShort} for {source?.symbol ?? 'this asset'}.
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-t2">
                {source
                  ? (sourceNotes[source.address.toLowerCase()] ??
                    (orbitBridgeFor(toId) && !ORBIT_ETH_NATIVE.has(toId) && to
                      ? `${to.short} is an Arbitrum Orbit chain whose gas token is ${to.viem.nativeCurrency.symbol}, not ETH, so its inbox prices retryable tickets in that token and a plain ETH deposit does not exist there.`
                      : 'No verified provider covers this pair in this direction.'))
                  : 'Pick an asset to see whether it can move.'}
              </p>
              {reachableSources.length > 0 && (
                <p className="mt-1 text-[11px] leading-relaxed text-t3">
                  Assets that can leave {fromShort} for {toShort}:{' '}
                  {reachableSources.map((t) => t.symbol).join(', ')}.
                </p>
              )}
              {reachableSources.length === 0 && !isCanonicalWithdraw && (
                <p className="mt-1 text-[11px] leading-relaxed text-t3">
                  Nothing can leave {fromShort} for {toShort}. The reverse direction may still work.
                </p>
              )}
            </div>
          ) : (
            <div className="mt-3 rounded-xl border border-line-strong bg-ink-850 p-3">
              <RoutePath
                fromId={fromId}
                toId={toId}
                source={source}
                dest={dest}
                legs={route.legs}
                choices={routes.map((r, idx) => {
                  const leg = r.legs.find((l) => l.kind === 'across')
                  const cap = leg?.kind === 'across' ? routeCaps?.[idx] ?? null : null
                  const base = routeHint(r.legs)
                  if (!cap || leg?.kind !== 'across') return { label: routeShortName(r.legs, idx), hint: base }
                  const dec = leg.isNative ? 18 : symbolOn(leg.from, leg.inToken).decimals
                  const over = amountIn > cap.maxDeposit
                  return {
                    label: routeShortName(r.legs, idx),
                    hint: `${base} · max ${fmt(cap.maxDeposit, dec, 6)}${over ? ' · over limit' : ''}`,
                  }
                })}
                choiceIndex={routes[routeIdx] ? routeIdx : 0}
                onChoose={(i) => {
                  setRouteIdx(i)
                  const picked = routes[i]
                  if (picked) {
                    setManualProvider(routeProvider(picked))
                  }
                }}
              />
            </div>
          )}

          <div className="mt-2 flex items-start justify-between gap-3">
            <div className="space-y-1">
              {insufficient && <div className="text-[11px] text-neg">Amount exceeds your balance on {fromShort}.</div>}
              {!isNonEvmBridge && srcGas.data && !srcGas.data.ok && (
                <div className="text-[11px] text-warn">
                  No {srcGas.data.symbol} for gas on {fromShort}, get some from the Faucets page.
                </div>
              )}
            </div>
          </div>

          {!isCanonicalWithdraw && !depositNeedsGasToken && (
          <div className="mt-3 flex items-center justify-between rounded-lg border border-line bg-ink-850 px-3 py-2">
            <div>
              <div className="text-[12px] font-medium text-t1">Slippage tolerance</div>
              <div className="text-[10px] text-t3">Applied to every swap leg before it is signed.</div>
            </div>
            <div className="flex gap-1">
              {[50, 100, 200].map((bps) => (
                <button
                  key={bps}
                  onClick={() => setSlippageBps(bps)}
                  className={`rounded-md border px-2 py-1 text-[11px] transition ${
                    slippageBps === bps
                      ? 'border-accent/50 bg-accent/10 text-t1'
                      : 'border-line text-t2 hover:border-line-strong'
                  }`}
                >
                  {(bps / 100).toFixed(bps === 50 ? 1 : 0)}%
                </button>
              ))}
            </div>
          </div>
          )}

          {isCanonicalWithdraw || depositNeedsGasToken || hasCcipLeg ? null : hasAcrossLeg && !hasCctpLeg ? (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <div className="panel border-accent/40 bg-accent/8 p-3 text-left">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-t1">Across Relayer</span>
                  <Badge tone="mint">~10–30s</Badge>
                </div>
                <div className="mt-0.5 text-[10px] leading-relaxed text-t3">Open-intent fill · destination delivery</div>
              </div>
              <div className="panel p-3 text-left">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-t1">Execution</span>
                  <Badge tone="default">Single tx</Badge>
                </div>
                <div className="mt-0.5 text-[10px] leading-relaxed text-t3">Auto-relayed · no second claim needed</div>
              </div>
            </div>
          ) : (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button onClick={() => setFast(true)} className={`panel p-3 text-left transition ${fast ? 'border-accent/50 bg-accent/8' : 'hover:bg-ink-700'}`}>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-t1">Fast</span>
                  <Badge tone={fast ? 'mint' : 'default'}>{fees.data ? `${(fees.data.fastBps / 100).toFixed(2)}%` : '-'}</Badge>
                </div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-t3">Fee at mint · attested after soft finality</div>
              </button>
              <button onClick={() => setFast(false)} className={`panel p-3 text-left transition ${!fast ? 'border-accent/50 bg-accent/8' : 'hover:bg-ink-700'}`}>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-t1">Standard</span>
                  <Badge tone={!fast ? 'mint' : 'default'}>{fees.data ? `${(fees.data.standardBps / 100).toFixed(2)}%` : '-'}</Badge>
                </div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-t3">No protocol fee · waits for hard finality</div>
              </button>
            </div>
          )}

          <div className="mt-3">
            {!editRecipient ? (
              <button
                onClick={() => setEditRecipient(true)}
                className="group flex w-full items-center justify-between rounded-lg border border-line px-3 py-2.5 text-left transition-colors hover:border-line-strong"
              >
                <span className="text-[12px] text-t2">
                  {connectedToNonEvmAddr
                    ? `Recipient (${toShort}): ${connectedToNonEvmAddr.slice(0, 6)}…${connectedToNonEvmAddr.slice(-4)}`
                    : 'Sending to a different address?'}
                </span>
                <ChevronDown size={13} className="text-t3 transition-colors group-hover:text-accent" />
              </button>
            ) : (
              <div className="field p-3">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="flex items-center gap-2">
                    <span className="col-head">Recipient on {toShort}</span>
                    {validNonEvmRecipient === true && <Badge tone="mint">Valid format</Badge>}
                    {validNonEvmRecipient === false && <Badge tone="red">Invalid format</Badge>}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => setRecipient(defaultRecipient)}
                      className="mono rounded-md border border-line px-1.5 py-0.5 text-[10px] text-t3 transition-colors hover:border-line-strong hover:text-t1"
                    >
                      my wallet
                    </button>
                    <button
                      onClick={() => {
                        setEditRecipient(false)
                        setRecipient('')
                      }}
                      aria-label="Close"
                      className="grid size-6 place-items-center rounded-md border border-line text-t2 transition-colors hover:text-t1"
                    >
                      <X size={12} />
                    </button>
                  </div>
                </div>
                <input
                  value={recipient}
                  onChange={(e) => setRecipient(e.target.value.trim())}
                  placeholder={toExtra?.endpoint?.recipientHint ?? 'Paste a recipient address'}
                  autoFocus
                  className="input mono text-[13px] text-t1"
                />
              </div>
            )}
          </div>

          <div className="mt-3">
            {isNonEvmBridge ? (
              !sourceWalletConnected ? (
                <ConnectButton full />
              ) : (
                <Button
                  full
                  variant="secondary"
                  className="h-[64px] w-full text-[15px]"
                  disabled
                >
                  {nonEvmCctpEligible
                    ? `Live Iris CCTP v2 quote ready · signing coming soon`
                    : 'No route for this pair'}
                </Button>
              )
            ) : !isConnected ? (
              <ConnectButton full />
            ) : (
              <Button
                full
                variant="primary"
                className="h-[64px] w-full text-[17px]"
                disabled={
                  depositNeedsGasToken
                    ? true
                    : isCanonicalWithdraw
                      ? !address || amountIn <= 0n || insufficient
                      : !hasRoute || amountIn <= 0n || insufficient ||
                        (overFastCap ? !splitReady : Boolean(estimate.data?.failed))
                }
                loading={busy === 'start' || busy === 'split'}
                onClick={
                  isCanonicalWithdraw
                    ? () => void runWithdraw()
                    : overFastCap
                      ? () => setSplitOpen(true)
                      : run
                }
              >
                {depositNeedsGasToken ? (
                  `Deposit needs ${to?.viem.nativeCurrency.symbol ?? 'its gas token'}`
                ) : route ? (
                  overFastCap ? (
                    <span className="flex items-center gap-1.5">
                      {splitReady
                        ? splitDone > 0 && splitPlan
                          ? `Continue split · ${Math.max(0, splitPlan.parts - splitDone)} left`
                          : `Split into ${splitPlan?.parts} bridges`
                        : canSplit
                          ? 'Checking split…'
                          : 'Amount above fast limit'}
                    </span>
                  ) : (
                    <span className="flex items-center gap-1.5">
                      {`Bridge ${source?.symbol ?? ''}`}
                      {source && dest && source.symbol !== dest.symbol && (
                        <span className="text-[13px] font-medium opacity-70">+ swap</span>
                      )}
                    </span>
                  )
                ) : isCanonicalWithdraw ? (
                  <span className="flex items-center gap-1.5">{`Bridge ${source?.symbol ?? ''}`}</span>
                ) : (
                  'No route for this pair'
                )}
              </Button>
            )}
          </div>
        </Card>

        <div className="flex h-full min-h-0 min-w-0 flex-col gap-3 overflow-y-auto pr-1">
          <Card className="p-4">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-t1">Route</h3>
              {isNonEvmBridge ? (
                nonEvmCctpEligible && <Badge tone="mint">CCTP v2</Badge>
              ) : depositNeedsGasToken ? (
                <Badge tone="amber">needs {to?.viem.nativeCurrency.symbol ?? 'gas'}</Badge>
              ) : (
                route && <Badge tone={route.type === 'direct' ? 'mint' : 'blue'}>{route.type === 'direct' ? 'Direct' : 'Composite'}</Badge>
              )}
            </div>
            {depositNeedsGasToken ? (
              <div className="space-y-2">
                <p className="text-[12px] leading-5 text-t2">
                  A deposit into {toShort} has to be paid in {to?.viem.nativeCurrency.symbol ?? 'its gas token'}.
                  This chain's inbox does not accept an ETH retryable ticket.
                </p>
                <p className="text-[11.5px] leading-5 text-t3">
                  The other direction works. Pick {toShort} to {fromShort} and it runs as a canonical withdrawal,
                  claimable here once the rollup confirms.
                </p>
              </div>
            ) : isNonEvmBridge ? (
              nonEvmCctpEligible ? (
                <>
                  <p className="mb-2.5 truncate rounded-lg bg-ink-850 px-2.5 py-2 text-[11px] leading-5 text-t2">
                    {`${fromShort} (Domain ${srcDomain}) → ${toShort} (Domain ${dstDomain}) via Circle CCTP v2`}
                  </p>
                  <Row label="Source asset" value={source?.symbol ?? 'USDC'} />
                  <Row label="Destination asset" value={dest?.symbol ?? 'USDC'} />
                  <Row label="Fast / Std fee" value={fees.data ? `${(fees.data.fastBps / 100).toFixed(2)}% / ${(fees.data.standardBps / 100).toFixed(2)}%` : '—'} />
                  <Row label="You receive" value={nonEvmOutAmt != null ? `${nonEvmOutAmt.toFixed(6)} USDC` : '—'} />
                  <Row label="ETA" value={fast ? '~15s–2 min attest + mint' : '~13–19 min (hard finality)'} />
                </>
              ) : (
                <p className="text-[12px] leading-5 text-t3">
                  {nonEvmBlockerReason ?? `No verified route from ${fromShort} to ${toShort}.`}
                </p>
              )
            ) : route ? (
              <>
                <p
                  title={route.detail}
                  className="mb-2.5 truncate rounded-lg bg-ink-850 px-2.5 py-2 text-[11px] leading-5 text-t2"
                >
                  {route.detail}
                </p>
                {hasCcipLeg && (
                  <p className="mb-2.5 text-[11px] leading-5 text-t3">
                    Need CCIP-BnM? Claim it from the{' '}
                    <a href="https://faucets.chain.link" target="_blank" rel="noreferrer" className="text-accent underline">
                      Chainlink faucet
                    </a>{' '}
                    and pick the chain you are sending from.
                  </p>
                )}
                <Row label="Source asset" value={source?.symbol ?? '-'} />
                <Row label="Destination asset" value={dest?.symbol ?? '-'} />
                <Row label="Wallet signatures" value={String(route.txCount)} />
                <Row label="You receive" value={displayOut != null && dest ? `${fmt(displayOut, dest.decimals, 6)} ${dest.symbol}` : isCanonicalWithdraw && amountIn > 0n ? `${fmt(amountIn, 18, 6)} ${dest?.symbol ?? 'ETH'}` : '—'} />
                {hasCcipLeg && estimate.data && 'ccipFee' in estimate.data && estimate.data.ccipFee != null && (
                  <Row label="CCIP fee" value={`${fmt(estimate.data.ccipFee as bigint, 18, 6)} ${nativeSymbolOf(fromId)}`} />
                )}
                <Row
                  label="ETA"
                  value={
                    route.legs.some((l) => l.kind === 'wormhole')
                      ? '≈5–20 min (VAA + claim)'
                      : route.legs.some((l) => l.kind === 'stargate')
                      ? '≈1–2 min (LayerZero delivery)'
                      : route.legs.some((l) => l.kind === 'arbitrum')
                      ? '≈1–10 min (retryable ticket)'
                      : route.legs.some((l) => l.kind === 'across')
                        ? overFastCap && splitPlan?.ok
                          ? splitImpractical
                            ? 'fills depend on relayer liquidity'
                            : '≈10–30s (batched fills)'
                          : '≈10–30s (Across relayer)'
                        : route.legs.some((l) => l.kind === 'portal')
                          ? '≈3–15 min per deposit'
                          : route.legs.some((l) => l.kind === 'cctp')
                            ? fast
                              ? '~15s–2 min attest + dest tx'
                              : '~13–19 min (hard finality)'
                            : route.legs.some((l) => l.kind === 'ccip')
                              ? '≈1–5 min (CCIP execution)'
                            : route.legs.some((l) => l.kind === 'lifi')
                              ? '≈30s–5 min (LI.FI)'
                              : route.legs.some((l) => l.kind === 'relay')
                                ? '≈5–15s (Relay intent)'
                                : route.legs.some((l) => l.kind === 'wormhole')
                                  ? '≈15 min (Wormhole finality)'
                                  : 'a few seconds per swap'
                  }
                />
                {selectedCap && selectedAcrossLeg?.kind === 'across' && (
                  <Row
                    label="Max per fast bridge"
                    value={`${fmt(selectedCap.maxDeposit, selectedCapDecimals, 6)} ${selectedCapSymbol}`}
                  />
                )}
                {estimate.data?.failed && !canSplit && <p className="mt-2 text-[11px] text-neg">{estimate.data.failed}</p>}
                {estimate.isError && (
                  <p className="mt-2 text-[11px] text-neg">
                    {estimate.error instanceof Error
                      ? estimate.error.message
                      : 'The route could not be quoted. Try a smaller amount.'}
                  </p>
                )}
              </>
            ) : isCanonicalWithdraw ? (
              <div className="space-y-2">
                <p className="text-[12px] leading-5 text-t2">
                  {fromShort} settles on {toShort}, so the Bridge button starts a withdrawal instead of a deposit.
                  There is no separate bridge to configure.
                </p>
                <ol className="space-y-1 text-[11.5px] leading-5 text-t3">
                  <li>1 · Withdraw on {fromShort}, you sign</li>
                  <li>2 · The rollup confirms the message on {toShort}</li>
                  <li>3 · Claim on {toShort}, you sign again</li>
                </ol>
                <p className="mono text-[11px] text-t3">≈ tens of minutes on this testnet</p>
              </div>
            ) : depositNeedsGasToken ? (
              <div className="space-y-2">
                <p className="text-[12px] leading-5 text-t2">
                  A deposit into {toShort} has to be paid in {to?.viem.nativeCurrency.symbol ?? 'its gas token'} —
                  that chain's inbox does not accept an ETH retryable ticket.
                </p>
                <p className="text-[11.5px] leading-5 text-t3">
                  Withdrawing from {toShort} to {fromShort} works the other way round.
                </p>
              </div>
            ) : (
              <p className="text-[12px] leading-5 text-t3">
                {`${source?.symbol ?? 'The selected asset'} has no verified route from ${fromShort} to ${toShort}.`}
              </p>
            )}
          </Card>

          <Card className="p-4">
            <div className="flex items-start gap-2 text-[11px] leading-relaxed text-t2">
              <Info size={14} className="mt-0.5 shrink-0 text-accent" />
              <div className="space-y-1.5">
                <p>
                  <span className="font-semibold text-t1">Direct routes</span> move assets via Circle CCTP v2, Across Protocol v3
                  (fast L1↔L2 &amp; L2↔L2 intents), OP Stack portals, or Arbitrum Orbit Inboxes.
                </p>
                <p>
                  <span className="font-semibold text-t1">Bridge + swap</span> composites combine Uniswap v3 / V2 AMM swaps with verified
                  bridges. Every signature is real and signed by your wallet.
                </p>
                <p>
                  <span className="font-semibold text-t1">Canonical withdrawals</span> from an Orbit chain back to
                  its parent are handled as a withdrawal: one signature to start it, then a claim once the rollup
                  confirms. Quick on this testnet, 7 days on mainnet Arbitrum.
                </p>
              </div>
            </div>
          </Card>

          <ActiveTransfers />
        </div>
      </div>

      <ChainSelect
        open={pick === 'from' || pick === 'to'}
        onClose={() => setPick(null)}
        chains={CHAINS}
        extraNetworks={EXTRA_BRIDGE_LIST.map((x) => x.network)}
        value={pick === 'from' ? (fromId > 0 ? fromId : undefined) : (toId > 0 ? toId : undefined)}
        extraValue={pick === 'from' ? fromExtra?.network.id : toExtra?.network.id}
        isExtraConnected={(n) => n.walletFamily === 'evm' || Boolean(nonEvmWallets[n.walletFamily]?.address)}
        onSelect={(id) => {
          if (pick === 'from') {
            setFromId(id)
            setSourceId(keyOf(id, NATIVE))
          } else {
            setToId(id)
            setDestId(keyOf(id, NATIVE))
          }
        }}
        onSelectExtra={(netId) => {
          const sid = EXTRA_SYNTH_BY_NETWORK_ID.get(netId)
          if (sid == null) return
          const def = EXTRA_BRIDGE_MAP.get(sid)
          const applyExtra = () => {
            const defaultTok = def?.tokens[0]?.address ?? NATIVE
            if (pick === 'from') {
              setFromId(sid)
              setSourceId(keyOf(sid, defaultTok))
            } else {
              setToId(sid)
              setDestId(keyOf(sid, defaultTok))
            }
          }
          if (!requireBridgeWallet(def?.network, applyExtra)) return false
          applyExtra()
        }}
        title={pick === 'from' ? 'Source network' : 'Destination network'}
        subtitle="Only testnets on the allowlist are listed."
      />

      <TokenPicker
        open={pick === 'source'}
        filterKey="bridge-source"
        title="Send asset"
        groups={allGroups}
        chains={allPickerChains}
        value={source ? { chainId: fromId, address: source.address } : null}
        onBeforeSelectChain={(c, net, tok) =>
          requireBridgeWallet(net, () => {
            const def = EXTRA_BRIDGE_MAP.get(c.id)
            const chosen = tok?.address ?? def?.tokens[0]?.address ?? NATIVE
            setFromId(c.id)
            setSourceId(keyOf(c.id, chosen))
          })
        }
        onClose={() => setPick(null)}
        onSelect={(c, t) => {
          setFromId(c.id)
          setSourceId(keyOf(c.id, t.address))
        }}
      />
      <TokenPicker
        open={pick === 'dest'}
        filterKey="bridge-dest"
        title="Receive asset"
        groups={allGroups}
        chains={allPickerChains}
        value={dest ? { chainId: toId, address: dest.address } : null}
        onBeforeSelectChain={(c, net, tok) =>
          requireBridgeWallet(net, () => {
            const def = EXTRA_BRIDGE_MAP.get(c.id)
            const chosen = tok?.address ?? def?.tokens[0]?.address ?? NATIVE
            setToId(c.id)
            setDestId(keyOf(c.id, chosen))
          })
        }
        onClose={() => setPick(null)}
        onSelect={(c, t) => {
          setToId(c.id)
          setDestId(keyOf(c.id, t.address))
        }}
      />

      <Modal
        open={splitOpen && Boolean(splitPlan?.ok && splitQuote.data)}
        onClose={closeSplit}
        title={splitDone > 0 ? `Continue split · ${splitRemainingParts} left` : `Split into ${splitPlan?.parts ?? 0} bridges?`}
        width="max-w-[460px]"
        closeIconSize={20}
      >
        {splitPlan?.ok && splitQuote.data && (
          <div className="space-y-4 px-5 py-5">
            {splitImpractical ? (
              <div className="rounded-lg border border-neg/40 bg-neg/10 px-3 py-3">
                <div className="flex items-center gap-2">
                  <AlertTriangle size={15} className="shrink-0 text-neg" />
                  <div className="text-[12px] font-semibold text-neg">This split is not practical</div>
                </div>
                <p className="mt-1.5 text-[11.5px] leading-relaxed text-t2">
                  {`${splitPlan.parts} Across deposits fit in ${splitQuote.data.batchTotal} transaction${
                    splitQuote.data.batchTotal === 1 ? '' : 's'
                  }, so you sign ${splitWalletTxs === 1 ? 'once' : `${splitWalletTxs} times`} instead of ${splitPlan.parts} times. But the fast relayer only has ${fmt(
                    selectedCap?.maxDeposit ?? 0n,
                    selectedCapDecimals,
                    6,
                  )} ${selectedCapSymbol} liquidity at a time: filling ${splitPlan.parts} deposits can take much longer or expire.`}
                </p>
                {alternativeRoute && (
                  <p className="mt-1.5 text-[11.5px] leading-relaxed text-t2">
                    {`${alternativeName} can move the full ${amount} ${source?.symbol ?? ''} in one bridge with one signature (${routeHint(
                      alternativeRoute.legs,
                    )}).`}
                  </p>
                )}
              </div>
            ) : (
              <div className="flex items-start gap-2.5 rounded-lg border border-accent/30 bg-accent/8 px-3 py-3">
                <Info size={15} className="mt-0.5 shrink-0 text-accent" />
                <p className="text-[12px] leading-relaxed text-t2">
                  {`The fast Across relayer currently accepts ${fmt(
                    selectedCap?.maxDeposit ?? 0n,
                    selectedCapDecimals,
                    6,
                  )} ${selectedCapSymbol} per bridge. Your ${amount} ${source?.symbol ?? ''} will be sent as ${splitPlan.parts} Across deposits in ${splitQuote.data.batchTotal} transaction${
                    splitQuote.data.batchTotal === 1 ? '' : 's'
                  }.`}
                </p>
              </div>
            )}

            <div className="space-y-2 rounded-lg border border-line bg-ink-850 px-3 py-3 text-[12px]">
              <div className="flex justify-between gap-4">
                <span className="text-t3">Per deposit</span>
                <span className="mono text-t1">
                  {fmt(splitQuote.data.chunks[0] ?? 0n, selectedCapDecimals, 6)} {selectedCapSymbol}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-t3">Across deposits</span>
                <span className="mono text-t1">
                  {splitDone > 0
                    ? `${splitRemainingParts} remaining of ${splitPlan.parts}`
                    : String(splitPlan.parts)}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-t3">Wallet transactions</span>
                <span className="mono text-t1">
                  {splitDone > 0
                    ? `${splitRemainingBatches} remaining batch${splitRemainingBatches === 1 ? '' : 'es'}`
                    : `${splitQuote.data.batchTotal} batch transaction${splitQuote.data.batchTotal === 1 ? '' : 's'}`}
                  {splitQuote.data.needsApproval && splitDone === 0 ? ' + 1 approval' : ''}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-t3">Total fee</span>
                <span className="mono text-t1">
                  {fmt(splitDone > 0 ? splitRemainingFee : splitQuote.data.totalFee, selectedCapDecimals, 6)}{' '}
                  {selectedCapSymbol}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-t3">You receive</span>
                <span className="mono text-t1">
                  {fmt(splitDone > 0 ? splitRemainingOut : splitQuote.data.totalOut, dest?.decimals ?? 18, 6)}{' '}
                  {dest?.symbol ?? ''}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-t3">Estimated total time</span>
                <span className="mono text-t1">
                  {splitImpractical
                    ? 'depends on relayer refills'
                    : `about ${waitLabel(splitDone > 0 ? splitRemainingEta : splitEta)}`}
                </span>
              </div>
            </div>

            <p className="text-[11.5px] leading-relaxed text-t3">
              {splitQuote.data.batchTotal === 1
                ? splitNeedsApprovalNow
                  ? `You approve ${source?.symbol ?? 'the token'} once, then all ${splitPlan.parts} deposits are sent atomically in one transaction. They fill independently; cancelling stops everything.`
                  : `All ${splitPlan.parts} deposits are sent atomically in one wallet signature. They fill independently; cancelling stops everything.`
                : `${splitPlan.parts} deposits are sent in ${splitQuote.data.batchTotal} batch transactions${
                    splitNeedsApprovalNow ? ' plus one token approval' : ''
                  }. Each batch fills independently; cancelling stops the remaining batches.`}
            </p>

            {(splitProgress || splitError) && (
              <div
                className={`rounded-lg border px-3 py-2.5 text-[11.5px] leading-relaxed ${
                  splitError ? 'border-neg/30 bg-neg/8 text-neg' : 'border-accent/30 bg-accent/8 text-t2'
                }`}
              >
                {splitError ??
                  (splitProgress?.batch === 0
                    ? `Approving ${source?.symbol ?? 'token'} for the split…`
                    : `Sending batch ${splitProgress?.batch ?? 1} of ${splitProgress?.batches ?? splitQuote.data.batchTotal} · ${
                        splitProgress?.done ?? 0
                      } of ${splitProgress?.total ?? splitPlan.parts} deposits done…`)}
              </div>
            )}

            <div className="flex gap-2">
              <Button
                full
                variant="secondary"
                className="h-11"
                onClick={() => {
                  if (busy !== 'split' && splitImpractical && alternativeRoute) switchToAlternative()
                  else setSplitOpen(false)
                }}
              >
                {busy === 'split' ? 'Run in background' : splitImpractical && alternativeRoute ? `Use ${alternativeName} instead` : 'Cancel'}
              </Button>
              <Button
                full
                variant="primary"
                className="h-11"
                loading={busy === 'split'}
                onClick={() => void runSplit()}
              >
                {busy === 'split'
                  ? splitProgress?.batch === 0
                    ? 'Approving…'
                    : 'Sending…'
                  : splitWalletTxs === 1
                    ? splitDone > 0
                      ? `Sign once & send ${splitRemainingParts} remaining`
                      : `Sign once & send ${splitPlan.parts} deposits`
                    : `${splitWalletTxs} signatures · send ${splitDone > 0 ? splitRemainingParts : splitPlan.parts} deposits`}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}

/**
 * Live transfers, drawn as a picture rather than a paragraph: the two token marks, the chains they
 * sit on, and a dot travelling between them for as long as the transfer is in flight.
 *
 * Order matters: the transfer that was just submitted is the one the owner is watching, so newest
 * first. Older in-flight transfers stay visible below it instead of pushing it out of the list.
 */
function ActiveTransfers() {
  const items = useActivity()
  const { address } = useAccount()
  const active = items
    .filter(
      (i) =>
        address &&
        i.owner?.toLowerCase() === address.toLowerCase() &&
        i.kind !== 'swap' &&
        (i.status === 'pending' ||
          (i.provider === 'across' &&
            i.meta?.acrossBatch === true &&
            i.status === 'complete' &&
            i.meta?.animating === true)),
    )
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 24)
  if (!address || active.length === 0) return null
  return (
    <div className="space-y-3">
      {active.map((i) => (
        <TransferCard key={i.id} item={i} />
      ))}
    </div>
  )
}

function TransferCard({ item }: { item: ActivityItem }) {
  const from = getChain(item.fromChainId)
  const to = getChain(item.toChainId)
  const [claiming, setClaiming] = useState(false)
  const canClaim =
    item.provider === 'orbit' &&
    item.steps.find((s) => s.key === 'confirm')?.status === 'done' &&
    item.steps.find((s) => s.key === 'claim')?.status !== 'done'

  const claim = async () => {
    setClaiming(true)
    try {
      const hash = await claimOrbitActivity(item)
      notify(`Claimed on ${to?.short ?? 'L1'} · ${shortAddr(hash, 6)}`, 'success')
    } catch (e) {
      notify(e instanceof Error ? e.message.slice(0, 120) : 'Claim failed.', 'error')
    } finally {
      setClaiming(false)
    }
  }
  const tickState = typeof item.meta?.tickState === 'string' ? item.meta.tickState : ''
  const splitTotal = Number(item.meta?.batchDeposits ?? item.meta?.splitTotal ?? 0) || tickState.length
  const isSplit = item.meta?.acrossBatch === true && tickState.length > 0
  const ticks = isSplit ? tickState.split('') : []
  const filledTicks = ticks.reduce((a, c) => a + (c === '1' ? 1 : 0), 0)
  const failedTicks = ticks.reduce((a, c) => a + (c === '2' ? 1 : 0), 0)
  const pendingTicks = ticks.length - filledTicks - failedTicks
  const done = item.steps.filter((s) => s.status === 'done' || s.status === 'skipped').length
  const total = Math.max(item.steps.length, 1)
  const activeStep = item.steps.some((s) => s.status === 'active')
  const pctDone = isSplit
    ? Math.round(((filledTicks + failedTicks) / Math.max(ticks.length, 1)) * 100)
    : Math.round(((done + (activeStep ? 0.5 : 0)) / total) * 100)
  const current = item.steps.find((s) => s.status === 'active') ?? item.steps.find((s) => s.status === 'pending')
  const splitStatus = isSplit
    ? pendingTicks === 0
      ? failedTicks > 0
        ? `${filledTicks} filled · ${failedTicks} failed`
        : `Filled on ${to?.short ?? 'destination'}`
      : failedTicks > 0
        ? `Filling · ${failedTicks} failed, continuing`
        : `Filling ${ticks.length} deposits on ${to?.short ?? 'destination'}`
    : current?.label ?? 'Working'

  return (
    <Card className="enter shrink-0">
      <div className="flex items-center justify-between px-4 pt-3">
        <span className="col-head">Bridging</span>
        <span className="flex items-center gap-2">
          <span className="mono text-[11px] font-semibold text-t1">{pctDone}%</span>
          <AppLink to={`/activity/${item.id}`} className="text-left text-[11px] text-t3 transition-colors hover:text-accent">
            Open
          </AppLink>
        </span>
      </div>
      <div className="px-4 py-3">
        <div className="flex items-center gap-3">
          {from && (
            <span className="relative">
              <TokenIcon symbol={item.tokenIn.symbol} size={28} chainId={item.fromChainId} address={item.tokenIn.address} />
              <span className="absolute -bottom-1 -right-1 rounded-full ring-2 ring-ink-800">
                <ChainLogo chain={from} size={13} />
              </span>
            </span>
          )}
          <div className="relative h-px flex-1 bg-line-strong">
            {!canClaim && (
              <span
                className="absolute top-1/2 size-1.5 -translate-y-1/2 rounded-full bg-accent"
                style={{ animation: 'flow 2s linear infinite' }}
              />
            )}
          </div>
          {to && (
            <span className="relative">
              <TokenIcon
                symbol={(item.tokenOut ?? item.tokenIn).symbol}
                size={28}
                chainId={item.toChainId}
                address={(item.tokenOut ?? item.tokenIn).address}
              />
              <span className="absolute -bottom-1 -right-1 rounded-full ring-2 ring-ink-800">
                <ChainLogo chain={to} size={13} />
              </span>
            </span>
          )}
        </div>
        <div className="mt-2.5 flex items-baseline justify-between gap-2 text-[11px]">
          <span className="truncate text-t2">{splitStatus}</span>
          <span className="figure shrink-0 text-t3">
            {item.amountIn} {item.tokenIn.symbol} → {to?.short}
          </span>
        </div>
      </div>
      {isSplit ? (
        <div className="border-t border-line px-4 py-2.5">
          <div className="mb-2 flex items-center justify-between gap-2 text-[10.5px]">
            <span className="text-t2">
              {filledTicks} / {ticks.length} filled
              {failedTicks > 0 && <span className="text-neg">{` · ${failedTicks} failed`}</span>}
            </span>
            <span className="mono text-t3">{`${ticks.length} deposits · 1 tx`}</span>
          </div>
          <SplitTicker
            tickState={tickState}
            total={ticks.length}
            onDone={() => {
              if (item.meta?.animating) {
                updateActivity(item.id, { meta: { ...item.meta, animating: false } })
              }
            }}
          />
        </div>
      ) : (
        <div className="border-t border-line px-4 py-2.5">
          <Timeline steps={item.steps} compact />
        </div>
      )}
      {canClaim && (
        <div className="border-t border-line px-4 py-2.5">
          <button
            onClick={() => void claim()}
            disabled={claiming}
            className="w-full rounded-md border border-accent/40 bg-accent/10 py-1.5 text-[12px] font-medium text-accent transition-colors hover:bg-accent/15 disabled:opacity-60"
          >
            {claiming ? 'Claiming…' : `Claim ${item.amountIn} ${item.tokenIn.symbol} on ${to?.short ?? 'L1'}`}
          </button>
        </div>
      )}
    </Card>
  )
}

/** Vertical tick stream for a batched split: enter from below, fill, float out. */
function SplitTicker({ tickState, total, onDone }: { tickState: string; total: number; onDone?: () => void }) {
  const chars = useMemo(() => tickState.split(''), [tickState])
  const totalCount = Math.max(total, chars.length)
  const MAX_VISIBLE = 4
  const ROW_H = 30
  const EXIT_MS = 380
  const [nextIndex, setNextIndex] = useState(0)
  const [rows, setRows] = useState<number[]>([])
  const [flying, setFlying] = useState<Array<{ key: number; ok: boolean }>>([])
  const flyKey = useRef(0)
  const doneRef = useRef(false)

  // Admit up to four deposits into the stage. Purely derived from nextIndex + rows so a strict
  // double-effect cannot duplicate a row.
  useEffect(() => {
    if (rows.length >= MAX_VISIBLE || nextIndex >= totalCount) return
    const start = nextIndex
    const need = Math.min(MAX_VISIBLE - rows.length, totalCount - start)
    if (need <= 0) return
    setRows((r) => {
      if (r.length >= MAX_VISIBLE) return r
      const out = [...r]
      for (let i = 0; i < need; i++) {
        const idx = start + i
        if (!out.includes(idx)) out.push(idx)
      }
      return out.slice(0, MAX_VISIBLE)
    })
    setNextIndex(start + need)
  }, [nextIndex, rows.length, totalCount])

  const terminalCount = useMemo(
    () => chars.reduce((a, c) => a + (c === '0' ? 0 : 1), 0),
    [chars],
  )
  const processed = nextIndex - rows.length
  const backlog = Math.max(0, terminalCount - processed)
  const hold = backlog > 80 ? 45 : backlog > 25 ? 110 : backlog > 8 ? 210 : 380

  // The top pending deposit holds the stream; once it resolves it floats away and the next rises.
  useEffect(() => {
    if (rows.length === 0) return
    const top = rows[0]
    const status = chars[top] ?? '0'
    if (status === '0') return
    const timer = window.setTimeout(() => {
      setRows((r) => (r[0] === top ? r.slice(1) : r))
      const key = ++flyKey.current
      setFlying((f) => [...f, { key, ok: status === '1' }])
      window.setTimeout(() => setFlying((f) => f.filter((x) => x.key !== key)), EXIT_MS)
    }, hold)
    return () => window.clearTimeout(timer)
  }, [rows, chars, hold])

  useEffect(() => {
    if (rows.length === 0 && nextIndex >= totalCount && flying.length === 0 && !doneRef.current && totalCount > 0) {
      doneRef.current = true
      onDone?.()
    }
  }, [rows.length, nextIndex, totalCount, flying.length, onDone])

  const remaining = Math.max(0, totalCount - processed)
  const stageH = Math.max(
    remaining > 0 ? Math.min(MAX_VISIBLE, remaining) * ROW_H : 0,
    flying.length > 0 ? ROW_H : 0,
  )
  return (
    <div
      className="relative overflow-hidden"
      style={{ height: stageH, transition: 'height 320ms cubic-bezier(0.22,1,0.36,1)' }}
    >
      {flying.map((f) => (
        <span
          key={f.key}
          className={`split-fly pointer-events-none absolute left-0 top-0 grid size-[18px] place-items-center rounded-full border ${
            f.ok ? 'border-pos/60 bg-pos/15 text-pos' : 'border-neg/60 bg-neg/15 text-neg'
          }`}
        >
          {f.ok ? <Check size={10} strokeWidth={3} /> : <X size={9} strokeWidth={3} />}
        </span>
      ))}
      {rows.map((idx, slot) => {
        const status = chars[idx] ?? '0'
        return (
          <div
            key={idx}
            className="absolute inset-x-0 top-0 will-change-transform"
            style={{
              transform: `translateY(${slot * ROW_H}px)`,
              transition: 'transform 320ms cubic-bezier(0.22,1,0.36,1)',
            }}
          >
            <div className="split-row-in flex h-[26px] items-center gap-2 text-[11px]">
              <span
                className={`grid size-[18px] shrink-0 place-items-center rounded-full border ${
                  status === '1'
                    ? 'tick-pop border-pos/60 bg-pos/15 text-pos'
                    : status === '2'
                      ? 'tick-fail border-neg/60 bg-neg/15 text-neg'
                      : 'border-line-strong bg-ink-900 text-t3'
                }`}
              >
                {status === '1' ? (
                  <Check size={10} strokeWidth={3} />
                ) : status === '2' ? (
                  <X size={9} strokeWidth={3} />
                ) : (
                  <Loader2 size={10} className="spin" />
                )}
              </span>
              <span className={status === '0' ? 'text-t3' : 'text-t1'}>{`Deposit ${idx + 1}`}</span>
              <span className="ml-auto text-[10px] text-t3">
                {status === '1' ? 'filled' : status === '2' ? 'failed' : 'filling…'}
              </span>
            </div>
          </div>
        )
      })}
    </div>
  )
}
