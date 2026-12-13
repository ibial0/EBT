/**
 * Portfolio loader, one wallet, every allowlisted testnet.
 * Reads are batched with Multicall3 where the chain has it, and every failure is
 * reported as a failure (never as a zero balance).
 * Blockscout v2 ERC-20 discovery runs in parallel for chains with CORS-enabled explorers,
 * appending any non-zero holdings not already in the verified TOKENS list.
 */
import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAccount } from 'wagmi'
import { getPublicClient } from 'wagmi/actions'
import type { Address } from 'viem'
import { CHAINS, getChain, nativeDecimals, nativeSymbol } from '../config/chains'
import { allTokensForChain, type TokenCfg } from '../config/tokens'
import { erc20Abi } from './uniswap'
import { wagmiConfig } from './wallet'

/**
 * Blockscout v2 explorers with CORS wildcard — verified live 2026-11-25.
 * Only chains with confirmed `Access-Control-Allow-Origin: *` are listed here.
 */
const BLOCKSCOUT: Record<number, string> = {
  11155111: 'https://eth-sepolia.blockscout.com',
  11155420: 'https://optimism-sepolia.blockscout.com',
  84532:    'https://base-sepolia.blockscout.com',
  4801:     'https://worldchain-sepolia.explorer.alchemy.com',
  763373:   'https://explorer-sepolia.inkonchain.com',
  1439:     'https://testnet.blockscout.injective.network',
  91342:    'https://sepolia-explorer.giwa.io',
  46630:    'https://explorer.testnet.chain.robinhood.com',
  7080969:  'https://humanity-testnet.explorer.alchemy.com',
  98867:    'https://testnet-explorer.plume.org',
  1962:     'https://testnet.trex.xyz',
  843843:   'https://galactica-cassiopeia.explorer.alchemy.com',
  181228:   'https://sepolia-explorer.hpp.io',
  681:      'https://jasmy-chain-testnet-explorer.alt.technology',
  704852:   'https://testnet-explorer.mars-chain.io',
  323432:   'https://testnet-explorer.worldmobile.net',
  37714555429: 'https://testnet-explorer-v2.xai-chain.net',
}

interface BsToken {
  address_hash?: string
  symbol?: string
  name?: string
  decimals?: string | number
}

interface BsHolding {
  value?: string
  token?: BsToken
}

/** Fetches non-zero ERC-20 balances from Blockscout v2, returning discovered TokenCfg entries. */
async function blockscoutTokens(chainId: number, owner: string): Promise<TokenCfg[]> {
  const base = BLOCKSCOUT[chainId]
  if (!base) return []
  try {
    const url = `${base}/api/v2/addresses/${owner}/tokens?type=ERC-20`
    const ctrl = new AbortController()
    const tid = setTimeout(() => ctrl.abort(), 2500)
    const res = await fetch(url, { signal: ctrl.signal })
    clearTimeout(tid)
    if (!res.ok) return []
    const body = (await res.json()) as { items?: BsHolding[] } | BsHolding[]
    const items: BsHolding[] = Array.isArray(body) ? body : (body.items ?? [])
    const known = new Set(allTokensForChain(chainId).map((t) => t.address.toLowerCase()))
    const out: TokenCfg[] = []
    for (const h of items) {
      const addr = h.token?.address_hash
      const sym = h.token?.symbol
      const dec = h.token?.decimals
      const val = h.value
      if (typeof addr !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(addr)) continue
      if (typeof sym !== 'string' || sym.length === 0 || sym.length > 24) continue
      const decimals = Number(dec)
      if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) continue
      if (!val || val === '0') continue
      if (known.has(addr.toLowerCase())) continue
      out.push({
        chainId,
        address: addr as Address,
        symbol: sym,
        name: typeof h.token?.name === 'string' ? h.token.name.slice(0, 64) : sym,
        decimals,
        kind: 'token',
        color: '#64748b',
        verified: false,
      })
    }
    return out
  } catch {
    return []
  }
}

export interface TokenHolding {
  token: TokenCfg
  balance: bigint | null
  error?: string
}

export interface ChainHolding {
  chainId: number
  native: bigint | null
  nativeError?: string
  tokens: TokenHolding[]
  ms: number
}

async function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`${label} timed out after ${ms / 1000}s`)), ms)),
  ])
}

async function loadChain(chainId: number, owner: Address): Promise<ChainHolding> {
  const t0 = performance.now()
  const chain = getChain(chainId)!
  const client = getPublicClient(wagmiConfig, { chainId: chainId as never })
  if (!client) {
    return { chainId, native: null, nativeError: 'no RPC client', tokens: [], ms: 0 }
  }

  // Run native balance + Blockscout discovery in parallel
  const [nativeResult, discovered] = await Promise.all([
    withTimeout(client.getBalance({ address: owner }), 6_000, 'balance').then(
      (v) => ({ ok: true as const, value: v }),
      (e: Error) => ({ ok: false as const, error: e.message.slice(0, 90) }),
    ),
    blockscoutTokens(chainId, owner),
  ])

  const native = nativeResult.ok ? nativeResult.value : null
  const nativeError = nativeResult.ok ? undefined : nativeResult.error

  // Merge verified TOKENS list + newly discovered ERC-20s (deduped by address)
  const verifiedList = allTokensForChain(chainId).filter(
    // on Arc the ERC-20 USDC entry and the native balance are the same money, show it once
    (t) => !(chain.nativeIsUsdc && t.symbol === 'USDC'),
  )
  const knownAddrs = new Set(verifiedList.map((t) => t.address.toLowerCase()))
  const list = [
    ...verifiedList,
    ...discovered.filter((t) => !knownAddrs.has(t.address.toLowerCase())),
  ]
  let tokens: TokenHolding[] = []

  if (list.length > 0) {
    const contracts = list.map((t) => ({
      address: t.address,
      abi: erc20Abi,
      functionName: 'balanceOf' as const,
      args: [owner] as const,
    }))
    if (chain.nativeIsUsdc && chain.usdc) {
      // keep the canonical USDC contract visible as metadata, but do not double count
    }
    try {
      const res = await withTimeout(client.multicall({ contracts, allowFailure: true } as never), 5_000, 'multicall')
      tokens = list.map((token, i) => {
        const r = (res as Array<{ status: string; result?: bigint; error?: Error }>)[i]
        return r?.status === 'success'
          ? { token, balance: r.result as bigint }
          : { token, balance: null, error: 'contract did not answer' }
      })
    } catch {
      const settled = await Promise.allSettled(
        list.map((token) =>
          withTimeout(
            client.readContract({ address: token.address, abi: erc20Abi, functionName: 'balanceOf', args: [owner] }) as Promise<bigint>,
            6_000,
            'balanceOf',
          ),
        ),
      )
      tokens = list.map((token, i) => {
        const r = settled[i]
        return r.status === 'fulfilled' ? { token, balance: r.value } : { token, balance: null, error: (r.reason as Error).message.slice(0, 80) }
      })
    }
  }

  return { chainId, native, nativeError, tokens, ms: Math.round(performance.now() - t0) }
}

/**
 * Loads every chain. Each chain talks to its own RPC host, so cross-chain concurrency
 * does not hammer a single endpoint; 12 in flight turns ~90 chains into a handful of
 * rounds. `onChain` fires the moment a chain answers, so the UI can paint rows as they
 * land instead of waiting for the slowest RPC in the set.
 */
export async function loadPortfolio(
  owner: Address,
  opts: { concurrency?: number; onChain?: (holding: ChainHolding) => void } = {},
): Promise<ChainHolding[]> {
  const { concurrency = 24, onChain } = opts
  const ids = CHAINS.map((c) => c.id)
  const out: ChainHolding[] = []
  let cursor = 0

  async function worker() {
    while (cursor < ids.length) {
      const id = ids[cursor++]
      // One dead RPC must not hold the whole scan (and the progress bar) hostage: every chain gets
      // a hard ceiling and reports a failure row when it passes it.
      const holding = await withTimeout(loadChain(id, owner), 12_000, 'chain').catch(
        (e: Error) => ({ chainId: id, native: null, nativeError: e.message.slice(0, 90), tokens: [], ms: 12_000 }) as ChainHolding,
      )
      out.push(holding)
      onChain?.(holding)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, ids.length) }, worker))
  return out.sort((a, b) => ids.indexOf(a.chainId) - ids.indexOf(b.chainId))
}

/* ─────────────────── snapshot cache (instant paint on reload) ─────────────────── */

const CACHE_VERSION = 1
const cacheKey = (owner: string) => `ebt.portfolio.v${CACHE_VERSION}.${owner.toLowerCase()}`

type JsonHolding = {
  chainId: number
  native: string | null
  nativeError?: string
  tokens: Array<{ token: TokenCfg; balance: string | null; error?: string }>
  ms: number
}

export function savePortfolioCache(owner: string, holdings: ChainHolding[]) {
  if (typeof localStorage === 'undefined') return
  // Only funded chains are worth remembering: zero-balance chains render nothing, and
  // storing all ~90 of them would bloat localStorage for no visible gain.
  const funded = holdings.filter(
    (h) => (h.native ?? 0n) > 0n || h.tokens.some((t) => (t.balance ?? 0n) > 0n),
  )
  if (funded.length === 0) return
  try {
    const json: JsonHolding[] = funded.map((h) => ({
      chainId: h.chainId,
      native: h.native == null ? null : h.native.toString(),
      nativeError: h.nativeError,
      ms: h.ms,
      tokens: h.tokens.map((t) => ({
        token: t.token,
        balance: t.balance == null ? null : t.balance.toString(),
        error: t.error,
      })),
    }))
    localStorage.setItem(cacheKey(owner), JSON.stringify({ at: Date.now(), holdings: json }))
  } catch {
    /* quota or private mode — the cache is an optimisation, never a requirement */
  }
}

export function loadPortfolioCache(owner: string): { at: number; holdings: ChainHolding[] } | undefined {
  if (typeof localStorage === 'undefined') return undefined
  try {
    const raw = localStorage.getItem(cacheKey(owner))
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as { at?: number; holdings?: JsonHolding[] }
    if (!parsed?.holdings?.length) return undefined
    // snapshots older than a day are not worth painting
    if (!parsed.at || Date.now() - parsed.at > 24 * 60 * 60 * 1000) return undefined
    return {
      at: parsed.at,
      holdings: parsed.holdings.map((h) => ({
        chainId: h.chainId,
        native: h.native == null ? null : BigInt(h.native),
        nativeError: h.nativeError,
        ms: h.ms ?? 0,
        tokens: h.tokens.map((t) => ({
          token: t.token,
          balance: t.balance == null ? null : BigInt(t.balance),
          error: t.error,
        })),
      })),
    }
  } catch {
    return undefined
  }
}

export function nativeHoldingLabel(chainId: number) {
  const chain = getChain(chainId)
  return {
    symbol: nativeSymbol(chainId),
    decimals: nativeDecimals(chainId),
    name: chain?.nativeIsUsdc ? 'USDC (native gas token on Arc)' : `${nativeSymbol(chainId)} (native)`,
  }
}


/**
 * Warms the portfolio query a couple of seconds after a wallet connects, so opening the
 * Portfolio tab paints balances instead of starting a 90-chain scan from zero.
 */
export function usePortfolioPrefetch() {
  const qc = useQueryClient()
  const { address } = useAccount()
  useEffect(() => {
    if (!address) return
    const t = window.setTimeout(() => {
      void qc.prefetchQuery({
        queryKey: ['portfolio', address],
        queryFn: () => loadPortfolio(address as Address),
        staleTime: 20_000,
      })
    }, 2500)
    return () => window.clearTimeout(t)
  }, [address, qc])
}
