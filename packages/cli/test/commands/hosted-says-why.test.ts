import type { SiteDataState } from '@gscdump/contracts'
import type { CliRuntime } from '../../src/runtime'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runCli } from '../../src/cli'
import { createCliRuntime } from '../../src/runtime'

// An empty answer looks the same when Google has nothing, when the record lacks
// the days, and when nobody looked. gscdump.com sends the reason with the
// account, so each hosted command must say it.

const linked = { _tag: 'linked' } as const
const idle = { _tag: 'idle' } as const
const expired = { _tag: 'broken', fault: 'reauth_required' } as const
const covers = { from: '2026-09-13', to: '2026-12-20' }
const held = { _tag: 'held', covers, lastRowAt: '2026-12-19', freshUntil: '2099-01-01T00:00:00.000Z', complete: true } as const

const EMPTY: SiteDataState = { access: linked, data: { _tag: 'empty', askedAt: null, freshUntil: null, complete: true }, work: idle }
const HEALTHY: SiteDataState = { access: linked, data: held, work: idle }
const EXPIRED: SiteDataState = { access: expired, data: held, work: idle }
const EXPIRED_WITHOUT_DAYS: SiteDataState = { access: expired, data: { _tag: 'none' }, work: idle }
const PAUSED: SiteDataState = { access: linked, data: held, work: { _tag: 'paused', by: 'billing' } }
const firstSync = (): SiteDataState => ({ access: linked, data: { _tag: 'none' }, work: { _tag: 'moving', step: 'running', since: new Date().toISOString(), waitMs: 86_400_000 } })
const backfilling = (): SiteDataState => ({ access: linked, data: { ...held, complete: false }, work: { _tag: 'moving', step: 'running', since: new Date().toISOString(), waitMs: 86_400_000 } })

const ACCESS_EXPIRED = 'Google access expired for this Site.'
const RECONNECT = 'The Site owner must reconnect Google at https://gscdump.com/'

const partnerMeta = { requestId: 'req_1', surface: 'partner', version: '1.0' }
const urlRow = {
  url: 'https://example.com/a',
  issueType: null,
  verdict: 'PASS',
  coverageState: 'Submitted and indexed',
  indexingState: null,
  robotsTxtState: null,
  pageFetchState: null,
  lastCrawlTime: null,
  crawlingUserAgent: null,
  userCanonical: null,
  googleCanonical: null,
  canonicalMismatchKind: 'none',
  sitemaps: null,
  referringUrls: null,
  mobileVerdict: null,
  mobileIssues: null,
  richResultsVerdict: null,
  richResultsItems: null,
  inspectionResultLink: null,
  firstCheckedAt: '2026-08-01T00:00:00Z',
  lastCheckedAt: '2026-09-02T00:00:00Z',
  checkCount: 3,
}

function trendPoint(totalUrls: number) {
  return {
    date: '2026-12-20',
    totalUrls,
    indexedCount: totalUrls,
    notIndexedCount: 0,
    errorCount: 0,
    indexedPercent: totalUrls ? 100 : 0,
    issues: { blockedByRobots: 0, noindexDetected: 0, soft404: 0, redirect: 0, notFound: 0, serverError: 0 },
    coverage: { submittedIndexed: totalUrls, crawledNotIndexed: 0, discoveredNotCrawled: 0 },
    signals: { mobilePass: 0, mobileFail: 0, richResultsPass: 0, richResultsFail: 0 },
  }
}

/** The indexing summary of a Site with `inspected` URLs, as the v1 API sends it. */
function indexingSummary(inspected: number, inspectionEnabled = true) {
  return {
    trend: inspected ? [trendPoint(inspected)] : [],
    summary: {
      totalUrls: inspected,
      indexed: inspected,
      notIndexed: 0,
      pending: 0,
      indexedPercent: inspected ? 100 : 0,
      oldestCheck: null,
      newestCheck: null,
      change7d: null,
      change28d: null,
      signals: { mobilePass: 0, mobileFail: 0, mobileUnspecified: 0, richResultsPass: 0, richResultsFail: 0, richResultTypes: [], crawlingMobile: 0, crawlingDesktop: 0 },
    },
    meta: { siteUrl: 'example.com', syncStatus: 'synced', indexingStatus: inspected ? 'complete' : 'pending', inspectionEnabled, indexingProgress: 0, sitemapTotal: 12, inspectedCount: inspected, noSitemapsSubmitted: false, sitemapsPending: false },
    capture: inspected
      ? { _tag: 'captured', capturedAt: '2026-12-20T02:00:00.000Z', source: 'stored', scope: 'sitemap_members', oldestVerdictAt: null, newestVerdictAt: null, freshness: { _tag: 'unmeasured' } }
      : { _tag: 'empty' },
  }
}

describe('hosted commands say why', () => {
  let runtime: CliRuntime
  let stdout: string[]
  let stderr: string
  let site: Record<string, unknown>
  let routes: Record<string, () => Response>

  const partner = (data: unknown) => Response.json({ data, meta: partnerMeta })
  const refuse = (message: string, details: Record<string, unknown>) => () =>
    Response.json({ error: { code: 'invalid_request', message, requestId: 'req_1', retryable: false, details } }, { status: 409 })

  beforeEach(async () => {
    const configDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gscdump-says-why-'))
    await fs.writeFile(path.join(configDir, 'config.json'), JSON.stringify({ dataDir: path.join(configDir, 'data') }))
    stdout = []
    stderr = ''
    routes = {}
    site = { siteId: 's_site', siteUrl: 'example.com', syncStatus: 'synced', oldestDateSynced: covers.from, newestDateSynced: covers.to }
    runtime = createCliRuntime({
      configDir,
      environment: { GSCDUMP_API_KEY: 'gsd_user_private', GSCDUMP_CONFIG_DIR: configDir, NO_COLOR: '1' },
      stderr: {
        write: (chunk: string) => {
          stderr += chunk
          return true
        },
      } as unknown as NodeJS.WriteStream,
    })
    runtime.colorEnabled = false
    vi.spyOn(console, 'log').mockImplementation((...args) => stdout.push(args.join(' ')))
    vi.spyOn(console, 'error').mockImplementation((...args) => {
      stderr += `${args.join(' ')}\n`
    })
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`process.exit(${code})`)
    }) as never)
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.pathname === '/api/cli/me') {
        // A second Site in another state. Its reason must never reach an answer about the first.
        const other = { siteId: 's_other', siteUrl: 'other.example', syncStatus: 'synced', dataStates: { searchConsole: { access: { _tag: 'broken', fault: 'permission_lost' }, data: { _tag: 'none' }, work: idle } } }
        return Response.json({ user: { publicId: 'u_me', email: 'user@example.com' }, issuer: { _tag: 'gscdump' }, sites: [other, site] })
      }
      const route = Object.entries(routes).find(([suffix]) => url.pathname.endsWith(`/sites/s_site/${suffix}`))
      if (route)
        return route[1]()
      throw new Error(`Unexpected request: ${url.pathname}`)
    }))
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    await fs.rm(runtime.configDir, { recursive: true, force: true })
  })

  const run = (...rawArgs: string[]) => {
    stdout = []
    stderr = ''
    return runCli({ rawArgs, runtime, loadEnv: false })
  }
  const output = () => stdout.join('\n')
  const json = () => JSON.parse(output())
  const send = (searchConsole: SiteDataState) => {
    site.dataStates = { searchConsole }
  }

  describe('gscdump analyze', () => {
    const NOT_SYNCED = 'Your record does not hold Search Console data for these dates yet. Try again after the next sync.'
    const analyze = (...extra: string[]) => run('analyze', 'dark-traffic', '--site', 'example.com', '--json', ...extra)

    it('names lost access, and does not promise a Sync that never comes', async () => {
      routes['dark-traffic'] = refuse(NOT_SYNCED, { reason: 'coverage-incomplete' })
      send(EXPIRED_WITHOUT_DAYS)
      await expect(analyze()).resolves.toBe(1)
      expect(json().error).toMatchObject({ code: 'FAILED', nextCommand: null })
      expect(json().error.message).toContain(`${ACCESS_EXPIRED} ${RECONNECT}`)
      expect(json().error.message).not.toContain('next sync')
      expect(json().error.message).not.toContain('property')
    })

    it('names the days that it can read, for a stopped and for a healthy Site', async () => {
      routes['dark-traffic'] = refuse(NOT_SYNCED, { reason: 'coverage-incomplete' })
      send(EXPIRED)
      await analyze()
      expect(json().error.message).toContain('Sync covers 2026-09-13 to 2026-12-20.')
      expect(json().error.message).toContain('Until then, pick dates in that range with --start and --end.')

      // Days before the record starts never arrive with a Sync.
      send(HEALTHY)
      await analyze('--start', '2026-01-01', '--end', '2026-02-01')
      expect(json().error.message).toContain('Sync covers 2026-09-13 to 2026-12-20. Pick dates in that range with --start and --end.')
      expect(json().error.message).not.toContain('next sync')
    })

    it('keeps the sentence of gscdump.com when the CLI knows nothing more', async () => {
      routes['dark-traffic'] = refuse(NOT_SYNCED, { reason: 'coverage-incomplete' })
      delete site.oldestDateSynced
      await analyze()
      expect(json().error.message).toBe(NOT_SYNCED)
    })

    it('says why an analysis has no results', async () => {
      routes['dark-traffic'] = () => partner({
        summary: { totalClicks: 0, attributedClicks: 0, darkClicks: 0, darkPercent: 0, totalImpressions: 0, attributedImpressions: 0 },
        pages: [],
        meta: { siteUrl: 'example.com', syncStatus: 'synced' },
      })
      send(EMPTY)
      await expect(analyze()).resolves.toBe(0)
      expect(json().meta.noRows).toEqual({ why: 'none_in_period', message: 'Backfill is complete, and Search Console reports no rows for this Site.' })

      send(EXPIRED_WITHOUT_DAYS)
      await analyze()
      expect(json().meta.noRows.why).toBe('no_answer')
      expect(json().meta.noRows.message).toContain(ACCESS_EXPIRED)
      expect(json().meta.noRows.message).toContain('Do not report zero clicks.')
    })

    it('does not call a Site without results a Site without rows', async () => {
      routes['dark-traffic'] = () => partner({
        summary: { totalClicks: 40, attributedClicks: 40, darkClicks: 0, darkPercent: 0, totalImpressions: 900, attributedImpressions: 900 },
        pages: [],
        meta: { siteUrl: 'example.com', syncStatus: 'synced' },
      })
      send(HEALTHY)
      await analyze('--start', '2026-11-01', '--end', '2026-11-28')
      expect(json().meta.noRows).toEqual({ why: 'none_match', message: 'These days are synced, and this analysis found nothing in them.' })
    })
  })

  describe('any refused hosted read', () => {
    const report = () => run('report', 'health', '--site', 'example.com', '--json')

    it('prints the explanation of gscdump.com alone when it sends one', async () => {
      const explained = 'The record for this Site does not hold 2026-12-21 to 2026-12-23. The Google sign-in of this Site ended on 2026-12-20. Ask the Site owner to sign in again.'
      routes['reports/run'] = refuse(explained, { reason: 'range_not_synced', missingStart: '2026-12-21', missingEnd: '2026-12-23', syncStatus: 'synced' })
      send(EXPIRED)
      await expect(report()).resolves.toBe(1)
      expect(json().error).toEqual({ code: 'RANGE_NOT_SYNCED', message: explained, nextCommand: null })
    })

    it('does not blame Google access for a conflict about something else', async () => {
      routes['reports/run'] = refuse('gscdump could not read your record. Try again shortly.', { reason: 'physical-unavailable' })
      send(EXPIRED)
      await report()
      expect(json().error.message).toBe('gscdump could not read your record. Try again shortly.')
    })

    it('prints the hold in the words of gscdump.com', async () => {
      routes['dark-traffic'] = refuse('Your record does not hold Search Console data for these dates yet. Try again after the next sync.', { reason: 'coverage-incomplete' })
      delete site.oldestDateSynced
      Object.assign(site, { hold: 'size_unknown', holdMessage: 'gscdump could not measure the size of this Site.' })
      send({ access: linked, data: { _tag: 'none' }, work: { _tag: 'paused', by: 'size_unknown' } })
      await run('analyze', 'dark-traffic', '--site', 'example.com', '--json')
      expect(json().error.message).toContain('gscdump could not measure the size of this Site.')
      expect(json().error.message).not.toContain('next sync')
    })
  })

  describe('gscdump sql', () => {
    const NO_ROWS_WARNING = 'No preserved Search Console rows were found for the selected date range and search type.'
    const answer = (rows: Record<string, unknown>[], meta: Record<string, unknown> = {}) => () => Response.json({
      data: {
        columns: Object.keys(rows[0] ?? { clicks: 0 }).map(name => ({ name, type: 'BIGINT' })),
        rows,
        meta: { rowCount: rows.length, truncated: false, queryMs: 1, engine: 'duckdb', searchType: 'web', requestedRange: null, tables: ['dates'], warnings: [], ...meta },
      },
      meta: { requestId: 'req_1', surface: 'analytics', version: '1.0' },
    })
    const sql = (...extra: string[]) => run('sql', 'SELECT COUNT(*) AS days, SUM(clicks) AS clicks FROM dates', '--site', 'example.com', ...extra)
    const ZERO = [{ days: 0, clicks: null }]

    it('never lets a zero over an empty record read as no traffic', async () => {
      routes.sql = answer(ZERO, { warnings: [NO_ROWS_WARNING] })
      send(EXPIRED_WITHOUT_DAYS)
      await expect(sql('--json')).resolves.toBe(0)
      expect(json().data).toEqual(ZERO)
      expect(json().meta.warnings).toEqual([NO_ROWS_WARNING, expect.stringContaining(`${ACCESS_EXPIRED} ${RECONNECT}`)])
      expect(json().meta.warnings[1]).toContain('Do not report zero clicks.')
      expect(stderr).toContain('Do not report zero clicks.')

      send(firstSync())
      await sql('--json')
      expect(json().meta.warnings[1]).toBe('No synced day of this Site holds a row yet. Do not report zero clicks.')
    })

    it('calls the zero of a Site without search traffic what it is', async () => {
      routes.sql = answer(ZERO, { warnings: [NO_ROWS_WARNING] })
      send(EMPTY)
      await sql('--json')
      expect(json().meta.warnings).toEqual([NO_ROWS_WARNING, 'Backfill is complete, and Search Console reports no rows for this Site.'])
    })

    it('says that days outside the record are unknown', async () => {
      routes.sql = answer([])
      send(HEALTHY)
      await sql('--json')
      expect(json().meta.warnings).toEqual(['The hosted record covers 2026-09-13 to 2026-12-20. Any other day is unknown, not zero.'])

      const period = { start: '2026-08-01', end: '2026-08-31' }
      routes.sql = answer(ZERO, { requestedRange: period })
      await sql('--json', '--start', period.start, '--end', period.end)
      expect(json().meta.warnings).toEqual(['The hosted record does not hold all of these days. Do not report zero clicks.'])
    })

    it('says that a total is short while Backfill runs, and that a stopped Site gets no new day', async () => {
      routes.sql = answer([{ days: 7, clicks: 90 }])
      send(backfilling())
      await sql('--json')
      expect(json().meta.warnings).toEqual(['Backfill is still adding earlier days.'])

      send(EXPIRED)
      await sql('--json')
      expect(json().meta.warnings).toEqual([expect.stringContaining(`${ACCESS_EXPIRED} No new data arrives`)])
    })

    it('adds nothing when the answer stands on its own', async () => {
      send(HEALTHY)
      routes.sql = answer([{ days: 7, clicks: 90 }])
      await sql('--json')
      expect(json().meta.warnings).toEqual([])

      // Every asked day is in the record, so a zero is a zero.
      const requestedRange = { start: '2026-12-01', end: '2026-12-07' }
      routes.sql = answer([{ days: 7, clicks: 0 }], { requestedRange })
      send(EXPIRED)
      await sql('--json', '--start', requestedRange.start, '--end', requestedRange.end)
      expect(json().meta.warnings).toEqual([])

      // Search Console access says nothing about Bing rows.
      routes.sql = answer(ZERO, { tables: ['bing_traffic'] })
      send(EXPIRED_WITHOUT_DAYS)
      await sql('--json')
      expect(json().meta.warnings).toEqual([])
    })

    it('leaves the explanation to gscdump.com when it sends one', async () => {
      const explained = 'The Google sign-in of this Site ended. Do not report zero clicks.'
      routes.sql = answer(ZERO, { warnings: [explained] })
      send(EXPIRED_WITHOUT_DAYS)
      await sql('--json')
      expect(json().meta.warnings).toEqual([explained])
    })

    it('offers no Search Console days for a refusal about generative AI days', async () => {
      const refusal = 'Your record does not hold Search Console data for these dates yet. Try again after the next sync.'
      routes.sql = refuse(refusal, { reason: 'coverage-incomplete' })
      send(HEALTHY)
      await expect(run('sql', 'SELECT SUM(clicks) FROM generative_ai_dates', '--site', 'example.com', '--json')).resolves.toBe(1)
      expect(json().error.message).not.toContain('Sync covers')
    })

    it('says in the schema why no table is available', async () => {
      routes['sql/schema'] = () => Response.json({
        data: {
          tables: [{ name: 'dates', source: 'gsc', available: false, grain: 'One row per date.', dateRange: null, rowCount: 0, columns: [{ name: 'date', type: 'DATE', description: 'Date.' }] }],
          macros: [],
          notes: ['Use DuckDB SQL.'],
        },
        meta: { requestId: 'req_1', surface: 'analytics', version: '1.0' },
      })
      send(EXPIRED_WITHOUT_DAYS)
      await expect(run('sql', '--schema', '--site', 'example.com', '--json')).resolves.toBe(0)
      expect(json().notes).toEqual(['Use DuckDB SQL.', expect.stringContaining(`${ACCESS_EXPIRED} ${RECONNECT}`)])
    })

    it.each([
      ['a cause', EXPIRED_WITHOUT_DAYS, 'The Google sign-in of this Site ended. Do not report zero clicks.'],
      ['the same fact', EMPTY, 'Backfill is complete, and Search Console reports no rows for this Site.'],
    ])('adds no second reason to a schema that names %s', async (_, view, note) => {
      routes['sql/schema'] = () => Response.json({
        data: { tables: [], macros: [], notes: ['Use DuckDB SQL.', note] },
        meta: { requestId: 'req_1', surface: 'analytics', version: '1.0' },
      })
      send(view)
      await run('sql', '--schema', '--site', 'example.com', '--json')
      expect(json().notes).toEqual(['Use DuckDB SQL.', note])
    })
  })

  describe('gscdump sites coverage', () => {
    const coverage = (complete: boolean) => () => partner({ searchType: 'web', current: { startDate: '2026-12-01', endDate: '2026-12-23', complete }, comparison: null })
    const check = (...extra: string[]) => run('sites', 'coverage', 'example.com', '--start', '2026-12-01', '--end', '2026-12-23', ...extra)

    it('gives the reason for a gap, and the step that ends it', async () => {
      routes['analytics/coverage'] = coverage(false)
      send(EXPIRED)
      await expect(check()).resolves.toBe(0)
      expect(output()).toContain('2026-12-01 to 2026-12-23 (incomplete)')
      expect(output()).toContain('Sync covers 2026-09-13 to 2026-12-20.')
      expect(output()).toContain(ACCESS_EXPIRED)
      expect(output()).toContain(RECONNECT)

      await check('--json')
      expect(json()).toMatchObject({ siteId: 's_site', current: { complete: false }, searchConsole: { view: 'ready', reason: 'reauth_required' } })
    })

    it('says that syncing is paused', async () => {
      routes['analytics/coverage'] = coverage(false)
      send(PAUSED)
      await check()
      expect(output()).toContain('Syncing is paused. The synced days stay readable.')
    })

    it('adds no reason to a complete window', async () => {
      routes['analytics/coverage'] = coverage(true)
      send(EXPIRED)
      await check()
      expect(output()).not.toContain(ACCESS_EXPIRED)
    })
  })

  describe('gscdump indexing without a stored URL Inspection', () => {
    const NOBODY_LOOKED = 'No URL Inspection is stored for example.com yet.'
    const EMPTY_READS: [string, string, () => Response][] = [
      ['diagnostics', 'indexing/diagnostics', () => partner({ summary: { totalUrls: 0, indexed: 0, indexedPercent: 0 }, issues: [], capture: { _tag: 'empty' }, meta: { siteUrl: 'example.com' } })],
      ['canonical-mismatches', 'canonical-mismatches', () => partner({ mismatches: [], totalCount: 0, consolidationTargets: [], trend: [], meta: { siteUrl: 'example.com', syncStatus: 'synced' } })],
      ['transitions', 'indexing/transitions', () => partner({ transitions: [], observationWindow: { _tag: 'empty', gapDaysMedian: null, gapDaysP90: null, sampleSize: 0 }, pagination: { total: 0, limit: 100, offset: 0, hasMore: false }, meta: { siteUrl: 'example.com', startDate: '2026-09-20', endDate: '2026-12-20' } })],
      ['urls', 'indexing/urls', () => partner({ urls: [], pagination: { total: 0, limit: 100, offset: 0, hasMore: false }, meta: { siteUrl: 'example.com', status: 'all', issue: null } })],
      ['summary', 'indexing', () => partner(indexingSummary(0))],
    ]

    it.each(EMPTY_READS)('says for %s that nobody looked, in text and in JSON', async (command, route, reply) => {
      routes[route] = reply
      routes.indexing = () => partner(indexingSummary(0))
      send(HEALTHY)
      await expect(run('indexing', command, '--site', 'example.com')).resolves.toBe(0)
      expect(output()).toContain(NOBODY_LOOKED)
      expect(output()).toContain('gscdump indexing inspect <url> --site example.com --yes')
      expect(`${output()}${stderr}`).not.toMatch(/0 \/ 0|0\.0%|No canonical mismatches|No indexing issue groups|No indexing transitions/)

      await run('indexing', command, '--site', 'example.com', '--json')
      expect(json().meta.noRows).toMatchObject({ why: 'no_answer', message: expect.stringContaining(NOBODY_LOOKED) })
    })

    it('names the switch when URL Inspection is off, and the grant when Google access ended', async () => {
      routes['canonical-mismatches'] = EMPTY_READS[1]![2]
      routes.indexing = () => partner(indexingSummary(0, false))
      send(HEALTHY)
      await run('indexing', 'canonical-mismatches', '--site', 'example.com')
      expect(output()).toContain('URL Inspection is off for this Site. Turn it on in the Site settings on gscdump.com.')

      routes.indexing = () => partner(indexingSummary(0))
      send(EXPIRED)
      await run('indexing', 'canonical-mismatches', '--site', 'example.com')
      expect(output()).toContain(ACCESS_EXPIRED)
      expect(output()).toContain(RECONNECT)
      expect(output()).not.toContain('indexing inspect')
    })

    it('keeps the clean result of an inspected Site', async () => {
      runtime.logger.level = 3
      routes['canonical-mismatches'] = EMPTY_READS[1]![2]
      routes.indexing = () => partner(indexingSummary(12))
      send(HEALTHY)
      await run('indexing', 'canonical-mismatches', '--site', 'example.com')
      expect(stderr).toContain('No canonical mismatches found for example.com.')
      await run('indexing', 'canonical-mismatches', '--site', 'example.com', '--json')
      expect(json().meta).toEqual({ siteUrl: 'example.com', syncStatus: 'synced' })
    })

    it('claims nothing when it cannot tell whether a URL was inspected', async () => {
      routes['canonical-mismatches'] = EMPTY_READS[1]![2]
      routes.indexing = () => Response.json({ error: { code: 'internal_error', message: 'Service temporarily unavailable', requestId: 'req_2', retryable: false, details: {} } }, { status: 503 })
      send(HEALTHY)
      await expect(run('indexing', 'canonical-mismatches', '--site', 'example.com', '--json')).resolves.toBe(0)
      expect(json()).toMatchObject({ totalCount: 0, meta: { noRows: { why: 'no_answer', message: expect.stringContaining('Service temporarily unavailable') } } })
      expect(json().meta.noRows.message).not.toContain(NOBODY_LOOKED)
    })

    it('never prints a percentage of nothing when a count is missing', async () => {
      routes['indexing/diagnostics'] = EMPTY_READS[0]![2]
      routes.indexing = () => partner(indexingSummary(12))
      send(HEALTHY)
      await run('indexing', 'diagnostics', '--site', 'example.com')
      expect(output()).not.toMatch(/0 \/ 0|0\.0%/)
      expect(output()).not.toContain(NOBODY_LOOKED)
      expect(output()).toContain('gscdump indexing summary --site example.com')
    })

    it('keeps the reason out of CSV rows', async () => {
      routes['indexing/urls'] = EMPTY_READS[3]![2]
      routes.indexing = () => partner(indexingSummary(0))
      send(HEALTHY)
      await run('indexing', 'urls', '--site', 'example.com', '--format', 'csv')
      expect(output()).not.toContain(NOBODY_LOOKED)
      expect(stderr).toContain(NOBODY_LOOKED)
    })

    it('does not ask again when the filtered list has URLs', async () => {
      routes['indexing/urls'] = () => partner({ urls: [urlRow], pagination: { total: 1, limit: 100, offset: 0, hasMore: false }, meta: { siteUrl: 'example.com', status: 'indexed', issue: null } })
      await expect(run('indexing', 'urls', '--site', 'example.com', '--status', 'indexed', '--json')).resolves.toBe(0)
      expect(json().meta).not.toHaveProperty('noRows')
    })
  })

  describe('gscdump sitemaps visibility', () => {
    const visibility = (summary: Record<string, unknown>, meta: Record<string, unknown> = {}) => () => partner({
      trend: [],
      invisibleUrls: [],
      invisibleCount: 0,
      orphanPages: [],
      orphanCount: 0,
      sitemaps: [{ path: 'https://example.com/sitemap.xml', urlCount: 40, isIndex: false }],
      summary: { currentPercent: 0, totalSitemapUrls: 0, visibleUrls: 0, change7d: null, change28d: null, dataDate: '2026-12-20', ...summary },
      meta: { siteUrl: 'example.com', syncStatus: 'synced', newestDateSynced: null, ...meta },
    })
    const read = (...extra: string[]) => run('sitemaps', 'visibility', 'example.com', ...extra)

    it('prints the reason of gscdump.com instead of a percentage of nothing', async () => {
      const visibilityMessage = 'Sitemap sync failed (HTTP 404 Not Found). Fix the sitemap so gscdump can measure Sitemap search visibility.'
      routes['index-percent'] = visibility({}, { visibilityState: 'sitemap_failed', visibilityMessage })
      send(HEALTHY)
      await expect(read()).resolves.toBe(0)
      expect(output()).toContain(visibilityMessage)
      expect(output()).toContain('https://example.com/sitemap.xml')
      expect(output()).not.toMatch(/0\.0%|0 \/ 0|Invisible: 0/)

      // Lost Google access did not break the Sitemap.
      send(EXPIRED)
      await read()
      expect(output()).toContain(visibilityMessage)
      expect(output()).not.toContain(ACCESS_EXPIRED)
    })

    it('adds the lost access that explains why there are no impressions', async () => {
      routes['index-percent'] = visibility({}, { visibilityState: 'no_page_data', visibilityMessage: 'No Search Console page impressions were recorded for this Site in the last 28 days.' })
      send(EXPIRED_WITHOUT_DAYS)
      await read()
      expect(output()).toContain(`${ACCESS_EXPIRED} ${RECONNECT}`)
      await read('--json')
      expect(json().searchConsole).toMatchObject({ view: 'sync_failed', reason: 'reauth_required' })
    })

    it('says that nothing was measured when an older gscdump.com sends no reason', async () => {
      routes['index-percent'] = visibility({})
      await read()
      expect(output()).toContain('Sitemap Search Visibility: not measured')
      expect(output()).not.toContain('0.0%')
    })

    it('shows no percentage when the Site has Sitemap URLs but no measurement', async () => {
      routes['index-percent'] = visibility({ totalSitemapUrls: 40, currentPercent: null })
      send(HEALTHY)
      await read()
      expect(output()).toContain('Sitemap Search Visibility: not measured')
      await read('--json')
      expect(json().summary.currentPercent).toBeNull()
    })

    it('keeps a measured zero', async () => {
      routes['index-percent'] = visibility({ totalSitemapUrls: 40 })
      send(HEALTHY)
      await read()
      expect(output()).toContain('Sitemap Search Visibility: 0.0% (0 / 40 URLs)')
      await read('--json')
      expect(json()).not.toHaveProperty('searchConsole')
    })
  })
})
