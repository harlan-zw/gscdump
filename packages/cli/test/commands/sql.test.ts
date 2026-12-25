import type { LocalStore } from '../../src/local-store'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resetNodeDuckDB } from '@gscdump/engine/node'
import { runCommand } from 'citty'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sqlCommand } from '../../src/commands/sql'
import { createLocalStore } from '../../src/local-store'

const state = vi.hoisted(() => ({
  store: undefined as LocalStore | undefined,
  authMode: 'Local' as 'Local' | 'Hosted',
  hostedQuery: vi.fn(),
  hostedSchema: vi.fn(),
}))

vi.mock('../../src/auth-state', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/auth-state')>(),
  resolveAuthentication: vi.fn(async () => state.authMode === 'Hosted'
    ? { _tag: 'Hosted' as const, apiKey: 'gsd_user_test', apiRoot: 'https://gscdump.com/api' }
    : { _tag: 'Local' as const }),
}))

vi.mock('../../src/config', () => ({
  loadConfig: vi.fn(async () => ({})),
}))

vi.mock('../../src/context', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/context')>(),
  createCommandContext: vi.fn(async () => ({
    config: {},
    store: state.store,
    dataDir: state.store!.dataDir,
    resolveSite: vi.fn(async (hint: string) => hint),
    matchSite: vi.fn(async (hint: string) => ({ kind: 'resolved', siteUrl: hint, via: 'exact' })),
  })),
}))

vi.mock('../../src/hosted-site', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/hosted-site')>(),
  resolveHostedSite: vi.fn(async (args: Record<string, unknown>) => {
    if ((args._ as string[] | undefined)?.length)
      throw new Error('unexpected positional passed to resolveHostedSite')
    return {
      site: { siteId: 's_01', siteUrl: 'https://example.com/' },
      client: {
        queryAnalyticsSql: state.hostedQuery,
        getAnalyticsSqlSchema: state.hostedSchema,
      },
    }
  }),
}))

vi.mock('../../src/auth', () => ({ probeAuth: vi.fn(async () => 'none') }))

vi.mock('../../src/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/utils')>()
  return { ...actual, logger: { debug: vi.fn(), info: vi.fn(), success: vi.fn(), warn: vi.fn(), error: vi.fn() } }
})

const SITE = 'sc-domain:example.com'

describe('gscdump sql command', () => {
  let dataDir: string
  let output: string[]
  const originalLog = console.log

  beforeEach(async () => {
    resetNodeDuckDB()
    vi.clearAllMocks()
    state.authMode = 'Local'
    dataDir = await mkdtemp(join(tmpdir(), 'gscdump-sql-cmd-'))
    const store = createLocalStore({ dataDir })
    state.store = store
    const siteId = store.siteIdFor(SITE)
    await store.engine.writeDay({ userId: store.userId, siteId, table: 'pages', date: '2026-04-10', searchType: 'web' }, [
      { url: '/a', date: '2026-04-10', clicks: 10, impressions: 100, sum_position: 200 },
      { url: '/b', date: '2026-04-10', clicks: 5, impressions: 50, sum_position: 150 },
    ])
    await store.engine.writeDay({ userId: store.userId, siteId, table: 'pages', date: '2026-04-11', searchType: 'web' }, [
      { url: '/c', date: '2026-04-11', clicks: 2, impressions: 20, sum_position: 20 },
    ])
    output = []
    console.log = (...args: unknown[]) => {
      output.push(args.map(String).join(' '))
    }
  })

  afterEach(async () => {
    console.log = originalLog
    resetNodeDuckDB()
    await rm(dataDir, { recursive: true, force: true })
  })

  async function run(...rawArgs: string[]) {
    output = []
    await runCommand(sqlCommand, { rawArgs: ['--quiet', ...rawArgs] })
    return output.join('\n')
  }

  it('runs positional SQL against the local Store with --limit and --start/--end', async () => {
    const result = JSON.parse(await run(
      'SELECT url, clicks FROM pages ORDER BY clicks DESC',
      '--start',
      '2026-04-10',
      '--end',
      '2026-04-10',
      '--limit',
      '1',
    ))

    expect(result).toEqual({
      total: 1,
      data: [{ url: '/a', clicks: 10 }],
      truncated: true,
    })
  })

  it('applies --start/--end to comma-joined Store tables after subqueries without breaking CTEs named dates', async () => {
    const commaJoin = JSON.parse(await run(
      'SELECT COUNT(*) AS n FROM (SELECT 1) AS seed, pages',
      '--start',
      '2026-04-10',
      '--end',
      '2026-04-10',
    ))
    expect(commaJoin).toEqual({ total: 1, data: [{ n: 2 }] })

    const cteShadow = JSON.parse(await run(
      'WITH dates AS (SELECT 1 AS n) SELECT * FROM dates',
      '--start',
      '2026-04-10',
      '--end',
      '2026-04-10',
    ))
    expect(cteShadow).toEqual({ total: 1, data: [{ n: 1 }] })

    const populatedCteShadow = JSON.parse(await run(
      'WITH pages AS (SELECT 42 AS n) SELECT * FROM pages',
      '--start',
      '2026-04-10',
      '--end',
      '2026-04-10',
    ))
    expect(populatedCteShadow).toEqual({ total: 1, data: [{ n: 42 }] })
  })

  it('reads SQL from --file and lists local views with --schema', async () => {
    const file = join(dataDir, 'query.sql')
    await writeFile(file, 'SELECT SUM(clicks) AS clicks FROM pages', 'utf8')

    const queried = JSON.parse(await run('--file', file))
    expect(queried).toEqual({ total: 1, data: [{ clicks: 17 }] })

    const schema = JSON.parse(await run('--schema'))
    expect(schema.data.find((row: { view: string }) => row.view === 'pages')).toMatchObject({
      rows: 3,
      start: '2026-04-10',
      end: '2026-04-11',
    })
  })

  it('dispatches to Hosted v1 API in Hosted mode and falls back to Store with --local', async () => {
    state.authMode = 'Hosted'
    state.hostedQuery.mockResolvedValue({
      data: {
        columns: [{ name: 'date', type: 'DATE' }, { name: 'clicks', type: 'INTEGER' }],
        rows: [{ date: '2026-11-22', clicks: 99 }],
        meta: {
          rowCount: 1,
          truncated: false,
          queryMs: 8,
          engine: 'duckdb',
          searchType: 'web',
          requestedRange: null,
          tables: ['dates'],
          warnings: [],
        },
      },
      meta: { requestId: 'req_sql', surface: 'partner', version: '1.0', dataState: { id: 'searchConsole', view: 'ready', notices: ['stale'], message: 'The newest day is 2026-11-22.' } },
    })
    state.hostedSchema.mockResolvedValue({
      data: {
        tables: [{ name: 'bing_traffic', source: 'bing', available: true, grain: 'Daily Bing totals.', dateRange: null, rowCount: 10, columns: [{ name: 'date', type: 'DATE' }] }],
        macros: [],
        notes: [],
      },
    })

    const hostedResult = JSON.parse(await run('SELECT date, clicks FROM dates', '--site', 'example.com', '--limit', '10'))
    expect(hostedResult.meta).toMatchObject({ source: 'hosted', dataState: { id: 'searchConsole', notices: ['stale'] } })
    expect(hostedResult.data).toEqual([{ date: '2026-11-22', clicks: 99 }])
    expect(state.hostedQuery).toHaveBeenCalledWith({
      params: { siteId: 's_01' },
      body: { sql: 'SELECT date, clicks FROM dates', limit: 10 },
    })

    const hostedSchema = JSON.parse(await run('--schema', '--site', 'example.com'))
    expect(hostedSchema.meta.source).toBe('hosted')
    expect(hostedSchema.tables[0]?.name).toBe('bing_traffic')

    const localOverride = JSON.parse(await run('--local', 'SELECT COUNT(*) AS n FROM pages'))
    expect(localOverride).toEqual({ total: 1, data: [{ n: 3 }] })
  })

  it('rejects unsafe SQL before touching the engine or hosted API', async () => {
    await expect(run('DROP TABLE pages')).rejects.toMatchObject({
      message: expect.stringContaining('Unsafe SQL'),
    })
    await expect(run('SELECT * FROM read_parquet(\'/etc/passwd\')')).rejects.toMatchObject({
      message: expect.stringContaining('read_parquet'),
    })
    expect(state.hostedQuery).not.toHaveBeenCalled()
  })

  it('rejects impossible calendar dates for --start and --end', async () => {
    await expect(run('SELECT * FROM pages', '--start', '2026-02-30', '--end', '2026-03-01')).rejects.toMatchObject({
      message: expect.stringContaining('--start'),
    })
    await expect(run('SELECT * FROM pages', '--start', '2026-02-01', '--end', '2026-13-01')).rejects.toMatchObject({
      message: expect.stringContaining('--end'),
    })
    await expect(run('SELECT * FROM pages', '--start', '2026-02-29', '--end', '2026-03-01')).rejects.toMatchObject({
      message: expect.stringContaining('--start'),
    })
  })
})
