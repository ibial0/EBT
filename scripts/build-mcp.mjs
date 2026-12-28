/**
 * Bundle server/mcp.ts into api/mcp.js as one self-contained Vercel Node function.
 * The bundle includes the MCP SDK, zod, viem and the EBT engine so the function has no
 * extensionless-import/runtime-resolution risk inside the serverless runtime.
 */
import { build } from 'esbuild'
import { statSync } from 'node:fs'

const out = 'api/mcp.js'
await build({
  entryPoints: ['server/mcp.ts'],
  outfile: out,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  packages: 'bundle',
  legalComments: 'none',
  logLevel: 'warning',
})
const kb = Math.round(statSync(out).size / 1024)
console.log(`built ${out} (${kb} KB) from server/mcp.ts`)
