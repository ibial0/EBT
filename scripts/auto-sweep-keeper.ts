/**
 * EBT Auto-Sweep keeper.
 *
 * Runs periodically (GitHub Actions schedule or manually). Reads every configured source from
 * the on-chain EbtAutoSweep contract, and for each active source + supported ERC-20 registry
 * token with a positive balance and sufficient allowance, calls the permissionless `sweep`.
 * Funds can only go to the destination the source set in the contract. This process holds a
 * testnet-only gas key (`EBT_KEEPER_KEY`) and never prints it. It is not needed for trust:
 * anyone can call `sweep`, and a paused source is rejected by the contract itself.
 */
import { existsSync, readFileSync } from 'node:fs'
import { createPublicClient, createWalletClient, formatUnits, http } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { AUTO_SWEEP_ABI, autoSweepChains, autoSweepDeployment } from '../src/config/autoSweep'
import { getChain } from '../src/config/chains'
import { RPC } from '../src/config/rpc'
import { tokensForChain } from '../src/config/tokens'

if (!process.env.EBT_KEEPER_KEY && existsSync('.env.local')) {
  // Local runs only; CI supplies the secret through the environment.
  for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2]
  }
}

const rawKey = (process.env.EBT_KEEPER_KEY ?? '').trim()
if (!/^0x[0-9a-fA-F]{64}$/.test(rawKey)) {
  console.error('Auto-Sweep keeper: EBT_KEEPER_KEY is missing or malformed. Set it as an environment secret.')
  process.exit(1)
}
const account = privateKeyToAccount(rawKey as `0x${string}`)
const onlyChain = process.env.EBT_KEEPER_CHAIN ? Number(process.env.EBT_KEEPER_CHAIN) : null

const balanceOfAbi = [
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

let sweeps = 0
let skippedForApproval = 0
let failures = 0

for (const chainId of autoSweepChains()) {
  if (onlyChain && chainId !== onlyChain) continue
  const deployment = autoSweepDeployment(chainId)
  const cfg = getChain(chainId)
  const rpc = RPC[chainId]
  if (!deployment || !cfg || !rpc) {
    console.error(`skip chain ${chainId}: missing deployment/rpc config`)
    continue
  }

  const transport = http(rpc, { fetchOptions: { headers: { 'user-agent': 'Mozilla/5.0' } } })
  const publicClient = createPublicClient({ chain: cfg.viem, transport })
  const walletClient = createWalletClient({ account, chain: cfg.viem, transport })
  const contract = deployment.address
  const tokens = tokensForChain(chainId).filter((t) => /^0x[0-9a-fA-F]{40}$/.test(t.address))

  let count = 0n
  try {
    count = (await publicClient.readContract({
      address: contract,
      abi: AUTO_SWEEP_ABI,
      functionName: 'sourceCount',
    })) as bigint
  } catch (e) {
    failures += 1
    console.error(`chain ${chainId}: cannot read sourceCount: ${(e as Error).message}`)
    continue
  }

  console.log(`chain ${chainId} (${cfg.short}): ${count} configured source(s), ${tokens.length} token(s)`)
  for (let i = 0n; i < count; i++) {
    let source: `0x${string}`
    let destination: `0x${string}`
    let active: boolean
    try {
      source = (await publicClient.readContract({
        address: contract,
        abi: AUTO_SWEEP_ABI,
        functionName: 'sourceAt',
        args: [i],
      })) as `0x${string}`
      ;[destination, active] = (await publicClient.readContract({
        address: contract,
        abi: AUTO_SWEEP_ABI,
        functionName: 'configOf',
        args: [source],
      })) as [string, boolean]
    } catch (e) {
      failures += 1
      console.error(`chain ${chainId}: cannot read source ${i}: ${(e as Error).message}`)
      continue
    }
    if (!active || destination === '0x0000000000000000000000000000000000000000') {
      console.log(`chain ${chainId} source ${source}: paused/empty config, skip`)
      continue
    }

    for (const token of tokens) {
      try {
        const balance = (await publicClient.readContract({
          address: token.address,
          abi: balanceOfAbi,
          functionName: 'balanceOf',
          args: [source],
        })) as bigint
        if (balance === 0n) continue
        const allowance = (await publicClient.readContract({
          address: token.address,
          abi: balanceOfAbi,
          functionName: 'allowance',
          args: [source, contract],
        })) as bigint
        if (allowance < balance) {
          skippedForApproval += 1
          console.log(
            `chain ${chainId} source ${source} ${token.symbol}: balance ${formatUnits(balance, token.decimals)}, allowance ${formatUnits(allowance, token.decimals)} -> waiting for approval`,
          )
          continue
        }
        const hash = await walletClient.writeContract({
          address: contract,
          abi: AUTO_SWEEP_ABI,
          functionName: 'sweep',
          args: [source, token.address],
          account,
          chain: cfg.viem,
        })
        const receipt = await publicClient.waitForTransactionReceipt({ hash })
        if (receipt.status !== 'success') throw new Error(`sweep reverted in ${hash}`)
        sweeps += 1
        console.log(
          `SWEPT chain=${chainId} source=${source} token=${token.symbol} amount=${formatUnits(balance, token.decimals)} tx=${hash} destination=${destination}`,
        )
      } catch (e) {
        failures += 1
        console.error(`chain ${chainId} source ${source} ${token.symbol}: ${(e as Error).message}`)
      }
    }
  }
}

console.log(`Auto-Sweep keeper done: ${sweeps} sweep(s), ${skippedForApproval} waiting for approval, ${failures} failure(s)`)
// A single failing token/source must not hide the rest of the scan; the log carries the failures.
