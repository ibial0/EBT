/**
 * EBT MCP verification harness.
 *
 * Usage:
 *   MCP_URL=http://127.0.0.1:8792/ node scripts/mcp-check.mjs
 *   MCP_URL=https://ebt-swap.vercel.app/api/mcp node scripts/mcp-check.mjs
 *
 * Exercises initialize, tools/list, every tool and the error paths. It only reads and prepares
 * unsigned transactions; it never signs or sends. Dependency-free (Node 20+ fetch).
 */
const URL_ = process.env.MCP_URL || 'http://127.0.0.1:8792/'
const TEST_SOURCE = '0x4f619f3e940C75DE719719B7A0638d2C7dadF0a5'
const TEST_DEST = '0x7922cD73dF791e0F9F547C94Ef25e4FC598e6414'
const SEPOLIA = 11155111
const BASE_SEPOLIA = 84532
const BASE = 84532

let id = 0
let checks = 0
const failures = []

function check(cond, label, detail) {
  checks += 1
  if (!cond) {
    failures.push({ label, detail })
    console.error(`FAIL ${label}${detail !== undefined ? ' :: ' + JSON.stringify(detail).slice(0, 500) : ''}`)
  } else {
    console.log(`ok   ${label}`)
  }
}

function parseMcpBody(text) {
  const trimmed = text.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.parse(trimmed)
    } catch {
      /* fall through */
    }
  }
  const frames = trimmed
    .split(/\r?\n\r?\n/)
    .map((frame) =>
      frame
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())
        .join('\n'),
    )
    .filter(Boolean)
  let last = null
  for (const frame of frames) {
    try {
      const parsed = JSON.parse(frame)
      if (parsed && (parsed.id != null || parsed.result || parsed.error)) last = parsed
    } catch {
      /* ignore keepalive */
    }
  }
  return last
}

async function post(payload, notify = false) {
  const res = await fetch(URL_, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify(payload),
  })
  const text = await res.text()
  if (notify) return { status: res.status, raw: text }
  const parsed = parseMcpBody(text)
  if (!parsed) throw new Error(`HTTP ${res.status} unparseable response: ${text.slice(0, 300)}`)
  return { status: res.status, parsed, raw: text }
}

async function rpc(method, params) {
  const payload = { jsonrpc: '2.0', id: ++id, method, ...(params !== undefined ? { params } : {}) }
  return post(payload)
}

async function callTool(name, args) {
  const res = await rpc('tools/call', { name, arguments: args ?? {} })
  const result = res.parsed?.result
  if (!result) throw new Error(`tools/call ${name} returned no result: ${res.raw.slice(0, 400)}`)
  const text = (result.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('')
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    /* leave null */
  }
  return { isError: Boolean(result.isError), json, text, result, status: res.status }
}

function hasTx(t) {
  return Boolean(t && typeof t.to === 'string' && typeof t.data === 'string' && typeof t.value === 'string' && typeof t.chainId === 'number' && typeof t.step === 'string')
}

async function main() {
  console.log(`MCP URL: ${URL_}`)
  const init = await rpc('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'ebt-mcp-check', version: '1.0.0' },
  })
  const initResult = init.parsed?.result
  check(init.status === 200, 'initialize HTTP 200', init.status)
  check(initResult?.serverInfo?.name === 'ebt', 'initialize serverInfo.name === ebt', initResult?.serverInfo)
  check(typeof initResult?.protocolVersion === 'string' && initResult.protocolVersion.length > 0, 'initialize negotiates protocolVersion', initResult?.protocolVersion)
  check(initResult?.capabilities?.tools != null, 'initialize advertises tools capability', initResult?.capabilities)
  await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, true)

  const list = await rpc('tools/list', {})
  const tools = list.parsed?.result?.tools ?? []
  check(list.status === 200 && tools.length === 8, 'tools/list returns 8 tools', tools.map((t) => t.name))
  const names = tools.map((t) => t.name).sort()
  const expected = [
    'ebt_auto_sweep_prepare',
    'ebt_auto_sweep_status',
    'ebt_bridge',
    'ebt_bridge_status',
    'ebt_get_balances',
    'ebt_list_networks',
    'ebt_send',
    'ebt_swap',
  ]
  check(JSON.stringify(names) === JSON.stringify(expected), 'tool names match the documented surface', names)
  check(tools.every((t) => t.description && t.inputSchema && t.inputSchema.type === 'object'), 'every tool has description and object schema')
  check(tools.every((t) => t.annotations?.readOnlyHint === true), 'every tool is marked readOnly (no signing/sending)', tools.map((t) => [t.name, t.annotations]))

  // list_networks
  const autoNet = await callTool('ebt_list_networks', { feature: 'auto_sweep' })
  check(!autoNet.isError && autoNet.json?.count === 3, 'list_networks(auto_sweep) has 3 deployments', autoNet.json)
  check(autoNet.json?.networks?.some((n) => n.chainId === SEPOLIA && n.features.autoSweep), 'Sepolia Auto-Sweep contract listed')
  const swapNet = await callTool('ebt_list_networks', { feature: 'swap' })
  check(!swapNet.isError && swapNet.json?.networks?.some((n) => n.chainId === SEPOLIA), 'list_networks(swap) includes Sepolia')
  check(!swapNet.isError && swapNet.json?.networks?.find((n) => n.chainId === SEPOLIA)?.tokens?.some((t) => t.symbol === 'USDC'), 'Sepolia token registry includes USDC')
  const bridgeNet = await callTool('ebt_list_networks', { feature: 'bridge' })
  check(!bridgeNet.isError && bridgeNet.json?.networks?.length > 0, 'list_networks(bridge) is non-empty')

  // get_balances
  const bal = await callTool('ebt_get_balances', { address: TEST_DEST, chainIds: [SEPOLIA] })
  const sepoliaBal = bal.json?.chains?.find((c) => c.chainId === SEPOLIA)
  const usdcBal = sepoliaBal?.tokens?.find((t) => t.symbol === 'USDC')
  check(!bal.isError && usdcBal && Number(usdcBal.formatted) > 1, 'get_balances reports Sepolia USDC for the test destination', usdcBal)
  check(!bal.isError && sepoliaBal?.native && Number(sepoliaBal.native.formatted) >= 0, 'get_balances reports native balance', sepoliaBal?.native)

  // send
  const send = await callTool('ebt_send', {
    chainId: SEPOLIA,
    from: TEST_DEST,
    token: 'USDC',
    to: TEST_SOURCE,
    amount: '0.1',
  })
  check(!send.isError && send.json?.transactions?.length === 1 && hasTx(send.json.transactions[0]), 'send builds one unsigned ERC-20 transaction', send.json)
  check(send.json?.transactions?.[0]?.data?.startsWith('0xa9059cbb'), 'send calldata is ERC-20 transfer', send.json?.transactions?.[0])
  check(send.json?.transactions?.[0]?.value === '0x0' && send.json?.amount?.formatted === '0.1', 'send amount/value are correct', send.json?.amount)

  // swap (USDC -> WETH on Sepolia)
  const swap = await callTool('ebt_swap', {
    chainId: SEPOLIA,
    from: TEST_DEST,
    tokenIn: 'USDC',
    tokenOut: 'WETH',
    amountIn: '0.1',
    slippageBps: 50,
  })
  check(!swap.isError && swap.json?.amountOut?.raw && BigInt(swap.json.amountOut.raw) > 0n, 'swap returns a positive live quote', swap.json?.amountOut)
  check(!swap.isError && swap.json?.transactions?.length >= 1 && swap.json.transactions.every(hasTx), 'swap returns unsigned transaction(s)', swap.json?.transactions)
  const swapSteps = swap.json?.transactions?.map((t) => t.step) ?? []
  check(swapSteps.length === 1 || (swapSteps.length === 2 && /Approve/.test(swapSteps[0]) && /Swap/.test(swapSteps[1])), 'swap steps are [approve?, swap]', swapSteps)
  check(Boolean(swap.json?.minAmountOut?.raw) && BigInt(swap.json.minAmountOut.raw) <= BigInt(swap.json.amountOut.raw), 'swap minAmountOut respects slippage', { out: swap.json?.amountOut, min: swap.json?.minAmountOut })

  // bridge ETH Sepolia -> Base Sepolia
  const bridgeEth = await callTool('ebt_bridge', {
    fromChainId: SEPOLIA,
    toChainId: BASE_SEPOLIA,
    tokenIn: 'ETH',
    tokenOut: 'ETH',
    amount: '0.0001',
    from: TEST_DEST,
  })
  check(!bridgeEth.isError && bridgeEth.json?.provider === 'across', 'bridge ETH picks Across fast route', bridgeEth.json?.provider)
  check(!bridgeEth.isError && bridgeEth.json?.transactions?.length === 1 && hasTx(bridgeEth.json.transactions[0]), 'bridge ETH returns one unsigned transaction', bridgeEth.json?.transactions)
  check(bridgeEth.json?.followUp?.tool === 'ebt_bridge_status', 'bridge ETH includes the status follow-up tool', bridgeEth.json?.followUp)
  check((bridgeEth.json?.routes?.length ?? 0) >= 2, 'bridge ETH lists alternative routes', bridgeEth.json?.routes?.map((r) => r.id))

  // bridge USDC via CCTP explicitly
  const bridgeCctp = await callTool('ebt_bridge', {
    fromChainId: SEPOLIA,
    toChainId: BASE_SEPOLIA,
    tokenIn: 'USDC',
    tokenOut: 'USDC',
    amount: '1',
    from: TEST_DEST,
    routeId: 'cctp-11155111-84532',
  })
  check(!bridgeCctp.isError && bridgeCctp.json?.provider === 'cctp', 'bridge USDC with routeId selects CCTP', bridgeCctp.json?.provider)
  check(!bridgeCctp.isError && bridgeCctp.json?.transactions?.length >= 1 && bridgeCctp.json.transactions.every(hasTx), 'CCTP returns unsigned burn/approve transactions', bridgeCctp.json?.transactions)
  check(bridgeCctp.json?.followUp?.tool === 'ebt_bridge_status' && bridgeCctp.json?.quote?.provider === 'cctp', 'CCTP includes fee quote and status follow-up', bridgeCctp.json?.quote)

  // bridge_status pending with a synthetic hash
  const pending = await callTool('ebt_bridge_status', {
    sourceChainId: SEPOLIA,
    txHash: '0x' + 'ab'.repeat(32),
    kind: 'cctp',
    from: TEST_DEST,
  })
  check(!pending.isError && ['pending', 'error'].includes(pending.json?.status), 'bridge_status answers for an unknown CCTP hash without pretending it is complete', pending.json?.status)

  // auto-sweep status
  const sweep = await callTool('ebt_auto_sweep_status', { chainId: SEPOLIA, source: TEST_SOURCE })
  check(!sweep.isError && sweep.json?.chainId === SEPOLIA, 'auto_sweep_status reads Sepolia', sweep.json?.chainId)
  check(Boolean(sweep.json?.destination) && sweep.json?.configured === true, 'auto_sweep_status shows the configured destination', sweep.json?.destination)
  check((sweep.json?.recentSweeps?.length ?? 0) >= 1, 'auto_sweep_status returns recent on-chain sweeps', sweep.json?.recentSweeps?.length)
  const usdcAsset = sweep.json?.assets?.find((a) => a.symbol === 'USDC')
  check(usdcAsset?.allowance?.state === 'max', 'auto_sweep_status reports the USDC allowance state', usdcAsset?.allowance)

  // auto-sweep prepare: pause on Sepolia + approve on Base
  const pause = await callTool('ebt_auto_sweep_prepare', { chainId: SEPOLIA, source: TEST_SOURCE, action: 'pause' })
  check(!pause.isError && pause.json?.transactions?.length === 1 && hasTx(pause.json.transactions[0]), 'auto_sweep_prepare(pause) builds one unsigned transaction', pause.json?.transactions)
  check(pause.json?.transactions?.[0]?.to?.toLowerCase() === autoNet.json?.networks?.find((n) => n.chainId === SEPOLIA)?.features?.autoSweep?.toLowerCase(), 'pause targets the Sepolia Auto-Sweep contract', pause.json?.transactions?.[0]?.to)
  const approveBase = await callTool('ebt_auto_sweep_prepare', {
    chainId: BASE,
    source: TEST_SOURCE,
    action: 'approve',
    tokens: ['USDC'],
  })
  check(!approveBase.isError && approveBase.json?.transactions?.length === 1 && approveBase.json.transactions[0].data.startsWith('0x095ea7b3'), 'auto_sweep_prepare(approve) builds a max-approve transaction', approveBase.json?.transactions)

  // error paths are readable and marked isError
  const badAddr = await callTool('ebt_get_balances', { address: 'not-an-address' })
  check(badAddr.isError && badAddr.json?.error?.code === 'invalid_address', 'invalid address returns isError invalid_address', badAddr.json)
  const badChain = await callTool('ebt_send', { chainId: 1, from: TEST_DEST, token: 'USDC', to: TEST_SOURCE, amount: '0.1' })
  check(badChain.isError && badChain.json?.error?.code === 'unknown_chain', 'mainnet chain id is rejected', badChain.json)
  const sameChain = await callTool('ebt_bridge', { fromChainId: SEPOLIA, toChainId: SEPOLIA, tokenIn: 'ETH', amount: '0.001', from: TEST_DEST })
  check(sameChain.isError && sameChain.json?.error?.code === 'same_chain', 'bridge rejects same chain', sameChain.json)
  const sameToken = await callTool('ebt_swap', { chainId: SEPOLIA, from: TEST_DEST, tokenIn: 'USDC', tokenOut: 'USDC', amountIn: '1' })
  check(sameToken.isError && sameToken.json?.error?.code === 'same_token', 'swap rejects same token', sameToken.json)
  const wrongSigner = await callTool('ebt_auto_sweep_prepare', { chainId: SEPOLIA, source: TEST_SOURCE, action: 'pause', from: TEST_DEST })
  check(wrongSigner.isError && wrongSigner.json?.error?.code === 'wrong_signer', 'auto_sweep_prepare rejects a non-source signer for pause', wrongSigner.json)

  // CORS preflight for browser-capable clients
  const opt = await fetch(URL_, { method: 'OPTIONS' })
  check(opt.status === 204, 'OPTIONS returns 204', opt.status)

  console.log(`\n${checks - failures.length}/${checks} checks passed`)
  if (failures.length) {
    console.error(JSON.stringify(failures, null, 2))
    process.exit(1)
  }
}

main().catch((e) => {
  console.error('MCP check crashed:', e?.stack || e)
  process.exit(1)
})
