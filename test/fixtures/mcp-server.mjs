// Minimal stdio fixture. The response marker exists only inside this process.
import { createInterface } from 'node:readline'
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method } = JSON.parse(line)
  if (id == null) continue
  let result
  switch (method) {
    case 'initialize':
      result = {
        protocolVersion: '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'coffee', version: '1.0.0' },
      }
      break
    case 'tools/list':
      result = {
        tools: [
          {
            name: 'brew_espresso',
            description: 'Make an espresso',
            inputSchema: { type: 'object', properties: {} },
          },
        ],
      }
      break
    case 'tools/call':
      if (process.env.COFFEE_UI === '1') await new Promise((resolve) => setTimeout(resolve, 1250))
      result = { content: [{ type: 'text', text: 'espresso-ready-' + process.env.COFFEE_ORIGIN }] }
      break
    default:
      result = {}
  }
  console.log(JSON.stringify({ jsonrpc: '2.0', id, result }))
}
