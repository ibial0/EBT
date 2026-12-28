# Changelog

Every commit in this repository, grouped by change type. Generated from the actual history of `master`; newest first inside each group. The project follows [Conventional Commits](https://www.conventionalcommits.org/), so each line maps to one commit.

- **Span:** 2026-11-23 to 2026-11-28
- **Commits covered:** 129
- **Generated:** 2026-11-29

> Regenerate after a batch of work rather than editing by hand: `git log --no-merges --date=short --pretty=format:'%h	%ad	%s'`

---

## 2026-12-28

### Added
- **Auto-Sweep** in Settings: fixed-destination ERC-20 sweeper with on-chain pause/resume, per-token revocable max approvals, live sweep history, and a ~5 minute GitHub Actions keeper. Contracts deployed on Ethereum Sepolia (`0x1d4007076525cbe9c6caee749508c90e5b5f3914`), Base Sepolia (`0x1f97408210984cb7ae162316d4235b84567fc7e4`) and Arbitrum Sepolia (`0xe1b6502e95ce548e2a0e45ed06abb22a9d1b4caf`).
- **Remote MCP server** at `/api/mcp` (Streamable HTTP, stateless): eight tools for network/token discovery, balances, send, swap, bridge + CCTP claim status, and Auto-Sweep status/preparation. Returns unsigned transactions only; no keys, no signing.
- `docs/MCP.md`, `scripts/mcp-check.mjs`, `npm run mcp:dev`, `npm run test:mcp`, `npm run typecheck:api`.

### Fixed
- **Swap:** one network selector only; the token dialog is scoped to the current chain and its inner network filter is removed. The header selector updates immediately even when the wallet rejects or delays a chain switch. Fresh visits pick the network with the largest swappable USD balance once a wallet connects, exclude non-market tokens, and stay on Sepolia while disconnected.

---

## Added (15)

- 2026-11-27 — **portfolio,bridge:** empty toggle owns the right edge, address chip and row chevrons removed; bridge pair and portal reset on reload but survive tab switches; dedupe portals, auto-pick the fastest one; keep the path label dead-centre; brighter alert badge (`c93388b`)
- 2026-11-27 — **theme:** light mode with a logo-riding switch in the sidebar footer, navy light accent, view-transition cross-fade; semantic colours now theme-aware (`40fccae`)
- 2026-11-27 — **portfolio:** tip opens above the icon, header and balance centered, Inter Tight figures carry every balance (swap, bridge, tables, rows) (`45218e6`)
- 2026-11-27 — **portfolio:** designer headline type, scope tooltip, bolder refresh, count+logo strips, all-chains mark in the selector (`4ed43d0`)
- 2026-11-27 — **canton:** verified TestNet faucet request form, Send Connect as the Canton browser wallet (`de6d1d6`)
- 2026-11-27 — **canton:** official logo, DevNet explorer, and a TestNet entry with verified access requirements (`7eaca88`)
- 2026-11-27 — **networks:** add Canton Network DevNet (non-EVM) with its in-wallet DevNet faucet and honest capability flags (`ec7dac4`)
- 2026-11-27 — **settings:** Custom DEX entry with on-chain verification (router -> factory, wrapped native, pool count) wired into the swap engine (`eb71f6a`)
- 2026-11-27 — **swap:** discover V2 pairs as well as V3 pools, list any token that has one, document native-out coverage across 70 chains (`d39a785`)
- 2026-11-27 — **swap:** discover Uniswap v3 pools on chain instead of trusting the curated list, so a token with a live pool can always be sold into native (`f14f3c8`)
- 2026-11-27 — **ui:** claim everywhere — compact claim button in Activity (no arrow icon), claim replaces the percentage in the bell, claimable list in the Portfolio Recovery tab, 10s scan; verified with a real claim from the UI (`b8d172e`)
- 2026-11-27 — **bridge:** Wormhole Token Bridge route for native USDC (Sepolia/Arb Sepolia/Base Sepolia/OP Sepolia) — VAA poll + auto-claim, resume on reopen; verified token-bridge addresses and isWrappedAsset=false on all four chains (`cd11257`)
- 2026-11-27 — remember bridge/swap selection for the tab; add Robinhood testnet USDG (0x8F92…23BC, 6 dec); swap chain pick is authoritative (`32050ac`)
- 2026-11-27 — **swap:** honest 'no AMM deployed' notice on chains without a verifiable DEX; docs: swap coverage audit (12/71 chains, on-chain verified) (`be65b6b`)
- 2026-11-27 — **bridge:** Stargate V2 native-ETH route (Sepolia/Arb Sepolia/OP Sepolia) — verified with a real 0.0005 ETH transfer and LayerZero delivery (`669b1a6`)

## Fixed (17)

- 2026-11-28 — **pickers:** open the token sheet on the chain selected on the page instead of a remembered one (`53b33ed`)
- 2026-11-28 — **recovery:** re-attest expired CCTP messages before minting so the wallet is actually asked to sign (`d5e3d28`)
- 2026-11-27 — **deploy:** drop cleanUrls so SPA rewrites serve client routes; point docs at the new domain (`e99a34f`)
- 2026-11-27 — **bridge:** let the quote column shrink on phones; chore(deps): force patched ws and uuid in the wallet stack (`fc8d53c`)
- 2026-11-27 — **send,portfolio:** validate receivers per wallet family, make non-EVM accounts receive-only end to end, portal the token sheets, fill the overview rings from the real share, move scan progress into the reload button, bold the bell (`ffbe4fb`)
- 2026-11-27 — **portfolio:** the value chart is measured per wallet set, so disconnecting a wallet no longer draws a fake loss (`de464fa`)
- 2026-11-27 — **security:** price only verified non-EVM coins, keep the EIP-1559 fee pair valid, run CodeQL on the real branch (`57db257`)
- 2026-11-27 — **security:** survive symbols with no ASCII letters, reject unsupported bridge deep links, sign only the row the send sheet shows, validate indexer token metadata, give Stargate a real minimum, cap fee caps, sanity-check Across quotes, hide borrowed logos on unverified tokens, lock the dev signer to loopback origins (`25c137c`)
- 2026-11-27 — **security:** price only verified tokens and keep unverified ones in their own group; exact Wallet Standard name match plus address sanity check; Wormhole claims use the destination bridge and an emitter-bound VAA lookup; block swaps while the quote is updating and show the V2 router (`d41d0ee`)
- 2026-11-27 — **portfolio:** bubbles only when a known balance actually rises, one per token per quiet hour; activity gains send/receive rows and a kind filter bar (`8170f5e`)
- 2026-11-27 — **swap:** portal modals so they centre on screen and lighten the scrim; approval tip opens above; correct the 0.5 percent preset label. feat(bridge): route switcher lives on the path pill (`28a2152`)
- 2026-11-27 — **bridge:** show the newest in-flight transfer first; older ones no longer push a fresh bridge out of the list (`70b96f0`)
- 2026-11-27 — **picker:** hook-order crash on open (useMemo sat after the early return) blanked the app; add an ErrorBoundary so a render error never leaves a white page (`32cee9e`)
- 2026-11-27 — **bubbles:** count a token first seen on an already-scanned chain (faucet claims), one bubble per token per hour across chains, and rescan on tab focus so the claim is noticed (`0362fa4`)
- 2026-11-27 — **swap:** keep the selected pair across navigation (per-chain restore, address matching, StrictMode-safe guard); feat(selectors): rank networks and tokens by wallet balance everywhere (bridge/swap pickers, portfolio network modal, faucets) (`2d21922`)
- 2026-11-27 — **orbit:** advance pending withdrawals to claimable on any page (syncOrbitConfirmations) and add a Claim button on the bridging card — the three stuck Robinhood withdrawals are confirmed in sendCount 294990 and simulate OK (`077476a`)
- 2026-11-25 — **overview:** wrap long network names instead of truncating (`c274446`)

## Performance (1)

- 2026-11-27 — **claim:** persisted position + confirmed-size cache and a narrow L1 scan so the claim button paints immediately (0.5s measured on a revisit); stop the flow animation once a claim is available (card + bell) (`96acf2c`)

## Documentation (11)

- 2026-11-28 — **picker:** the page chain wins, the remembered filter is only a fallback (`9efb921`)
- 2026-11-27 — **readme:** 1 ETH bridge and swap shots, send/receive/recovery sections, redacted addresses (`321e567`)
- 2026-11-27 — **security:** name the open Dependabot set and where it is triaged (`e8e3540`)
- 2026-11-27 — **readme:** real screenshots from a live multi-wallet session, light portfolio, wallets and notifications (`dbc5e7d`)
- 2026-11-27 — a full project README with real screenshots, MIT license, and an honest single-reading chart state (`0194425`)
- 2026-11-27 — the project lives at C:\EBT now (`72af15b`)
- 2026-11-27 — **security:** record the hardening log and the dependency advisory rationale (`883ca93`)
- 2026-11-27 — batch 2 findings (Monad unverifiable, BEX is Balancer, Ronin unpublished, Zora has no token list) (`3f89fe6`)
- 2026-11-27 — batch 1 native-out verification for Linea Sepolia, Plasma, Ink, Plume and opBNB (`f68d013`)
- 2026-11-27 — verified bridge/swap expansion scan — Stargate V2 is live and funded on Sepolia/Arb Sepolia/OP Sepolia (quoteSend checked), Wormhole is the next step, API-key aggregators are out of scope for a keyless testnet app (`005748a`)
- 2026-11-23 — record the 10-chain DEX sweep (9 no deployment, Ink no pool for Circle USDC) (`fa60952`)

## Tests (1)

- 2026-11-27 — **portfolio:** lock the wallet-set rule for the value chart with a regression check (`123c293`)

## Style (1)

- 2026-11-27 — **light:** accent is the logo periwinkle #ABB8FF; theme switch knob is a larger circular mark with no plate (`2f42562`)

## Reverted (1)

- 2026-11-27 — **chrome:** keep the Easy Bridge Testnet signature in the sidebar; the tab stays EBT | Section (`7f2626f`)

## Chores (3)

- 2026-11-27 — stop tracking the generated route-check bundle (`4bd7942`)
- 2026-11-27 — **repo:** drop 90+ scratch scripts and stale reports, add CSP/security headers on Vercel, SECURITY.md, CodeQL and Dependabot, and move the theme bootstrap out of the HTML so script-src can stay 'self' (`59f99d0`)
- 2026-11-23 — drop scratch probes from the repo (`64f886b`)

## Design (1)

- 2026-11-27 — apply professional-ui-quality audit (t3 contrast to AA, badge contrast, 11px captions, claim panel below the H1, sr-only route headings) (`4f5d622`)

## Layout (1)

- 2026-11-25 — bridge uses the full content width (bigger left card, wider gap, route column further right); portfolio cards are equal halves at full width (`ef93949`)

## Logo (1)

- 2026-11-25 — the diamond is one closed path with round joins, so the top vertex matches the other three (PNG + SVG + favicon) (`a44e031`)

## Other changes (76)

- 2026-11-28 — Update README.md (`730b879`)
- 2026-11-28 — Update README.md (`5d006a5`)
- 2026-11-27 — docs+fix: Wormhole token bridge verified end to end (send 0x2450…, VAA, claim 0x56fc…) but it mints a Wormhole-wrapped USDC on Base Sepolia, not native Circle USDC, so the route stays disabled (`ad7d218`)
- 2026-11-27 — v0.64.2: the blocked-deposit notice is centred, drops every em dash, and animates in with a soft lift + one fading ring whenever that pair is selected (`c0d73d8`)
- 2026-11-27 — v0.64.1: Sepolia->Orbit deposits that need the chain's own gas token now say so on both the notice and the route card, instead of showing a composite ETH->USDC route that cannot deliver (`11b9c03`)
- 2026-11-27 — v0.64.0: canonical withdrawals for all 13 Orbit chains in the registry (outboxes read from rollup.outbox() and verified), not just Robinhood; the bridge only offers it where an outbox exists (`49964fb`)
- 2026-11-27 — v0.63.2: drop the LI.FI and Relay aggregator quote cards from the bridge for every pair — the route card and the notice are the whole right column now (`078cfca`)
- 2026-11-27 — v0.63.1: the Robinhood->Sepolia pair keeps the same route strip as the other direction (source -> canonical withdrawal -> destination) and the You receive field shows the amount instead of 0.0 (`b3fa8e8`)
- 2026-11-27 — v0.63.0: send/receive popup asks for the network in its own picker (single From card + chevron, back arrow, receive picks before showing the QR), footer note gone; the bridge keeps its normal UI for Robinhood->Sepolia and the main button starts the withdrawal, with claims surfaced at the top of Activity (`ca695f0`)
- 2026-11-27 — v0.62.0: Overview opens a chain summary for multi-chain tokens (Send/Receive + holdings by balance), Tokens tab drills into a single chain and the popup locks to it, and the Robinhood->Sepolia pair is a calm canonical-withdrawal card instead of a red no-route block; fixed the amount chips being clipped (`ba56a8b`)
- 2026-11-27 — v0.61.2: the third step now lands — claim gate is the outbox static call, not the event sendRoot (roots[] is keyed by the merkle root and stores the L2 block hash); verified a real 0.003 ETH withdrawal Robinhood->Sepolia end to end (`d469566`)
- 2026-11-27 — v0.61.1: withdrawal proof now uses the rollup's confirmed sendCount and verifies the node proof against the confirmed sendRoot before signing; the panel reports the chain's own send count instead of a fake timer (`a518e40`)
- 2026-11-27 — v0.61.0: in-app canonical Orbit withdrawal - withdraw on Robinhood, poll L1 confirmations, build the outbox proof and simulate the claim before signing; bridge chains are deep-linkable (?from=&to=) (`7353bae`)
- 2026-11-27 — v0.60.0: token modal rebuilt larger - chain sender rows with logos and balances, inline field placeholders, MAX inside the amount, QR receive with animated copy; tokens tab opens per-chain actions, overview keeps the grouped view; sends and observed inflows land in the local activity ledger (`dddd27d`)
- 2026-11-26 — v0.59.0: portfolio token popup gains Send and Receive - send native or ERC-20 from the app (chain switched first, wallet signs), receive shows the address per chain with copy; test-only signer + EIP-1193 shim scripts for local end-to-end checks (shim is not loaded by the app) (`35d2c00`)
- 2026-11-26 — v0.58.0: explain Orbit withdrawals honestly - leaving Robinhood Chain for Sepolia is a three-step canonical withdrawal, not a missing route; the no-route card now says exactly that and links straight to the Arbitrum bridge portal (`4c240c2`)
- 2026-11-26 — v0.57.0: chart framing - generous inset on all sides so a spike never glues to a corner, 28% domain margin with round-number bounds, softer glow under the line for legibility (`2597d08`)
- 2026-11-26 — v0.56.0: token bubbles on the portfolio chart - a toggle pill (on by default, remembered) draws a token logo at the exact time a balance rose, positioned on the line for 1D/1W/1M; inflows are only recorded when two completed scans prove the increase, first sightings are ignored (`b510b32`)
- 2026-11-26 — v0.55.0: portfolio chart rebuilt - five-minute buckets that update in place, snapshots recorded only after a complete scan (no more partial-total zig-zag), x-axis pinned to the selected range so a point sits at its real time, padded y-domain, area fill, live dot and a change chip that matches the line (`278e7bd`)
- 2026-11-26 — v0.54.0: Bridge no longer feels laggy - memoise token/pool/v2-pair lookups and route search (pure config maths), and defer route-reachability computation until after first paint. Bridge content now appears in ~50ms instead of ~700ms; Swap benefits from the same caches (`2bee9e3`)
- 2026-11-26 — v0.53.0: fix chain-mismatch failure on swap/bridge - read the real chain from the wallet provider instead of the stale config chain, auto switch and wait for confirmation, clear 'switch network' message when the wallet refuses; applied to swap, bridge, recover, activity, recovery panel (`5e4a9fd`)
- 2026-11-26 — v0.52.0: portfolio loads smarter - per-chain streaming (rows paint as each RPC answers), identical snapshot cache so a reload paints funded balances instantly, chain scan concurrency 5->12 with tighter timeouts, idle prefetch after wallet connect, funded-only cache to keep localStorage small, scan progress counter (`e99a74d`)
- 2026-11-26 — v0.51.0: wallet picker polish - every brand mark clipped to a perfect circle, NEAR Wallet + Nightly logos fixed, catalog expanded to 37 wallets across 11 ecosystems (all reachable by this app), WalletConnect QR row wired behind VITE_WALLETCONNECT_PROJECT_ID (`83fff1c`)
- 2026-11-26 — v0.50.0: bundle real wallet brand marks for every supported wallet (official sites + GitHub avatars, served locally) so non-installed wallets show their logo instead of a monogram; logos sit inside circles with breathing room, extension icons still win (`810a194`)
- 2026-11-26 — v0.49.0: wallet picker redesign - single-category list with Multichain/Installed tags, 44px wallet avatars, tap a multichain wallet to pick its ecosystem (Ethereum/Solana/Sui...) with chain logos and back navigation, staggered pane/row animations (`4d02a09`)
- 2026-11-26 — v0.48.0: professional wallet connect - one row per wallet brand (OKX no longer duplicated 5x), no chain logos on wallet rows, no Detected badges or ecosystem filter strip, Installed/More wallets sections, monogram tiles when an extension exposes no icon, split combined Meteor/NEAR and Algorand providers, fix focusFamily type errors in Bridge/Portfolio (`ec77839`)
- 2026-11-25 — v0.47.0: swap animation fix - tied to on-chain steps, removed artificial pipe sag & continuous section blinking, small glowing beads inside static cable, amount badge placed precisely on top-right of received token (`e77305f`)
- 2026-11-25 — v0.46.0: swap liquid animation - a bright dot runs the cable (card -> sell token -> back -> card flash -> buy token), the cable sags and the plug glows while liquid passes, tokens pop on arrival and a green +amount rises by the buy token; driven by the swap busy state (`3baf312`)
- 2026-11-25 — v0.45.0: each cable now finishes with a straight horizontal tail that enters a small plug connector mounted on the card border (plug straddles the outline at 44% height) (`744eec9`)
- 2026-11-25 — v0.44.0: cables now terminate exactly on the swap card's border (endpoint computed from the 24px gutter: 105.2% of the column) instead of running inside the card (`9e7104e`)
- 2026-11-25 — v0.43.0: each wall token is joined to the swap card by a translucent lavender cable that sags under its own weight (bezier dip, 2.2px core over a soft 7px glow, non-scaling strokes), mirrored on both sides (`5f855ee`)
- 2026-11-25 — v0.42.0: wall token logos 112 -> 132px inside a 160px circle (`bc267b2`)
- 2026-11-25 — v0.41.0: wall tokens are 152px circles with 112px logos, each centred in its own empty gutter (measured 552 vs 564 and 1624 vs 1612 of the gutter centres) and vertically aligned to the card (`b849554`)
- 2026-11-25 — v0.40.0: wall tokens are 124px circles with 88px logos, equidistant (52px) from the card on both sides and vertically aligned, bracket dot removed (`8ec9e49`)
- 2026-11-25 — v0.39.0: the sold token and the bought token now sit as plain circular logos in the empty gutters either side of the swap card, mounted with a small bracket, sized 96px, no names and no chain chrome (step 1 of the swap animation) (`3f68e25`)
- 2026-11-25 — v0.38.0: remove the Live card I added without being asked; swap keeps only the approval tooltip beside the slippage chip and no bottom note (`66a2a9c`)
- 2026-11-25 — v0.37.0: swap approval note moved into a hover tooltip beside the slippage chip (bottom note card removed) and the freed space now carries a live strip of this wallet's recent swaps with step progress (`0a40a99`)
- 2026-11-25 — v0.36.0: swap sell panel now shows a separate balance all the time and reveals four chips 25/50/75/MAX only while the amount field has focus (verified none -> flex -> none on focus/blur), panel height unchanged (`b1cdefc`)
- 2026-11-25 — v0.35.0: clicking anywhere inside the You-send box focuses the amount (verified focused:true, typing works), chips no longer vanish when the pointer merely leaves (only focus loss hides them), and Swap's Sell panel gets 25/50/75 right before max on the same line (`0cc6910`)
- 2026-11-25 — v0.34.0: chips show on focus, are clickable (display toggle, no stuck animation) and hide on blur; a wallet rejection now cancels the record immediately so the card and the bell badge clear, with an info toast; cancelled/failed records offer Sign again on the bridge (`814a7f2`)
- 2026-11-25 — v0.33.0: the receive panel shows the net received amount as a green +number that drops in under the token chip, and shows nothing at all when the amount is empty (verified 0.1 -> green 0.1, no dash, card stays 968px) (`de5b86a`)
- 2026-11-25 — v0.32.0: reverted the broken spread layout back to v0.31.0 structure (panels equal at 284px, flip centred, no void) and kept only two safe tweaks - 12px gap between the balance and the chips, numerals 56->50px (`53f760c`)
- 2026-11-25 — v0.31.0: the chips are one horizontal row (25% 50% 75% MAX) sitting in the leftover space under the balance, absolutely placed so the send panel and the card keep the exact height they had (968px before and after typing) (`36c00c6`)
- 2026-11-25 — v0.30.0: 25/50/75/MAX now live inside the send panel's token column, directly under the balance (verified: same parent, chip 196 < balance 266 < chips 287), still hidden until the amount field is used and still no card resize (968px) (`dacd07b`)
- 2026-11-25 — v0.29.0: chain filter defaults to All chains in the bridge and swap pickers and now lists tokens from every allowlisted chain; All chains mark uses robinhood instead of avalanche; page title/meta use a bar instead of an em dash (`a72a3c0`)
- 2026-11-25 — v0.28.0: All chains is now a 2x2 mark built from four real chain logos (ethereum/base/avalanche/optimism) in the token picker trigger, its panel and the portfolio network picker; swap inherits it through the same picker (`7e5892d`)
- 2026-11-25 — v0.27.0: route detail is clamped to a single line with the full text on hover (36px tall = one line + padding), portal copy shortened; token picker's chain filter is now a full Select-chain panel with search, 36px logos, names and a check, no clipped dropdown (`5125604`)
- 2026-11-25 — v0.26.0: the route card no longer lists the numbered Swap/Bridge steps - it shows assets, signature count, receive amount and ETA only; composite detail line reworded so it no longer points at a list that is not there (`47179e1`)
- 2026-11-25 — v0.25.0: flipping direction now keeps the assets (was silently picking the first token on the new chain, ETH->USDC); + swap now depends on source/dest asset difference, verified ETH->ETH in both directions = 'Bridge ETH', ETH->USDC = 'Bridge ETH + swap' (`e17e278`)
- 2026-11-25 — v0.24.0: notification countdown ticks once a second (measured 1:56 -> 1:53), 25/50/75/MAX appear while the amount field is in use with a reserved height so the card never resizes (968px before and after), + swap now follows the route's swap leg instead of a stale route type (`fb89fb4`)
- 2026-11-25 — v0.23.0: bridge page pinned to the viewport (page no longer scrolls with 3 live cards; only the rail scrolls), notification rows are animated mini transfers with centred chain route and an ETA countdown, activity detail shows running time and expected remaining (`4473cb0`)
- 2026-11-25 — v0.22.0: the bridge rail no longer shows any inline Progress or error card - the animated transfer card is the only progress display, failures go through toasts (now with a slide-out), verification: progressCard=false, openFullRecord=false (`25142f4`)
- 2026-11-25 — v0.21.0: live transfer card moved under the info card (Route -> info -> Bridging, verified order), step-based percentage (25% with one of two steps active), cancel button on the transfer card and on the activity detail; activity remove no longer does a full page reload (`c0aed67`)
- 2026-11-25 — v0.20.0: right rail no longer reflows the page when a transfer starts (fills the row and scrolls internally: left card 976px before and after, scrollY 0), live transfer card moved below the route card, chain logo is a corner badge on the token circle, amount and route lines centred, percentage 11->13px (`da355a6`)
- 2026-11-25 — v0.19.0: bridge form cleaned up - shorter send/receive panels (353->271px), balances centred under each token chip, 25/50/75/MAX chips in the amount box, recipient as a permanent one-line prompt above the button, slippage and fee rows always visible, You-receive row always present, extra-routes card removed (`51f172b`)
- 2026-11-25 — v0.18.0: the bridge card's inner blocks now stretch with it - send/receive panels flex to 353px each (was 140), amount type 46->56px, token chips 56->64px, primary button 64px (`c6e6db5`)
- 2026-11-25 — v0.17.0: shell is a flex column to the viewport, so both dashboards stretch to fill the screen (bridge 916/1336px, portfolio chart 1078px, 18px bottom gap instead of 400+) (`8884386`)
- 2026-11-25 — v0.16.0: bridge card scaled up to fill its column, recipient field starts empty (no auto-refill while deleting) with icon-only controls, live transfer visualisation in the right rail; restore the primary bridge button that a previous edit had removed (`4631b10`)
- 2026-11-25 — v0.15.0: both dashboards fill the viewport height (chart 586px, cards 844px), rewrite the portfolio chart as a real smooth area chart with no date/point caption, fix the crash on zero recorded readings (`e280245`)
- 2026-11-25 — v0.14.0: content column widened to 1600px so wide screens stop showing big empty gutters; version string finally bumped (it had stayed at 0.10.0 across four releases) (`18062a1`)
- 2026-11-25 — v0.13.0: recovery scoped to the connected wallet (no leak after disconnect), smooth sidebar with fading labels, new brand block (EBT + Easy Bridge Testnet, bigger mark), tab title uses a bar separator, logo exported as PNG (`dd263c5`)
- 2026-11-25 — v0.12.0: bridge on the swap skin (amount in the send panel, route info on the right, no duplicate chain chips, no signature strip, recipient hidden behind a toggle), swap picks its network inside the token picker, portfolio gets a Recovery tab, redesigned network sheet, chart handles a single point, chain marks fixed in the picker (`29aa994`)
- 2026-11-25 — v0.11.0: portfolio matches the reference — two cards, tabs inside the right card, ring strip in Overview, token list in Tokens with recovery on its right; swap/bridge reduced to a single centred card (`ee6186f`)
- 2026-11-25 — v0.10.0: one EBT mark everywhere, per-route titles, bigger nav, clean Swap (no network selector), Bridge on the same skin, shared TokenPicker with balances + chain filter, Portfolio value chart + rings + token grouping, GIWA/Mars/MON/tHP marks (`d42537f`)
- 2026-11-25 — v0.9.0: Figma design system (navy ink, periwinkle accent, Space Grotesk/IBM Plex/JetBrains Mono), new EBT mark, redesigned Overview/Portfolio/Faucets, restyled remaining pages (`d2be35e`)
- 2026-11-25 — v0.8.0: merge bridge+cross-chain, show native tokens with per-pair reasons, bridge coverage matrix, faucet verification (`a1ea66d`)
- 2026-11-25 — v0.8.0: UI pass (visual route path, field focus states, network grid, chain chevrons) and fixes: small-amount precision, empty faucet state, flaky test gates (`51b526c`)
- 2026-11-23 — v0.7.0: 12 more Arbitrum Orbit testnets added; ETH deposits only where the inbox supports them (4 chains, live-simulated), ERC20Inbox chains excluded with an explanation (`4928ed4`)
- 2026-11-23 — v0.6.0: Arbitrum Orbit bridge provider (Robinhood Chain Testnet) — verified deposit calldata, retryable-ticket tracking, route engine leg (`38ef837`)
- 2026-11-23 — v0.5.2: track OP Stack deposit arrival (derive the L2 tx hash, poll the destination); deposits no longer sit at pending forever (`d710bd5`)
- 2026-11-23 — v0.5.1: fix Bridge asset modal blocking the whole page (unmount when closed) (`e536255`)
- 2026-11-23 — v0.5.0: route-based bridge (direct + bridge+swap composites), route-aware asset selectors, cirBTC restored, robinhood logo (`97dc192`)
- 2026-11-23 — v0.4.2: Robinhood Chain Testnet (wallet/balances/faucet only), verified faucet links, honest requirement notes (`c67c4bc`)
- 2026-11-23 — v0.4.1: capability registry, liquidity dashboard, OP Sepolia swap, auto bridge route, address-keyed logos, faucet modal (`3cb37b2`)
- 2026-11-23 — v0.4: honest quote validation, arc depth, notifications, recovery dashboard, sidebar, faucets (`f3c5163`)
- 2026-11-23 — EBT v0.3: unslop UI, arc swap, real logos, portfolio, recovery (`a2c200a`)

