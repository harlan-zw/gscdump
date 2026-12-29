import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resetNodeDuckDB } from '@gscdump/engine/node'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { recordInspections } from '../src/local-entities'
import { createLocalStore } from '../src/local-store'
import { createGscMcpServer, MCP_WRITE_TOOLS } from '../src/mcp/server'
import { recordStoreSite } from '../src/store-sites'

function resultText(result: CallToolResult): string {
  const item = result.content.find(entry => entry.type === 'text')
  return item?.type === 'text' ? item.text : ''
}

describe('local MCP open tool', () => {
  let dataDir: string
  let client: Client

  beforeEach(async () => {
    resetNodeDuckDB()
    dataDir = await mkdtemp(join(tmpdir(), 'gscdump-mcp-open-'))
    const store = createLocalStore({ dataDir })
    const site = 'sc-domain:example.com'
    await recordStoreSite(dataDir, site)
    const siteId = store.siteIdFor(site)
    const tenant = { userId: store.userId, siteId }

    await store.engine.writeDay({ ...tenant, table: 'pages', date: '2026-04-10', searchType: 'web' }, [
      { url: '/a', date: '2026-04-10', clicks: 12, impressions: 120, sum_position: 240 },
      { url: '/b', date: '2026-04-10', clicks: 4, impressions: 40, sum_position: 120 },
    ])
    await store.engine.writeDay({ ...tenant, table: 'page_queries', date: '2026-04-10', searchType: 'web' }, [
      { url: '/a', query: 'alpha guide', date: '2026-04-10', clicks: 10, impressions: 100, sum_position: 150 },
    ])
    await recordInspections(store.dataSource, tenant, new Map(), [
      {
        url: 'https://example.com/a',
        inspectedAt: '2026-04-10T10:00:00Z',
        indexStatus: 'PASS',
        coverageState: 'Submitted and indexed',
        lastCrawlTime: '2026-04-09T00:00:00Z',
      },
    ])

    const server = createGscMcpServer({
      getAuth: () => 'unused-token',
      getStore: () => store,
    })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await Promise.all([
      server.connect(serverTransport),
      (client = new Client({ name: 'open-test', version: '1.0.0' })).connect(clientTransport),
    ])
  })

  afterEach(async () => {
    await client.close()
    resetNodeDuckDB()
    await rm(dataDir, { recursive: true, force: true })
  })

  it('registers open as a read-only tool and batches multiple targets in one call', async () => {
    expect(MCP_WRITE_TOOLS).not.toContain('open')

    const result = await client.callTool({
      name: 'open',
      arguments: {
        targets: ['sites', 'example.com:pages', 'example.com:tables', 'https://example.com/a'],
        days: 7,
      },
    }) as CallToolResult

    expect(result.isError, resultText(result)).not.toBe(true)
    const text = resultText(result)
    expect(text).toContain('example.com')
    expect(text).toContain('/a')
    expect(text).toContain('run-sql with')
    expect(text).toContain('verdict PASS, coverage "Submitted and indexed"')
    expect(text).toContain('queries: unknown')
    expect(text).not.toContain('"alpha guide"')
  })

  it('returns isError when all targets fail', async () => {
    const result = await client.callTool({
      name: 'open',
      arguments: {
        targets: ['nonexistent.example.org'],
      },
    }) as CallToolResult

    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('No Site matches nonexistent.example.org')
  })

  it('rejects more than 20 targets without at, and allows up to 100 targets when at is set', async () => {
    const tooMany = await client.callTool({
      name: 'open',
      arguments: {
        targets: Array.from<string>({ length: 21 }).fill('example.com'),
      },
    }) as CallToolResult

    expect(tooMany.isError).toBe(true)
    expect(resultText(tooMany)).toContain('up to 20 targets')

    const batchAt = await client.callTool({
      name: 'open',
      arguments: {
        at: 'example.com:indexing',
        targets: Array.from({ length: 25 }, (_, i) => `/p/${i}`),
      },
    }) as CallToolResult

    expect(batchAt.isError, resultText(batchAt)).not.toBe(true)
    expect(resultText(batchAt)).toContain('25 URLs checked')
  })

  it('keeps one large at batch in the reply limit and says what is missing', async () => {
    const result = await client.callTool({
      name: 'open',
      arguments: {
        at: 'example.com:indexing',
        targets: ['/a', ...Array.from({ length: 99 }, (_, i) => `/${i}/${'x'.repeat(1_900)}`)],
      },
    }) as CallToolResult
    const text = resultText(result)
    expect(result.isError).not.toBe(true)
    expect(text.length).toBeLessThan(90_000)
    expect(text).toContain('"https://example.com/a"  PASS')
    expect(text).toMatch(/\d+ lines not shown because the reply reached its byte budget/)
  })
})
