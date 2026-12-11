import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { expect, it, vi } from 'vitest'
import { createGscMcpServer } from '../src/mcp/server'

const writes = ['request-indexing', 'batch-request-indexing', 'add-site', 'delete-site', 'submit-sitemap', 'delete-sitemap', 'get-verification-token', 'verify-site', 'unverify-site']
it.each([false, true])('requires write opt-in: %s', async (allowWrites) => {
  const getAuth = vi.fn(() => 'fixture-token')
  const server = createGscMcpServer({ getAuth, ...allowWrites ? { allowWrites } : {} })
  const client = new Client({ name: 'write-policy', version: '1' })
  const [ct, st] = InMemoryTransport.createLinkedPair()
  try {
    await Promise.all([client.connect(ct), server.connect(st)])
    const names = (await client.listTools()).tools.map(tool => tool.name)
    expect(names).toContain('list-sites')
    for (const name of writes) {
      expect(names.includes(name), name).toBe(allowWrites)
      if (!allowWrites)
        expect(await client.callTool({ name, arguments: {} })).toMatchObject({ isError: true })
    }
    expect(getAuth).not.toHaveBeenCalled()
  }
  finally {
    await client.close()
    await server.close()
  }
})
