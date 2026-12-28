/**
 * Local runner for the EBT MCP function (development / tests only).
 * `npm run mcp:dev` runs the bundled api/mcp.js and starts this loopback server.
 */
import http from 'node:http'
import handler from '../api/mcp.js'

const PORT = Number(process.env.MCP_PORT || 8792)
const server = http.createServer(async (req, res) => {
  let raw = ''
  for await (const chunk of req) raw += chunk
  if (raw) {
    try {
      req.body = JSON.parse(raw)
    } catch {
      /* let the MCP handler answer the malformed body */
    }
  }
  await handler(req, res)
})
server.listen(PORT, '127.0.0.1', () => console.log(`EBT MCP local server on http://127.0.0.1:${PORT}/`))
