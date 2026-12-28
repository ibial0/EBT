/**
 * EBT MCP engine.
 *
 * The MCP tools are thin wrappers over the same route, quoting and calldata builders the web app
 * uses (routes.ts, uniswap.ts, dexV2.ts, across.ts, cctp.ts, autoSweepCore.ts). Nothing here signs
 * or broadcasts: every write-shaped tool returns unsigned transactions for the caller's wallet.
 * Chain ids are checked against the testnet allowlist before any calldata is built.
 */
import {
  createPublicClient,
  encodeFunctionData,
  formatUnits,
  getAddress,
  http,
  parseAbi,
  parseUnits,
  type Address,
  type PublicClient,
} from 'viem'
import { AUTO_SWEEP_ABI, autoSweepChains, autoSweepDeployment } from '../config/autoSweep'
import { CHAINS, CCTP_MESSAGE_TRANSMITTER_V2, CCTP_TOKEN_MESSENGER_V2, getChain } from '../config/chains'
import { RPC } from '../config/rpc'
import { WETH, findToken, isNativeToken, nativeToken, tokensForChain, type TokenCfg } from '../config/tokens'
import { orbitBridgeFor } from '../config/orbit'
import {
  approvalState,
  autoSweepTokens,
  buildApproveTx,
  buildConfigureTx,
  buildSetActiveTx,
  buildSweepTx,
  checkDestination,
  readAutoSweepSnapshot,
  readAutoSweepSweeps,
} from './autoSweepCore'
import {
  applySlippage,
  erc20Allowance,
  erc20Balance,
  quoteBest,
  type SwapQuote,
} from './uniswap'
import { buildApproveCalldata, buildSwapCalldata } from './swapExec'
import { buildV2SwapCalldata, hasV2Dex, quoteBestV2, type V2Quote } from './dexV2'
import { prepareTx, type PreparedTx } from './tx'
import { findRoutes, nativeSymbolOf, noRouteReason, type RouteCandidate, type RouteLeg } from './routes'
import {
  ACROSS_SPOKE_POOLS,
  buildAcrossDepositCalldata,
  fetchAcrossFee,
  fetchAcrossStatus,
} from './across'
import {
  buildDepositForBurnArgs,
  fetchAttestation,
  fetchCctpFees,
  maxFeeFor,
  tokenMessengerV2Abi,
} from './cctp'
import { buildOpDeposit, buildReceiveMessageCalldata, isMessageUsed } from './bridgeExec'
import { getPortalAddress } from './opstack'
import { buildOrbitEthDeposit, orbitGasParams } from './arbitrumOrbit'
import {
  STARGATE_CHAINS,
  buildStargateEthSend,
  quoteStargateEth,
  stargateDelivered,
  stargateEthPool,
} from './stargate'
import { buildCcipSendCalldata, quoteCcipFee } from './ccip'
import { ccipFor } from '../config/ccip'

export class EngineError extends Error {
  code: string
  details?: unknown
  constructor(code: string, message: string, details?: unknown) {
    super(message)
    this.name = 'EngineError'
    this.code = code
    this.details = details
  }
}

export interface McpTx {
  step: string
  chainId: number
  from: Address
  to: Address
  data: `0x${string}`
  value: string
  gas?: string
  maxFeePerGas?: string
  maxPriorityFeePerGas?: string
  waitForReceipt: boolean
  note?: string
  simulationError?: string
}

const hex = (v: bigint) => `0x${v.toString(16)}`

function errMsg(e: unknown): string {
  const x = e as { shortMessage?: string; message?: string } | undefined
  return x?.shortMessage || x?.message || String(e)
}

const clients = new Map<number, PublicClient>()

function clientFor(chainId: number): PublicClient {
  const cached = clients.get(chainId)
  if (cached) return cached
  const chain = getChain(chainId)
  const rpc = RPC[chainId]
  if (!chain || !rpc) throw new EngineError('unknown_chain', `Chain ${chainId} is not on the EBT testnet allowlist.`)
  const client = createPublicClient({
    chain: chain.viem,
    transport: http(rpc, {
      batch: true,
      retryCount: 1,
      timeout: 20_000,
      fetchOptions: { headers: { 'user-agent': 'Mozilla/5.0' } },
    }),
  }) as PublicClient
  clients.set(chainId, client)
  return client
}

function requireChain(chainId: number) {
  const chain = getChain(chainId)
  if (!chain) throw new EngineError('unknown_chain', `Chain ${chainId} is not on the EBT testnet allowlist.`)
  return chain
}

function addr(value: string, label: string): Address {
  try {
    return getAddress(value.trim())
  } catch {
    throw new EngineError('invalid_address', `${label} is not a valid EVM address: ${value}`)
  }
}

function txJson(t: PreparedTx, chainId: number, from: Address, step: string, note?: string): McpTx {
  return {
    step,
    chainId,
    from,
    to: t.to,
    data: t.data,
    value: hex(t.value ?? 0n),
    gas: hex(t.gas),
    ...(t.maxFeePerGas != null ? { maxFeePerGas: hex(t.maxFeePerGas) } : {}),
    ...(t.maxPriorityFeePerGas != null ? { maxPriorityFeePerGas: hex(t.maxPriorityFeePerGas) } : {}),
    waitForReceipt: true,
    ...(note ? { note } : {}),
  }
}

interface Call {
  to: Address
  data: `0x${string}`
  value?: bigint
}

async function makeTx(
  client: PublicClient,
  chainId: number,
  account: Address,
  call: Call,
  step: string,
  opts: { estimate?: boolean; note?: string } = {},
): Promise<McpTx> {
  const chain = requireChain(chainId)
  const base = {
    step,
    chainId,
    from: account,
    to: call.to,
    data: call.data,
    value: hex(call.value ?? 0n),
    waitForReceipt: true,
    ...(opts.note ? { note: opts.note } : {}),
  }
  if (opts.estimate === false) return base
  try {
    const prepared = await prepareTx(client, chain, {
      to: call.to,
      data: call.data,
      value: call.value ?? 0n,
      account,
    })
    return txJson(prepared, chainId, account, step, opts.note)
  } catch (e) {
    return {
      ...base,
      simulationError: errMsg(e),
    }
  }
}

/** Resolve a token symbol, address or "native" against a chain's verified registry. */
export function resolveToken(chainId: number, spec: string): TokenCfg {
  const chain = requireChain(chainId)
  const raw = String(spec ?? '').trim()
  if (!raw) throw new EngineError('invalid_token', 'token is required')
  if (/^native$/i.test(raw) || raw.toLowerCase() === '0x0000000000000000000000000000000000000000') {
    if (chain.nativeIsUsdc) {
      const usdc = chain.usdc ? findToken(chainId, chain.usdc) : undefined
      if (usdc) return usdc
    }
    return nativeToken(chainId)
  }
  if (/^0x[0-9a-fA-F]{40}$/.test(raw)) {
    const t = findToken(chainId, raw)
    if (!t) throw new EngineError('unknown_token', `Token ${raw} is not in the EBT registry on ${chain.short}.`)
    return t
  }
  const upper = raw.toUpperCase()
  const matches = tokensForChain(chainId).filter((t) => t.symbol.toUpperCase() === upper)
  if (matches.length === 1) return matches[0]
  if (matches.length > 1) {
    throw new EngineError('ambiguous_token', `Symbol ${raw} matches multiple tokens on ${chain.short}; pass the token address.`)
  }
  if (upper === nativeSymbolOf(chainId).toUpperCase()) {
    if (chain.nativeIsUsdc) {
      const usdc = chain.usdc ? findToken(chainId, chain.usdc) : undefined
      if (usdc) return usdc
    }
    return nativeToken(chainId)
  }
  throw new EngineError(
    'unknown_token',
    `Unknown token "${raw}" on ${chain.short}. Use a symbol from ebt_list_networks, a token address, or "native".`,
  )
}

function tokenJson(t: TokenCfg) {
  return {
    chainId: t.chainId,
    address: t.address,
    symbol: t.symbol,
    name: t.name,
    decimals: t.decimals,
    kind: t.kind,
    native: isNativeToken(t),
  }
}

function parseAmount(amount: string, decimals: number, label = 'amount'): bigint {
  const value = String(amount ?? '').trim()
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) {
    throw new EngineError('invalid_amount', `${label} must be a positive decimal string, got "${amount}".`)
  }
  let raw: bigint
  try {
    raw = parseUnits(value, decimals)
  } catch {
    throw new EngineError('invalid_amount', `${label} "${amount}" has more than ${decimals} decimal places.`)
  }
  if (raw <= 0n) throw new EngineError('invalid_amount', `${label} must be greater than zero.`)
  return raw
}

function fmt(raw: bigint, decimals: number): string {
  return formatUnits(raw, decimals)
}

async function readBalanceSafe(client: PublicClient, token: TokenCfg, owner: Address): Promise<bigint | null> {
  try {
    if (isNativeToken(token)) return await client.getBalance({ address: owner })
    return await erc20Balance(client, token.address, owner)
  } catch {
    return null
  }
}

async function readAllowanceSafe(client: PublicClient, token: TokenCfg, owner: Address, spender: Address): Promise<bigint | null> {
  try {
    return await erc20Allowance(client, token.address, owner, spender)
  } catch {
    return null
  }
}

/* ───────────────────────── discovery and balances ───────────────────────── */

export function listNetworks(feature?: 'swap' | 'bridge' | 'auto_sweep') {
  const chains = CHAINS.filter((c) => {
    if (feature === 'swap') return Boolean(c.uniswap || c.dexV2?.length)
    if (feature === 'bridge') {
      return Boolean(
        (c.cctpDomain != null && c.usdc) ||
          c.opStackParent ||
          c.bridge === 'orbit' ||
          orbitBridgeFor(c.id) ||
          ACROSS_SPOKE_POOLS[c.id] ||
          STARGATE_CHAINS[c.id] ||
          ccipFor(c.id),
      )
    }
    if (feature === 'auto_sweep') return Boolean(autoSweepDeployment(c.id))
    return true
  })
  const networks = chains.map((c) => ({
    chainId: c.id,
    name: c.name,
    short: c.short,
    nativeSymbol: c.viem.nativeCurrency.symbol,
    nativeIsUsdc: Boolean(c.nativeIsUsdc),
    explorer: c.viem.blockExplorers?.default?.url ?? null,
    features: {
      swapV3: Boolean(c.uniswap),
      swapV2: c.dexV2?.map((d) => d.name) ?? [],
      cctpDomain: c.cctpDomain ?? null,
      usdc: c.usdc ?? null,
      across: Boolean(ACROSS_SPOKE_POOLS[c.id]),
      stargateNative: Boolean(STARGATE_CHAINS[c.id]),
      opStackParent: c.opStackParent ?? null,
      orbitBridge: Boolean(orbitBridgeFor(c.id)),
      ccip: Boolean(ccipFor(c.id)),
      autoSweep: autoSweepDeployment(c.id)?.address ?? null,
    },
    tokens: tokensForChain(c.id).map((t) => ({
      address: t.address,
      symbol: t.symbol,
      name: t.name,
      decimals: t.decimals,
      kind: t.kind,
    })),
  }))
  return {
    ok: true,
    feature: feature ?? 'all',
    count: networks.length,
    networks,
    notes: [
      'All chains are testnets. There are no mainnet endpoints in this server.',
      'Use "native" (or the chain nativeSymbol) for the gas coin and a token symbol or address for ERC-20s.',
    ],
  }
}

export async function getBalances(params: { address: string; chainIds?: number[]; includeZero?: boolean }) {
  const owner = addr(params.address, 'address')
  const ids = params.chainIds?.length
    ? params.chainIds
    : [11155111, 84532, 421614, 11155420, 5042002]
  if (ids.length > 12) throw new EngineError('too_many_chains', 'Ask for at most 12 chains per call.')
  const chains = await Promise.all(
    ids.map(async (chainId) => {
      try {
        const chain = requireChain(chainId)
        const client = clientFor(chainId)
        const nativeRaw = await client.getBalance({ address: owner })
        const tokens: Array<Record<string, unknown>> = []
        const errors: Array<{ token: string; error: string }> = []
        await Promise.all(
          tokensForChain(chainId).map(async (t) => {
            try {
              const raw = await client.readContract({
                address: t.address,
                abi: parseAbi(['function balanceOf(address owner) view returns (uint256)']),
                functionName: 'balanceOf',
                args: [owner],
              })
              if (raw === 0n && !params.includeZero) return
              tokens.push({
                address: t.address,
                symbol: t.symbol,
                name: t.name,
                kind: t.kind,
                decimals: t.decimals,
                raw: raw.toString(),
                formatted: fmt(raw as bigint, t.decimals),
              })
            } catch (e) {
              errors.push({ token: t.address, error: errMsg(e) })
            }
          }),
        )
        tokens.sort((a, b) => (String(a.symbol).localeCompare(String(b.symbol))))
        return {
          chainId,
          name: chain.name,
          short: chain.short,
          native: {
            symbol: chain.viem.nativeCurrency.symbol,
            decimals: 18,
            raw: nativeRaw.toString(),
            formatted: fmt(nativeRaw, 18),
            ...(chain.nativeIsUsdc ? { note: 'Arc native gas asset is USDC (18-decimal native view); the ERC-20 USDC view is listed in tokens.' } : {}),
          },
          tokens,
          ...(errors.length ? { tokenErrors: errors } : {}),
        }
      } catch (e) {
        return {
          chainId,
          error: errMsg(e),
        }
      }
    }),
  )
  return { ok: true, address: owner, chains }
}

/* ───────────────────────── send ───────────────────────── */

const erc20TransferAbi = parseAbi(['function transfer(address to, uint256 amount) returns (bool)'])

export async function prepareSend(params: {
  chainId: number
  from: string
  token: string
  to: string
  amount: string
}) {
  const chain = requireChain(params.chainId)
  const from = addr(params.from, 'from')
  const to = addr(params.to, 'to')
  if (/^0x0{40}$/.test(to)) throw new EngineError('invalid_address', 'The zero address cannot receive tokens.')
  const token = resolveToken(params.chainId, params.token)
  const raw = parseAmount(params.amount, token.decimals, 'amount')
  const client = clientFor(params.chainId)
  const balance = await readBalanceSafe(client, token, from)
  const warnings: string[] = []
  const insufficient = balance != null && balance < raw
  if (insufficient) warnings.push(`Insufficient balance: ${fmt(balance!, token.decimals)} ${token.symbol} available, ${fmt(raw, token.decimals)} requested.`)
  let call: Call
  if (isNativeToken(token)) {
    call = { to, data: '0x', value: raw }
  } else {
    call = {
      to: token.address,
      data: encodeFunctionData({ abi: erc20TransferAbi, functionName: 'transfer', args: [to, raw] }),
      value: 0n,
    }
  }
  const tx = await makeTx(client, params.chainId, from, call, isNativeToken(token) ? `Send ${token.symbol} (native)` : `Transfer ${token.symbol}`, {
    estimate: !insufficient,
  })
  return {
    ok: true,
    action: 'send',
    chainId: params.chainId,
    chainName: chain.name,
    from,
    recipient: to,
    token: tokenJson(token),
    amount: { raw: raw.toString(), formatted: fmt(raw, token.decimals) },
    balance: balance == null ? null : { raw: balance.toString(), formatted: fmt(balance, token.decimals) },
    insufficientBalance: insufficient,
    transactions: [tx],
    warnings,
    instructions:
      'Sign and broadcast the transaction with the wallet at "from". Quantities are hex. Wait for the receipt; the recipient receives the full amount.',
  }
}

/* ───────────────────────── swap ───────────────────────── */

type AnyQuote = (SwapQuote & { venue: 'uniswap-v3' }) | (V2Quote & { venue: 'v2' })

export async function prepareSwap(params: {
  chainId: number
  from: string
  tokenIn: string
  tokenOut: string
  amountIn: string
  recipient?: string
  slippageBps?: number
}) {
  const chain = requireChain(params.chainId)
  const from = addr(params.from, 'from')
  const recipient = params.recipient ? addr(params.recipient, 'recipient') : from
  const slippageBps = params.slippageBps ?? 50
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > 5000) {
    throw new EngineError('invalid_slippage', 'slippageBps must be an integer between 0 and 5000 (0% to 50%).')
  }
  const tokenIn = resolveToken(params.chainId, params.tokenIn)
  const tokenOut = resolveToken(params.chainId, params.tokenOut)
  if (tokenIn.address.toLowerCase() === tokenOut.address.toLowerCase()) {
    throw new EngineError('same_token', 'tokenIn and tokenOut are the same asset.')
  }
  const amountIn = parseAmount(params.amountIn, tokenIn.decimals, 'amountIn')
  if (!chain.uniswap && !hasV2Dex(params.chainId)) {
    throw new EngineError('swap_unavailable', `${chain.name} has no verified swap venue in EBT.`)
  }
  const nativeIn = isNativeToken(tokenIn)
  const nativeOut = isNativeToken(tokenOut)
  const weth = WETH[params.chainId]
  if ((nativeIn || nativeOut) && !weth) {
    throw new EngineError('swap_unavailable', `${chain.name} has no wrapped-native token, so native swaps are not possible there.`)
  }
  const qIn = nativeIn ? weth! : tokenIn.address
  const qOut = nativeOut ? weth! : tokenOut.address
  const client = clientFor(params.chainId)
  const allowV3 = Boolean(chain.uniswap && !(chain.uniswap.kind === 'v1' && (nativeIn || nativeOut)))
  const [q3, q2] = await Promise.all([
    allowV3 ? quoteBest(client, chain, qIn, qOut, amountIn).catch(() => null) : Promise.resolve(null),
    hasV2Dex(params.chainId)
      ? quoteBestV2(client, params.chainId, qIn, qOut, amountIn, tokenIn.decimals, tokenOut.decimals).catch(() => null)
      : Promise.resolve(null),
  ])
  let quote: AnyQuote | null = null
  if (q3 && q2) quote = q3.amountOut >= q2.amountOut ? { ...q3, venue: 'uniswap-v3' } : { ...q2, venue: 'v2' }
  else if (q3) quote = { ...q3, venue: 'uniswap-v3' }
  else if (q2) quote = { ...q2, venue: 'v2' }
  if (!quote) {
    throw new EngineError(
      'no_quote',
      `No executable swap quote for ${tokenIn.symbol} to ${tokenOut.symbol} on ${chain.short}. Every verified fee tier/pool failed the fill check.`,
    )
  }
  const minOut = applySlippage(quote.amountOut, slippageBps)
  const balance = await readBalanceSafe(client, tokenIn, from)
  const warnings: string[] = []
  const insufficient = balance != null && balance < amountIn
  if (insufficient) warnings.push(`Insufficient balance: ${fmt(balance!, tokenIn.decimals)} ${tokenIn.symbol} available, ${fmt(amountIn, tokenIn.decimals)} requested.`)
  const spender = quote.venue === 'uniswap-v3' ? chain.uniswap!.router02 : quote.router
  let approvalNeeded = false
  const transactions: McpTx[] = []
  if (!nativeIn) {
    const allowance = await readAllowanceSafe(client, tokenIn, from, spender)
    approvalNeeded = allowance == null || allowance < amountIn
    if (approvalNeeded) {
      const approveTx = await makeTx(
        client,
        params.chainId,
        from,
        { to: tokenIn.address, data: buildApproveCalldata(spender, amountIn), value: 0n },
        `Approve ${tokenIn.symbol} for the swap (exact amount)`,
      )
      transactions.push(approveTx)
    }
  }
  const swapCall =
    quote.venue === 'uniswap-v3'
      ? buildSwapCalldata({
          chain,
          account: from,
          tokenIn: { address: nativeIn ? null : tokenIn.address, symbol: tokenIn.symbol, decimals: tokenIn.decimals },
          tokenOut: { address: nativeOut ? null : tokenOut.address, symbol: tokenOut.symbol, decimals: tokenOut.decimals },
          amountIn,
          amountOutMinimum: minOut,
          fee: quote.fee,
          recipient,
        })
      : buildV2SwapCalldata({
          chainId: params.chainId,
          dexName: quote.dexName,
          router: quote.router,
          nativeFnStyle: quote.nativeFnStyle,
          account: from,
          tokenIn: nativeIn ? null : tokenIn.address,
          tokenOut: nativeOut ? null : tokenOut.address,
          wrappedNative: quote.wrappedNative,
          amountIn,
          amountOutMinimum: minOut,
          path: quote.path,
          recipient,
        })
  transactions.push(
    await makeTx(
      client,
      params.chainId,
      from,
      { to: swapCall.to, data: swapCall.data, value: swapCall.value },
      `Swap ${tokenIn.symbol} to ${tokenOut.symbol}`,
      {
        estimate: !approvalNeeded && !insufficient,
        note: approvalNeeded
          ? 'Gas is filled by the wallet after the approval above is confirmed. Wait for that receipt before sending this transaction.'
          : undefined,
      },
    ),
  )
  return {
    ok: true,
    action: 'swap',
    chainId: params.chainId,
    chainName: chain.name,
    from,
    recipient,
    tokenIn: tokenJson(tokenIn),
    tokenOut: tokenJson(tokenOut),
    amountIn: { raw: amountIn.toString(), formatted: fmt(amountIn, tokenIn.decimals) },
    amountOut: { raw: quote.amountOut.toString(), formatted: fmt(quote.amountOut, tokenOut.decimals) },
    minAmountOut: { raw: minOut.toString(), formatted: fmt(minOut, tokenOut.decimals) },
    slippageBps,
    venue: quote.venue,
    ...(quote.venue === 'uniswap-v3'
      ? { feeTier: quote.fee, route: quote.route }
      : { dex: quote.dexName, router: quote.router, path: quote.path, route: quote.route }),
    priceImpactBps: quote.priceImpactBps,
    balanceIn: balance == null ? null : { raw: balance.toString(), formatted: fmt(balance, tokenIn.decimals) },
    insufficientBalance: insufficient,
    approvalNeeded,
    transactions,
    warnings,
    instructions:
      'Sign and broadcast each transaction in order from the wallet at "from" and wait for the receipt between steps. Approval is exact; the swap transaction carries the minimum output. Quantities are hex.',
  }
}


/* ───────────────────────── bridge ───────────────────────── */

type DirectKind = 'cctp' | 'across' | 'portal' | 'stargate' | 'arbitrum' | 'ccip'
const DIRECT_PRIORITY: Record<DirectKind, number> = {
  across: 0,
  cctp: 1,
  stargate: 2,
  ccip: 3,
  portal: 4,
  arbitrum: 5,
}

function isSupportedDirectRoute(r: RouteCandidate): r is RouteCandidate & { legs: [RouteLeg & { kind: DirectKind }] } {
  return r.legs.length === 1 && r.legs[0].kind in DIRECT_PRIORITY
}

function routeSummary(r: RouteCandidate) {
  return {
    id: r.id,
    type: r.type,
    legs: r.legs,
    inToken: { symbol: r.inToken.symbol, address: r.inToken.address, decimals: r.inToken.decimals },
    outToken: { symbol: r.outToken.symbol, address: r.outToken.address, decimals: r.outToken.decimals },
    txCount: r.txCount,
    label: r.label,
    detail: r.detail,
    preparedByMcp: isSupportedDirectRoute(r),
  }
}

function defaultDestToken(fromId: number, toId: number, inToken: TokenCfg): TokenCfg | null {
  const to = getChain(toId)
  if (!to) return null
  if (isNativeToken(inToken)) {
    if (to.nativeIsUsdc) return to.usdc ? findToken(toId, to.usdc) ?? null : null
    return nativeToken(toId)
  }
  if (inToken.kind === 'usdc' && to.usdc) return findToken(toId, to.usdc) ?? null
  return tokensForChain(toId).find((t) => t.symbol.toUpperCase() === inToken.symbol.toUpperCase()) ?? null
}

async function approveIfNeeded(
  client: PublicClient,
  chainId: number,
  owner: Address,
  token: TokenCfg,
  spender: Address,
  amount: bigint,
  step: string,
): Promise<{ tx?: McpTx; needed: boolean; allowanceKnown: boolean }> {
  const allowance = await readAllowanceSafe(client, token, owner, spender)
  if (allowance != null && allowance >= amount) return { needed: false, allowanceKnown: true }
  const tx = await makeTx(client, chainId, owner, { to: token.address, data: buildApproveCalldata(spender, amount), value: 0n }, step)
  return { tx, needed: true, allowanceKnown: allowance != null }
}

export async function prepareBridge(params: {
  fromChainId: number
  toChainId: number
  tokenIn: string
  tokenOut?: string
  amount: string
  from: string
  recipient?: string
  fast?: boolean
  routeId?: string
}) {
  const fromChain = requireChain(params.fromChainId)
  const toChain = requireChain(params.toChainId)
  if (params.fromChainId === params.toChainId) {
    throw new EngineError('same_chain', 'Use ebt_swap for same-chain swaps; bridge needs two different chains.')
  }
  const from = addr(params.from, 'from')
  const recipient = params.recipient ? addr(params.recipient, 'recipient') : from
  const tokenIn = resolveToken(params.fromChainId, params.tokenIn)
  const tokenOut = params.tokenOut
    ? resolveToken(params.toChainId, params.tokenOut)
    : defaultDestToken(params.fromChainId, params.toChainId, tokenIn)
  if (!tokenOut) {
    throw new EngineError(
      'token_out_required',
      `No default destination asset for ${tokenIn.symbol} on ${toChain.short}; pass tokenOut explicitly (see ebt_list_networks).`,
    )
  }
  const amountIn = parseAmount(params.amount, tokenIn.decimals, 'amount')
  const client = clientFor(params.fromChainId)
  const routes = findRoutes(params.fromChainId, params.toChainId, tokenIn, tokenOut)
  if (routes.length === 0) {
    throw new EngineError('no_route', noRouteReason(params.fromChainId, params.toChainId, tokenIn), {
      fromChainId: params.fromChainId,
      toChainId: params.toChainId,
      tokenIn: tokenIn.symbol,
      tokenOut: tokenOut.symbol,
      routes: [],
    })
  }
  const routeSummaries = routes.map(routeSummary)
  let selected: RouteCandidate | undefined
  if (params.routeId) {
    selected = routes.find((r) => r.id === params.routeId)
    if (!selected) throw new EngineError('unknown_route', `routeId "${params.routeId}" is not one of the found routes.`, { routes: routeSummaries })
    if (!isSupportedDirectRoute(selected)) {
      throw new EngineError('route_not_prepared', 'That route is not a direct single-leg route and cannot be prepared by MCP yet.', {
        routes: routeSummaries,
        chosen: routeSummary(selected),
      })
    }
  } else {
    const supported = routes
      .filter(isSupportedDirectRoute)
      .sort((a, b) => {
        const pa = DIRECT_PRIORITY[a.legs[0].kind]
        const pb = DIRECT_PRIORITY[b.legs[0].kind]
        return a.txCount - b.txCount || pa - pb
      })
    selected = supported[0]
    if (!selected) {
      throw new EngineError(
        'composite_route_only',
        'Only composite routes exist for this pair. MCP prepares direct bridge legs; use ebt_swap on the source chain first, then call ebt_bridge again, or call the web app.',
        { routes: routeSummaries },
      )
    }
  }
  const leg = selected.legs[0] as RouteLeg & { kind: DirectKind }
  const balance = await readBalanceSafe(client, tokenIn, from)
  const warnings: string[] = []
  const insufficient = balance != null && balance < amountIn
  if (insufficient) warnings.push(`Insufficient balance: ${fmt(balance!, tokenIn.decimals)} ${tokenIn.symbol} available, ${fmt(amountIn, tokenIn.decimals)} requested.`)
  const nativeIn = isNativeToken(tokenIn)
  const transactions: McpTx[] = []
  let provider: DirectKind = leg.kind
  let estimatedOutput = amountIn
  let quoteDetails: Record<string, unknown> = {}
  let followUp: Record<string, unknown> | undefined

  if (leg.kind === 'cctp') {
    if (!tokenIn.kind || tokenIn.kind !== 'usdc' || !fromChain.usdc || !toChain.usdc) {
      throw new EngineError('route_mismatch', 'CCTP requires native Circle USDC on both chains.')
    }
    const fast = params.fast ?? true
    const fees = await fetchCctpFees(fromChain.cctpDomain!, toChain.cctpDomain!)
    const bps = fast ? fees.fastBps : fees.standardBps
    const maxFee = maxFeeFor(amountIn, bps)
    estimatedOutput = amountIn > maxFee ? amountIn - maxFee : 0n
    const approval = await approveIfNeeded(
      client,
      params.fromChainId,
      from,
      tokenIn,
      CCTP_TOKEN_MESSENGER_V2,
      amountIn,
      `Approve ${tokenIn.symbol} for CCTP burn (exact amount)`,
    )
    if (approval.tx) transactions.push(approval.tx)
    const burn = await makeTx(
      client,
      params.fromChainId,
      from,
      {
        to: CCTP_TOKEN_MESSENGER_V2,
        data: encodeFunctionData({
          abi: tokenMessengerV2Abi,
          functionName: 'depositForBurn',
          args: buildDepositForBurnArgs({
            amount: amountIn,
            destDomain: toChain.cctpDomain!,
            recipient,
            burnToken: fromChain.usdc,
            maxFee,
            fast,
          }),
        }),
        value: 0n,
      },
      `Burn ${tokenIn.symbol} with Circle CCTP v2 (${fast ? 'fast' : 'standard'})`,
      {
        estimate: !approval.needed && !insufficient,
        note: approval.needed
          ? 'Wait for the approval receipt before sending this burn; the wallet fills gas after approval.'
          : undefined,
      },
    )
    transactions.push(burn)
    quoteDetails = {
      provider: 'cctp',
      fast,
      maxFeeBps: bps,
      maxFee: { raw: maxFee.toString(), formatted: fmt(maxFee, tokenIn.decimals) },
      feeBufferPct: 25,
      originDomain: fromChain.cctpDomain,
      destinationDomain: toChain.cctpDomain,
    }
    followUp = {
      afterTransaction: 'burn',
      tool: 'ebt_bridge_status',
      arguments: {
        sourceChainId: params.fromChainId,
        txHash: '<burn transaction hash>',
        kind: 'cctp',
        from,
      },
      description:
        'After the burn receipt, call ebt_bridge_status with the burn hash. Once Circle attests, it returns the destination receiveMessage transaction; no funds can be lost while waiting.',
    }
  } else if (leg.kind === 'across') {
    const expectedSpoke = ACROSS_SPOKE_POOLS[params.fromChainId]
    if (!expectedSpoke) throw new EngineError('route_mismatch', `No verified Across SpokePool on ${fromChain.short}.`)
    const symbol = leg.isNative ? nativeSymbolOf(params.fromChainId) : tokenIn.symbol
    const quote = await fetchAcrossFee({
      fromId: params.fromChainId,
      toId: params.toChainId,
      inputToken: leg.inToken,
      outputToken: leg.outToken,
      amount: amountIn,
      decimals: tokenIn.decimals,
      symbol,
    })
    if (quote.spokePool.toLowerCase() !== expectedSpoke.toLowerCase()) {
      throw new EngineError('route_mismatch', `Across returned an unexpected SpokePool ${quote.spokePool} (expected ${expectedSpoke}).`)
    }
    let approvalNeeded = false
    if (!leg.isNative) {
      const approval = await approveIfNeeded(
        client,
        params.fromChainId,
        from,
        tokenIn,
        expectedSpoke,
        amountIn,
        `Approve ${tokenIn.symbol} for Across SpokePool (exact amount)`,
      )
      if (approval.tx) {
        transactions.push(approval.tx)
        approvalNeeded = true
      }
    }
    const built = buildAcrossDepositCalldata({
      spokePool: expectedSpoke,
      depositor: from,
      recipient,
      inputToken: leg.inToken,
      outputToken: leg.outToken,
      inputAmount: amountIn,
      outputAmount: quote.outputAmount,
      destinationChainId: params.toChainId,
      exclusiveRelayer: quote.exclusiveRelayer,
      quoteTimestamp: quote.quoteTimestamp,
      fillDeadline: quote.fillDeadline,
      exclusivityDeadline: quote.exclusivityDeadline,
      isNative: leg.isNative,
    })
    transactions.push(
      await makeTx(
        client,
        params.fromChainId,
        from,
        { to: built.to, data: built.data, value: built.value },
        `Bridge ${tokenIn.symbol} with Across v3`,
        {
          estimate: !approvalNeeded && !insufficient,
          note: approvalNeeded
            ? 'Wait for the approval receipt before sending this deposit; the wallet fills gas after approval.'
            : undefined,
        },
      ),
    )
    estimatedOutput = quote.outputAmount
    quoteDetails = {
      provider: 'across',
      spokePool: expectedSpoke,
      totalFee: { raw: quote.totalFee.toString(), formatted: fmt(quote.totalFee, tokenIn.decimals) },
      estimatedFillTimeSec: quote.estimatedFillTimeSec,
      quoteTimestamp: quote.quoteTimestamp,
      fillDeadline: quote.fillDeadline,
    }
    followUp = {
      afterTransaction: 'deposit',
      tool: 'ebt_bridge_status',
      arguments: { sourceChainId: params.fromChainId, txHash: '<deposit transaction hash>', kind: 'across' },
      description: 'The Across relayer fills automatically. Poll ebt_bridge_status to see when it is filled.',
    }
  } else if (leg.kind === 'portal') {
    if (!nativeIn) throw new EngineError('route_mismatch', 'The canonical OP Stack portal route moves the native gas token only.')
    if (!getPortalAddress(toChain)) throw new EngineError('route_mismatch', `No OptimismPortal configured for ${toChain.name}.`)
    const built = buildOpDeposit({ toChainId: params.toChainId, recipient, mint: amountIn })
    transactions.push(
      await makeTx(
        client,
        params.fromChainId,
        from,
        { to: built.to, data: built.data, value: built.value },
        `Deposit ${tokenIn.symbol} through the canonical ${toChain.short} portal`,
        { estimate: !insufficient },
      ),
    )
    quoteDetails = { provider: 'portal', eta: 'about 1-3 minutes after L1 inclusion', claimRequired: false }
  } else if (leg.kind === 'stargate') {
    if (!nativeIn) throw new EngineError('route_mismatch', 'Stargate V2 route moves the native gas token only.')
    const sg = stargateEthPool(params.fromChainId, params.toChainId)
    if (!sg) throw new EngineError('route_mismatch', 'Stargate has no native pool for this pair.')
    const fee = await quoteStargateEth(client as never, sg.pool, sg.dstEid, recipient, amountIn)
    const built = buildStargateEthSend({
      pool: sg.pool,
      dstEid: sg.dstEid,
      to: recipient,
      amount: amountIn,
      nativeFee: fee,
      refund: from,
    })
    transactions.push(
      await makeTx(
        client,
        params.fromChainId,
        from,
        { to: built.to, data: built.data, value: built.value },
        `Bridge ${tokenIn.symbol} with Stargate v2`,
        { estimate: !insufficient },
      ),
    )
    quoteDetails = {
      provider: 'stargate',
      pool: sg.pool,
      dstEid: sg.dstEid,
      nativeFee: { raw: fee.toString(), formatted: fmt(fee, 18) },
      totalValue: { raw: built.value.toString(), formatted: fmt(built.value, 18) },
      claimRequired: false,
    }
    followUp = {
      afterTransaction: 'send',
      tool: 'ebt_bridge_status',
      arguments: { sourceChainId: params.fromChainId, txHash: '<send transaction hash>', kind: 'stargate' },
      description: 'LayerZero delivers to the destination pool automatically; poll ebt_bridge_status for delivery.',
    }
  } else if (leg.kind === 'arbitrum') {
    if (!nativeIn) throw new EngineError('route_mismatch', 'The Orbit route in EBT moves the native gas token only.')
    const cfg = orbitBridgeFor(params.toChainId)
    if (!cfg || cfg.parentChainId !== params.fromChainId) {
      throw new EngineError('route_mismatch', 'No verified Orbit bridge configuration for this pair.')
    }
    let l2
    try {
      l2 = clientFor(params.toChainId)
      const gas = await orbitGasParams(client, l2)
      const built = buildOrbitEthDeposit(cfg, recipient, amountIn, gas)
      transactions.push(
        await makeTx(
          client,
          params.fromChainId,
          from,
          { to: built.to, data: built.data, value: built.value },
          `Deposit ${tokenIn.symbol} into ${toChain.short} (Arbitrum Orbit)`,
          { estimate: !insufficient },
        ),
      )
      quoteDetails = {
        provider: 'arbitrum-orbit',
        inbox: cfg.inbox,
        maxSubmissionCost: gas.maxSubmissionCost.toString(),
        maxGas: gas.maxGas.toString(),
        gasPriceBid: gas.gasPriceBid.toString(),
        claimRequired: false,
      }
    } catch (e) {
      if (e instanceof EngineError) throw e
      throw new EngineError('orbit_quote_failed', `Could not quote the Orbit deposit: ${errMsg(e)}`)
    }
  } else if (leg.kind === 'ccip') {
    if (tokenIn.symbol !== 'CCIP-BnM') {
      throw new EngineError('route_mismatch', 'CCIP route in EBT supports CCIP-BnM only.')
    }
    const fromCcip = ccipFor(params.fromChainId)
    if (!fromCcip) throw new EngineError('route_mismatch', 'CCIP is not configured on the source chain.')
    const approval = await approveIfNeeded(
      client,
      params.fromChainId,
      from,
      tokenIn,
      fromCcip.router,
      amountIn,
      `Approve ${tokenIn.symbol} for the CCIP router (exact amount)`,
    )
    if (approval.tx) transactions.push(approval.tx)
    const fee = await quoteCcipFee(client, params.fromChainId, params.toChainId, leg.token, amountIn, recipient)
    const built = buildCcipSendCalldata({
      fromId: params.fromChainId,
      toId: params.toChainId,
      token: leg.token,
      amount: amountIn,
      recipient,
    })
    transactions.push(
      await makeTx(
        client,
        params.fromChainId,
        from,
        { to: built.to, data: built.data, value: fee },
        `Bridge ${tokenIn.symbol} with Chainlink CCIP`,
        {
          estimate: !approval.needed && !insufficient,
          note: approval.needed
            ? 'Wait for the approval receipt before sending this CCIP message; the wallet fills gas after approval.'
            : undefined,
        },
      ),
    )
    quoteDetails = {
      provider: 'ccip',
      router: fromCcip.router,
      fee: { raw: fee.toString(), formatted: fmt(fee, 18) },
      feeSymbol: fromChain.viem.nativeCurrency.symbol,
      claimRequired: false,
    }
  } else {
    throw new EngineError('route_not_prepared', `Unsupported bridge leg kind: ${String((leg as { kind?: string }).kind)}`)
  }

  return {
    ok: true,
    action: 'bridge',
    fromChainId: params.fromChainId,
    fromChainName: fromChain.name,
    toChainId: params.toChainId,
    toChainName: toChain.name,
    from,
    recipient,
    tokenIn: tokenJson(tokenIn),
    tokenOut: tokenJson(tokenOut),
    amountIn: { raw: amountIn.toString(), formatted: fmt(amountIn, tokenIn.decimals) },
    estimatedOutput: { raw: estimatedOutput.toString(), formatted: fmt(estimatedOutput, tokenOut.decimals) },
    provider,
    quote: quoteDetails,
    route: routeSummary(selected),
    routes: routeSummaries,
    balanceIn: balance == null ? null : { raw: balance.toString(), formatted: fmt(balance, tokenIn.decimals) },
    insufficientBalance: insufficient,
    transactions,
    ...(followUp ? { followUp } : {}),
    warnings,
    instructions:
      'Sign and broadcast each transaction in order from the wallet at "from" and wait for each receipt. Approval transactions are exact and must confirm before the following step. Quantities are hex.',
  }
}

export async function bridgeStatus(params: {
  sourceChainId: number
  txHash: string
  kind?: 'cctp' | 'across' | 'stargate'
  from?: string
}) {
  const source = requireChain(params.sourceChainId)
  const txHash = params.txHash.trim()
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) throw new EngineError('invalid_tx_hash', 'txHash must be a 0x-prefixed 32-byte transaction hash.')
  const kind = params.kind ?? 'cctp'
  const from = params.from ? addr(params.from, 'from') : undefined

  if (kind === 'across') {
    const state = await fetchAcrossStatus(params.sourceChainId, txHash)
    return {
      ok: true,
      kind,
      sourceChainId: params.sourceChainId,
      txHash,
      status: state.state === 'filled' ? 'complete' : state.state === 'pending' ? 'pending' : 'expired',
      detail: state.state === 'pending' ? state.detail : state.state === 'expired' ? state.detail : 'Across relayer filled the transfer.',
      ...(state.state === 'filled' ? { fillTx: state.fillTx ?? null } : {}),
    }
  }
  if (kind === 'stargate') {
    const delivered = await stargateDelivered(txHash)
    return {
      ok: true,
      kind,
      sourceChainId: params.sourceChainId,
      txHash,
      status: delivered ? 'complete' : 'pending',
      delivered,
      detail: delivered ? 'LayerZero reports the message delivered.' : 'LayerZero delivery is still pending; poll again.',
    }
  }
  if (source.cctpDomain == null) {
    throw new EngineError('not_cctp', `${source.short} has no CCTP domain; pass kind "across" or "stargate" if that was the bridge used.`)
  }
  const attestation = await fetchAttestation(source.cctpDomain, txHash)
  if (attestation.state === 'pending') {
    return {
      ok: true,
      kind: 'cctp',
      sourceChainId: params.sourceChainId,
      txHash,
      status: 'pending',
      detail: attestation.detail,
      retryAfterSec: 15,
    }
  }
  if (attestation.state === 'error') {
    return { ok: false, kind: 'cctp', sourceChainId: params.sourceChainId, txHash, status: 'error', detail: attestation.detail }
  }
  const message = attestation.message
  // CCTP message: 4-byte version, 4-byte sourceDomain, 4-byte destinationDomain (hex chars 18..26).
  const destDomain = Number.parseInt(message.slice(18, 26), 16)
  const dest = CHAINS.find((c) => c.cctpDomain === destDomain)
  if (!dest) throw new EngineError('unknown_destination', `Circle attestation names CCTP domain ${destDomain}, which is not in the EBT registry.`)
  const destClient = clientFor(dest.id)
  const used = await isMessageUsed(destClient, message)
  if (used) {
    return {
      ok: true,
      kind: 'cctp',
      sourceChainId: params.sourceChainId,
      destinationChainId: dest.id,
      destinationChainName: dest.name,
      txHash,
      status: 'complete',
      alreadyMinted: true,
      detail: 'The CCTP message was already received on the destination chain.',
    }
  }
  const data = buildReceiveMessageCalldata(message, attestation.attestation)
  let claimTx: McpTx | undefined
  if (from) {
    claimTx = await makeTx(
      destClient,
      dest.id,
      from,
      { to: CCTP_MESSAGE_TRANSMITTER_V2, data, value: 0n },
      `Mint USDC on ${dest.short} (CCTP receiveMessage)`,
    )
  }
  return {
    ok: true,
    kind: 'cctp',
    sourceChainId: params.sourceChainId,
    destinationChainId: dest.id,
    destinationChainName: dest.name,
    txHash,
    status: 'attested',
    detail: 'Circle attestation is ready. Sign the receiveMessage transaction on the destination chain to mint USDC to the recipient encoded in the burn.',
    ...(claimTx
      ? { transactions: [claimTx] }
      : {
          transaction: {
            step: `Mint USDC on ${dest.short} (CCTP receiveMessage)`,
            chainId: dest.id,
            to: CCTP_MESSAGE_TRANSMITTER_V2,
            data,
            value: '0x0',
            waitForReceipt: true,
            note: 'Pass "from" to get a gas estimate and a complete unsigned transaction.',
          },
        }),
    instructions: 'Sign and broadcast on the destination chain from any wallet; the mint recipient is fixed in the attested message.',
  }
}

/* ───────────────────────── auto-sweep ───────────────────────── */

function autoSweepAssetJson(a: Awaited<ReturnType<typeof readAutoSweepSnapshot>>['assets'][number], active: boolean) {
  const canSweep = active && a.balance != null && a.balance > 0n && a.allowance != null && a.allowance >= a.balance
  return {
    symbol: a.token.symbol,
    name: a.token.name,
    address: a.token.address,
    decimals: a.token.decimals,
    balance: a.balance == null ? null : { raw: a.balance.toString(), formatted: fmt(a.balance, a.token.decimals) },
    allowance: a.allowance == null ? null : { raw: a.allowance.toString(), formatted: fmt(a.allowance, a.token.decimals), state: approvalState(a.allowance) },
    canSweep,
  }
}

export async function autoSweepStatus(params: { chainId: number; source: string }) {
  const chain = requireChain(params.chainId)
  const deployment = autoSweepDeployment(params.chainId)
  if (!deployment) throw new EngineError('auto_sweep_unavailable', `Auto-Sweep is not deployed on ${chain.name}.`)
  const source = addr(params.source, 'source')
  const client = clientFor(params.chainId)
  const snap = await readAutoSweepSnapshot(client, params.chainId, source)
  let recentSweeps: unknown[] = []
  let recentSweepsError: string | undefined
  try {
    const events = await readAutoSweepSweeps(client, params.chainId, source, 10)
    recentSweeps = events.map((ev) => ({
      txHash: ev.txHash,
      blockNumber: ev.blockNumber.toString(),
      tokenAddress: ev.token,
      tokenSymbol: ev.tokenSymbol,
      amount: { raw: ev.amount.toString(), formatted: fmt(ev.amount, ev.tokenDecimals) },
      destination: ev.destination,
    }))
  } catch (e) {
    recentSweepsError = (e as Error)?.message || String(e)
  }
  return {
    ok: true,
    chainId: params.chainId,
    chainName: chain.name,
    contract: deployment.address,
    source,
    configured: snap.config.configured,
    active: snap.config.active,
    destination: snap.config.configured ? snap.config.destination : null,
    paused: snap.config.configured && !snap.config.active,
    assets: snap.assets.map((a) => autoSweepAssetJson(a, snap.config.active)),
    recentSweeps,
    ...(recentSweepsError ? { recentSweepsError } : {}),
    notes: [
      'Auto-Sweep moves ERC-20 balances only; the native gas coin is not swept.',
      'The keeper checks every ~5 minutes. Anyone can call sweep; funds only go to the destination the source set.',
      'Pause/resume and destination changes are signed by the source wallet and enforced by the contract.',
    ],
  }
}

function autoSweepTokenOrThrow(chainId: number, spec: string): TokenCfg {
  const token = resolveToken(chainId, spec)
  if (isNativeToken(token)) {
    throw new EngineError('native_not_supported', 'Auto-Sweep only supports ERC-20 tokens; the native gas coin cannot be swept.')
  }
  if (!tokensForChain(chainId).some((t) => t.address.toLowerCase() === token.address.toLowerCase())) {
    throw new EngineError('unknown_token', `${token.symbol} is not in the Auto-Sweep registry on this chain.`)
  }
  return token
}

export async function prepareAutoSweep(params: {
  chainId: number
  source: string
  action: 'setup' | 'pause' | 'resume' | 'sweep_now' | 'approve' | 'revoke' | 'change_destination'
  from?: string
  destination?: string
  tokens?: string[]
}) {
  const chain = requireChain(params.chainId)
  const deployment = autoSweepDeployment(params.chainId)
  if (!deployment) throw new EngineError('auto_sweep_unavailable', `Auto-Sweep is not deployed on ${chain.name}.`)
  const source = addr(params.source, 'source')
  const from = params.from ? addr(params.from, 'from') : source
  const sourceMustSign = ['setup', 'pause', 'resume', 'approve', 'revoke', 'change_destination'].includes(params.action)
  if (sourceMustSign && from.toLowerCase() !== source.toLowerCase()) {
    throw new EngineError('wrong_signer', 'This action must be signed by the source wallet; pass from equal to source.')
  }
  const client = clientFor(params.chainId)
  const snap = await readAutoSweepSnapshot(client, params.chainId, source)
  const transactions: McpTx[] = []
  const notes: string[] = []
  const tokenSpecs = params.tokens?.length ? params.tokens : []

  if (params.action === 'setup') {
    if (snap.config.configured) {
      throw new EngineError('already_configured', 'Auto-Sweep is already configured for this source on this network. Use change_destination, approve, or pause instead.')
    }
    const dest = checkDestination(params.destination ?? '', source)
    if (!dest.ok || !dest.address) throw new EngineError('invalid_destination', dest.error ?? 'Invalid destination wallet.')
    const chosen = tokenSpecs.length
      ? tokenSpecs.map((s) => autoSweepTokenOrThrow(params.chainId, s))
      : snap.assets.filter((a) => a.balance != null && a.balance > 0n).map((a) => a.token)
    if (chosen.length === 0) {
      throw new EngineError('no_tokens', 'No token balance found on this network. Pass tokens explicitly (symbols or addresses) to approve for future arrivals.')
    }
    const seen = new Set<string>()
    for (const token of chosen) {
      const key = token.address.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      const asset = snap.assets.find((a) => a.token.address.toLowerCase() === key)
      if (asset?.approval === 'max') continue
      const call = buildApproveTx(token.address, deployment.address, 2n ** 256n - 1n)
      transactions.push(
        await makeTx(
          client,
          params.chainId,
          from,
          { to: call.to, data: call.data, value: 0n },
          `Approve ${token.symbol} for Auto-Sweep (max allowance)`,
          { note: 'Ongoing allowance to the fixed-destination contract; revoke it any time to stop this token.' },
        ),
      )
    }
    const configure = buildConfigureTx(params.chainId, dest.address, true)
    transactions.push(
      await makeTx(client, params.chainId, from, { to: configure.to, data: configure.data, value: 0n }, 'Activate Auto-Sweep with the fixed destination'),
    )
    notes.push(
      'The destination is fixed on-chain by the source. The keeper and any caller can only sweep to this destination.',
      'Approvals use the maximum amount so future arrivals are covered; they are revocable on-chain.',
      'The contract has no admin and no upgrade path. Pause is enforced on-chain.',
      'ERC-20 only: the native gas coin is not swept.',
    )
    if (tokenSpecs.length === 0) notes.push('Tokens approved: every registry token with a nonzero balance at setup time. Pass tokens to choose explicitly.')
  } else if (params.action === 'pause' || params.action === 'resume') {
    if (!snap.config.configured) throw new EngineError('not_configured', 'Configure Auto-Sweep first.')
    const next = params.action === 'resume'
    const call = buildSetActiveTx(params.chainId, next)
    transactions.push(
      await makeTx(
        client,
        params.chainId,
        from,
        { to: call.to, data: call.data, value: 0n },
        next ? 'Resume Auto-Sweep' : 'Pause Auto-Sweep',
      ),
    )
    notes.push(next ? 'The contract active flag becomes true; the keeper will sweep again on its next check.' : 'The contract active flag becomes false; every sweep reverts until resumed. Existing approvals remain.')
  } else if (params.action === 'sweep_now') {
    if (!snap.config.configured) throw new EngineError('not_configured', 'Configure Auto-Sweep first.')
    if (!snap.config.active) throw new EngineError('paused', 'Auto-Sweep is paused on-chain. Resume it before sweeping.')
    const ready = snap.assets.filter(
      (a) => a.balance != null && a.balance > 0n && a.allowance != null && a.allowance >= a.balance,
    )
    if (ready.length === 0) {
      throw new EngineError('nothing_to_sweep', 'No approved token balance is ready to sweep right now.')
    }
    for (const a of ready) {
      const call = buildSweepTx(params.chainId, source, a.token.address)
      transactions.push(
        await makeTx(
          client,
          params.chainId,
          from,
          { to: call.to, data: call.data, value: 0n },
          `Sweep ${a.token.symbol} to the configured destination`,
          { note: from.toLowerCase() === source.toLowerCase() ? undefined : 'Caller pays gas; swept funds still go only to the source configured destination.' },
        ),
      )
    }
    notes.push('sweep is permissionless: the signer pays gas, and the contract sends the full balance only to the destination the source configured.')
  } else if (params.action === 'approve' || params.action === 'revoke') {
    if (!snap.config.configured) throw new EngineError('not_configured', 'Configure Auto-Sweep first.')
    if (tokenSpecs.length === 0) throw new EngineError('tokens_required', `Pass tokens (symbols or addresses) to ${params.action}.`)
    const seen = new Set<string>()
    for (const spec of tokenSpecs) {
      const token = autoSweepTokenOrThrow(params.chainId, spec)
      const key = token.address.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      const asset = snap.assets.find((a) => a.token.address.toLowerCase() === key)
      if (params.action === 'approve' && asset?.approval === 'max') {
        notes.push(`${token.symbol} already has the max Auto-Sweep allowance; skipped.`)
        continue
      }
      if (params.action === 'revoke' && asset?.approval === 'none') {
        notes.push(`${token.symbol} has no Auto-Sweep allowance; skipped.`)
        continue
      }
      const amount = params.action === 'approve' ? 2n ** 256n - 1n : 0n
      const call = buildApproveTx(token.address, deployment.address, amount)
      transactions.push(
        await makeTx(
          client,
          params.chainId,
          from,
          { to: call.to, data: call.data, value: 0n },
          params.action === 'approve'
            ? `Approve ${token.symbol} for Auto-Sweep (max allowance)`
            : `Revoke ${token.symbol} Auto-Sweep allowance`,
          params.action === 'approve' ? { note: 'Ongoing allowance; revoke any time.' } : undefined,
        ),
      )
    }
    if (transactions.length === 0) throw new EngineError('no_changes', notes.join(' ') || 'Nothing to change.')
  } else if (params.action === 'change_destination') {
    if (!snap.config.configured) throw new EngineError('not_configured', 'Configure Auto-Sweep first.')
    const dest = checkDestination(params.destination ?? '', source)
    if (!dest.ok || !dest.address) throw new EngineError('invalid_destination', dest.error ?? 'Invalid destination wallet.')
    if (dest.address.toLowerCase() === snap.config.destination.toLowerCase()) {
      throw new EngineError('same_destination', 'That is already the configured destination.')
    }
    const call = buildConfigureTx(params.chainId, dest.address, snap.config.active)
    const tx = await makeTx(
      client,
      params.chainId,
      from,
      { to: call.to, data: call.data, value: 0n },
      `Change Auto-Sweep destination to ${dest.address}`,
    )
    transactions.push(tx)
    notes.push(`The destination changes from ${snap.config.destination} to ${dest.address}. The active flag stays ${snap.config.active ? 'active' : 'paused'}.`)
  }

  return {
    ok: true,
    action: params.action,
    chainId: params.chainId,
    chainName: chain.name,
    contract: deployment.address,
    source,
    signer: from,
    configured: snap.config.configured,
    active: snap.config.active,
    destination: snap.config.configured ? snap.config.destination : null,
    transactions,
    notes,
    instructions:
      'Sign and broadcast each transaction in order from the wallet at "signer" and wait for the receipt between steps. Quantities are hex. Never share a private key with this server.',
  }
}

export { autoSweepChains }
