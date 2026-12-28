# EBT MCP server

EBT exposes its testnet route, quote and calldata engine to AI agents through a remote
**Streamable HTTP MCP** server.

- **Endpoint:** `https://ebt-swap.vercel.app/api/mcp`
- **Transport:** Streamable HTTP, stateless, one request per invocation
- **Auth:** none (public read/prepare tools only; no account or key is ever requested)
- **Scope:** testnets listed by `ebt_list_networks` only. Mainnet ids are rejected before any
  calldata is built.
- **No signing:** the server holds no private key and never signs or broadcasts. Every write-shaped
  tool returns **unsigned transactions** for the agent's own wallet to sign. Do not paste a private
  key into a tool call; the server will never ask for one.

The server wraps the same functions the website uses (`src/lib/routes.ts`, `uniswap.ts`,
`dexV2.ts`, `across.ts`, `cctp.ts`, `autoSweepCore.ts`), so quotes and calldata are produced by one
engine, not a second implementation. MCP code lives in `server/mcp.ts` (bundled to `api/mcp.js`) and `src/lib/mcpEngine.ts`.

## Connect a client

The URL must include `/api/mcp`. HTTPS only.

| Client | Setup |
| --- | --- |
| Claude (web/desktop) | Settings → Connectors → Add custom connector, URL above, Authentication **No sign-in** |
| Claude Code | `claude mcp add --transport http ebt https://ebt-swap.vercel.app/api/mcp` |
| Cursor | `~/.cursor/mcp.json`: `{"mcpServers":{"ebt":{"url":"https://ebt-swap.vercel.app/api/mcp"}}}` |
| VS Code | `.vscode/mcp.json`: `{"servers":{"ebt":{"type":"http","url":"https://ebt-swap.vercel.app/api/mcp"}}}` |
| Antigravity | `~/.gemini/config/mcp_config.json`: `{"mcpServers":{"ebt":{"serverUrl":"https://ebt-swap.vercel.app/api/mcp"}}}` |
| Codex CLI | `codex mcp add ebt --url https://ebt-swap.vercel.app/api/mcp` |
| OpenCode | `opencode mcp add ebt --url https://ebt-swap.vercel.app/api/mcp` |
| Hermes Agent | `hermes mcp add ebt --url https://ebt-swap.vercel.app/api/mcp --connect-timeout 30`, then `hermes mcp test ebt` |
| Other Streamable HTTP clients | Add a remote server with the full URL and no auth |

Smoke test from a terminal:

```bash
curl -sS -X POST https://ebt-swap.vercel.app/api/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"curl","version":"1"}}}'
```

## Tools

| Tool | What it does |
| --- | --- |
| `ebt_list_networks` | Allowlisted testnets, features, verified tokens, Auto-Sweep contracts. Optional `feature: swap \| bridge \| auto_sweep`. Start here for chain ids and symbols. |
| `ebt_get_balances` | Native + verified ERC-20 balances for an address. Defaults to Sepolia, Base Sepolia, Arbitrum Sepolia, OP Sepolia, Arc Testnet. RPC failures are reported per token/chain, never as zero. |
| `ebt_send` | Build an unsigned native or ERC-20 transfer with gas fields and balance warnings. |
| `ebt_swap` | Live Uniswap v3 / verified v2 quote + unsigned approval (only when allowance is short) and swap transactions. Supports a different `recipient` and `slippageBps` (default 50). |
| `ebt_bridge` | All verified routes from the route engine, then the unsigned transaction plan for one **direct** route. Supports Across v3, Circle CCTP v2, canonical OP Stack portal, Arbitrum Orbit native deposit, Stargate v2 native pool and Chainlink CCIP. `routeId` selects a specific route. |
| `ebt_bridge_status` | Poll a submitted bridge tx: Circle attestation + CCTP `receiveMessage` claim transaction, Across fill status, or Stargate delivery. |
| `ebt_auto_sweep_status` | Read Auto-Sweep config, fixed destination, per-token balances/allowances and recent on-chain sweeps for a source wallet. |
| `ebt_auto_sweep_prepare` | Build unsigned transactions for Auto-Sweep: `setup`, `pause`, `resume`, `sweep_now`, `approve`, `revoke`, `change_destination`. |

All tools are annotated `readOnlyHint: true`: they read chain/API data and build calldata, but never
mutate state or move funds by themselves.

### Transaction format

```json
{
  "step": "Approve USDC for the swap (exact amount)",
  "chainId": 11155111,
  "from": "0x...",
  "to": "0x...",
  "data": "0x...",
  "value": "0x0",
  "gas": "0x2abae",
  "maxFeePerGas": "0x...",
  "maxPriorityFeePerGas": "0x...",
  "waitForReceipt": true
}
```

- `value`, `gas`, `maxFeePerGas`, `maxPriorityFeePerGas` are hex quantities. Sign and broadcast
  from the wallet at `from`.
- Wallet token amounts (`amount`, `balance`, `minAmountOut`, `estimatedOutput`, ...) expose both
  `raw` (decimal string, base units) and `formatted` (human units).
- Sign transactions **in order** and wait for each receipt before the next. If an approval is
  required, the following swap/bridge transaction has no `gas` field on purpose: the wallet fills
  gas after the approval is confirmed.
- Errors are returned with `isError: true` and a JSON body
  `{ "ok": false, "error": { "code", "message", "details?" } }` (for example `unknown_chain`,
  `unknown_token`, `same_token`, `no_quote`, `no_route`, `composite_route_only`, `wrong_signer`,
  `invalid_destination`).
- `insufficientBalance` / `warnings` are advisory; preparation still returns the quote and calldata
  so an agent can show it before funding a wallet. Do not broadcast when a warning says the amount
  exceeds the balance.

### Typical agent flows

**Swap** (`USDC → WETH` on Sepolia):

1. `ebt_swap {chainId:11155111, from, tokenIn:"USDC", tokenOut:"WETH", amountIn:"1"}`
2. Sign the approval (if present). Wait for its receipt.
3. Sign the swap. Wait for its receipt. Verify with `ebt_get_balances`.

**Bridge, auto-fill routes** (Across, OP portal, Orbit, Stargate, CCIP):

1. `ebt_bridge {fromChainId:11155111, toChainId:84532, tokenIn:"ETH", tokenOut:"ETH", amount:"0.0001", from}`
2. Sign the returned transaction(s) in order and wait for the receipt.
3. If `followUp` is present, poll `ebt_bridge_status` with the source transaction hash (and `kind`).

**Bridge, CCTP v2 USDC (burn → attest → claim):**

1. `ebt_bridge {..., tokenIn:"USDC", tokenOut:"USDC", routeId:"cctp-11155111-84532"}`
2. Sign approval (if any) then the burn transaction; keep the **burn** hash (not the approval hash).
3. Poll `ebt_bridge_status {sourceChainId:11155111, txHash:<burnHash>, kind:"cctp", from}`. While
   `status` is `pending`, wait `retryAfterSec` and poll again.
4. When `status` is `attested`, sign the returned destination-chain `receiveMessage` transaction.
5. Calling `ebt_bridge_status` again returns `status:"complete", alreadyMinted:true`.

**Auto-Sweep** (source wallet must sign setup/pause/approve/revoke):

1. `ebt_auto_sweep_status {chainId, source}` to see current config and allowances.
2. `ebt_auto_sweep_prepare {chainId, source, action:"setup", destination, tokens:["USDC"]}`.
3. Sign the approve transaction(s), wait for each receipt, then sign the activation transaction.
4. `pause` / `resume` flip the on-chain active flag. `revoke` sends `approve(0)`. `sweep_now`
   builds the permissionless `sweep` call (the signer pays gas; funds still go only to the fixed
   destination).

## Auto-Sweep background

- Feature name: **Auto-Sweep**; contract: `EbtAutoSweep` (`contracts/EbtAutoSweep.sol`).
- Deployed testnet addresses live in `src/config/autoSweep.ts`.
- Each source sets one fixed destination; `sweep(source, token)` is permissionless and can only send
  to that destination. There is no admin and no upgrade path.
- Pause/resume is enforced on-chain (`active` flag). Revoking a token allowance stops that token.
- ERC-20 only: the native gas coin is not swept.
- Automatic runs are performed by `.github/workflows/auto-sweep.yml` every ~5 minutes using a
  testnet-only keeper key stored in the repository's GitHub Actions secret `EBT_KEEPER_KEY`.
  Anyone can call `sweep`, so the keeper is a convenience, not a trust assumption. If the keeper is
  unavailable, the Settings panel's **Sweep now** button or `ebt_auto_sweep_prepare` with
  `action:"sweep_now"` works the same way.

## Limits

- No signing, broadcasting, custody, or key handling. The agent's wallet executes.
- Direct bridge legs only: composite routes (for example swap + bridge) are returned in `routes`
  with `preparedByMcp:false` and a clear `composite_route_only` error. Use `ebt_swap` then
  `ebt_bridge`, or the web app.
- EVM testnets only; non-EVM networks are not exposed through MCP.
- Public testnet RPCs and Circle/Across APIs are used; a slow or rate-limited upstream is reported
  as a warning/error, never a fabricated quote.
- Basic abuse limit: 100 HTTP POSTs per IP per minute. Responses use `no-store`.

## Local verification

```bash
npm install
npm run mcp:dev                      # builds server/mcp.ts and serves http://127.0.0.1:8792/
MCP_URL=http://127.0.0.1:8792/ npm run -s test:mcp
```

Against the deployed server:

```bash
MCP_URL=https://ebt-swap.vercel.app/api/mcp npm run -s test:mcp
```

`scripts/mcp-check.mjs` exercises `initialize`, `tools/list`, all eight tools, the unsigned
transaction shapes, CCTP follow-up, Auto-Sweep preparation and the main error paths. It never
signs or sends.
