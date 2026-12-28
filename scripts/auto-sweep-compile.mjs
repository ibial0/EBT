/**
 * Compile contracts/EbtAutoSweep.sol with solc-js and write the minimal artifact used by the
 * deployment script and tests. Run: node scripts/auto-sweep-compile.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import solc from 'solc'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = readFileSync(resolve(root, 'contracts/EbtAutoSweep.sol'), 'utf8')

const input = {
  language: 'Solidity',
  sources: {
    'EbtAutoSweep.sol': { content: source },
  },
  settings: {
    optimizer: { enabled: true, runs: 200 },
    outputSelection: {
      '*': {
        '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'],
      },
    },
  },
}

const output = JSON.parse(solc.compile(JSON.stringify(input)))
const errors = (output.errors ?? []).filter((e) => e.severity === 'error')
if (errors.length) {
  for (const e of errors) console.error(e.formattedMessage)
  process.exit(1)
}
const contract = output.contracts?.['EbtAutoSweep.sol']?.EbtAutoSweep
if (!contract?.evm?.bytecode?.object || !contract.abi) {
  console.error('EbtAutoSweep compiled without bytecode or ABI')
  process.exit(1)
}
const artifact = {
  contractName: 'EbtAutoSweep',
  source: 'contracts/EbtAutoSweep.sol',
  compiler: solc.version(),
  abi: contract.abi,
  bytecode: `0x${contract.evm.bytecode.object}`,
  deployedBytecode: `0x${contract.evm.deployedBytecode.object}`,
}
const outDir = resolve(root, 'contracts/build')
mkdirSync(outDir, { recursive: true })
writeFileSync(resolve(outDir, 'EbtAutoSweep.json'), `${JSON.stringify(artifact, null, 2)}\n`)
console.log(`compiled EbtAutoSweep with ${solc.version()} (bytecode ${(artifact.bytecode.length - 2) / 2} bytes)`)
