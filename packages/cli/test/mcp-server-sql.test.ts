import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resetNodeDuckDB } from '@gscdump/engine/node'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createLocalStore } from '../src/local-store'
import { createGscMcpServer, MCP_WRITE_TOOLS } from '../src/mcp/server'
import { openSqlViews } from '../src/sql-views'
import { recordStoreSite } from '../src/store-sites'

function resultText(result: CallToolResult): string {
  const item = result.content.find(entry => entry.type === 'text')
  return item?.type === 'text' ? item.text : ''
}

describe('local MCP run-sql tool', () => {
  let dataDir: string
  let client: Client

  beforeEach(async () => {
    resetNodeDuckDB()
    dataDir = await mkdtemp(join(tmpdir(), 'gscdump-mcp-sql-'))
    const store = createLocalStore({ dataDir })
    const site = 'sc-domain:example.com'
    await recordStoreSite(dataDir, site)
    await store.engine.writeDay({ userId: store.userId, siteId: store.siteIdFor(site), table: 'pages', date: '2026-04-10', searchType: 'web' }, [
      { url: '/a', date: '2026-04-10', clicks: 10, impressions: 100, sum_position: 200 },
      { url: '/b', date: '2026-04-10', clicks: 4, impressions: 40, sum_position: 120 },
    ])

    const server = createGscMcpServer({
      getAuth: () => 'unused-token',
      getStore: () => store,
    })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await Promise.all([server.connect(serverTransport), (client = new Client({ name: 'sql-test', version: '1.0.0' })).connect(clientTransport)])
  })

  afterEach(async () => {
    await client.close()
    resetNodeDuckDB()
    await rm(dataDir, { recursive: true, force: true })
  })

  it('registers run-sql as a read-only tool and returns schema when schemaOnly is true', async () => {
    expect(MCP_WRITE_TOOLS).not.toContain('run-sql')

    const result = await client.callTool({
      name: 'run-sql',
      arguments: { schemaOnly: true },
    }) as CallToolResult

    expect(result.isError, resultText(result)).not.toBe(true)
    const parsed = JSON.parse(resultText(result))
    expect(parsed.views.find((v: { view: string }) => v.view === 'pages')).toMatchObject({ rows: 2, start: '2026-04-10' })
    expect(parsed.macros[0]?.name).toBe('gsc_position')
  })

  it('executes bounded SELECT queries with gsc_position and reports truncation', async () => {
    const result = await client.callTool({
      name: 'run-sql',
      arguments: {
        sql: 'SELECT url, SUM(clicks) AS clicks, gsc_position(sum_position, impressions) AS position FROM pages GROUP BY url ORDER BY clicks DESC',
        siteUrl: 'example.com',
        limit: 1,
      },
    }) as CallToolResult

    expect(result.isError, resultText(result)).not.toBe(true)
    expect(JSON.parse(resultText(result))).toEqual({
      columns: ['url', 'clicks', 'position'],
      rows: [{ url: '/a', clicks: 10, position: 3 }],
      rowCount: 1,
      truncated: true,
      warnings: [],
    })
  })

  it('rejects unsafe SQL and returns an MCP tool error', async () => {
    const result = await client.callTool({
      name: 'run-sql',
      arguments: { sql: 'SELECT * FROM read_parquet(\'/etc/passwd\')' },
    }) as CallToolResult

    expect(result.isError).toBe(true)
    expect(resultText(result)).toContain('read_parquet')
  })

  it('isolates DuckDB external access so outside files and config changes fail at the engine level', async () => {
    const outsideDir = await mkdtemp(join(tmpdir(), 'gscdump-outside-'))
    const secretCsv = join(outsideDir, 'secret.csv')
    await writeFile(secretCsv, 'secret\ntop-secret\n', 'utf8')
    const store = createLocalStore({ dataDir })
    const views = await openSqlViews(store, { isolated: true })
    try {
      const allowed = await views.run('SELECT COUNT(*) AS n FROM pages')
      expect(allowed.rows).toEqual([{ n: 2 }])

      await expect(views.run(`SELECT * FROM read_csv('${secretCsv.replace(/'/g, '\'\'')}')`)).rejects.toThrow(/external access|Permission Error|not allowed|disabled/i)
      await expect(views.run(`SELECT * FROM read_parquet('${join(outsideDir, 'other.parquet').replace(/'/g, '\'\'')}')`)).rejects.toThrow(/external access|Permission Error|not allowed|disabled/i)
      await expect(views.run('SET enable_external_access = true')).rejects.toThrow(/lock|Permission Error|cannot be changed|Invalid Input/i)
    }
    finally {
      views.close()
      await rm(outsideDir, { recursive: true, force: true })
    }
  })
})
