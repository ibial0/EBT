# ARCHITECTURE

## Shape

Static SPA (Vite + React + TypeScript) talking directly to public testnet RPCs, Circle's sandbox
Iris API, and the user's injected wallet. **No database and no custody in the web app.** Two
additive serverless pieces support automation without holding user keys: the stateless `/api/mcp`
function (reads, quotes, unsigned calldata only) and the GitHub Actions Auto-Sweep keeper for
immutable per-chain AutoSweep contracts. See "Serverless extensions" at the end.

```
        ┌──────────────────────────── EBT (browser) ────────────────────────────┐
        │  pages/  Overview · Bridge · Swap · CrossChain · Faucets · Activity   │
        │  components/  Layout+wallet · ChainSelect · TokenSelect · Timeline    │
        │  ─────────────────────────────  lib/  ─────────────────────────────  │
        │  guard.ts ── testnet allowlist + contract pinning (throws)           │
        │  cctp.ts      domains, ABIs, Iris fees, attestation polling          │
        │  uniswap.ts   QuoterV2 quotes, fee-tier best-of, price impact        │
        │  opstack.ts   OptimismPortal deposit for GIWA                        │
        │  swapExec.ts / bridgeExec.ts   exact calldata builders + send        │
        │  tracker.ts   attestation polling, resume after refresh              │
        │  activity.ts  localStorage store (useSyncExternalStore)              │
        └───────┬──────────────────────┬─────────────────────┬─────────────────┘
                │ eth_call / eth_send  │ HTTPS               │ wallet RPC
                ▼                      ▼                     ▼
          testnet RPCs           iris-api-sandbox        MetaMask/Rabby/…
      (sepolia, base, giwa, …)   .circle.com             (user signs)
```

## Adapter principle

Each provider is independent and exposes only what it genuinely supports:

| Adapter | Capability | Chain set |
| --- | --- | --- |
| `cctp` | burn-and-mint USDC + attestation | 17 EVM testnets |
| `uniswap` | exact-input single-hop swaps | 3 testnets |
| `opstack` | L1→L2 ETH deposit | Sepolia → GIWA |

Pages never call a provider directly for a *write*; they always go through `lib/*Exec.ts`, which
enforces `guard.ts` first. Reads (quotes, balances, fees) are plain viem reads wrapped in TanStack
Query.

## Data flow — a CCTP transfer

1. `fetchCctpFees(srcDomain, dstDomain)` → `minimumFee` in bps → `maxFeeFor(amount, bps)` (+25%).
2. `executeCctpBridge()` → allowance check → `approve(exact)` → `depositForBurn(7 args)`.
3. `addActivity()` writes the record with 4 steps (approve, burn, attestation, receive).
4. `startTracking()` polls `/v2/messages/{domain}` with backoff (6s → 30s cap, 40min ceiling) and
   stores `message`/`attestation` in the record.
5. `submitReceiveMessage()` on the destination MessageTransmitter completes the mint.

Because the record lives in `localStorage`, closing the tab does not lose the transfer: on load,
`resumeTracking()` restarts polling for anything unfinished.

## Data flow — a swap

1. `quoteBest()` → parallel `eth_call` to QuoterV2 for fee tiers 100/500/3000/10000, best amount out.
2. `priceImpactBps()` → factory `getPool` → `slot0()` + `token0()` → mid price, inverted when selling
   token1.
3. `buildSwapCalldata()` → single `exactInputSingle` (native in: sent with `value`; native out:
   `multicall([swap→ADDRESS_THIS, unwrapWETH9])`).
4. `executeSwap()` → allowance check → approve(exact) if needed → send → wait for receipt.

## Design decisions & why

- **No Uniswap Trading API**: it needs an API key; on-chain quotes need nothing and are the same
  source of truth. Cost: we implement the fee-tier scan ourselves (20 lines).
- **Manual `receiveMessage`** instead of Circle's Forwarding Service: one fewer third party, no
  extra fee, and the user sees exactly which transaction mints their USDC. Cost: one extra signature.
- **`localStorage` instead of a DB**: single-user tool, durable enough, zero infrastructure, easy to
  export/clear.
- **Vite instead of Next.js**: no SSR needed, no server routes needed (Iris has open CORS), much
  smaller attack surface and faster local iteration. Deploys as static files later.
- **Injected connectors only**: WalletConnect requires a Project ID; a single-user tool should not
  depend on a third-party account.

## Failure handling

| Failure | Behaviour |
| --- | --- |
| RPC down / rate limited | chain shows as down in Settings/Overview; quote query retries then surfaces the error |
| No pool liquidity | pair simply not offered, with an explicit message |
| Quote stale | re-fetched every 8–15s; min-out recomputed from the latest quote |
| Fee API down | fee field shows `fee API error`; bridging still possible with a standard (0 fee) transfer |
| Attestation slow | timeline says "pending" with the real status text, never a fake countdown |
| Wallet rejects | toast "You rejected the request in your wallet" |
| Destination tx reverts | step marked failed, record kept for inspection |

## Serverless extensions (Auto-Sweep and MCP)

```
agents ──Streamable HTTP──▶ api/mcp.js (Vercel function, stateless; bundled from server/mcp.ts)
                                └─ src/lib/mcpEngine.ts → routes.ts / uniswap.ts / dexV2.ts / across.ts / cctp.ts / autoSweepCore.ts
                                └─ returns unsigned transactions only (no key, no signing, testnet-only)

EbtAutoSweep.sol (immutable, no admin) on Sepolia, Base Sepolia, Arbitrum Sepolia
GitHub Actions keeper (every ~5 min) ──sweep(source, token)──▶ destination configured by source
```

- `server/mcp.ts` + `src/lib/mcpEngine.ts` expose EBT's existing route, quote and calldata builders to AI
  agents. The function has no database and no signing key; every write-shaped tool returns
  `{to,data,value,gas...}` for the agent's wallet. `docs/MCP.md` is the tool and client reference.
- Auto-Sweep's contract (`contracts/EbtAutoSweep.sol`, addresses in `src/config/autoSweep.ts`)
  stores one destination and one on-chain `active` flag per source. `sweep(source, token)` is
  permissionless and can only transfer the source's balance to that configured destination; there
  is no owner, upgrade path or arbitrary call. Only the source can configure its destination or
  pause/resume. ERC-20 only; approvals are max-allowance and revocable.
- `.github/workflows/auto-sweep.yml` runs `scripts/auto-sweep-keeper.ts` with a testnet-only gas key
  from the `EBT_KEEPER_KEY` GitHub Actions secret. The keeper scans configured sources and calls
  `sweep` for registry tokens with both balance and allowance. Because `sweep` is permissionless,
  the keeper is an availability convenience, not a trust assumption; the Settings "Sweep now"
  button and MCP `ebt_auto_sweep_prepare` build the same call.
- The Settings Auto-Sweep card (`src/components/AutoSweepPanel.tsx`) reads on-chain config,
  balances, allowances and `Swept` events, and builds setup/pause/resume/approve/revoke/sweep
  transactions through `src/lib/autoSweepCore.ts`.
