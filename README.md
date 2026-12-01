  # EBT  Easy Bridge Testnet

**Bridge, swap and track. Every testnet, one console.**

EBT is a browser console for testnet assets: it reads balances from every supported chain,
quotes real routes, signs with your own wallet, and keeps a local ledger of what you did. Keys
never leave the wallet extension.

**Live demo:** https://ebt-swap.vercel.app

[![live demo](https://img.shields.io/badge/demo-ebt--swap.vercel.app-6b7cff)](https://ebt-swap.vercel.app)
[![testnet only](https://img.shields.io/badge/network-testnet%20only-6b7cff)](#what-it-is-not)
[![license MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![stack](https://img.shields.io/badge/React%2019%20%2B%20Vite%20%2B%20wagmi-0b0f1a)](#quick-start)

![Bridge on a desktop, ETH from Sepolia to Base Sepolia](docs/screenshots/04-bridge-dark.png)

## What it is

| Area | What you can do |
| --- | --- |
| Portfolio | One total across 83 active testnets, per token and per chain |
| Bridge | Find a route, read the fee and ETA, sign once, claim when the destination needs it |
| Swap | Uniswap v3 plus any custom V2 DEX you add, with price impact and a minimum received |
| Faucets | Jump straight to the faucet of the chain you are short on |
| Activity | Local ledger of every transfer started from this browser, with a recover path |
| Settings | Theme, wallets, custom DEX and token imports, all stored on device |

## What it is not

- **Not mainnet.** Every chain, token and RPC in this build is a testnet. Nothing here moves real value.
- **Not a wallet.** EBT never sees a seed phrase or a private key. Your wallet signs everything.
- **Not financial advice.** Testnet tokens have no price. Fiat numbers are display-only estimates.

## Overview

![Operations overview](docs/screenshots/03-overview-dark.png)

The landing screen is the live registry: every RPC probed, every route counted, and the chains
that have no verified provider listed as such instead of hidden. Numbers move when a provider
moves.

## Portfolio

![Portfolio overview in light mode](docs/screenshots/01-portfolio-light.png)

- The headline is the sum of every supported chain for the connected wallets. Disconnect one and
  the number drops, because it is the total of what is connected right now.
- The **rings** show each asset's share of the portfolio. They have no dollar target: whatever the
  portfolio holds, shares add up to 100%, so the biggest holding fills the most.
- The **chart** plots only readings this browser has recorded. A first visit shows one dot on a
  dashed guide instead of an invented flat line, and the line fills in as you come back.
- Assets that cannot be verified on-chain stay in their own group with no price, so a spam token
  cannot borrow the price or the logo of a real one.
- **Tokens** lists everything per chain, with a manual **Import ERC-20** for anything the indexer
  missed. **Recovery** finds assets that arrived without being listed.
- The refresh button doubles as the scan indicator: a ring and a percentage fill in place, so the
  page never jumps while chains are answering.

![Tokens tab](docs/screenshots/02-tokens-light.png)

### Sending and receiving

- Sending is enabled for EVM accounts and validates the destination against the wallet family you
  picked, so a Solana field says "not a valid Solana address" instead of an EVM error.
- Non-EVM accounts are **receive-only** in this build. The send picker does not offer them, and the
  token sheet explains the limitation instead of hiding it behind a dead button.
- The address sheet has **copy** and **QR** views, and a paste is checked as you type.

## Bridge

![Bridge route and quote](docs/screenshots/04-bridge-dark.png)

1. Pick the source chain and asset (the amount field shows your balance).
2. Pick the destination chain and asset. EBT scans the routes it knows and picks the cheapest.
3. Read **You receive**, the route badge, the relayer, the ETA and the slippage you are willing to
   take. If a quote cannot be filled, the reason is printed instead of a silent `0.0`.
4. **Bridge** asks the wallet for one signature. Some routes finish in a single transaction, others
   need a claim on the destination chain, and the UI tells you which one you are on.
5. The transfer shows up in **Activity**, with the source hash and a claim button when needed.

Routes included: Across v3, Circle CCTP v2, Chainlink CCIP (CCIP-BnM burn & mint on 50 verified
directional lanes, native fee quoted live), Stargate, Wormhole, OP Stack portal deposits and Orbit
withdrawals, plus LI.FI and Relay when their testnet endpoints answer. Route discovery is
deduplicated, so the same path never appears twice under different names.

## Swap

<p align="center"><img src="docs/screenshots/05-swap-card.png" alt="Swap quote" width="580"></p>

- Quotes Uniswap v3 first, then any V2 DEX you added in Settings.
- LINK is listed on every swap chain, and tradeable wherever a verified pool holds liquidity; on chains without one the row stays visible with a "no route" badge instead of hiding.
- Shows rate, price impact, minimum received, route and pool fee before you sign.
- Approvals are only requested when the input is an ERC-20, and only for the exact amount.
- The swap is blocked while the quote is refreshing, so a fast click cannot sign a stale size.

## Faucets, Activity, Settings

| Faucets | Activity |
| --- | --- |
| ![Faucets](docs/screenshots/07-faucets-dark.png) | ![Activity](docs/screenshots/06-activity-dark.png) |

- **Faucets** groups the official testnet faucets by chain, with what each one drips.
- **Activity** is a local ledger: every send, bridge and swap started from this browser, stored in
  `localStorage`, with filters, explorer links and a **Recover** flow for transfers that need a claim.
- **Settings** holds the theme, the wallet list, custom DEX contracts and imported tokens.

![Settings](docs/screenshots/08-settings-dark.png)

## Send, receive and recovery

| Token actions | Receive |
| --- | --- |
| ![Token actions](docs/screenshots/12-token-sheet-light.png) | ![Receive](docs/screenshots/13-receive-light.png) |

- **Send** checks the destination against the wallet family you picked before it enables the button.
- **Receive** shows a QR and the address for the selected chain, with one click to copy.
- **Recovery** lists withdrawals that are ready to claim and USDC that was burned but not minted,
  so nothing is left half-finished.

![Recovery](docs/screenshots/14-recovery-light.png)

## Light theme and mobile

<p align="center"><img src="docs/screenshots/11-portfolio-mobile-light.png" alt="Mobile portfolio" width="300"></p>

Both themes share one accent ramp, and the layout collapses to a bottom bar on small screens.
Portfolio screens are shown in light mode, everything else in dark mode.

## Chains

- **83 active testnets**, including Ethereum Sepolia, Base Sepolia, Arbitrum Sepolia, OP Sepolia,
  Polygon Amoy, Scroll Sepolia, Linea Sepolia, Unichain Sepolia, Ink Sepolia, World Chain Sepolia,
  Zora Sepolia, Celo Alfajores and dozens of newer testnets.
- Non-EVM coverage: Solana Devnet, Sui Testnet, Aptos Testnet, Starknet Sepolia, Stellar
  Testnet, Algorand Testnet, NEAR Testnet, Noble Testnet, Polkadot Westend, XRP Ledger Testnet,
  Canton DevNet and TestNet, and more.

The full list, with RPCs and token addresses, is in [`src/config/chains.ts`](src/config/chains.ts).

## Architecture

```
browser
  ├─ React 19 + Vite + Tailwind
  ├─ wagmi / viem  ──reads──▶  public testnet RPCs
  │                 ──signs──▶  your wallet (injected or WalletConnect)
  ├─ route APIs    ──quotes─▶  Circle Iris, Across, LI.FI, Relay
  └─ localStorage  ──state──▶  activity, settings, value history
```

There is no server component. That is a deliberate choice: nothing to deploy, nothing to breach,
and no place where a key could be collected.

## Quick start

Requirements: Node 20 or newer.

```bash
git clone https://github.com/<you>/EBT.git
cd EBT
npm install
npm run dev          # http://localhost:5178
```

Production build:

```bash
npm run build        # type-check + bundle into dist/
npm run preview      # serve dist/ locally
```

No environment variables are required. `.env.example` documents this and lists the two optional
values (a WalletConnect project id and RPC overrides).

## Tests

These run without a wallet and without network writes:

```bash
npm run test:routes    # route discovery, dedupe and metadata
npm run test:sim       # quote simulation for bridge and swap legs
npm run test:history   # value-chart identity rules
npm run test:address   # receiver validation per wallet family
```

## Local development signer (optional)

`scripts/test-wallet-server.mjs` is a loopback-only JSON-RPC signer for UI work: it reads a
git-ignored `.test-wallet.json` and signs on testnets so you can click through flows. It is a dev
tool, it is not part of the app bundle, and it refuses to run outside `127.0.0.1`. Never point it
at a funded key.

## Security

- No private keys, seed phrases or API secrets in the repository or its history.
- Strict Content Security Policy, no inline scripts, no `eval`.
- Every external URL is validated, every quote is sanity-checked, every amount is bounded.
- Token prices apply only to verified contracts, so a copycat token cannot inflate a total.
- See [SECURITY.md](SECURITY.md) for the threat model, the dependency advisory notes and how to
  report a problem. Dependabot currently lists 8 alerts, all in transitive dependencies of the
  wallet stack (ws, zod, uuid, decode-uri-component, react-router 6); each one is triaged there
  with its real reachability instead of being silenced.

## Contributing

Issues and pull requests are welcome. Please keep the testnet-only rule, run the tests above, and
describe what you verified.

## License

[MIT](LICENSE)
