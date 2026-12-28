/**
 * EBT remote MCP server (Streamable HTTP, stateless) at /api/mcp.
 *
 * Agents get the same route/quote/calldata engine the EBT website uses. Every write-shaped tool
 * returns unsigned transactions only; this server never signs, never holds keys and never
 * broadcasts. Testnet chains only. See README "MCP server" for client configuration.
 */
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { toNodeHandler } from '@modelcontextprotocol/node'
import { z } from 'zod'
import {
  EngineError,
  autoSweepStatus,
  bridgeStatus,
  getBalances,
  listNetworks,
  prepareAutoSweep,
  prepareBridge,
  prepareSend,
  prepareSwap,
} from '../src/lib/mcpEngine'

export const config = { maxDuration: 60 }

const VERSION = '0.71.0'

function ok(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data) }] }
}

function fail(e: unknown) {
  if (e instanceof EngineError) {
    return {
      isError: true,
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify({ ok: false, error: { code: e.code, message: e.message, ...(e.details !== undefined ? { details: e.details } : {}) } }),
        },
      ],
    }
  }
  const err = e as { shortMessage?: string; message?: string }
  console.error('[ebt-mcp] tool error:', err?.shortMessage || err?.message || String(e))
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify({
          ok: false,
          error: { code: 'internal_error', message: err?.shortMessage || err?.message || 'Unexpected error in the EBT MCP engine.' },
        }),
      },
    ],
  }
}

const READ_ONLY = { readOnlyHint: true, openWorldHint: true } as const
const PREPARE = { readOnlyHint: true, destructiveHint: false, openWorldHint: true } as const

const CHAIN_DESC = 'EVM testnet chain id from ebt_list_networks (EBT is testnet-only).'
const ADDRESS_DESC = '0x-prefixed EVM address.'
const TOKEN_DESC = 'Token symbol or 0x address from ebt_list_networks, or "native" for the gas coin (Arc: native maps to its USDC ERC-20 interface).'
const TX_OUTPUT_NOTE =
  'Write-shaped tools only build unsigned transactions: {transaction|transactions: [{step, chainId, from, to, data, value, gas?, maxFeePerGas?, maxPriorityFeePerGas?, waitForReceipt}]}. Quantities are hex. Sign and broadcast with the wallet at "from"; the server never signs or sends.'

export const mcp = createMcpHandler(
  () => {
    const server = new McpServer({ name: 'ebt', version: VERSION })

    server.registerTool(
      'ebt_list_networks',
      {
        title: 'List EBT testnet networks and tokens',
        description:
          'Discover EBT’s allowlisted testnet chains, their verified tokens, swap venues, bridge rails and Auto-Sweep contract. Start here to find chain ids and exact token symbols. Filter by feature to keep the response small. Read-only.',
        inputSchema: z.object({
          feature: z.enum(['swap', 'bridge', 'auto_sweep']).optional().describe('Optional filter: only chains supporting this feature.'),
        }),
        annotations: READ_ONLY,
      },
      async (args) => {
        try {
          return ok(listNetworks(args.feature))
        } catch (e) {
          return fail(e)
        }
      },
    )

    server.registerTool(
      'ebt_get_balances',
      {
        title: 'Read native and token balances',
        description:
          'Read native gas-coin and verified ERC-20 balances for an address on EBT testnets. Defaults to Ethereum Sepolia, Base Sepolia, Arbitrum Sepolia, OP Sepolia and Arc Testnet. RPC read failures are reported per token/chain, never as zero. Read-only.',
        inputSchema: z.object({
          address: z.string().describe(ADDRESS_DESC),
          chainIds: z.array(z.number().int()).max(12).optional().describe('Optional chain ids (max 12). Omit for the five default testnets.'),
          includeZero: z.boolean().optional().describe('Include zero-balance registry tokens. Default false.'),
        }),
        annotations: READ_ONLY,
      },
      async (args) => {
        try {
          return ok(await getBalances(args))
        } catch (e) {
          return fail(e)
        }
      },
    )

    server.registerTool(
      'ebt_send',
      {
        title: 'Prepare a native or ERC-20 send',
        description:
          `Build an unsigned transfer of a native coin or verified ERC-20 from "from" to "to" on one testnet. Returns a ready-to-sign transaction with gas fields and balance warnings. ${TX_OUTPUT_NOTE}`,
        inputSchema: z.object({
          chainId: z.number().int().describe(CHAIN_DESC),
          from: z.string().describe(`Sender wallet address (will sign). ${ADDRESS_DESC}`),
          token: z.string().describe(TOKEN_DESC),
          to: z.string().describe(`Recipient address. ${ADDRESS_DESC}`),
          amount: z.string().describe('Human decimal amount, e.g. "0.5" (not raw units).'),
        }),
        annotations: PREPARE,
      },
      async (args) => {
        try {
          return ok(await prepareSend(args))
        } catch (e) {
          return fail(e)
        }
      },
    )

    server.registerTool(
      'ebt_swap',
      {
        title: 'Quote and prepare a testnet swap',
        description:
          `Quote the same verified Uniswap v3 / v2 venues as the EBT Swap page and build the exact unsigned transactions. Includes an exact approval step only when the router allowance is short; approval must confirm before the swap. Supports a different recipient. ${TX_OUTPUT_NOTE}`,
        inputSchema: z.object({
          chainId: z.number().int().describe(CHAIN_DESC),
          from: z.string().describe(`Wallet address that signs and pays. ${ADDRESS_DESC}`),
          tokenIn: z.string().describe(TOKEN_DESC),
          tokenOut: z.string().describe(TOKEN_DESC),
          amountIn: z.string().describe('Human decimal amount of tokenIn, e.g. "1.5".'),
          recipient: z.string().optional().describe('Optional output recipient (defaults to from).'),
          slippageBps: z.number().int().min(0).max(5000).optional().describe('Slippage tolerance in basis points. Default 50 (0.5%).'),
        }),
        annotations: PREPARE,
      },
      async (args) => {
        try {
          return ok(await prepareSwap(args))
        } catch (e) {
          return fail(e)
        }
      },
    )

    server.registerTool(
      'ebt_bridge',
      {
        title: 'Quote and prepare a testnet bridge',
        description:
          `Find verified bridge routes between two EBT testnets and prepare the unsigned transaction(s) for one direct route. Uses the same route engine as the EBT Bridge page: Across v3, Circle CCTP v2, canonical OP Stack portal, Arbitrum Orbit native deposit, Stargate v2 native pool, and Chainlink CCIP. Returns all routes found, picks the fastest supported direct route unless routeId is given, and returns a followUp instruction for claims/status when needed. Only single-leg direct routes are prepared; composites return their route list with a clear reason. ${TX_OUTPUT_NOTE}`,
        inputSchema: z.object({
          fromChainId: z.number().int().describe(CHAIN_DESC),
          toChainId: z.number().int().describe(CHAIN_DESC),
          tokenIn: z.string().describe(TOKEN_DESC),
          tokenOut: z.string().optional().describe('Destination token symbol/address. Omit to infer the same asset (native, USDC, or same symbol).'),
          amount: z.string().describe('Human decimal amount of tokenIn.'),
          from: z.string().describe(`Sender wallet address. ${ADDRESS_DESC}`),
          recipient: z.string().optional().describe('Optional destination recipient (defaults to from).'),
          fast: z.boolean().optional().describe('CCTP only: fast transfer (default true) vs standard.'),
          routeId: z.string().optional().describe('Optional route id from a previous response or route list.'),
        }),
        annotations: PREPARE,
      },
      async (args) => {
        try {
          return ok(await prepareBridge(args))
        } catch (e) {
          return fail(e)
        }
      },
    )

    server.registerTool(
      'ebt_bridge_status',
      {
        title: 'Check a bridge transfer and get the claim transaction',
        description:
          'Poll a submitted bridge transaction. For CCTP (kind "cctp"), fetch the Circle attestation; when attested, return the destination receiveMessage transaction (pass "from" for gas estimation). For Across ("across") and Stargate ("stargate") report fill/delivery status. Read-only; the returned claim transaction is unsigned.',
        inputSchema: z.object({
          sourceChainId: z.number().int().describe(CHAIN_DESC),
          txHash: z.string().describe('Source-chain transaction hash (0x + 64 hex chars).'),
          kind: z.enum(['cctp', 'across', 'stargate']).optional().describe('Bridge kind. Default "cctp".'),
          from: z.string().optional().describe('Optional signer address on the destination chain for gas estimation of a CCTP claim.'),
        }),
        annotations: READ_ONLY,
      },
      async (args) => {
        try {
          return ok(await bridgeStatus(args))
        } catch (e) {
          return fail(e)
        }
      },
    )

    server.registerTool(
      'ebt_auto_sweep_status',
      {
        title: 'Read Auto-Sweep status',
        description:
          'Read an EBT Auto-Sweep configuration for a source wallet on one testnet: active/paused flag, fixed destination, per-token balances and allowances, whether each token can be swept now, and recent on-chain sweep events. Read-only.',
        inputSchema: z.object({
          chainId: z.number().int().describe(CHAIN_DESC),
          source: z.string().describe(`Source wallet address whose Auto-Sweep config to read. ${ADDRESS_DESC}`),
        }),
        annotations: READ_ONLY,
      },
      async (args) => {
        try {
          return ok(await autoSweepStatus(args))
        } catch (e) {
          return fail(e)
        }
      },
    )

    server.registerTool(
      'ebt_auto_sweep_prepare',
      {
        title: 'Prepare Auto-Sweep transactions',
        description:
          `Prepare unsigned Auto-Sweep transactions for one source wallet. Actions: setup (approve selected tokens with max revocable allowance, then configure the fixed destination and activate), pause, resume, sweep_now (permissionless trigger; signer pays gas), approve, revoke, change_destination. Source-only actions require from == source. ${TX_OUTPUT_NOTE}`,
        inputSchema: z.object({
          chainId: z.number().int().describe(CHAIN_DESC),
          source: z.string().describe(`Wallet whose balance is swept. ${ADDRESS_DESC}`),
          action: z.enum(['setup', 'pause', 'resume', 'sweep_now', 'approve', 'revoke', 'change_destination']).describe('Auto-Sweep action to prepare.'),
          from: z.string().optional().describe('Signer address. Required to equal source for source-only actions; for sweep_now any signer is allowed.'),
          destination: z.string().optional().describe('Required for setup and change_destination: fixed destination wallet address.'),
          tokens: z.array(z.string()).optional().describe('Token symbols or addresses to approve/revoke; for setup, defaults to registry tokens with a nonzero balance.'),
        }),
        annotations: PREPARE,
      },
      async (args) => {
        try {
          return ok(await prepareAutoSweep(args))
        } catch (e) {
          return fail(e)
        }
      },
    )

    return server
  },
  { legacy: 'stateless', responseMode: 'json' },
)

const nodeHandler = toNodeHandler(mcp)

const buckets = new Map<string, { at: number; count: number }>()
function limited(req: { headers: Record<string, string | string[] | undefined> }): boolean {
  if ((req.headers['x-vercel-cron'] ?? '') !== '') return false
  const raw = req.headers['x-forwarded-for']
  const ip = (Array.isArray(raw) ? raw[0] : raw ?? 'unknown').split(',')[0].trim()
  const now = Date.now()
  const bucket = buckets.get(ip)
  if (!bucket || now - bucket.at > 60_000) {
    buckets.set(ip, { at: now, count: 1 })
    if (buckets.size > 2000) {
      for (const [key, value] of buckets) if (now - value.at > 60_000) buckets.delete(key)
    }
    return false
  }
  bucket.count += 1
  return bucket.count > 100
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID')
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id, MCP-Protocol-Version')
  if (req.method === 'OPTIONS') {
    res.statusCode = 204
    return res.end()
  }
  if (req.method === 'POST' && limited(req)) {
    res.statusCode = 429
    res.setHeader('content-type', 'application/json')
    res.setHeader('retry-after', '60')
    return res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Rate limit exceeded; retry in a minute.' } }))
  }
  try {
    return await nodeHandler(req, res, req.body)
  } catch (e) {
    console.error('[ebt-mcp] transport error:', (e as Error)?.message || String(e))
    if (!res.headersSent) {
      res.statusCode = 500
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal server error' } }))
    }
  }
}
