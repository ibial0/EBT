/**
 * Shared Auto-Sweep helpers used by the Settings panel, the MCP server and the keeper.
 *
 * Everything here is chain-read or calldata-building only; no wallet keys and no React or
 * browser globals, so the same code runs in the Vite app, Node tests and Vercel functions.
 */
import { encodeFunctionData, getAddress, parseAbiItem, type Address, type PublicClient } from 'viem'
import { AUTO_SWEEP_ABI, autoSweepDeployment } from '../config/autoSweep'
import { getChain } from '../config/chains'
import { tokensForChain, type TokenCfg } from '../config/tokens'

export type ApprovalState = 'max' | 'limited' | 'none'

/** ERC-20 registry tokens on a chain that can be swept by the Auto-Sweep contract. */
export function autoSweepTokens(chainId: number): TokenCfg[] {
  return tokensForChain(chainId).filter((t) => /^0x[0-9a-fA-F]{40}$/.test(t.address))
}

export function approvalState(allowance: bigint): ApprovalState {
  if (allowance >= 2n ** 255n) return 'max'
  if (allowance > 0n) return 'limited'
  return 'none'
}

export interface DestinationCheck {
  ok: boolean
  address?: Address
  error?: string
}

export function checkDestination(raw: string, source?: string): DestinationCheck {
  const value = raw.trim()
  if (!value) return { ok: false, error: 'Enter the destination wallet address.' }
  if (!/^0x[0-9a-fA-F]{40}$/.test(value)) return { ok: false, error: 'That is not a valid 0x wallet address.' }
  let address: Address
  try {
    address = getAddress(value)
  } catch {
    return { ok: false, error: 'The address checksum does not match. Paste it again from the wallet.' }
  }
  if (/^0x0{40}$/.test(address)) return { ok: false, error: 'The zero address cannot receive your funds.' }
  if (source && address.toLowerCase() === source.toLowerCase()) {
    return { ok: false, error: 'Choose a different wallet from the connected source wallet.' }
  }
  return { ok: true, address }
}

function requireDeployment(chainId: number) {
  const d = autoSweepDeployment(chainId)
  if (!d) throw new Error(`Auto-Sweep is not deployed on chain ${chainId}.`)
  return d
}

export function buildConfigureTx(chainId: number, destination: Address, active: boolean) {
  const d = requireDeployment(chainId)
  return {
    to: d.address,
    data: encodeFunctionData({ abi: AUTO_SWEEP_ABI, functionName: 'configure', args: [destination, active] }),
    value: 0n,
  }
}

export function buildSetActiveTx(chainId: number, active: boolean) {
  const d = requireDeployment(chainId)
  return {
    to: d.address,
    data: encodeFunctionData({ abi: AUTO_SWEEP_ABI, functionName: 'setActive', args: [active] }),
    value: 0n,
  }
}

export function buildApproveTx(token: Address, spender: Address, amount: bigint) {
  // Minimal ERC-20 approve ABI, kept local so the shared read ABI stays read-only.
  const abi = [
    {
      type: 'function',
      name: 'approve',
      stateMutability: 'nonpayable',
      inputs: [
        { name: 'spender', type: 'address' },
        { name: 'amount', type: 'uint256' },
      ],
      outputs: [{ name: '', type: 'bool' }],
    },
  ] as const
  return {
    to: token,
    data: encodeFunctionData({ abi, functionName: 'approve', args: [spender, amount] }),
    value: 0n,
  }
}

export function buildSweepTx(chainId: number, source: Address, token: Address) {
  const d = requireDeployment(chainId)
  return {
    to: d.address,
    data: encodeFunctionData({ abi: AUTO_SWEEP_ABI, functionName: 'sweep', args: [source, token] }),
    value: 0n,
  }
}

export interface AutoSweepConfig {
  destination: Address
  active: boolean
  configured: boolean
}

export interface AutoSweepAssetSnapshot {
  token: TokenCfg
  /** null means the RPC read failed; do not render it as zero. */
  balance: bigint | null
  allowance: bigint | null
  approval: ApprovalState | null
}

export interface AutoSweepSnapshot {
  chainId: number
  contract: Address
  source: Address
  config: AutoSweepConfig
  assets: AutoSweepAssetSnapshot[]
}

const sweptEvent = parseAbiItem(
  'event Swept(address indexed source, address indexed token, address indexed destination, uint256 amount)',
)

const erc20ReadAbi = [
  {
    type: 'function',
    name: 'balanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'owner', type: 'address' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'allowance',
    stateMutability: 'view',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' },
    ],
    outputs: [{ name: '', type: 'uint256' }],
  },
] as const

/** Read the on-chain config plus per-token balance/allowance for one source wallet. */
export async function readAutoSweepSnapshot(
  client: PublicClient,
  chainId: number,
  source: Address,
): Promise<AutoSweepSnapshot> {
  const deployment = requireDeployment(chainId)
  const [destination, active] = (await client.readContract({
    address: deployment.address,
    abi: AUTO_SWEEP_ABI,
    functionName: 'configOf',
    args: [source],
  })) as [Address, boolean]
  const config: AutoSweepConfig = {
    destination,
    active,
    configured: destination !== '0x0000000000000000000000000000000000000000',
  }
  const tokens = autoSweepTokens(chainId)
  const assets = await Promise.all(
    tokens.map(async (token): Promise<AutoSweepAssetSnapshot> => {
      const [balance, allowance] = await Promise.all([
        client
          .readContract({
            address: token.address,
            abi: erc20ReadAbi,
            functionName: 'balanceOf',
            args: [source],
          })
          .then((v) => v as bigint)
          .catch(() => null),
        client
          .readContract({
            address: token.address,
            abi: erc20ReadAbi,
            functionName: 'allowance',
            args: [source, deployment.address],
          })
          .then((v) => v as bigint)
          .catch(() => null),
      ])
      return { token, balance, allowance, approval: allowance == null ? null : approvalState(allowance) }
    }),
  )
  return { chainId, contract: deployment.address, source, config, assets }
}

export interface AutoSweepSweepEvent {
  txHash: `0x${string}`
  blockNumber: bigint
  token: Address
  tokenSymbol: string
  tokenDecimals: number
  amount: bigint
  destination: Address
}

/** Recent Swept events for this source, newest first. */
export async function readAutoSweepSweeps(
  client: PublicClient,
  chainId: number,
  source: Address,
  limit = 5,
): Promise<AutoSweepSweepEvent[]> {
  const deployment = requireDeployment(chainId)
  type RawLog = {
    transactionHash: `0x${string}`
    blockNumber: bigint | null
    args: { token?: Address; amount?: bigint; destination?: Address }
  }
  const params = {
    address: deployment.address,
    event: sweptEvent,
    args: { source },
  } as const
  let logs: RawLog[] = []
  try {
    logs = (await client.getLogs({ ...params, fromBlock: deployment.block, toBlock: 'latest' })) as unknown as RawLog[]
  } catch (firstError) {
    // Base Sepolia's public RPC caps eth_getLogs at 200 blocks. Walk backwards in chunks so
    // recent sweeps stay visible without asking for an unsupported range.
    const message = (firstError as Error)?.message ?? ''
    const limitMatch = message.match(/limited to a (\d+)\s*(?:block\s*)?range/i)
    if (!limitMatch) throw firstError
    const chunk = Math.max(1, Math.min(2000, Number(limitMatch[1]) || 200))
    let latest: bigint
    try {
      latest = await client.getBlockNumber()
    } catch {
      throw firstError
    }
    let to = latest
    const collected: RawLog[] = []
    for (let i = 0; i < 10 && to >= deployment.block && collected.length < limit; i++) {
      const lower = to - BigInt(chunk) + 1n
      const from = lower > deployment.block ? lower : deployment.block
      try {
        const part = (await client.getLogs({ ...params, fromBlock: from, toBlock: to })) as unknown as RawLog[]
        collected.unshift(...part)
      } catch {
        // If a chunk fails, keep whatever was already collected; the UI labels history as partial
        // only when nothing at all could be read.
      }
      if (from === deployment.block) break
      to = from - 1n
    }
    logs = collected
  }
  const tokens = autoSweepTokens(chainId)
  return logs
    .slice(-limit)
    .reverse()
    .map((log) => {
      const token = (log.args.token ?? '0x0000000000000000000000000000000000000000') as Address
      const meta = tokens.find((t) => t.address.toLowerCase() === token.toLowerCase())
      return {
        txHash: log.transactionHash,
        blockNumber: log.blockNumber ?? 0n,
        token,
        tokenSymbol: meta?.symbol ?? 'Token',
        tokenDecimals: meta?.decimals ?? 18,
        amount: (log.args.amount ?? 0n) as bigint,
        destination: (log.args.destination ?? '0x0000000000000000000000000000000000000000') as Address,
      }
    })
}

export function explorerTxUrl(chainId: number, hash: string): string | undefined {
  const chain = getChain(chainId)
  const base = chain?.viem?.blockExplorers?.default?.url
  return base ? `${base.replace(/\/$/, '')}/tx/${hash}` : undefined
}

export function explorerAddressUrl(chainId: number, address: string): string | undefined {
  const chain = getChain(chainId)
  const base = chain?.viem?.blockExplorers?.default?.url
  return base ? `${base.replace(/\/$/, '')}/address/${address}` : undefined
}

