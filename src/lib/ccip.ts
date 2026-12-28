/**
 * Chainlink CCIP — burn & mint token transfers for the CCIP-BnM test token.
 *
 * Every router, selector and lane in config/ccip.ts was verified on-chain on 2026-12-01:
 * `router.isChainSupported()` for the lane and `pool.isSupportedChain()` for the token pool.
 * The fee is quoted live with `router.getFee()` and paid in the source chain's native token.
 */
import { encodeFunctionData, parseAbi, type Address, type PublicClient } from 'viem'
import { ccipFor, ccipLane } from '../config/ccip'
import { getChain, type ChainCfg } from '../config/chains'
import { prepareTx } from './tx'

export interface CcipSender {
  sendTransaction: (tx: { to: Address; data: `0x${string}`; value?: bigint; gas: bigint; maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint }) => Promise<`0x${string}`>
}

const routerAbi = parseAbi([
  'struct EVMTokenAmount { address token; uint256 amount; }',
  'struct EVM2AnyMessage { bytes receiver; bytes data; EVMTokenAmount[] tokenAmounts; address feeToken; bytes extraArgs; }',
  'function getFee(uint64 destinationChainSelector, EVM2AnyMessage message) view returns (uint256 fee)',
  'function ccipSend(uint64 destinationChainSelector, EVM2AnyMessage message) payable returns (bytes32)',
])

const erc20Abi = parseAbi([
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
])

export const CCIP_EXTRA_ARGS = '0x' as const

/** The EVM2AnyMessage that moves `amount` of `token` to `recipient`, fee paid in native. */
export function ccipMessage(token: Address, amount: bigint, recipient: Address) {
  const receiver = `0x${recipient.toLowerCase().replace(/^0x/, '').padStart(64, '0')}` as `0x${string}`
  return {
    receiver,
    data: '0x' as `0x${string}`,
    tokenAmounts: [{ token, amount }],
    feeToken: '0x0000000000000000000000000000000000000000' as Address,
    extraArgs: CCIP_EXTRA_ARGS,
  }
}

/** Exact calldata for ccipSend; value must equal the live getFee quote. */
export function buildCcipSendCalldata(params: {
  fromId: number
  toId: number
  token: Address
  amount: bigint
  recipient: Address
}): { to: Address; data: `0x${string}` } {
  const from = ccipFor(params.fromId)
  const to = ccipFor(params.toId)
  if (!from || !to) throw new Error('CCIP is not configured for this pair of chains.')
  if (!ccipLane(params.fromId, params.toId)) throw new Error('Chainlink CCIP has no CCIP-BnM lane for this direction.')
  return {
    to: from.router,
    data: encodeFunctionData({
      abi: routerAbi,
      functionName: 'ccipSend',
      args: [to.selector, ccipMessage(params.token, params.amount, params.recipient)],
    }),
  }
}

export async function quoteCcipFee(
  client: PublicClient,
  fromId: number,
  toId: number,
  token: Address,
  amount: bigint,
  recipient: Address,
): Promise<bigint> {
  const from = ccipFor(fromId)
  const to = ccipFor(toId)
  if (!from || !to) throw new Error('CCIP is not configured for this pair of chains.')
  if (!ccipLane(fromId, toId)) throw new Error('Chainlink CCIP has no CCIP-BnM lane for this direction.')
  return client.readContract({
    address: from.router,
    abi: routerAbi,
    functionName: 'getFee',
    args: [to.selector, ccipMessage(token, amount, recipient)],
  })
}

/** Simulate the exact send (fee + approval state) without signing. */
export async function simulateCcipSend(p: {
  client: PublicClient
  fromId: number
  toId: number
  token: Address
  amount: bigint
  recipient: Address
  account: Address
}): Promise<{ fee: bigint }> {
  const from = ccipFor(p.fromId)
  const to = ccipFor(p.toId)
  if (!from || !to) throw new Error('CCIP is not configured for this pair of chains.')
  const fee = await quoteCcipFee(p.client, p.fromId, p.toId, p.token, p.amount, p.recipient)
  const data = encodeFunctionData({ abi: routerAbi, functionName: 'ccipSend', args: [to.selector, ccipMessage(p.token, p.amount, p.recipient)] })
  await p.client.call({ account: p.account, to: from.router, data, value: fee })
  return { fee }
}

export async function executeCcipBridge(p: {
  fromChainId: number
  toChainId: number
  token: Address
  amount: bigint
  recipient: Address
  wallet: CcipSender
  client: PublicClient
  onStep: (step: 'approve' | 'send', state: 'active' | 'done' | 'failed', hash?: string) => void
}): Promise<{ approveHash?: `0x${string}`; sendHash: `0x${string}`; fee: bigint }> {
  const fromCfg = ccipFor(p.fromChainId)
  const toCfg = ccipFor(p.toChainId)
  const chain: ChainCfg | undefined = getChain(p.fromChainId)
  if (!fromCfg || !toCfg || !chain) throw new Error('CCIP is not configured for this pair of chains.')
  if (!ccipLane(p.fromChainId, p.toChainId)) throw new Error('Chainlink CCIP has no CCIP-BnM lane for this direction.')

  const allowance = await p.client.readContract({
    address: p.token,
    abi: erc20Abi,
    functionName: 'allowance',
    args: [p.recipient, fromCfg.router],
  })

  let approveHash: `0x${string}` | undefined
  if (allowance < p.amount) {
    p.onStep('approve', 'active')
    try {
      const tx = await prepareTx(p.client, chain, {
        to: p.token,
        data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [fromCfg.router, p.amount] }),
        account: p.recipient,
      })
      approveHash = await p.wallet.sendTransaction(tx)
      const rc = await p.client.waitForTransactionReceipt({ hash: approveHash })
      if (rc.status !== 'success') throw new Error('CCIP-BnM approval reverted on the source chain.')
      p.onStep('approve', 'done', approveHash)
    } catch (e) {
      p.onStep('approve', 'failed')
      throw e
    }
  } else {
    p.onStep('approve', 'done')
  }

  const fee = await quoteCcipFee(p.client, p.fromChainId, p.toChainId, p.token, p.amount, p.recipient)
  p.onStep('send', 'active')
  let sendHash: `0x${string}`
  try {
    const built = buildCcipSendCalldata({
      fromId: p.fromChainId,
      toId: p.toChainId,
      token: p.token,
      amount: p.amount,
      recipient: p.recipient,
    })
    const tx = await prepareTx(p.client, chain, {
      to: built.to,
      data: built.data,
      value: fee,
      account: p.recipient,
    })
    sendHash = await p.wallet.sendTransaction(tx)
  } catch (e) {
    p.onStep('send', 'failed')
    throw e
  }
  const rc = await p.client.waitForTransactionReceipt({ hash: sendHash })
  if (rc.status !== 'success') {
    p.onStep('send', 'failed', sendHash)
    throw new Error('CCIP send reverted on the source chain.')
  }
  p.onStep('send', 'done', sendHash)
  return { approveHash, sendHash, fee }
}
