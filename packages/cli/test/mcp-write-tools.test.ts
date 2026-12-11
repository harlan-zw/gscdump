import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { describe, expect, it } from 'vitest'
import { createGscMcpServer, MCP_WRITE_TOOLS } from '../src/mcp/server'

async function listToolNames(allowWrites?: boolean): Promise<string[]> {
  const server = createGscMcpServer({ getAuth: () => 'test-access-token', ...(allowWrites === undefined ? {} : { allowWrites }) })
  const client = new Client({ name: 'write-tools-test', version: '1.0.0' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  const { tools } = await client.listTools()
  await client.close()
  await server.close()
  return tools.map(tool => tool.name)
}

describe('mCP write tools', () => {
  it('declares every tool that changes Search Console or Google state', () => {
    expect([...MCP_WRITE_TOOLS].sort()).toEqual([
      'add-site',
      'batch-request-indexing',
      'delete-site',
      'delete-sitemap',
      'request-indexing',
      'submit-sitemap',
      'unverify-site',
      'verify-site',
    ])
  })

  it('registers no write tool by default', async () => {
    const names = await listToolNames()
    expect(names).toContain('list-sites')
    expect(names).toContain('inspect-url')
    for (const tool of MCP_WRITE_TOOLS)
      expect(names).not.toContain(tool)
  })

  it('registers the write tools only after an explicit opt-in', async () => {
    const readOnly = await listToolNames(false)
    const names = await listToolNames(true)
    expect(names).toEqual(expect.arrayContaining([...readOnly, ...MCP_WRITE_TOOLS]))
    expect(names).toHaveLength(readOnly.length + MCP_WRITE_TOOLS.length)
  })
})
