import type { OpenAdapter, OpenSiteEntry } from '../src/open/index'
import type { GscdumpV1Client } from '../src/v1/http'
import { describe, expect, it, vi } from 'vitest'
import {
  createHostedOpenAdapter,
  fittedOpenText,
  open,
  OPEN_TARGETS_MAX,
  openTargets,
  quoted,
} from '../src/open/index'

const NOW = Date.parse('2026-04-15T12:00:00Z')

const SAMPLE_SITE: OpenSiteEntry = {
  siteId: 's_01',
  siteUrl: 'sc-domain:example.com',
  host: 'example.com',
  syncStatus: 'synced',
  oldestDateSynced: '2026-01-01',
  newestDateSynced: '2026-04-12',
}

function createFakeAdapter(overrides: Partial<OpenAdapter> = {}): OpenAdapter {
  return {
    mode: 'hosted',
    listSites: vi.fn(async () => [SAMPLE_SITE]),
    readFleet: vi.fn(async ({ window }) => ({
      window,
      totalSites: 1,
      sites: [{
        siteId: 's_01',
        siteUrl: 'sc-domain:example.com',
        host: 'example.com',
        status: 'ok',
        totals: { clicks: 120, impressions: 2400, ctr: 0.05, position: 8.2 },
        prevTotals: { clicks: 100, impressions: 2000, ctr: 0.05, position: 9.1 },
        coverage: { startDate: '2026-03-16', endDate: '2026-04-12', complete: true },
        oldestDateSynced: '2026-01-01',
        newestDateSynced: '2026-04-12',
      }],
    })),
    readAnalytics: vi.fn(async (_site, query) => {
      if (query.kind === 'timeseries') {
        return {
          window: query.window,
          coverage: { startDate: '2026-01-01', endDate: '2026-04-12', complete: true },
          totals: { clicks: 120, impressions: 2400, ctr: 0.05, position: 8.2 },
          prevTotals: { clicks: 100, impressions: 2000, ctr: 0.05, position: 9.1 },
          daily: [
            { date: '2026-04-11', clicks: 55, impressions: 1100, ctr: 0.05, position: 8.4 },
            { date: '2026-04-12', clicks: 65, impressions: 1300, ctr: 0.05, position: 8.0 },
          ],
          source: 'hosted',
        }
      }
      if (query.kind === 'pages') {
        return {
          window: query.window,
          coverage: { startDate: '2026-01-01', endDate: '2026-04-12', complete: true },
          totals: { clicks: 120, impressions: 2400, ctr: 0.05, position: 8.2 },
          prevTotals: { clicks: 100, impressions: 2000, ctr: 0.05, position: 9.1 },
          rows: [
            { key: '/pricing', clicks: 80, impressions: 1200, ctr: 80 / 1200, position: 4.5, prevClicks: 60, prevImpressions: 1000, prevCtr: 0.06, prevPosition: 5.0 },
            { key: '/docs', clicks: 40, impressions: 1200, ctr: 40 / 1200, position: 11.9, prevClicks: 40, prevImpressions: 1000, prevCtr: 0.04, prevPosition: 13.2 },
          ],
          totalRows: 2,
          source: 'hosted',
        }
      }
      if (query.kind === 'devices') {
        return {
          window: query.window,
          totals: { clicks: 120, impressions: 2400, ctr: 0.05, position: 8.2 },
          prevTotals: null,
          rows: [
            { key: 'DESKTOP', clicks: 90, impressions: 1600, ctr: 90 / 1600, position: 7.5 },
            { key: 'MOBILE', clicks: 30, impressions: 800, ctr: 30 / 800, position: 9.6 },
          ],
          totalRows: 2,
        }
      }
      if (query.kind === 'countries') {
        return {
          window: query.window,
          totals: { clicks: 120, impressions: 2400, ctr: 0.05, position: 8.2 },
          prevTotals: { clicks: 100, impressions: 2000, ctr: 0.05, position: 9.1 },
          rows: [
            { key: 'usa', clicks: 70, impressions: 1400, ctr: 0.05, position: 8.0, prevClicks: 55, prevImpressions: 1100, prevCtr: 0.05, prevPosition: 8.8 },
          ],
          totalRows: 1,
        }
      }
      return {
        window: query.window,
        coverage: { startDate: '2026-01-01', endDate: '2026-04-12', complete: true },
        totals: { clicks: 90, impressions: 1800, ctr: 0.05, position: 6.2 },
        prevTotals: { clicks: 75, impressions: 1500, ctr: 0.05, position: 7.0 },
        rows: [
          { key: 'gscdump cli', clicks: 60, impressions: 900, ctr: 60 / 900, position: 3.1, prevClicks: 45, prevImpressions: 700, prevCtr: 45 / 700, prevPosition: 3.9 },
          { key: 'search console export\nFAKE ROW', clicks: 30, impressions: 900, ctr: 30 / 900, position: 9.3, prevClicks: 30, prevImpressions: 800, prevCtr: 30 / 800, prevPosition: 10.1 },
        ],
        totalRows: 2,
      }
    }),
    readIndexing: vi.fn(async () => ({
      totalUrls: 10,
      indexed: 7,
      notIndexed: 2,
      pending: 1,
      oldestCheck: '2026-03-20T00:00:00Z',
      newestCheck: '2026-04-12T00:00:00Z',
      capture: {
        source: 'stored',
        capturedAt: '2026-04-12T02:00:00Z',
        scope: 'sitemap_members',
        oldestVerdictAt: '2026-03-20T00:00:00Z',
        newestVerdictAt: '2026-04-12T00:00:00Z',
        verdicts: 10,
        olderThan7dPercent: 20,
        olderThan30dPercent: 0,
      },
      urls: [
        { url: 'https://example.com/old', verdict: 'NEUTRAL', coverageState: 'Crawled - currently not indexed', lastCrawlTime: '2026-04-01T00:00:00Z', lastCheckedAt: '2026-04-10T00:00:00Z' },
      ],
      urlsTotal: 2,
      hasMore: true,
    })),
    readPageInspection: vi.fn(async (_site, url) => ({
      found: true,
      url,
      verdict: 'PASS',
      coverageState: 'Submitted and indexed',
      lastCrawlTime: '2026-04-10T00:00:00Z',
      lastCheckedAt: '2026-04-11T00:00:00Z',
      googleCanonical: url,
      userCanonical: url,
    })),
    readSitemaps: vi.fn(async () => ({
      generation: { id: 'gen_1', observedAt: '2026-04-12T01:00:00Z' },
      sitemaps: [
        { path: 'https://example.com/sitemap.xml', urlCount: 42, errors: 0, warnings: 0, lastDownloaded: '2026-04-12T00:00:00Z', feedStatus: 'counted' },
        { path: 'https://example.com/old-sitemap.xml', urlCount: 0, errors: 1, warnings: 0, lastDownloaded: null, feedStatus: 'dropped', droppedStatus: 404, droppedSince: '2026-04-05' },
      ],
    })),
    readBing: vi.fn(async (_site, query) => ({
      connectionState: 'connected',
      dataset: query.dataset,
      syncState: 'ready',
      observedAt: '2026-04-12T00:00:00Z',
      providerStartDate: '2026-01-01',
      providerEndDate: '2026-04-11',
      window: query.window,
      totals: { clicks: 25, impressions: 500 },
      rows: [{ key: '2026-04-11', clicks: 25, impressions: 500 }],
      totalRows: 1,
    })),
    readTables: vi.fn(async () => ({
      tables: [
        { name: 'pages', source: 'gsc', available: true, dateRange: { start: '2026-01-01', end: '2026-04-12' }, rowCount: 500, columns: [{ name: 'date', type: 'DATE' }, { name: 'url', type: 'VARCHAR' }] },
        { name: 'hourly_pages', source: 'gsc', available: false, dateRange: null, rowCount: null, columns: [] },
      ],
      macros: [{ name: 'gsc_position', signature: 'gsc_position(sum_position, impressions)', description: 'Weighted average position' }],
      notes: ['Rows are per day.'],
    })),
    ...overrides,
  }
}

describe('@gscdump/sdk/open', () => {
  it('enforces target cap at 20 and rejects empty target list', async () => {
    const adapter = createFakeAdapter()
    const empty = await openTargets(adapter, { targets: [] })
    expect(empty).toHaveLength(1)
    expect(empty[0]?._tag).toBe('Failed')

    const tooMany = await open(adapter, {
      targets: Array.from<string>({ length: OPEN_TARGETS_MAX + 1 }).fill('example.com'),
    })
    expect(tooMany).toHaveLength(1)
    expect(tooMany[0]?._tag).toBe('Failed')
    expect(tooMany[0]?.text).toContain('20 targets')
  })

  it('batches all target types in one call with factual output and zero SEO advice', async () => {
    const adapter = createFakeAdapter()
    const opened = await openTargets(adapter, {
      targets: [
        'sites',
        'example.com',
        'example.com:clicks',
        'example.com:daily',
        'example.com:pages,limit=2',
        'example.com:queries,limit=2',
        'example.com:indexing',
        'example.com:sitemaps',
        'example.com:bing',
        'example.com:tables',
        'https://example.com/pricing',
      ],
      now: NOW,
    })

    expect(opened.every(item => item._tag === 'Opened')).toBe(true)
    const byTarget = new Map(opened.map(item => [item.target, item.text]))

    expect(byTarget.get('sites')).toContain('100→120 (+20%)')
    expect(byTarget.get('example.com')).toContain('clicks 100→120 (+20%)')
    expect(byTarget.get('example.com')).toContain('7 indexed, 2 not indexed, 1 pending of 10 checked URLs')
    expect(byTarget.get('example.com:clicks')).toContain('DESKTOP 90, MOBILE 30')
    expect(byTarget.get('example.com:daily')).toContain('2026-04-12  65  1300  5%  8')
    expect(byTarget.get('example.com:pages,limit=2')).toContain('/pricing  60→80')
    // External query with embedded newline is sanitized onto a single quoted line
    expect(byTarget.get('example.com:queries,limit=2')).toContain('"search console export FAKE ROW"')
    expect(byTarget.get('example.com:indexing')).toContain('count freshness: stored at 2026-04-12')
    expect(byTarget.get('example.com:sitemaps')).toContain('dropped (404 since 2026-04-05)')
    expect(byTarget.get('example.com:bing')).toContain('total: clicks 25, impressions 500')
    expect(byTarget.get('example.com:tables')).toContain('pages(date, url)  gsc  2026-01-01..2026-04-12  500 rows')
    expect(byTarget.get('example.com:tables')).toContain('no data stored: hourly_pages')
    expect(byTarget.get('https://example.com/pricing')).toContain('verdict PASS, coverage "Submitted and indexed"')
  })

  it('preserves epistemic empty, partial, and stale Site data states', async () => {
    const adapter = createFakeAdapter({
      readAnalytics: vi.fn(async (_site, query) => ({
        window: query.window,
        coverage: { startDate: '2026-03-20', endDate: '2026-03-28', complete: false },
        totals: null,
        prevTotals: null,
        daily: [],
        rows: [],
        totalRows: 0,
        dataStates: [{
          id: 'searchConsole',
          view: 'ready',
          notices: ['stale', 'partial'],
          covers: { from: '2026-03-20', to: '2026-03-28' },
          message: 'No new day has synced since 2026-03-28.',
        }],
      })),
      readIndexing: vi.fn(async () => ({
        totalUrls: 0,
        indexed: 0,
        notIndexed: 0,
        pending: 0,
        oldestCheck: null,
        newestCheck: null,
        urls: [],
        urlsTotal: 0,
        hasMore: false,
        dataStates: [{
          id: 'indexing',
          view: 'no_data',
          message: 'No URL Inspection verdicts are stored.',
        }],
      })),
    })

    const opened = await openTargets(adapter, {
      targets: ['example.com', 'example.com:indexing'],
      now: NOW,
    })

    expect(opened[0]?._tag).toBe('Opened')
    expect(opened[0]?.text).toContain('state(searchConsole): ready,stale,partial  covers 2026-03-20..2026-03-28  No new day has synced since 2026-03-28.')
    expect(opened[0]?.text).toContain('No impressions are stored for this window.')
    expect(opened[1]?.text).toContain('state(indexing): no_data')
    expect(opened[1]?.text).toContain('Unknown, not indexed or healthy.')
  })

  it('keeps other targets working when one target fails or has an invalid filter', async () => {
    const adapter = createFakeAdapter()
    const opened = await openTargets(adapter, {
      targets: ['example.com:pages,bogus=1', 'missing.example.org', 'example.com:sitemaps'],
      now: NOW,
    })

    expect(opened[0]?._tag).toBe('Failed')
    expect(opened[0]?.text).toContain('does not accept filter bogus')
    expect(opened[1]?._tag).toBe('Failed')
    expect(opened[1]?.text).toContain('No Site matches missing.example.org')
    expect(opened[2]?._tag).toBe('Opened')
    expect(opened[2]?.text).toContain('example.com:sitemaps')
  })

  it('strips control and bidi characters in quoted()', () => {
    expect(quoted('hello\r\n\u202Eworld\u0007')).toBe('"hello world"')
    expect(quoted(null)).toBe('none')
  })

  it('fits output within byte budget and names omitted targets', () => {
    const text = fittedOpenText([
      { _tag: 'Opened', target: 'a.com', text: 'A'.repeat(200) },
      { _tag: 'Opened', target: 'b.com', text: 'B'.repeat(200) },
    ], 250)
    expect(text).toContain('A'.repeat(200))
    expect(text).not.toContain('B'.repeat(200))
    expect(text).toContain('"b.com"')
  })

  it('wires createHostedOpenAdapter to GscdumpV1Client and propagates meta.dataState', async () => {
    const client = {
      queryFleetSummary: vi.fn(async () => ({
        data: {
          window: { startDate: '2026-03-16', endDate: '2026-04-12', days: 28 },
          searchType: 'web',
          sortBy: 'clicks',
          sortDir: 'desc',
          sortFormula: 'clicks desc',
          sites: [{
            _tag: 'Ok',
            siteId: 's_01',
            siteUrl: 'sc-domain:example.com',
            gscProperty: 'sc-domain:example.com',
            partner: null,
            sameSiteUrlAs: [],
            syncStatus: 'synced',
            oldestDateSynced: '2026-01-01',
            newestDateSynced: '2026-04-12',
            coverage: { startDate: '2026-03-16', endDate: '2026-04-12', complete: true },
            totals: { clicks: 50, impressions: 1000, ctr: 0.05, position: 6.0 },
          }],
          deduplicatedTotals: {
            _tag: 'Complete',
            uniqueSiteUrls: 1,
            includedSiteIds: ['s_01'],
            excludedDuplicateSiteIds: [],
            failedSiteIds: [],
            totals: { clicks: 50, impressions: 1000, ctr: 0.05, position: 6.0 },
          },
        },
        meta: { requestId: 'req_1', surface: 'analytics', version: '1.0' },
      })),
      queryAnalyticsRows: vi.fn(async () => ({
        data: {
          rows: [{ page: '/guide', clicks: 50, impressions: 1000, ctr: 0.05, position: 6.0 }],
        },
        meta: {
          requestId: 'req_2',
          surface: 'analytics',
          version: '1.0',
          sourceName: 'primary',
          sourceKind: 'sql',
          queryMs: 4,
          dataState: {
            id: 'searchConsole',
            view: 'ready',
            notices: ['partial'],
            covers: { from: '2026-04-01', to: '2026-04-12' },
            message: 'Backfill is still adding earlier days.',
          },
        },
      })),
      getSiteBingConnection: vi.fn(async () => ({
        data: { _tag: 'unconnected' },
        meta: { requestId: 'req_3', surface: 'partner', version: '1.0' },
      })),
    } as unknown as GscdumpV1Client

    const adapter = createHostedOpenAdapter({ client, now: NOW })
    const opened = await openTargets(adapter, {
      targets: ['example.com:pages', 'example.com:bing'],
      now: NOW,
    })

    expect(opened[0]?._tag).toBe('Opened')
    expect(opened[0]?.text).toContain('state(searchConsole): ready,partial  covers 2026-04-01..2026-04-12  Backfill is still adding earlier days.')
    expect(opened[0]?.text).toContain('/guide')
    expect(opened[1]?._tag).toBe('Opened')
    expect(opened[1]?.text).toContain('connection unconnected')
  })

  it('respects target days= filter over default startDate/endDate, preserves long page filters, and forwards sort', async () => {
    const readAnalytics = vi.fn(async (_site, query) => ({
      window: query.window,
      coverage: { startDate: '2026-01-01', endDate: '2026-04-12', complete: true },
      totals: { clicks: 10, impressions: 1000, ctr: 0.01, position: 5 },
      prevTotals: null,
      rows: [{ key: '/high-impr', clicks: 10, impressions: 1000, ctr: 0.01, position: 5 }],
      totalRows: 1,
    }))
    const adapter = createFakeAdapter({ readAnalytics })
    const longPath = `/${'segment/'.repeat(25)}end`
    expect(longPath.length).toBeGreaterThan(160)

    const opened = await openTargets(adapter, {
      targets: [
        'example.com:pages,days=7,sort=impressions',
        `example.com:queries,page=${longPath}`,
      ],
      startDate: '2026-02-01',
      endDate: '2026-02-28',
      now: NOW,
    })

    expect(opened.every(r => r._tag === 'Opened')).toBe(true)
    expect(readAnalytics).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        kind: 'pages',
        sort: 'impressions',
        window: expect.objectContaining({ startDate: '2026-04-06', endDate: '2026-04-12' }),
      }),
    )
    expect(readAnalytics).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        kind: 'page-queries',
        page: longPath,
      }),
    )
  })

  it('prints unknown instead of 0 for missing prior rows when comparison is truncated and skips partial hosted comparisons', async () => {
    const rows50 = Array.from({ length: 50 }, (_, i) => ({
      page: `/p-${i}`,
      clicks: 100 - i,
      impressions: 1000,
      ctr: 0.1,
      position: 3,
    }))
    const prevRows50 = Array.from({ length: 50 }, (_, i) => ({
      page: `/other-${i}`,
      clicks: 90 - i,
      impressions: 900,
      ctr: 0.1,
      position: 4,
    }))
    const queryAnalyticsRows = vi.fn()
      .mockResolvedValueOnce({ data: { rows: rows50 }, meta: { requestId: 'r1', surface: 'analytics', version: '1.0', sourceName: 'primary', sourceKind: 'sql', queryMs: 1 } })
      .mockResolvedValueOnce({ data: { rows: prevRows50 }, meta: { requestId: 'r2', surface: 'analytics', version: '1.0', sourceName: 'primary', sourceKind: 'sql', queryMs: 1 } })
      .mockResolvedValueOnce({ data: { rows: [{ date: '2026-04-12', clicks: 20, impressions: 200, ctr: 0.1, position: 3 }] }, meta: { requestId: 'r3', surface: 'analytics', version: '1.0', sourceName: 'primary', sourceKind: 'sql', queryMs: 1 } })

    const client = { queryAnalyticsRows } as unknown as GscdumpV1Client
    const fullSite: OpenSiteEntry = { ...SAMPLE_SITE, oldestDateSynced: '2026-01-01', newestDateSynced: '2026-04-12' }
    const partialSite: OpenSiteEntry = { ...SAMPLE_SITE, siteId: 's_02', siteUrl: 'sc-domain:partial.com', host: 'partial.com', oldestDateSynced: '2026-04-01', newestDateSynced: '2026-04-12' }
    const adapter = createHostedOpenAdapter({ client, sites: [fullSite, partialSite], now: NOW })

    // Direct readAnalytics with 200 rows matching the fetch cap triggers truncation -> prevClicks is null (unknown), not 0
    const rows200 = Array.from({ length: 200 }, (_, i) => ({
      page: `/p-${i}`,
      clicks: 300 - i,
      impressions: 1000,
      ctr: 0.1,
      position: 3,
    }))
    const prevRows200 = Array.from({ length: 200 }, (_, i) => ({
      page: `/other-${i}`,
      clicks: 250 - i,
      impressions: 900,
      ctr: 0.1,
      position: 4,
    }))
    const truncClient = {
      queryAnalyticsRows: vi.fn()
        .mockResolvedValueOnce({ data: { rows: rows200 }, meta: { requestId: 't1', surface: 'analytics', version: '1.0', sourceName: 'primary', sourceKind: 'sql', queryMs: 1 } })
        .mockResolvedValueOnce({ data: { rows: prevRows200 }, meta: { requestId: 't2', surface: 'analytics', version: '1.0', sourceName: 'primary', sourceKind: 'sql', queryMs: 1 } }),
    } as unknown as GscdumpV1Client
    const truncAdapter = createHostedOpenAdapter({ client: truncClient, sites: [fullSite], now: NOW })
    const truncRes = await truncAdapter.readAnalytics(fullSite, {
      kind: 'pages',
      window: { startDate: '2026-04-06', endDate: '2026-04-12', comparison: { startDate: '2026-03-30', endDate: '2026-04-05' } },
      searchType: 'web',
      limit: 15,
      includeComparison: true,
    })
    expect(truncRes.rowsTruncated).toBe(true)
    expect(truncRes.rows?.find(r => r.key === '/p-0')?.prevClicks).toBeNull()
    expect(truncRes.rows?.find(r => r.key === '/other-0')).toBeUndefined()

    const res = await adapter.readAnalytics(fullSite, {
      kind: 'pages',
      window: { startDate: '2026-04-06', endDate: '2026-04-12', comparison: { startDate: '2026-03-30', endDate: '2026-04-05' } },
      searchType: 'web',
      limit: 50,
      includeComparison: true,
    })
    // Since query returned 50 < 200 (not truncated), prevClicks=0
    expect(res.rows?.find(r => r.key === '/p-0')?.prevClicks).toBe(0)

    // Partial comparison window on partial.com (oldest 2026-04-01 < comparison start 2026-03-30 is false): must NOT run comparison query
    const partialRes = await adapter.readAnalytics(partialSite, {
      kind: 'timeseries',
      window: { startDate: '2026-04-06', endDate: '2026-04-12', comparison: { startDate: '2026-03-30', endDate: '2026-04-05' } },
      searchType: 'web',
      includeComparison: true,
    })
    expect(partialRes.prevTotals).toBeNull()
    expect(queryAnalyticsRows).toHaveBeenCalledTimes(3)
  })

  it('requires same host for hosted page inspection fallback match', async () => {
    const client = {
      listSiteIndexingUrls: vi.fn(async () => ({
        data: {
          urls: [{
            url: 'https://blog.example.com/pricing',
            verdict: 'PASS',
            coverageState: 'Submitted and indexed',
            lastCrawlTime: '2026-04-10T00:00:00Z',
            lastCheckedAt: '2026-04-11T00:00:00Z',
            googleCanonical: null,
            userCanonical: null,
          }],
          pagination: { total: 1, limit: 100, offset: 0, hasMore: false },
          meta: { siteUrl: 'sc-domain:example.com', status: 'all', issue: null },
        },
        meta: { requestId: 'r1', surface: 'partner', version: '1.0' },
      })),
    } as unknown as GscdumpV1Client
    const adapter = createHostedOpenAdapter({ client, sites: [SAMPLE_SITE], now: NOW })
    const result = await adapter.readPageInspection(SAMPLE_SITE, 'https://example.com/pricing')
    expect(result.found).toBe(false)
  })
})
