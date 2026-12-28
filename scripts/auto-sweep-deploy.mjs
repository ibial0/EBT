/**
 * Deploy EbtAutoSweep on the requested testnets using the throwaway local test wallet.
 * Usage: node scripts/auto-sweep-deploy.mjs [chainId ...]
 * Never prints the mnemonic or private key; only deployed contract addresses / tx hashes.
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPublicClient, createWalletClient, defineChain, http } from 'viem'
import { mnemonicToAccount } from 'viem/accounts'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const artifact = JSON.parse(readFileSync(resolve(root, 'contracts/build/EbtAutoSweep.json'), 'utf8'))
const walletFile = JSON.parse(readFileSync(resolve(root, '.test-wallet.json'), 'utf8'))
const account = mnemonicToAccount(walletFile.mnemonic)

const CHAINS = {
  11155111: {
    name: 'Ethereum Sepolia',
    rpc: 'https://ethereum-sepolia-rpc.publicnode.com',
    explorer: 'https://sepolia.etherscan.io',
    native: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 },
  },
  84532: {
    name: 'Base Sepolia',
    rpc: 'https://sepolia.base.org',
    explorer: 'https://sepolia.basescan.org',
    native: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 },
  },
  421614: {
    name: 'Arbitrum Sepolia',
    rpc: 'https://sepolia-rollup.arbitrum.io/rpc',
    explorer: 'https://sepolia.arbiscan.io',
    native: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  },
  11155420: {
    name: 'OP Sepolia',
    rpc: 'https://sepolia.optimism.io',
    explorer: 'https://sepolia-optimism.etherscan.io',
    native: { name: 'Sepolia Ether', symbol: 'ETH', decimals: 18 },
  },
  5042002: {
    name: 'Arc Testnet',
    rpc: 'https://rpc.testnet.arc.io',
    explorer: 'https://testnet.arcscan.app',
    native: { name: 'USD Coin', symbol: 'USDC', decimals: 18 },
  },
}

const requested = process.argv.slice(2).map(Number).filter(Boolean)
const chainIds = requested.length ? requested : [11155111, 84532, 421614]
const out = []
for (const chainId of chainIds) {
  const cfg = CHAINS[chainId]
  if (!cfg) {
    console.error(`chain ${chainId}: not configured in deploy script`)
    process.exitCode = 1
    continue
  }
  const chain = defineChain({ id: chainId, name: cfg.name, nativeCurrency: cfg.native, rpcUrls: { default: { http: [cfg.rpc] } } })
  const transport = http(cfg.rpc, { fetchOptions: { headers: { 'user-agent': 'Mozilla/5.0' } } })
  const publicClient = createPublicClient({ chain, transport })
  const wallet = createWalletClient({ account, chain, transport })
  try {
    const [balance, nonce, gasPrice] = await Promise.all([
      publicClient.getBalance({ address: account.address }),
      publicClient.getTransactionCount({ address: account.address }),
      publicClient.getGasPrice().catch(() => 0n),
    ])
    console.log(`${cfg.name} (${chainId}): deployer ${account.address}, nonce ${nonce}, balance ${balance} wei, gasPrice ${gasPrice} wei`)
    const hash = await wallet.deployContract({ abi: artifact.abi, bytecode: artifact.bytecode, args: [] })
    const receipt = await publicClient.waitForTransactionReceipt({ hash })
    if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error(`deployment reverted (${hash})`)
    const code = await publicClient.getCode({ address: receipt.contractAddress })
    if (!code || code === '0x') throw new Error('no bytecode at deployed address')
    const count = await publicClient.readContract({ address: receipt.contractAddress, abi: artifact.abi, functionName: 'sourceCount' })
    const row = {
      chainId,
      name: cfg.name,
      address: receipt.contractAddress,
      block: Number(receipt.blockNumber),
      txHash: hash,
      gasUsed: Number(receipt.gasUsed),
      sourceCount: Number(count),
      explorer: `${cfg.explorer}/address/${receipt.contractAddress}`,
    }
    out.push(row)
    console.log(JSON.stringify(row))
  } catch (e) {
    console.error(`${cfg.name} (${chainId}): ${e?.shortMessage || e?.message || e}`)
    process.exitCode = 1
  }
}
console.log('DEPLOY_JSON=' + JSON.stringify(out))
