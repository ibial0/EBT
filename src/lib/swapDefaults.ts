/**
 * Default-network scoring for Swap.
 *
 * On a fresh visit with a connected wallet, the default network is the one with the largest
 * swappable USD balance. "Swappable" means the asset has a real pool on that chain; a token
 * that merely shows a balance (for example LINK on Sepolia without a LINK pool) must not make
 * its chain win. Disconnected visitors stay on Ethereum Sepolia.
 */
import { useMemo } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { formatUnits } from 'viem'
import type { Address } from 'viem'
import { getPublicClient } from 'wagmi/actions'
import type { ChainCfg } from '../config/chains'
import { WETH, isNativeToken, nativeToken, tokensForChain, type TokenCfg } from '../config/tokens'
import { poolsForChain } from '../config/pools'
import { v2PairsForChain } from './dexV2'
import { erc20Balance } from './uniswap'
import { loadPrices, priceOf } from './prices'
import { wagmiConfig } from './wallet'

export interface SwappableAsset {
  chainId: number
  token: TokenCfg
}

/** Tokens on this chain that can actually be swapped (the asset is in at least one live pool). */
export function swappableTokensForChain(chain: ChainCfg): TokenCfg[] {
  const markets = new Set<string>()
  for (const p of poolsForChain(chain.id)) {
    markets.add(p.token0.toLowerCase())
    markets.add(p.token1.toLowerCase())
  }
  for (const p of v2PairsForChain(chain.id)) {
    markets.add(p.token0.toLowerCase())
    markets.add(p.token1.toLowerCase())
  }
  const listed = tokensForChain(chain.id).filter((t) => markets.has(t.address.toLowerCase()))
  const hideNative = Boolean(chain.nativeIsUsdc || (chain.uniswap?.kind === 'v1' && !chain.dexV2?.length))
  if (hideNative) return listed
  const weth = WETH[chain.id]?.toLowerCase()
  if (weth && markets.has(weth)) return [nativeToken(chain.id), ...listed]
  return listed
}

export function useSwapDefaultBalances(
  chains: ChainCfg[],
  address: string | undefined,
  enabled: boolean,
): { settled: boolean; scores: Map<number, number>; hasRows: boolean } {
  const rows = useMemo<SwappableAsset[]>(() => {
    if (!enabled || !address) return []
    const out: SwappableAsset[] = []
    for (const c of chains) {
      for (const token of swappableTokensForChain(c)) out.push({ chainId: c.id, token })
    }
    return out
  }, [chains, address, enabled])

  const balanceQueries = useQueries({
    queries:
      enabled && address
        ? rows.map(({ chainId, token }) => ({
            queryKey: ['swap-default-balance', chainId, token.address, address],
            enabled: Boolean(address),
            staleTime: 60_000,
            retry: 0,
            queryFn: async (): Promise<bigint | null> => {
              const client = getPublicClient(wagmiConfig, { chainId: chainId as never })
              if (!client || !address) return null
              if (isNativeToken(token)) {
                return await client.getBalance({ address: address as Address }).catch(() => null)
              }
              return await erc20Balance(client as never, token.address as Address, address as Address).catch(
                () => null,
              )
            },
          }))
        : [],
  })

  const prices = useQuery({ queryKey: ['prices'], queryFn: loadPrices, staleTime: 10 * 60_000, retry: 1 })

  const settled =
    Boolean(enabled && address && prices.data && rows.length > 0) &&
    balanceQueries.length === rows.length &&
    balanceQueries.every((q) => !q.isFetching)

  const scores = useMemo(() => {
    const map = new Map<number, number>()
    if (!settled || !prices.data) return map
    rows.forEach(({ chainId, token }, i) => {
      const raw = balanceQueries[i]?.data as bigint | null | undefined
      if (raw == null || raw === 0n) return
      const amount = Number(formatUnits(raw, token.decimals))
      if (!Number.isFinite(amount) || amount <= 0) return
      const price = priceOf(prices.data!.prices, token.symbol) ?? 0
      if (price <= 0) return
      map.set(chainId, (map.get(chainId) ?? 0) + amount * price)
    })
    return map
  }, [settled, rows, balanceQueries, prices.data])

  return { settled, scores, hasRows: rows.length > 0 }
}
