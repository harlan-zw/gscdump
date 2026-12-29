import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSitemapListStore } from '@gscdump/engine/entities'
import { resetNodeDuckDB } from '@gscdump/engine/node'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runCli } from '../src/cli'
import { recordInspections } from '../src/local-entities'
import { createLocalStore } from '../src/local-store'
import { createLocalOpenAdapter } from '../src/open-local'
import { recordStoreSite } from '../src/store-sites'

describe('gscdump open CLI command', () => {
  let configDir: string
  let dataDir: string

  beforeEach(async () => {
    resetNodeDuckDB()
    configDir = await mkdtemp(join(tmpdir(), 'gscdump-open-cfg-'))
    dataDir = await mkdtemp(join(tmpdir(), 'gscdump-open-data-'))
    await writeFile(join(configDir, 'config.json'), JSON.stringify({ dataDir }), 'utf8')

    const store = createLocalStore({ dataDir })
    const site = 'sc-domain:example.com'
    await recordStoreSite(dataDir, site)
    const siteId = store.siteIdFor(site)
    const tenant = { userId: store.userId, siteId }

    await store.engine.writeDay({ ...tenant, table: 'dates', date: '2026-04-09', searchType: 'web' }, [
      {
        date: '2026-04-09',
        clicks: 20,
        impressions: 400,
        sum_position: 1600,
        anonymized_impressions_pct: 0,
        clicks_desktop: 15,
        clicks_mobile: 5,
        clicks_tablet: 0,
        impressions_desktop: 300,
        impressions_mobile: 100,
        impressions_tablet: 0,
        sum_position_desktop: 1200,
        sum_position_mobile: 400,
        sum_position_tablet: 0,
      },
    ])
    await store.engine.writeDay({ ...tenant, table: 'dates', date: '2026-04-10', searchType: 'web' }, [
      {
        date: '2026-04-10',
        clicks: 40,
        impressions: 800,
        sum_position: 3200,
        anonymized_impressions_pct: 0,
        clicks_desktop: 30,
        clicks_mobile: 10,
        clicks_tablet: 0,
        impressions_desktop: 600,
        impressions_mobile: 200,
        impressions_tablet: 0,
        sum_position_desktop: 2400,
        sum_position_mobile: 800,
        sum_position_tablet: 0,
      },
    ])
    await store.engine.writeDay({ ...tenant, table: 'pages', date: '2026-04-10', searchType: 'web' }, [
      { url: '/docs', date: '2026-04-10', clicks: 25, impressions: 500, sum_position: 1500 },
      { url: '/pricing', date: '2026-04-10', clicks: 15, impressions: 300, sum_position: 1200 },
    ])
    await store.engine.writeDay({ ...tenant, table: 'page_queries', date: '2026-04-10', searchType: 'web' }, [
      { url: '/docs', query: 'gscdump docs', date: '2026-04-10', clicks: 20, impressions: 300, sum_position: 600 },
    ])

    await recordInspections(store.dataSource, tenant, new Map(), [
      {
        url: 'https://example.com/docs',
        inspectedAt: '2026-04-10T10:00:00Z',
        indexStatus: 'PASS',
        coverageState: 'Submitted and indexed',
        lastCrawlTime: '2026-04-09T00:00:00Z',
      },
      {
        url: 'https://blog.example.com/pricing',
        inspectedAt: '2026-04-10T10:00:00Z',
        indexStatus: 'PASS',
        coverageState: 'Submitted and indexed',
        lastCrawlTime: '2026-04-09T00:00:00Z',
      },
      {
        url: 'https://example.com/search?next=',
        inspectedAt: '2026-04-10T10:00:00Z',
        indexStatus: 'PASS',
        coverageState: 'Submitted and indexed',
      },
      {
        url: 'https://example.com/draft',
        inspectedAt: '2026-04-10T10:00:00Z',
        indexStatus: 'NEUTRAL',
        coverageState: 'Crawled - currently not indexed',
        lastCrawlTime: '2026-04-08T00:00:00Z',
      },
    ])

    await createSitemapListStore({ dataSource: store.dataSource }).save(tenant, {
      version: 1,
      fetchedAt: '2026-04-10T12:00:00Z',
      sitemaps: [{
        path: 'https://example.com/sitemap.xml',
        type: 'WEB',
        isPending: false,
        isSitemapsIndex: false,
        lastSubmitted: '2026-04-01T00:00:00Z',
        lastDownloaded: '2026-04-10T00:00:00Z',
        warnings: 0,
        errors: 0,
        contents: [{ type: 'web', submitted: 2, indexed: 1 }],
      }],
    })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    resetNodeDuckDB()
    await rm(configDir, { recursive: true, force: true })
    await rm(dataDir, { recursive: true, force: true })
  })

  it('batches multiple targets in Local mode as compact text', async () => {
    const stdout: string[] = []
    vi.spyOn(console, 'log').mockImplementation((...args) => stdout.push(args.map(String).join(' ')))
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const code = await runCli({
      rawArgs: [
        '--mode',
        'local',
        '--config-dir',
        configDir,
        'open',
        'sites',
        'example.com',
        'example.com:clicks',
        'example.com:pages',
        'example.com:indexing',
        'example.com:sitemaps',
        'example.com:tables',
        'https://example.com/docs',
        'https://example.com/pricing',
        '--days',
        '2',
      ],
      environment: { GSCDUMP_DATA_DIR: dataDir, GSCDUMP_NO_SKILL_CHECK: '1', NO_COLOR: '1' },
    })

    expect(code).toBe(0)
    const output = stdout.join('\n')
    expect(output).toContain('example.com')
    expect(output).toContain('devices: DESKTOP 45, MOBILE 15')
    // Comparison window (Apr 7..8) is unsynced (store starts Apr 9), so no fabricated delta arrow appears for clicks
    expect(output).toContain('clicks 60, impressions 1200')
    expect(output).toContain('/docs')
    expect(output).toContain('3 indexed, 1 not indexed, 0 pending of 4 checked URLs')
    expect(output).toContain('/sitemap.xml')
    expect(output).toContain('pages(')
    expect(output).toContain('verdict PASS, coverage "Submitted and indexed"')
    expect(output).toContain('queries: unknown')
    expect(output).not.toContain('"gscdump docs"')
    // https://example.com/pricing must NOT match https://blog.example.com/pricing
    expect(output).toContain('example.com/pricing')
    expect(output).toContain('indexing: no stored URL Inspection verdict (unknown)')
  })

  it('supports --json output with structured opened target metadata', async () => {
    const stdout: string[] = []
    vi.spyOn(console, 'log').mockImplementation((...args) => stdout.push(args.map(String).join(' ')))
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const code = await runCli({
      rawArgs: [
        '--mode',
        'local',
        '--config-dir',
        configDir,
        'open',
        'example.com:pages',
        '--days',
        '7',
        '--json',
      ],
      environment: { GSCDUMP_DATA_DIR: dataDir, GSCDUMP_NO_SKILL_CHECK: '1', NO_COLOR: '1' },
    })

    expect(code).toBe(0)
    const parsed = JSON.parse(stdout.join('\n'))
    expect(parsed.mode).toBe('local')
    expect(parsed.targets).toHaveLength(1)
    expect(parsed.targets[0]._tag).toBe('Opened')
    expect(parsed.targets[0].meta.list).toBe('pages')
    expect(parsed.targets[0].text).toContain('/docs')
  })

  it('rejects missing targets and >20 targets with exit code 1', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const stderr: string[] = []
    vi.spyOn(console, 'error').mockImplementation((...args) => stderr.push(args.map(String).join(' ')))

    const emptyCode = await runCli({
      rawArgs: ['--mode', 'local', '--config-dir', configDir, 'open'],
      environment: { GSCDUMP_DATA_DIR: dataDir, GSCDUMP_NO_SKILL_CHECK: '1', NO_COLOR: '1' },
    })
    expect(emptyCode).toBe(1)

    const tooManyCode = await runCli({
      rawArgs: [
        '--mode',
        'local',
        '--config-dir',
        configDir,
        'open',
        ...Array.from<string>({ length: 21 }).fill('example.com'),
      ],
      environment: { GSCDUMP_DATA_DIR: dataDir, GSCDUMP_NO_SKILL_CHECK: '1', NO_COLOR: '1' },
    })
    expect(tooManyCode).toBe(1)
    expect(stderr.join('\n')).toContain('up to 20 targets')

    const notFoundCode = await runCli({
      rawArgs: ['--mode', 'local', '--config-dir', configDir, 'open', 'missing.example.org'],
      environment: { GSCDUMP_NO_SKILL_CHECK: '1', NO_COLOR: '1' },
    })
    expect(notFoundCode).toBe(1)

    const rangeTooLongCode = await runCli({
      rawArgs: ['--mode', 'local', '--config-dir', configDir, 'open', 'example.com', '--start', '2024-01-01', '--end', '2026-01-01'],
      environment: { GSCDUMP_DATA_DIR: dataDir, GSCDUMP_NO_SKILL_CHECK: '1', NO_COLOR: '1' },
    })
    expect(rangeTooLongCode).toBe(1)
    expect(stderr.join('\n')).toContain('486')
  })

  it('accepts multiple targets after -- option terminator', async () => {
    const stdout: string[] = []
    vi.spyOn(console, 'log').mockImplementation((...args) => stdout.push(args.map(String).join(' ')))
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const code = await runCli({
      rawArgs: [
        '--mode',
        'local',
        '--config-dir',
        configDir,
        'open',
        '--days',
        '2',
        '--',
        'example.com',
        'example.com:pages',
      ],
      environment: { GSCDUMP_DATA_DIR: dataDir, GSCDUMP_NO_SKILL_CHECK: '1', NO_COLOR: '1' },
    })
    expect(code).toBe(0)
    const out = stdout.join('\n')
    expect(out).toContain('example.com')
    expect(out).toContain('example.com:pages')
  })

  it('rejects www. vs apex mismatches, skips partial current window comparisons, uses uniform sites window, and surfaces unsynced local tables', async () => {
    const store = createLocalStore({ dataDir })
    const wwwSite = 'https://www.example.com/'
    await recordStoreSite(dataDir, wwwSite)
    const wwwSiteId = store.siteIdFor(wwwSite)
    const wwwTenant = { userId: store.userId, siteId: wwwSiteId }
    await store.engine.writeDay({ ...wwwTenant, table: 'dates', date: '2026-04-07', searchType: 'web' }, [
      {
        date: '2026-04-07',
        clicks: 100,
        impressions: 1000,
        sum_position: 3000,
        anonymized_impressions_pct: 0,
        clicks_desktop: 100,
        clicks_mobile: 0,
        clicks_tablet: 0,
        impressions_desktop: 1000,
        impressions_mobile: 0,
        impressions_tablet: 0,
        sum_position_desktop: 3000,
        sum_position_mobile: 0,
        sum_position_tablet: 0,
      },
    ])
    await store.engine.writeDay({ ...wwwTenant, table: 'dates', date: '2026-04-08', searchType: 'web' }, [
      {
        date: '2026-04-08',
        clicks: 100,
        impressions: 1000,
        sum_position: 3000,
        anonymized_impressions_pct: 0,
        clicks_desktop: 100,
        clicks_mobile: 0,
        clicks_tablet: 0,
        impressions_desktop: 1000,
        impressions_mobile: 0,
        impressions_tablet: 0,
        sum_position_desktop: 3000,
        sum_position_mobile: 0,
        sum_position_tablet: 0,
      },
    ])
    await store.engine.writeDay({ ...wwwTenant, table: 'dates', date: '2026-04-09', searchType: 'web' }, [
      {
        date: '2026-04-09',
        clicks: 50,
        impressions: 500,
        sum_position: 1500,
        anonymized_impressions_pct: 0,
        clicks_desktop: 50,
        clicks_mobile: 0,
        clicks_tablet: 0,
        impressions_desktop: 500,
        impressions_mobile: 0,
        impressions_tablet: 0,
        sum_position_desktop: 1500,
        sum_position_mobile: 0,
        sum_position_tablet: 0,
      },
    ])

    // Direct Local adapter readPageInspection on sc-domain:example.com must reject www.example.com when only example.com is stored
    const localAdapter = createLocalOpenAdapter({ store })
    const allSites = await localAdapter.listSites()
    const domainSite = allSites.find(s => s.siteUrl === 'sc-domain:example.com')!
    const wwwLookupOnDomain = await localAdapter.readPageInspection(domainSite, 'https://www.example.com/docs')
    expect(wwwLookupOnDomain.found).toBe(false)
    const queryLookup = await localAdapter.readPageInspection(domainSite, 'https://example.com/search?next=/')
    expect(queryLookup.found).toBe(false)
    const apexLookupOnDomain = await localAdapter.readPageInspection(domainSite, 'https://example.com/docs')
    expect(apexLookupOnDomain.found).toBe(true)

    // Canonical URL match must win over an earlier same-path HTTP record in Local inspection lookup
    const domainTenant = { userId: store.userId, siteId: domainSite.siteId }
    await recordInspections(store.dataSource, domainTenant, new Map(), [
      {
        url: 'http://example.com/canonical-check',
        inspectedAt: '2026-04-09T10:00:00Z',
        indexStatus: 'NEUTRAL',
        coverageState: 'Page with redirect',
        lastCrawlTime: '2026-04-08T00:00:00Z',
      },
      {
        url: 'https://example.com/canonical-check',
        inspectedAt: '2026-04-10T10:00:00Z',
        indexStatus: 'PASS',
        coverageState: 'Submitted and indexed',
        lastCrawlTime: '2026-04-09T00:00:00Z',
      },
    ])
    const upperHttpsLookup = await localAdapter.readPageInspection(domainSite, 'https://EXAMPLE.com/canonical-check')
    expect(upperHttpsLookup.found).toBe(true)
    expect(upperHttpsLookup.url).toBe('https://example.com/canonical-check')
    expect(upperHttpsLookup.verdict).toBe('PASS')

    const stdout: string[] = []
    vi.spyOn(console, 'log').mockImplementation((...args) => stdout.push(args.map(String).join(' ')))
    vi.spyOn(console, 'error').mockImplementation(() => {})

    // 1. Partial current window on www.example.com (2026-04-09..2026-04-10, synced only through 04-09, while prior 04-07..04-08 IS synced):
    // must NOT compare 1 day against 2 days and fabricate a -75% drop!
    const partialCode = await runCli({
      rawArgs: [
        '--mode',
        'local',
        '--config-dir',
        configDir,
        'open',
        'www.example.com',
        'https://www.example.com/docs',
        'example.com:clicks',
        'sites',
        '--start',
        '2026-04-09',
        '--end',
        '2026-04-10',
      ],
      environment: { GSCDUMP_DATA_DIR: dataDir, GSCDUMP_NO_SKILL_CHECK: '1', NO_COLOR: '1' },
    })
    expect(partialCode).toBe(0)
    const out = stdout.join('\n')
    expect(out).toContain('www.example.com  https://www.example.com/ (local)')
    expect(out).toContain('search (web): clicks 50, impressions 500')
    expect(out).not.toContain('200→50')
    // https://www.example.com/docs must NOT match https://example.com/docs
    expect(out).toContain('www.example.com/docs')
    expect(out).toContain('indexing: no stored URL Inspection verdict (unknown)')
    // Unsynced queries table on example.com:clicks and page_queries on www.example.com/docs must print explicit unknown notice
    expect(out).toContain('queries: unknown (Local Store has no synced queries table for example.com.')
    expect(out).toContain('queries: unknown (Local Store has no synced page_queries table for www.example.com.')
    // sites over uniform 2026-04-09..2026-04-10 shows partial/stale state for www.example.com
    expect(out).toContain('sites  2 of 2 (local), 2026-04-09 to 2026-04-10')
    expect(out).toContain('state(www.example.com:searchConsole):')
  })

  const openText = async (...words: string[]): Promise<{ code: number, out: string, error: string }> => {
    const out: string[] = []
    const error: string[] = []
    vi.spyOn(console, 'log').mockImplementation((...args) => out.push(args.map(String).join(' ')))
    vi.spyOn(console, 'error').mockImplementation((...args) => error.push(args.map(String).join(' ')))
    const code = await runCli({
      rawArgs: ['--mode', 'local', '--config-dir', configDir, 'open', ...words],
      environment: { GSCDUMP_DATA_DIR: dataDir, GSCDUMP_NO_SKILL_CHECK: '1', NO_COLOR: '1' },
    })
    return { code, out: out.join('\n'), error: error.join('\n') }
  }

  it('ranks the largest drop first when it is not in the top 500 Local pages', async () => {
    const store = createLocalStore({ dataDir })
    const site = 'sc-domain:big.example'
    await recordStoreSite(dataDir, site)
    const tenant = { userId: store.userId, siteId: store.siteIdFor(site), table: 'pages', searchType: 'web' } as const
    const day = (date: string, fallen: number) => store.engine.writeDay({ ...tenant, date }, [
      { url: '/fallen', date, clicks: fallen, impressions: 1000, sum_position: 1000 },
      ...Array.from({ length: 600 }, (_, i) => ({ url: `/p-${i}`, date, clicks: 50, impressions: 500, sum_position: 500 })),
    ])
    await day('2026-04-09', 900)
    await day('2026-04-10', 1)
    const { out } = await openText('big.example:pages,sort=clicks-change,limit=1', '--start', '2026-04-10', '--end', '2026-04-10')
    expect(out).toContain('/fallen  900→1')
    expect(out).toContain('1 of 601')
  })
})
