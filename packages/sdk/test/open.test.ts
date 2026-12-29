import type { OpenAdapter, OpenSiteEntry } from '../src/open/index'
import type { GscdumpV1Client } from '../src/v1/http'
import { describe, expect, it, vi } from 'vitest'
import {
  createHostedOpenAdapter,
  fittedOpenText,
  open,
  OPEN_TARGETS_MAX,
  OpenFailure,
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

  it('fits output within byte budget and names omitted targets including omission notices', () => {
    const text = fittedOpenText([
      { _tag: 'Opened', target: 'a.com', text: 'A'.repeat(200) },
      { _tag: 'Opened', target: 'b.com', text: 'B'.repeat(200) },
    ], 400)
    expect(new TextEncoder().encode(JSON.stringify(text)).byteLength).toBeLessThanOrEqual(400)
    expect(text).toContain('A'.repeat(200))
    expect(text).not.toContain('B'.repeat(200))
    expect(text).toContain('"b.com"')

    // Tiny budget also never exceeds maxBytes even for omission notice alone
    const tiny = fittedOpenText([{ _tag: 'Opened', target: 'a.com', text: 'A'.repeat(200) }], 100)
    expect(new TextEncoder().encode(JSON.stringify(tiny)).byteLength).toBeLessThanOrEqual(100)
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

  it('requires same host for hosted page inspection fallback match including www. vs apex', async () => {
    const client = {
      listSiteIndexingUrls: vi.fn(async () => ({
        data: {
          urls: [
            {
              url: 'https://blog.example.com/pricing',
              verdict: 'PASS',
              coverageState: 'Submitted and indexed',
              lastCrawlTime: '2026-04-10T00:00:00Z',
              lastCheckedAt: '2026-04-11T00:00:00Z',
              googleCanonical: null,
              userCanonical: null,
            },
            {
              url: 'https://www.example.com/pricing',
              verdict: 'PASS',
              coverageState: 'Submitted and indexed',
              lastCrawlTime: '2026-04-10T00:00:00Z',
              lastCheckedAt: '2026-04-11T00:00:00Z',
              googleCanonical: null,
              userCanonical: null,
            },
          ],
          pagination: { total: 2, limit: 100, offset: 0, hasMore: false },
          meta: { siteUrl: 'sc-domain:example.com', status: 'all', issue: null },
        },
        meta: { requestId: 'r1', surface: 'partner', version: '1.0' },
      })),
    } as unknown as GscdumpV1Client
    const adapter = createHostedOpenAdapter({ client, sites: [SAMPLE_SITE], now: NOW })
    const apexResult = await adapter.readPageInspection(SAMPLE_SITE, 'https://example.com/pricing')
    expect(apexResult.found).toBe(false)

    const wwwResult = await adapter.readPageInspection(SAMPLE_SITE, 'https://www.example.com/pricing')
    expect(wwwResult.found).toBe(true)
    expect(wwwResult.url).toBe('https://www.example.com/pricing')
  })

  it('distinguishes www. vs apex Sites and preserves www. in --at indexing lookups', async () => {
    const apexSite: OpenSiteEntry = {
      siteId: 's_apex',
      siteUrl: 'https://example.com/',
      host: 'example.com',
      oldestDateSynced: '2026-01-01',
      newestDateSynced: '2026-04-12',
    }
    const wwwSite: OpenSiteEntry = {
      siteId: 's_www',
      siteUrl: 'https://www.example.com/',
      host: 'www.example.com',
      oldestDateSynced: '2026-01-01',
      newestDateSynced: '2026-04-12',
    }
    const readPageInspection = vi.fn(async (_site: OpenSiteEntry, url: string) => ({
      found: true,
      url,
      verdict: 'PASS',
      coverageState: 'Submitted and indexed',
      lastCrawlTime: '2026-04-10T00:00:00Z',
      lastCheckedAt: '2026-04-11T00:00:00Z',
    }))
    const adapter = createFakeAdapter({
      listSites: vi.fn(async () => [apexSite, wwwSite]),
      readPageInspection,
    })

    const sitesRes = await openTargets(adapter, { targets: ['example.com', 'www.example.com'], now: NOW })
    expect(sitesRes[0]?._tag).toBe('Opened')
    expect(sitesRes[0]?.meta?.siteId).toBe('s_apex')
    expect(sitesRes[1]?._tag).toBe('Opened')
    expect(sitesRes[1]?.meta?.siteId).toBe('s_www')

    const atRes = await openTargets(adapter, {
      at: 'www.example.com:indexing',
      targets: ['/pricing'],
      now: NOW,
    })
    expect(atRes[0]?._tag).toBe('Opened')
    expect(readPageInspection).toHaveBeenCalledWith(wwwSite, 'https://www.example.com/pricing', expect.anything())

    // With only sc-domain:example.com stored, www. and subdomain URLs fall back to the Domain property
    // while preserving the requested www. host for --at indexing lookups.
    readPageInspection.mockClear()
    const domainOnlyAdapter = createFakeAdapter({
      mode: 'local',
      listSites: vi.fn(async () => [SAMPLE_SITE]),
      readPageInspection,
    })
    const domainRes = await openTargets(domainOnlyAdapter, {
      targets: ['https://www.example.com/docs', 'www.example.com:pages', 'https://blog.example.com/post'],
      now: NOW,
    })
    expect(domainRes.every(item => item._tag === 'Opened')).toBe(true)
    expect(domainRes[0]?.meta?.siteId).toBe('s_01')
    expect(domainRes[0]?.text).toContain('www.example.com/docs')
    expect(domainRes[1]?.meta?.siteId).toBe('s_01')
    expect(domainRes[2]?.meta?.siteId).toBe('s_01')

    const domainAtRes = await openTargets(domainOnlyAdapter, {
      at: 'www.example.com:indexing',
      targets: ['/pricing'],
      now: NOW,
    })
    expect(domainAtRes[0]?._tag).toBe('Opened')
    expect(readPageInspection).toHaveBeenCalledWith(SAMPLE_SITE, 'https://www.example.com/pricing', expect.anything())

    // With only https://www.example.com/ stored, apex example.com falls back to www.example.com,
    // while an unrelated subdomain blog.example.com still fails.
    const wwwOnlyAdapter = createFakeAdapter({
      listSites: vi.fn(async () => [wwwSite]),
    })
    const wwwFallback = await openTargets(wwwOnlyAdapter, {
      targets: ['example.com', 'blog.example.com'],
      now: NOW,
    })
    expect(wwwFallback[0]?._tag).toBe('Opened')
    expect(wwwFallback[0]?.meta?.siteId).toBe('s_www')
    expect(wwwFallback[1]?._tag).toBe('Failed')
    expect(wwwFallback[1]?.text).toContain('No Site matches blog.example.com')
  })

  it('distinguishes identical paths on different hosts in URL Inspection output', async () => {
    const adapter = createFakeAdapter({ mode: 'local' })
    const [batch] = await openTargets(adapter, {
      at: 'www.example.com:indexing',
      targets: ['/docs', 'https://example.com/docs'],
      now: NOW,
    })
    expect(batch?.text).toContain('www.example.com:indexing')
    expect(batch?.text).toContain('https://www.example.com/docs')
    expect(batch?.text).toContain('https://example.com/docs')
    const [list] = await openTargets(adapter, { targets: ['example.com:indexing'], now: NOW })
    expect(list?.text).toContain('https://example.com/old')
  })

  it('shows only exact stored URLs in indexing batches', async () => {
    const adapter = createFakeAdapter({
      readPageInspection: async (_site, url) => ({
        found: true,
        url: 'https://example.com/docs/',
        verdict: url === 'https://example.com/docs/' ? 'PASS' : 'NEUTRAL',
        coverageState: 'Indexed',
        lastCrawlTime: null,
        lastCheckedAt: null,
      }),
    })
    const [batch] = await openTargets(adapter, {
      at: 'example.com:indexing',
      targets: ['/docs', 'http://example.com/docs/', '/docs/'],
      now: NOW,
    })
    expect(batch?.text).toContain('"https://example.com/docs"  not_inspected')
    expect(batch?.text).toContain('"http://example.com/docs/"  not_inspected')
    expect(batch?.text).toContain('"https://example.com/docs/"  PASS')
    expect(batch?.text).not.toContain('NEUTRAL')
  })

  it('rejects a full Page URL on a different URL-prefix host', async () => {
    const adapter = createFakeAdapter({
      listSites: async () => [{ ...SAMPLE_SITE, siteUrl: 'https://www.example.com/', host: 'www.example.com' }],
    })
    const [page] = await openTargets(adapter, { targets: ['https://example.com/docs'], now: NOW })
    expect(page?._tag).toBe('Failed')
    expect(adapter.readAnalytics).not.toHaveBeenCalled()
    expect(adapter.readPageInspection).not.toHaveBeenCalled()
  })

  it('keeps exact URL Inspection without showing another host’s path metrics', async () => {
    const adapter = createFakeAdapter({ mode: 'local' })
    const targets = ['https://blog.example.com/docs', 'https://www.example.com/docs']
    const pages = await openTargets(adapter, { targets, now: NOW })
    for (const page of pages) {
      expect(page._tag).toBe('Opened')
      expect(page.text).toContain('search: unknown')
      expect(page.text).toContain('queries: unknown')
      expect(page.text).toContain('indexing: verdict PASS')
      expect(page.text).not.toContain('page=/docs')
      expect(adapter.readPageInspection).toHaveBeenCalledWith(SAMPLE_SITE, page.target, expect.anything())
    }
    expect(adapter.readAnalytics).not.toHaveBeenCalled()
  })

  it('keeps Hosted Page metrics scoped to the registered host on a shared Domain property', async () => {
    const client = {
      queryFleetSummary: async () => ({
        data: { sites: [{ siteId: 's_01', siteUrl: 'https://example.com/', gscProperty: 'sc-domain:example.com' }] },
      }),
      queryAnalyticsRows: async () => ({
        data: { rows: [{ date: '2026-04-12', query: 'guide', clicks: 8, impressions: 100, position: 2 }] },
        meta: {},
      }),
      listSiteIndexingUrls: async () => ({ data: { urls: [] }, meta: {} }),
    } as unknown as GscdumpV1Client
    const [page, list, subdomain, subdomainList, www] = await openTargets(client, {
      targets: ['https://example.com/docs', 'example.com:queries,page=/docs', 'https://blog.example.com/docs', 'blog.example.com:pages', 'https://www.example.com/docs'],
      now: NOW,
    })
    expect(page?.text).toContain('search: clicks 8')
    expect(page?.text).toContain('"guide"')
    expect(list?.text).toContain('"guide"')
    expect(list?.text).not.toContain('Domain property')
    for (const rejected of [subdomain, subdomainList, www])
      expect(rejected?._tag).toBe('Failed')
  })

  it('rejects Hosted batch lookups outside the registered host', async () => {
    const adapter = createFakeAdapter()
    const [www] = await openTargets(adapter, { at: 'www.example.com:indexing', targets: ['/docs'], now: NOW })
    const [blog] = await openTargets(adapter, { at: 'example.com:indexing', targets: ['https://blog.example.com/docs'], now: NOW })
    expect(www?._tag).toBe('Failed')
    expect(blog?._tag).toBe('Failed')
    expect(adapter.readPageInspection).not.toHaveBeenCalled()
  })

  it('keeps Local Domain totals off apex Page URLs even when the Site uses a URL prefix', async () => {
    const adapter = createFakeAdapter({
      mode: 'local',
      listSites: async () => [{ ...SAMPLE_SITE, siteUrl: 'https://example.com/', gscPropertyUrl: 'sc-domain:example.com' }],
    })
    const [page, subdomain] = await openTargets(adapter, {
      targets: ['https://example.com/docs', 'https://blog.example.com/docs'],
      now: NOW,
    })
    for (const result of [page, subdomain]) {
      expect(result?.text).toContain('search: unknown')
      expect(result?.text).toContain('queries: unknown')
      expect(result?.text).toContain('indexing: verdict PASS')
    }
    expect(adapter.readAnalytics).not.toHaveBeenCalled()
    const [list] = await openTargets(adapter, { targets: ['example.com:queries,page=/docs'], now: NOW })
    expect(list?.text).toContain('all hosts in the Domain property')
  })

  it('sums all hosted Bing traffic pages before limiting displayed dates', async () => {
    const client = {
      getSiteBingConnection: async () => ({ data: { _tag: 'connected' }, meta: {} }),
      getSiteBingData: async ({ query }: { query: { offset: number } }) => ({
        data: {
          dataset: 'traffic',
          rows: query.offset === 0
            ? [{ date: '2026-01-02', clicks: 3, impressions: 10 }]
            : [{ date: '2026-04-12', clicks: 5, impressions: 30 }],
          pagination: { total: 2, offset: query.offset, limit: 1, hasMore: query.offset === 0 },
          sync: { _tag: 'ready' },
        },
        meta: {},
      }),
    } as unknown as GscdumpV1Client
    const adapter = createHostedOpenAdapter({ client, sites: [SAMPLE_SITE], now: NOW })
    const [result] = await openTargets(adapter, { targets: ['example.com:bing,dataset=traffic,days=180,limit=1'], now: NOW })
    expect(result?.text).toContain('total: clicks 8, impressions 40')
    expect(result?.text).toContain('2026-04-12  5  30')
    expect(result?.text).not.toContain('2026-01-02  3  10')
  })

  it('checks the host before converting full Page filters to paths', async () => {
    const adapter = createFakeAdapter({ mode: 'local' })
    const filters = ['daily,pageUrl', 'pages,page', 'queries,page']
    const rejected = await openTargets(adapter, {
      targets: filters.map(filter => `example.com:${filter}=https://blog.example.com/docs`),
      now: NOW,
    })
    for (const result of rejected) {
      expect(result._tag).toBe('Failed')
      expect(result.text).toContain('example.com')
    }
    expect(adapter.readAnalytics).not.toHaveBeenCalled()

    const accepted = await openTargets(adapter, {
      targets: filters.map(filter => `example.com:${filter}=https://example.com/docs`),
      now: NOW,
    })
    for (const result of accepted) {
      expect(result._tag).toBe('Opened')
      expect(result.text).toContain('all hosts in the Domain property')
    }
  })

  it('skips hosted comparison when the current window is only partially covered', async () => {
    const queryAnalyticsRows = vi.fn(async () => ({
      data: { rows: [{ date: '2026-04-06', clicks: 20, impressions: 200, ctr: 0.1, position: 3 }] },
      meta: { requestId: 'r1', surface: 'analytics', version: '1.0', sourceName: 'primary', sourceKind: 'sql', queryMs: 1 },
    }))
    const client = { queryAnalyticsRows } as unknown as GscdumpV1Client
    const partialCurrentSite: OpenSiteEntry = {
      ...SAMPLE_SITE,
      oldestDateSynced: '2026-03-01',
      newestDateSynced: '2026-04-08',
    }
    const adapter = createHostedOpenAdapter({ client, sites: [partialCurrentSite], now: NOW })
    const res = await adapter.readAnalytics(partialCurrentSite, {
      kind: 'timeseries',
      window: {
        startDate: '2026-04-06',
        endDate: '2026-04-12',
        comparison: { startDate: '2026-03-30', endDate: '2026-04-05' },
      },
      searchType: 'web',
      includeComparison: true,
    })
    expect(res.coverage?.complete).toBe(false)
    expect(res.prevTotals).toBeNull()
    expect(queryAnalyticsRows).toHaveBeenCalledTimes(1)
  })

  it('reads every Local Site before ranking top 25 and names omitted Sites', async () => {
    const sites = Array.from({ length: 30 }, (_, i) => ({
      ...SAMPLE_SITE,
      siteId: `d_site${String(i).padStart(2, '0')}.test`,
      siteUrl: `sc-domain:site${String(i).padStart(2, '0')}.test`,
      host: `site${String(i).padStart(2, '0')}.test`,
    }))
    const readAnalytics = vi.fn(async (site: OpenSiteEntry, query) => ({
      window: query.window,
      coverage: { startDate: '2026-01-01', endDate: '2026-04-12', complete: true },
      totals: site.host === 'site29.test'
        ? { clicks: 10, impressions: 500, ctr: 0.02, position: 8 }
        : { clicks: 100, impressions: 1000, ctr: 0.1, position: 5 },
      prevTotals: site.host === 'site29.test'
        ? { clicks: 500, impressions: 5000, ctr: 0.1, position: 4 }
        : { clicks: 100, impressions: 1000, ctr: 0.1, position: 5 },
      daily: [],
    }))
    const adapter = createFakeAdapter({ mode: 'local', readFleet: undefined, listSites: async () => sites, readAnalytics })
    const [result] = await openTargets(adapter, { targets: ['sites'], now: NOW })
    expect(result?._tag).toBe('Opened')
    expect(readAnalytics).toHaveBeenCalledTimes(30)
    expect(result?.text).toContain('25 of 30 (local)')
    // The big drop on site29.test must rank at the top, not get dropped before sorting
    expect(result?.text).toContain('site29.test  500→10 (-98%)')
    // Sites omitted beyond the top 25 are named
    expect(result?.text).toContain('Remaining Sites:')
    expect(result?.text).toContain('site28.test')
  })

  it('queries all Sites over the same header window in renderSites fallback and surfaces dataStates and holds', async () => {
    const staleSite: OpenSiteEntry = {
      siteId: 's_stale',
      siteUrl: 'sc-domain:stale.example.com',
      host: 'stale.example.com',
      oldestDateSynced: '2026-01-01',
      newestDateSynced: '2026-02-01',
    }
    const readAnalytics = vi.fn(async (site: OpenSiteEntry, query) => {
      if (site.siteId === 's_stale') {
        return {
          window: query.window,
          coverage: { startDate: '2026-01-01', endDate: '2026-02-01', complete: false },
          totals: null,
          prevTotals: null,
          daily: [],
          dataStates: [{
            id: 'searchConsole',
            view: 'ready',
            notices: ['stale', 'partial'],
            covers: { from: '2026-01-01', to: '2026-02-01' },
            message: 'Newest synced day in Local Store is 2026-02-01.',
          }],
        }
      }
      return {
        window: query.window,
        coverage: { startDate: '2026-01-01', endDate: '2026-04-12', complete: true },
        totals: { clicks: 120, impressions: 2400, ctr: 0.05, position: 8.2 },
        prevTotals: { clicks: 100, impressions: 2000, ctr: 0.05, position: 9.1 },
        daily: [],
      }
    })
    const fallbackAdapter = createFakeAdapter({
      mode: 'local',
      readFleet: undefined,
      listSites: vi.fn(async () => [SAMPLE_SITE, staleSite]),
      readAnalytics,
    })

    const opened = await openTargets(fallbackAdapter, { targets: ['sites'], days: 7, now: NOW })
    expect(opened[0]?._tag).toBe('Opened')
    // Both Sites must be queried over the SAME header window (2026-04-06..2026-04-12), not staleSite's Feb window
    for (const call of readAnalytics.mock.calls) {
      expect(call[1].window.startDate).toBe('2026-04-06')
      expect(call[1].window.endDate).toBe('2026-04-12')
    }
    expect(opened[0]?.text).toContain('stale,partial')
    expect(opened[0]?.text).toContain('state(stale.example.com:searchConsole): ready,stale,partial')
    expect(opened[0]?.meta?.dataStates?.length).toBeGreaterThan(0)

    // Hosted readFleet also surfaces Site hold and Site dataStates
    const heldSite: OpenSiteEntry = {
      ...SAMPLE_SITE,
      hold: 'billing',
      holdMessage: 'Invoice overdue\nFAKE LINE',
      dataStates: {
        searchConsole: {
          access: { _tag: 'linked' },
          data: {
            _tag: 'held',
            covers: { from: '2026-01-01', to: '2026-04-01' },
            lastRowAt: '2026-04-01T00:00:00Z',
            freshUntil: '2026-04-11T00:00:00Z',
            complete: true,
          },
          work: { _tag: 'paused', by: 'billing' },
        },
      } as OpenSiteEntry['dataStates'],
    }
    const hostedAdapter = createFakeAdapter({
      listSites: vi.fn(async () => [heldSite]),
    })
    const hostedOpened = await openTargets(hostedAdapter, { targets: ['sites'], now: NOW })
    expect(hostedOpened[0]?._tag).toBe('Opened')
    expect(hostedOpened[0]?.text).toContain('hold:billing')
    expect(hostedOpened[0]?.text).toContain('paused')
    expect(hostedOpened[0]?.text).toContain('Invoice overdue FAKE LINE')
    expect(hostedOpened[0]?.text).not.toContain('Invoice overdue\nFAKE LINE')
    expect(hostedOpened[0]?.meta?.dataStates?.length).toBeGreaterThan(0)
  })

  it('surfaces secondary query dataStates in renderClicks and renderPage instead of reporting empty Google data', async () => {
    const adapter = createFakeAdapter({
      listSites: async () => [{ ...SAMPLE_SITE, siteUrl: 'https://example.com/' }],
      readAnalytics: vi.fn(async (_site, query) => {
        if (query.kind === 'timeseries') {
          return {
            window: query.window,
            coverage: { startDate: '2026-01-01', endDate: '2026-04-12', complete: true },
            totals: { clicks: 120, impressions: 2400, ctr: 0.05, position: 8.2 },
            prevTotals: { clicks: 100, impressions: 2000, ctr: 0.05, position: 9.1 },
            daily: [],
          }
        }
        if (query.kind === 'pages') {
          return {
            window: query.window,
            coverage: { startDate: '2026-04-10', endDate: '2026-04-12', complete: false },
            totals: null,
            prevTotals: null,
            rows: [],
            totalRows: 0,
            dataStates: [{
              id: 'searchConsole',
              view: 'ready',
              notices: ['partial'],
              covers: { from: '2026-04-10', to: '2026-04-12' },
              message: 'Local Store pages covers 2026-04-10 to 2026-04-12.',
            }],
          }
        }
        if (query.kind === 'queries' || query.kind === 'page-queries') {
          return {
            window: query.window,
            coverage: { startDate: null, endDate: null, complete: false },
            totals: null,
            prevTotals: null,
            rows: [],
            totalRows: 0,
            dataStates: [{
              id: 'searchConsole',
              view: 'unconnected',
              message: `Local Store has no synced ${query.kind} table for example.com.`,
            }],
          }
        }
        return {
          window: query.window,
          totals: null,
          prevTotals: null,
          rows: [],
          totalRows: 0,
        }
      }),
    })

    const opened = await openTargets(adapter, {
      targets: ['example.com:clicks', 'https://example.com/pricing'],
      now: NOW,
    })

    expect(opened[0]?._tag).toBe('Opened')
    expect(opened[0]?.text).toContain('state(searchConsole): unconnected  Local Store has no synced queries table for example.com.')
    expect(opened[0]?.text).toContain('pages: unknown (')
    expect(opened[0]?.text).not.toContain('pages: none in window')
    expect(opened[0]?.text).toContain('queries: unknown (Local Store has no synced queries table for example.com.)')
    expect(opened[0]?.text).not.toContain('queries: none reported in window')

    expect(opened[1]?._tag).toBe('Opened')
    expect(opened[1]?.text).toContain('state(searchConsole): unconnected  Local Store has no synced page-queries table for example.com.')
    expect(opened[1]?.text).toContain('queries: unknown (Local Store has no synced page-queries table for example.com.)')
    expect(opened[1]?.text).not.toContain('(Google omits rare queries)')
  })

  it('preserves substring page filters, strips full URLs, renders prev->0 drops, bounds --at concurrency, clears listSites cache on error, and sanitizes external messages', async () => {
    const readAnalytics = vi.fn(async (_site: OpenSiteEntry, query) => ({
      window: query.window,
      coverage: { startDate: '2026-01-01', endDate: '2026-04-12', complete: true },
      totals: null,
      prevTotals: { clicks: 50, impressions: 1000, ctr: 0.05, position: 6 },
      daily: [],
      rows: [],
      totalRows: 0,
      warnings: ['Row cap reached\nINJECTED'],
    }))
    let activeLookups = 0
    let maxConcurrentLookups = 0
    const readPageInspection = vi.fn(async (_site: OpenSiteEntry, url: string) => {
      activeLookups++
      maxConcurrentLookups = Math.max(maxConcurrentLookups, activeLookups)
      await new Promise(resolve => setTimeout(resolve, 10))
      activeLookups--
      return {
        found: false,
        url,
        verdict: null,
        coverageState: null,
        lastCrawlTime: null,
        lastCheckedAt: null,
      }
    })
    const heldSite: OpenSiteEntry = {
      ...SAMPLE_SITE,
      siteUrl: 'https://example.com/',
      hold: 'billing',
      holdMessage: 'Card expired\nBAD',
    }
    const adapter = createFakeAdapter({
      listSites: vi.fn(async () => [heldSite]),
      readAnalytics,
      readPageInspection,
    })

    // 1. Substring page=blog stays "blog"; full URL strips to pathname across :daily, :pages, :queries
    await openTargets(adapter, {
      targets: [
        'example.com:daily,page=blog',
        'example.com:pages,page=https://example.com/pricing?plan=pro',
        'example.com:queries,page=blog',
      ],
      now: NOW,
    })
    expect(readAnalytics).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'timeseries', page: 'blog' }))
    expect(readAnalytics).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'pages', page: '/pricing?plan=pro' }))
    expect(readAnalytics).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'page-queries', page: 'blog' }))

    // 2. prevTotals with impressions + null current totals renders 50→0 (-100%) across views & sanitizes holdMessage/warnings
    const drops = await openTargets(adapter, {
      targets: ['example.com', 'example.com:clicks', 'example.com:daily', 'https://example.com/gone'],
      now: NOW,
    })
    for (const entry of drops) {
      expect(entry._tag).toBe('Opened')
      expect(entry.text).toContain('50→0 (-100%)')
    }
    expect(drops[0]?.text).toContain('hold: billing (Card expired BAD)')
    expect(drops[0]?.text).not.toContain('Card expired\nBAD')
    expect(drops[1]?.text).toContain('Row cap reached INJECTED')
    expect(drops[1]?.text).not.toContain('Row cap reached\nINJECTED')

    // 3. --at indexing concurrency is bounded to 6
    const paths = Array.from({ length: 15 }, (_, i) => `/p-${i}`)
    const atRes = await openTargets(adapter, { at: 'example.com:indexing', targets: paths, now: NOW })
    expect(atRes[0]?._tag).toBe('Opened')
    expect(maxConcurrentLookups).toBeLessThanOrEqual(6)

    // 4. listSites cache clears on error so subsequent call succeeds
    const listSites = vi.fn()
      .mockRejectedValueOnce(new Error('temporary\nfailure'))
      .mockResolvedValueOnce([SAMPLE_SITE])
    const retryAdapter = createHostedOpenAdapter({
      client: {} as GscdumpV1Client,
      listSites,
      now: NOW,
    })
    const first = await openTargets(retryAdapter, { targets: ['example.com'], now: NOW })
    expect(first[0]?._tag).toBe('Failed')
    expect(first[0]?.text).toContain('temporary failure')
    expect(first[0]?.text).not.toContain('temporary\nfailure')
    await expect(retryAdapter.listSites()).resolves.toEqual([SAMPLE_SITE])
    expect(listSites).toHaveBeenCalledTimes(2)
  })

  it('opens Local d_/h_ Site IDs, resolves Page targets to covering URL-prefix properties, and prefers enclosing Domain properties over www siblings', async () => {
    const domainSite: OpenSiteEntry = {
      ...SAMPLE_SITE,
      siteId: 'd_example.com',
      siteUrl: 'sc-domain:example.com',
      host: 'example.com',
    }
    const urlPrefixSite: OpenSiteEntry = {
      ...SAMPLE_SITE,
      siteId: 'h_example.com',
      siteUrl: 'https://example.com/',
      host: 'example.com',
    }
    const wwwBlogSite: OpenSiteEntry = {
      ...SAMPLE_SITE,
      siteId: 'h_www.blog.example.com',
      siteUrl: 'https://www.blog.example.com/',
      host: 'www.blog.example.com',
    }
    const localAdapter = createFakeAdapter({
      mode: 'local',
      listSites: async () => [domainSite, urlPrefixSite, wwwBlogSite],
    })

    const res = await openTargets(localAdapter, {
      targets: [
        'd_example.com',
        'h_example.com:pages',
        'https://example.com/docs',
        'blog.example.com:indexing',
      ],
      now: NOW,
    })
    expect(res.every(item => item._tag === 'Opened')).toBe(true)
    expect(res[0]?.meta?.siteId).toBe('d_example.com')
    expect(res[1]?.meta?.siteId).toBe('h_example.com')
    // Page target resolves to covering URL-prefix property instead of failing site_ambiguous
    expect(res[2]?.meta?.siteId).toBe('h_example.com')
    expect(res[2]?.text).toContain('search: clicks 100→120 (+20%)')
    // Enclosing Domain property sc-domain:example.com wins over sibling https://www.blog.example.com/
    expect(res[3]?.meta?.siteId).toBe('d_example.com')
  })

  it('forwards Hosted legacyHistory and comparison warnings across analytics and fleet views', async () => {
    const queryAnalyticsRows = vi.fn()
      // current timeseries
      .mockResolvedValueOnce({
        data: { rows: [{ date: '2026-04-12', clicks: 50, impressions: 1000, ctr: 0.05, position: 6 }] },
        meta: {
          requestId: 'r1',
          surface: 'analytics',
          version: '1.0',
          sourceName: 'primary',
          sourceKind: 'sql',
          queryMs: 2,
          warnings: ['Current window note'],
        },
      })
      // previous timeseries (carries legacyHistory + comparison warning)
      .mockResolvedValueOnce({
        data: { rows: [{ date: '2026-03-15', clicks: 40, impressions: 800, ctr: 0.05, position: 7 }] },
        meta: {
          requestId: 'r2',
          surface: 'analytics',
          version: '1.0',
          sourceName: 'primary',
          sourceKind: 'sql',
          queryMs: 2,
          warnings: ['Comparison window note'],
          legacyHistory: {
            _tag: 'LegacyHistory',
            historicalHostScope: 'unverified',
            dates: ['2026-03-14', '2026-03-15'],
          },
        },
      })
      // page-queries current + previous
      .mockResolvedValueOnce({
        data: { rows: [{ query: 'docs', clicks: 30, impressions: 500, ctr: 0.06, position: 4 }] },
        meta: { requestId: 'r3', surface: 'analytics', version: '1.0', sourceName: 'primary', sourceKind: 'sql', queryMs: 2 },
      })
      .mockResolvedValueOnce({
        data: { rows: [] },
        meta: {
          requestId: 'r4',
          surface: 'analytics',
          version: '1.0',
          sourceName: 'primary',
          sourceKind: 'sql',
          queryMs: 2,
          warnings: ['Comparison query note'],
        },
      })

    const listSiteIndexingUrls = vi.fn(async () => ({
      data: {
        urls: [],
        pagination: { total: 0, limit: 500, offset: 0, hasMore: false },
        meta: { siteUrl: 'https://example.com/', status: 'all', issue: null },
      },
      meta: { requestId: 'r5', surface: 'partner', version: '1.0' },
    }))
    const queryFleetSummary = vi.fn(async () => ({
      data: {
        window: { startDate: '2026-03-16', endDate: '2026-04-12', days: 28 },
        searchType: 'web',
        sortBy: 'clicksDelta',
        sortDir: 'asc',
        sortFormula: 'clicksDelta asc',
        sites: [{
          _tag: 'Ok',
          siteId: 's_01',
          siteUrl: 'https://example.com/',
          gscProperty: 'sc-domain:example.com',
          partner: null,
          sameSiteUrlAs: [],
          syncStatus: 'synced',
          oldestDateSynced: '2026-01-01',
          newestDateSynced: '2026-04-12',
          coverage: {
            startDate: '2026-03-16',
            endDate: '2026-04-12',
            complete: true,
            legacyHistory: {
              _tag: 'LegacyHistory',
              historicalHostScope: 'unverified',
              dates: ['2026-03-16'],
            },
          },
          totals: { clicks: 50, impressions: 1000, ctr: 0.05, position: 6 },
        }],
        deduplicatedTotals: {
          _tag: 'Complete',
          uniqueSiteUrls: 1,
          includedSiteIds: ['s_01'],
          excludedDuplicateSiteIds: [],
          failedSiteIds: [],
          totals: { clicks: 50, impressions: 1000, ctr: 0.05, position: 6 },
        },
      },
      meta: { requestId: 'r6', surface: 'analytics', version: '1.0' },
    }))

    const hostedSite: OpenSiteEntry = { ...SAMPLE_SITE, siteUrl: 'https://example.com/' }
    const adapter = createHostedOpenAdapter({
      client: { queryAnalyticsRows, listSiteIndexingUrls, queryFleetSummary } as unknown as GscdumpV1Client,
      sites: [hostedSite],
      now: NOW,
    })

    const [pageRes] = await openTargets(adapter, { targets: ['https://example.com/docs'], now: NOW })
    expect(pageRes?._tag).toBe('Opened')
    expect(pageRes?.text).toContain('host scope is unverified for 2 legacy dates (2026-03-14..2026-03-15)')
    expect(pageRes?.text).toContain('Current window note')
    expect(pageRes?.text).toContain('Comparison window note')
    expect(pageRes?.text).toContain('Comparison query note')

    const [fleetRes] = await openTargets(adapter, { targets: ['sites'], now: NOW })
    expect(fleetRes?._tag).toBe('Opened')
    expect(fleetRes?.text).toContain('legacy-host-scope')
    expect(fleetRes?.text).toContain('host scope is unverified for 1 legacy date (2026-03-16)')
  })

  it('trims oversized single-target output at a row boundary, enforces OPEN_MAX_DAYS on explicit dates, normalizes batch inspection URLs, paginates Hosted inspection lookup, and refuses truncated clicks-change', async () => {
    // 1. Oversized single entry trims at a line boundary within byte budget
    const bigLines = ['example.com:indexing  100 URLs', ...Array.from({ length: 100 }, (_, i) => `"https://example.com/${'a'.repeat(120)}/${i}"  PASS`)]
    const fitted = fittedOpenText([{ _tag: 'Opened', target: 'example.com:indexing', text: bigLines.join('\n') }], 1_000)
    expect(new TextEncoder().encode(JSON.stringify(fitted)).byteLength).toBeLessThanOrEqual(1_000)
    expect(fitted).toContain('lines omitted')

    // 2. Explicit date ranges > 486 days rejected at call and filter levels
    const adapter = createFakeAdapter()
    const [callTooLong] = await openTargets(adapter, {
      targets: ['example.com'],
      startDate: '2024-01-01',
      endDate: '2026-01-01',
      now: NOW,
    })
    expect(callTooLong?._tag).toBe('Failed')
    expect(callTooLong?.text).toContain('486')

    const [filterTooLong] = await openTargets(adapter, {
      targets: ['example.com:daily,start=2024-01-01,end=2026-01-01'],
      now: NOW,
    })
    expect(filterTooLong?._tag).toBe('Failed')
    expect(filterTooLong?.text).toContain('486')

    // 3. Equivalent URL spellings match in --at batch indexing while keeping trailing slash exact
    const urlAdapter = createFakeAdapter({
      listSites: async () => [{ ...SAMPLE_SITE, siteUrl: 'https://example.com/' }],
      readPageInspection: vi.fn(async (_site: OpenSiteEntry, _url: string) => ({
        found: true,
        url: 'https://example.com/docs',
        verdict: 'PASS',
        coverageState: 'Submitted and indexed',
        lastCrawlTime: '2026-04-10T00:00:00Z',
        lastCheckedAt: '2026-04-11T00:00:00Z',
      })),
    })
    const [batchRes] = await openTargets(urlAdapter, {
      at: 'example.com:indexing',
      targets: ['https://EXAMPLE.com/docs', 'https://example.com/docs/'],
      now: NOW,
    })
    expect(batchRes?._tag).toBe('Opened')
    expect(batchRes?.text).toContain('"https://EXAMPLE.com/docs"  PASS')
    expect(batchRes?.text).toContain('"https://example.com/docs/"  not_inspected')

    // 4. Hosted readPageInspection paginates past page 1 and reports lookup_incomplete if capped
    const listSiteIndexingUrls = vi.fn()
      .mockResolvedValueOnce({
        data: {
          urls: [{ url: 'https://example.com/docs/other', verdict: 'PASS', coverageState: 'Indexed', lastCrawlTime: null, lastCheckedAt: null, googleCanonical: null, userCanonical: null }],
          pagination: { total: 600, limit: 500, offset: 0, hasMore: true },
          meta: { siteUrl: 'https://example.com/', status: 'all', issue: null },
        },
        meta: { requestId: 'p1', surface: 'partner', version: '1.0' },
      })
      .mockResolvedValueOnce({
        data: {
          urls: [{ url: 'https://example.com/docs', verdict: 'PASS', coverageState: 'Submitted and indexed', lastCrawlTime: '2026-04-10T00:00:00Z', lastCheckedAt: '2026-04-11T00:00:00Z', googleCanonical: null, userCanonical: null }],
          pagination: { total: 600, limit: 500, offset: 1, hasMore: false },
          meta: { siteUrl: 'https://example.com/', status: 'all', issue: null },
        },
        meta: { requestId: 'p2', surface: 'partner', version: '1.0' },
      })
    const pagedAdapter = createHostedOpenAdapter({
      client: { listSiteIndexingUrls } as unknown as GscdumpV1Client,
      sites: [{ ...SAMPLE_SITE, siteUrl: 'https://example.com/' }],
      now: NOW,
    })
    const foundOnPage2 = await pagedAdapter.readPageInspection(SAMPLE_SITE, 'https://example.com/docs')
    expect(foundOnPage2.found).toBe(true)
    expect(listSiteIndexingUrls).toHaveBeenCalledTimes(2)

    const alwaysMoreClient = {
      listSiteIndexingUrls: vi.fn(async () => ({
        data: {
          urls: [{ url: 'http://example.com/docs', verdict: 'PASS', coverageState: 'Indexed', lastCrawlTime: null, lastCheckedAt: null, googleCanonical: null, userCanonical: null }],
          pagination: { total: 10_000, limit: 500, offset: 0, hasMore: true },
          meta: { siteUrl: 'https://example.com/', status: 'all', issue: null },
        },
        meta: { requestId: 'p_inf', surface: 'partner', version: '1.0' },
      })),
    } as unknown as GscdumpV1Client
    const incompleteAdapter = createHostedOpenAdapter({
      client: alwaysMoreClient,
      sites: [{ ...SAMPLE_SITE, siteUrl: 'https://example.com/' }],
      now: NOW,
    })
    // Even when a nearby same-path HTTP verdict exists, hasMore=true without an exact HTTPS match must report lookup_incomplete
    await expect(incompleteAdapter.readPageInspection(SAMPLE_SITE, 'https://example.com/docs')).rejects.toThrow(/exceeded/i)

    // 4b. When every --at inspection lookup fails with a hard error (e.g. 403), propagate failure instead of returning Opened
    const forbiddenAdapter = createFakeAdapter({
      listSites: async () => [{ ...SAMPLE_SITE, siteUrl: 'https://example.com/' }],
      readPageInspection: vi.fn(async () => {
        throw new OpenFailure('Forbidden (403)', 'forbidden')
      }),
    })
    const [forbiddenRes] = await openTargets(forbiddenAdapter, {
      at: 'example.com:indexing',
      targets: ['/a', '/b'],
      now: NOW,
    })
    expect(forbiddenRes?._tag).toBe('Failed')
    expect(forbiddenRes?.error?.code).toBe('forbidden')

    // 5. Truncated sort=clicks-change is refused instead of printing partial rankings
    const truncAdapter = createFakeAdapter({
      readAnalytics: vi.fn(async (_site, query) => ({
        window: query.window,
        coverage: { startDate: '2026-01-01', endDate: '2026-04-12', complete: true },
        totals: { clicks: 1000, impressions: 10_000, ctr: 0.1, position: 5 },
        prevTotals: { clicks: 900, impressions: 9_000, ctr: 0.1, position: 5 },
        rows: [{ key: '/a', clicks: 10, impressions: 100, ctr: 0.1, position: 5, prevClicks: 20, prevImpressions: 200, prevCtr: 0.1, prevPosition: 5 }],
        totalRows: 1,
        rowsTruncated: true,
      })),
    })
    const [truncRes] = await openTargets(truncAdapter, { targets: ['example.com:pages,sort=clicks-change'], now: NOW })
    expect(truncRes?._tag).toBe('Failed')
    expect(truncRes?.text).toContain('clicks-change')
  })

  // The API finds a URL by a part of its text and answers in pages. It has no
  // lookup for one URL. This list answers like the host does.
  function urlList(stored: readonly string[]) {
    return vi.fn(async ({ query }: { query: { search?: string, limit?: number, offset?: number } }) => {
      const matches = stored.filter(url => !query.search || url.includes(query.search))
      const offset = query.offset ?? 0
      const limit = query.limit ?? 100
      return {
        data: {
          urls: matches.slice(offset, offset + limit).map(url => ({ url, verdict: 'PASS', coverageState: 'Submitted and indexed', lastCrawlTime: null, lastCheckedAt: '2026-04-11T00:00:00Z' })),
          pagination: { total: 0, limit, offset, hasMore: matches.length > offset + limit },
        },
        meta: {},
      }
    })
  }
  const hostedUrls = (stored: readonly string[]): { list: ReturnType<typeof urlList>, adapter: OpenAdapter } => {
    const list = urlList(stored)
    const client = {
      listSiteIndexingUrls: list,
      queryAnalyticsRows: async () => ({ data: { rows: [] }, meta: {} }),
    } as unknown as GscdumpV1Client
    return { list, adapter: createHostedOpenAdapter({ client, sites: [{ ...SAMPLE_SITE, siteUrl: 'https://example.com/' }], now: NOW }) }
  }

  it('finds a stored verdict that is not in the first page of the Hosted list', async () => {
    const pages = Array.from({ length: 620 }, (_, i) => `https://example.com/docs/${i}`)
    const { adapter } = hostedUrls([...pages, 'https://example.com/docs', 'https://example.com/'])
    const [home, docs] = await openTargets(adapter, { targets: ['https://example.com/', 'https://example.com/docs'], now: NOW })
    expect(home?.text).toContain('indexing: verdict PASS')
    expect(docs?.text).toContain('indexing: verdict PASS')
    const [batch] = await openTargets(adapter, { at: 'example.com:indexing', targets: ['/', '/docs'], now: NOW })
    expect(batch?.text).toContain('"https://example.com/"  PASS')
    expect(batch?.text).toContain('"https://example.com/docs"  PASS')
  })

  it('names the reach of the Hosted list when it holds no verdict for a URL', async () => {
    const { adapter } = hostedUrls(['https://example.com/docs'])
    const [page] = await openTargets(adapter, { targets: ['https://example.com/old'], now: NOW })
    expect(page?.text).toContain('indexing: no stored URL Inspection verdict (unknown). ')
    expect(page?.text).toContain('Sitemaps')
    const [batch] = await openTargets(adapter, { at: 'example.com:indexing', targets: ['/old'], now: NOW })
    expect(batch?.text).toContain('Sitemaps')
    const [found] = await openTargets(adapter, { at: 'example.com:indexing', targets: ['/docs'], now: NOW })
    expect(found?.text).not.toContain('Sitemaps')
  })

  it('finds the verdict of a Page URL that ends with one slash more than the stored URL', async () => {
    const { adapter } = hostedUrls(['https://example.com/docs'])
    const [page] = await openTargets(adapter, { targets: ['https://example.com/docs/'], now: NOW })
    expect(page?.text).toContain('indexing: verdict PASS')
    expect(page?.text).toContain('(stored as "https://example.com/docs")')
  })

  it('reads the asked spelling before the one without the slash, and keeps the query string', async () => {
    const { adapter } = hostedUrls([...Array.from({ length: 3_000 }, (_, i) => `https://example.com/docs-old/${i}`), 'https://example.com/docs/'])
    const [page] = await openTargets(adapter, { targets: ['https://example.com/docs/'], now: NOW })
    expect(page?.text).toContain('indexing: verdict PASS')

    // The asked URL has no verdict. The spelling without the slash was not read to the end.
    const cut = hostedUrls([...Array.from({ length: 3_000 }, (_, i) => `https://example.com/docs-old/${i}`), 'https://example.com/docs'])
    const [sibling] = await openTargets(cut.adapter, { targets: ['https://example.com/docs/'], now: NOW })
    expect(sibling?.text).toContain('no stored URL Inspection verdict (unknown). The lookup of "/docs" stopped after 2500 URLs, so it can have a verdict.')

    const other = hostedUrls(['https://example.com/docs?next='])
    const [query] = await openTargets(other.adapter, { targets: ['https://example.com/docs?next=/'], now: NOW })
    expect(query?.text).toContain('no stored URL Inspection verdict')

    const slash = hostedUrls(['https://example.com/docs?tab=1'])
    const [tab] = await openTargets(slash.adapter, { targets: ['https://example.com/docs/?tab=1'], now: NOW })
    expect(tab?.text).toContain('(stored as "https://example.com/docs?tab=1")')
  })

  it('looks up a path with the scheme of the Site', async () => {
    const readPageInspection = vi.fn(async () => ({
      found: true,
      url: 'http://example.com/docs',
      verdict: 'PASS',
      coverageState: 'Indexed',
      lastCrawlTime: null,
      lastCheckedAt: null,
    }))
    const adapter = createFakeAdapter({ mode: 'local', listSites: async () => [{ ...SAMPLE_SITE, siteUrl: 'http://example.com/' }], readPageInspection })
    const [batch] = await openTargets(adapter, { at: 'example.com:indexing', targets: ['/docs'], now: NOW })
    expect(batch?.text).toContain('"http://example.com/docs"  PASS')
  })

  it('says that the Hosted comparison was not read', async () => {
    const client = {
      queryAnalyticsRows: vi.fn()
        .mockResolvedValueOnce({ data: { rows: [{ page: '/docs', clicks: 8, impressions: 100, position: 2 }] }, meta: {} })
        .mockRejectedValueOnce(new Error('The read timed out.')),
    } as unknown as GscdumpV1Client
    const adapter = createHostedOpenAdapter({ client, sites: [SAMPLE_SITE], now: NOW })
    const [pages] = await openTargets(adapter, { targets: ['example.com:pages'], now: NOW })
    expect(pages?.text).toContain('The comparison window was not read. The read timed out.')
  })

  it('ranks sort=clicks-change over all rows, not over the rows with the most clicks', async () => {
    const small = Array.from({ length: 700 }, (_, i) => ({ page: `/p-${i}`, clicks: 50, impressions: 500, position: 3 }))
    const rowsFor = (start: string) => start === '2026-03-16'
      ? [...small, { page: '/fallen', clicks: 1, impressions: 900, position: 9 }]
      : [{ page: '/fallen', clicks: 900, impressions: 9000, position: 2 }, { page: '/gone', clicks: 800, impressions: 8000, position: 2 }, ...small]
    const client = {
      queryAnalyticsRows: async ({ body }: { body: { rowLimit: number, filter: { _filters: { expression: string }[] } } }) => ({
        data: { rows: rowsFor(body.filter._filters[0]!.expression).slice(0, body.rowLimit) },
        meta: {},
      }),
    } as unknown as GscdumpV1Client
    const adapter = createHostedOpenAdapter({ client, sites: [SAMPLE_SITE], now: NOW })
    const [pages] = await openTargets(adapter, { targets: ['example.com:pages,sort=clicks-change,limit=2'], now: NOW })
    const rows = pages!.text.split('\n')
    const head = rows.findIndex(line => line.startsWith('page  '))
    expect(rows[head + 1]).toContain('/fallen  900→1')
    expect(rows[head + 2]).toContain('/gone  800→0')
    expect(pages?.text).not.toContain('source capped')
  })

  it('says that clicks-change was not used when no comparison was read', async () => {
    const readAnalytics = vi.fn(async (_site: OpenSiteEntry, query) => ({
      window: query.window,
      totals: { clicks: 10, impressions: 100, ctr: 0.1, position: 5 },
      prevTotals: null,
      rows: [{ key: '/a', clicks: 10, impressions: 100, ctr: 0.1, position: 5 }],
      totalRows: 1,
    }))
    const opened = await openTargets(createFakeAdapter({ readAnalytics }), { targets: ['example.com:pages,sort=clicks-change', 'example.com:queries,sort=clicks-change', 'example.com:pages'], now: NOW })
    expect(opened[0]?.text).toContain('sort=clicks-change was not used')
    expect(opened[1]?.text).toContain('sort=clicks-change was not used')
    expect(opened[2]?.text).not.toContain('was not used')
  })

  it('opens the Local property that covers a URL', async () => {
    const site = (siteId: string, siteUrl: string, host: string): OpenSiteEntry => ({ ...SAMPLE_SITE, siteId, siteUrl, host })
    const domain = site('d_example.com', 'sc-domain:example.com', 'example.com')
    const prefix = site('h_example.com', 'https://example.com/', 'example.com')
    const blog = site('h_example.com_blog', 'https://example.com/blog/', 'example.com')
    const wwwBlog = site('h_www.blog.example.com', 'https://www.blog.example.com/', 'www.blog.example.com')
    const opens = async (sites: OpenSiteEntry[], target: string): Promise<string | undefined> => {
      const [result] = await openTargets(createFakeAdapter({ mode: 'local', listSites: async () => sites }), { targets: [target], now: NOW })
      return result?.meta?.siteId ?? result?.text
    }
    expect(await opens([domain, prefix, blog], 'https://example.com/docs')).toBe('h_example.com')
    expect(await opens([domain, prefix, blog], 'https://example.com/blog/post')).toBe('h_example.com_blog')
    expect(await opens([domain, blog], 'https://example.com/docs')).toBe('d_example.com')
    // A Site ID says which of two properties a person wants.
    expect(await opens([domain, prefix], 'example.com:pages')).toContain('Use a Site ID (for example d_example.com)')
    expect(await opens([domain, prefix], 'd_example.com:pages')).toBe('d_example.com')
    expect(await opens([domain, prefix], 'h_example.com')).toBe('h_example.com')
    // A sibling host is not the property that holds the URL.
    expect(await opens([domain, wwwBlog], 'blog.example.com:indexing')).toBe('d_example.com')
    expect(await opens([wwwBlog], 'blog.example.com:indexing')).toBe('h_www.blog.example.com')
  })

  it('keeps a small target that fits after one that does not', () => {
    const text = fittedOpenText([
      { _tag: 'Opened', target: 'a.com', text: 'first small text' },
      { _tag: 'Opened', target: 'b.com', text: 'B'.repeat(1_000) },
      { _tag: 'Opened', target: 'c.com', text: 'last small text' },
    ], 400)
    expect(text).toContain('first small text')
    expect(text).toContain('last small text')
    expect(text).toContain('byte budget: "b.com"')
    expect(new TextEncoder().encode(JSON.stringify(text)).byteLength).toBeLessThanOrEqual(400)
  })
})
