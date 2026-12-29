import type { GscSearchType, LegacyHistoryNotice } from '@gscdump/contracts'
import type { NormalizedFilterV1 } from '@gscdump/contracts/v1/browser'
import type { GscdumpV1Client } from '../v1/http'
import type {
  OpenAdapter,
  OpenAnalyticsQuery,
  OpenAnalyticsResult,
  OpenBingData,
  OpenBingQuery,
  OpenBingRow,
  OpenDailyRow,
  OpenDataStateNotice,
  OpenDimensionRow,
  OpenFleetResult,
  OpenFleetSiteRow,
  OpenIndexingCapture,
  OpenIndexingData,
  OpenIndexingQuery,
  OpenPageInspection,
  OpenSearchMetrics,
  OpenSiteEntry,
  OpenSitemapsData,
  OpenTablesData,
  OpenTablesQuery,
  OpenWindow,
} from './types'
import { isGscdumpV1Error } from '../v1/http'
import { rawPathOf } from './text'
import {
  fromAnswerDataState,
  hostOfSiteUrl,
  inclusiveDayCount,
  isSameUrl,
  noticesFromSiteDataStates,
  OpenFailure,
} from './types'

export interface HostedOpenAdapterOptions {
  client: GscdumpV1Client
  /** Preloaded Sites (for example from `/cli/me` or lifecycle). Falls back to `queryFleetSummary` when omitted. */
  sites?: readonly OpenSiteEntry[]
  /** Lazy Site loader. Overrides `sites` when provided. */
  listSites?: (options?: { signal?: AbortSignal }) => Promise<readonly OpenSiteEntry[]>
  /** Reference epoch ms for evaluating Site data state freshness. */
  now?: number
}

/** The most rows that `partner.sites.indexing.urls.list` returns in one answer. */
const INSPECTION_PAGE_ROWS = 500
/** One URL lookup reads at most this many answers: 5,000 stored verdicts. */
const INSPECTION_PAGES_MAX = 10
/** The most rows that `analytics.rows.query` returns in one answer. */
const ANALYTICS_ROWS_MAX = 25_000
const DATE_RANGES_SHOWN = 6
const MS_PER_DAY = 86_400_000

function dateRanges(dates: readonly string[]): string {
  const ranges: { from: string, to: string }[] = []
  for (const date of [...new Set(dates)].sort()) {
    const open = ranges.at(-1)
    if (open && Date.parse(date) - Date.parse(open.to) === MS_PER_DAY)
      open.to = date
    else
      ranges.push({ from: date, to: date })
  }
  const shown = ranges.slice(0, DATE_RANGES_SHOWN).map(({ from, to }) => from === to ? from : `${from}..${to}`).join(', ')
  return ranges.length > DATE_RANGES_SHOWN ? `${shown} and ${ranges.length - DATE_RANGES_SHOWN} more ranges` : shown
}

function unverifiedHostText(notice: LegacyHistoryNotice): string {
  return `The host is not verified for ${dateRanges(notice.dates)}. Figures for these dates can include other hosts of the Search Console property.`
}

/** What the API says about these dates. `meta.warnings` carries this text, and the dates are in `meta.legacyHistory` only. */
const UNDATED_HOST_WARNING_RE = /^(?:Legacy history: )?Historical host scope is unverified for these dates\.$/

function answerWarnings(meta: { legacyHistory?: LegacyHistoryNotice, warnings?: readonly string[] }): string[] {
  const warnings = meta.warnings ?? []
  return meta.legacyHistory
    ? [unverifiedHostText(meta.legacyHistory), ...warnings.filter(warning => !UNDATED_HOST_WARNING_RE.test(warning))]
    : [...warnings]
}

function toOpenFailure(error: unknown): OpenFailure {
  if (error instanceof OpenFailure)
    return error
  if (isGscdumpV1Error(error))
    return new OpenFailure(error.message, error.code, error.retryable)
  return new OpenFailure(error instanceof Error ? error.message : String(error))
}

function otherSlash(path: string): string {
  return path.endsWith('/') ? path.slice(0, -1) || '/' : `${path}/`
}

function formatDateValue(value: unknown): string {
  if (typeof value === 'string')
    return value.slice(0, 10)
  return String(value ?? '').slice(0, 10)
}

function toFiniteNumber(value: unknown): number {
  const num = Number(value ?? 0)
  return Number.isFinite(num) ? num : 0
}

function toOptionalPosition(value: unknown): number | null {
  if (value === null || value === undefined || value === '')
    return null
  const num = Number(value)
  return Number.isFinite(num) && num > 0 ? num : null
}

function aggregateMetrics(rows: readonly Record<string, unknown>[]): OpenSearchMetrics {
  let clicks = 0
  let impressions = 0
  let weightedPos = 0
  let posImpressions = 0
  for (const row of rows) {
    const c = toFiniteNumber(row.clicks)
    const imp = toFiniteNumber(row.impressions)
    const pos = toOptionalPosition(row.position)
    clicks += c
    impressions += imp
    if (pos !== null && imp > 0) {
      weightedPos += pos * imp
      posImpressions += imp
    }
  }
  return {
    clicks,
    impressions,
    ctr: impressions > 0 ? clicks / impressions : 0,
    position: posImpressions > 0 ? weightedPos / posImpressions : null,
  }
}

function toDailyRows(rows: readonly Record<string, unknown>[]): OpenDailyRow[] {
  return rows
    .map((row): OpenDailyRow => {
      const clicks = toFiniteNumber(row.clicks)
      const impressions = toFiniteNumber(row.impressions)
      return {
        date: formatDateValue(row.date),
        clicks,
        impressions,
        ctr: impressions > 0 ? clicks / impressions : 0,
        position: toOptionalPosition(row.position),
      }
    })
    .sort((a, b) => a.date.localeCompare(b.date))
}

function rowDimensionKey(row: Record<string, unknown>, dimension: 'page' | 'query' | 'device' | 'country'): string {
  if (dimension === 'page')
    return String(row.page ?? row.url ?? '')
  return String(row[dimension] ?? '')
}

function toDimensionMap(
  rows: readonly Record<string, unknown>[],
  dimension: 'page' | 'query' | 'device' | 'country',
): Map<string, OpenSearchMetrics> {
  const out = new Map<string, OpenSearchMetrics>()
  for (const row of rows) {
    const key = rowDimensionKey(row, dimension)
    if (!key)
      continue
    const clicks = toFiniteNumber(row.clicks)
    const impressions = toFiniteNumber(row.impressions)
    out.set(key, {
      clicks,
      impressions,
      ctr: impressions > 0 ? clicks / impressions : 0,
      position: toOptionalPosition(row.position),
    })
  }
  return out
}

function mergeDimensionRows(
  current: readonly Record<string, unknown>[],
  previous: readonly Record<string, unknown>[] | undefined,
  dimension: 'page' | 'query' | 'device' | 'country',
  truncation: { currentTruncated: boolean, previousTruncated: boolean },
): OpenDimensionRow[] {
  const currMap = toDimensionMap(current, dimension)
  const prevMap = previous ? toDimensionMap(previous, dimension) : undefined
  const keys = new Set<string>(currMap.keys())
  // Only include keys present exclusively in the previous window when the
  // current window is untruncated; otherwise a key below the current row cap
  // would be misrepresented as 0 clicks.
  if (prevMap && !truncation.currentTruncated) {
    for (const key of prevMap.keys())
      keys.add(key)
  }
  const merged: OpenDimensionRow[] = []
  for (const key of keys) {
    const curr = currMap.get(key)
    const prev = prevMap?.get(key)
    merged.push({
      key,
      clicks: curr?.clicks ?? 0,
      impressions: curr?.impressions ?? 0,
      ctr: curr?.ctr ?? 0,
      position: curr?.position ?? null,
      ...(prev
        ? {
            prevClicks: prev.clicks,
            prevImpressions: prev.impressions,
            prevCtr: prev.ctr,
            prevPosition: prev.position,
          }
        : prevMap
          ? truncation.previousTruncated
            ? { prevClicks: null, prevImpressions: null, prevCtr: null, prevPosition: null }
            : { prevClicks: 0, prevImpressions: 0, prevCtr: 0, prevPosition: null }
          : {}),
    })
  }
  return merged
}

function orderByForSort(sort: OpenAnalyticsQuery['sort']): { column: 'clicks' | 'impressions' | 'position', dir: 'asc' | 'desc' } {
  if (sort === 'impressions')
    return { column: 'impressions', dir: 'desc' }
  if (sort === 'position')
    return { column: 'position', dir: 'asc' }
  return { column: 'clicks', dir: 'desc' }
}

function comparisonFullyCovered(site: OpenSiteEntry, window: OpenWindow): boolean {
  if (!window.comparison)
    return false
  if (site.oldestDateSynced && site.newestDateSynced) {
    return site.oldestDateSynced <= window.comparison.startDate
      && site.newestDateSynced >= window.comparison.endDate
      && site.oldestDateSynced <= window.startDate
      && site.newestDateSynced >= window.endDate
  }
  return false
}

function buildRowsFilter(range: { startDate: string, endDate: string }, page?: string, query?: string): NormalizedFilterV1 {
  const filters: NormalizedFilterV1['_filters'] = [
    { dimension: 'date', operator: 'between', expression: range.startDate, expression2: range.endDate },
  ]
  if (page)
    filters.push({ dimension: 'page', operator: page.startsWith('/') ? 'equals' : 'contains', expression: page })
  if (query)
    filters.push({ dimension: 'query', operator: 'contains', expression: query })
  return { _filters: filters }
}

function collectStates(
  site: OpenSiteEntry,
  dataSetIds: readonly string[],
  now: number,
  answerStates: readonly (OpenDataStateNotice | null)[],
): OpenDataStateNotice[] {
  const fromAnswers = answerStates.filter((entry): entry is OpenDataStateNotice => entry !== null)
  const coveredIds = new Set(fromAnswers.map(entry => entry.id))
  const fallback = noticesFromSiteDataStates(site.dataStates, dataSetIds, now)
    .filter(entry => !coveredIds.has(entry.id))
  return [...fromAnswers, ...fallback]
}

function siteCoverageFor(site: OpenSiteEntry, window: OpenWindow): OpenAnalyticsResult['coverage'] {
  if (!site.oldestDateSynced || !site.newestDateSynced)
    return undefined
  const complete = site.oldestDateSynced <= window.startDate && site.newestDateSynced >= window.endDate
  return {
    startDate: site.oldestDateSynced,
    endDate: site.newestDateSynced,
    complete,
  }
}

/**
 * Create a Hosted `OpenAdapter` backed by `@gscdump/sdk/v1`.
 * Uses read-only, zero-quota operations exclusively.
 */
export function createHostedOpenAdapter(options: HostedOpenAdapterOptions): OpenAdapter {
  const { client } = options
  const now = (): number => options.now ?? Date.now()
  let cachedSites: Promise<readonly OpenSiteEntry[]> | undefined

  const loadSites = (opts?: { signal?: AbortSignal }): Promise<readonly OpenSiteEntry[]> => {
    if (options.listSites) {
      return cachedSites ??= options.listSites(opts).catch((error) => {
        cachedSites = undefined
        throw toOpenFailure(error)
      })
    }
    if (options.sites)
      return Promise.resolve(options.sites)
    return cachedSites ??= client.queryFleetSummary(
      { body: { period: 'last-28d', comparison: 'none', searchType: 'web', sortBy: 'clicks', sortDir: 'desc' } },
      { signal: opts?.signal },
    ).then(({ data }) => data.sites.map((site): OpenSiteEntry => ({
      siteId: site.siteId,
      siteUrl: site.siteUrl,
      host: hostOfSiteUrl(site.siteUrl),
      gscPropertyUrl: site.gscProperty,
      syncStatus: site.syncStatus,
      oldestDateSynced: site.oldestDateSynced,
      newestDateSynced: site.newestDateSynced,
    }))).catch((error) => {
      cachedSites = undefined
      throw toOpenFailure(error)
    })
  }

  async function queryRows(
    site: OpenSiteEntry,
    dimensions: readonly ('date' | 'page' | 'query' | 'device' | 'country')[],
    range: { startDate: string, endDate: string },
    searchType: GscSearchType,
    extra: { page?: string, query?: string, rowLimit?: number, orderBy?: { column: 'clicks' | 'impressions' | 'position' | 'date', dir: 'asc' | 'desc' }, signal?: AbortSignal },
  ): Promise<{ rows: Record<string, unknown>[], dataState: OpenDataStateNotice | null, warnings: string[] }> {
    try {
      const response = await client.queryAnalyticsRows(
        {
          params: { siteId: site.siteId },
          body: {
            dimensions: [...dimensions],
            metrics: ['clicks', 'impressions', 'ctr', 'position'],
            filter: buildRowsFilter(range, extra.page, extra.query),
            ...(extra.orderBy ? { orderBy: extra.orderBy } : {}),
            rowLimit: extra.rowLimit ?? 100,
            searchType,
          },
        },
        { signal: extra.signal },
      )
      return {
        rows: response.data.rows,
        dataState: fromAnswerDataState(response.meta.dataState),
        warnings: answerWarnings(response.meta),
      }
    }
    catch (error) {
      throw toOpenFailure(error)
    }
  }

  /** The comparison window. A failed read leaves the current window readable, and says so. */
  async function readComparison(read: ReturnType<typeof queryRows> | null): Promise<{ previous: Awaited<ReturnType<typeof queryRows>> | null, warnings: string[] }> {
    if (!read)
      return { previous: null, warnings: [] }
    return read.then(
      previous => ({ previous, warnings: previous.warnings.map(warning => `Comparison window: ${warning}`) }),
      (error: unknown) => ({ previous: null, warnings: [`Comparison window: not read. ${toOpenFailure(error).message}`] }),
    )
  }

  return {
    mode: 'hosted',
    listSites: loadSites,

    async readFleet({ window, searchType, signal }): Promise<OpenFleetResult> {
      try {
        const response = await client.queryFleetSummary(
          {
            body: {
              period: 'custom',
              startDate: window.startDate,
              endDate: window.endDate,
              comparison: 'prev-period',
              searchType,
              sortBy: 'clicksDelta',
              sortDir: 'asc',
            },
          },
          { signal },
        )
        const data = response.data
        const sites: OpenFleetSiteRow[] = data.sites.map((site) => {
          const base = {
            siteId: site.siteId,
            siteUrl: site.siteUrl,
            host: hostOfSiteUrl(site.siteUrl),
            oldestDateSynced: site.oldestDateSynced,
            newestDateSynced: site.newestDateSynced,
          }
          if (site._tag === 'Ok') {
            return {
              ...base,
              status: 'ok' as const,
              totals: site.totals,
              ...(site.previousTotals ? { prevTotals: site.previousTotals } : {}),
              coverage: {
                startDate: site.coverage.startDate,
                endDate: site.coverage.endDate,
                complete: site.coverage.complete,
              },
              ...(site.coverage.legacyHistory
                ? {
                    dataStates: [{
                      id: 'legacyHistory',
                      view: 'ready',
                      notices: ['host_unverified'],
                      message: unverifiedHostText(site.coverage.legacyHistory),
                    }],
                  }
                : {}),
            }
          }
          const status = site._tag === 'Empty' ? 'empty' : site._tag === 'NotSynced' ? 'not_synced' : 'unavailable'
          return { ...base, status, reason: site.reason }
        })
        return {
          window: {
            startDate: data.window.startDate,
            endDate: data.window.endDate,
            ...(data.window.comparison ? { comparison: data.window.comparison } : {}),
          },
          sites,
          totalSites: sites.length,
        }
      }
      catch (error) {
        throw toOpenFailure(error)
      }
    },

    async readAnalytics(site: OpenSiteEntry, query: OpenAnalyticsQuery): Promise<OpenAnalyticsResult> {
      const { window, searchType, page, query: searchQuery, signal } = query
      const wantComparison = query.includeComparison !== false && comparisonFullyCovered(site, window)
      const coverage = siteCoverageFor(site, window)

      if (query.kind === 'timeseries') {
        const span = inclusiveDayCount(window.startDate, window.endDate)
        const [current, { previous, warnings }] = await Promise.all([
          queryRows(site, ['date'], window, searchType, {
            page,
            query: searchQuery,
            rowLimit: Math.min(ANALYTICS_ROWS_MAX, span + 8),
            orderBy: { column: 'date', dir: 'asc' },
            signal,
          }),
          readComparison(wantComparison && window.comparison
            ? queryRows(site, ['date'], window.comparison, searchType, {
                page,
                query: searchQuery,
                rowLimit: Math.min(ANALYTICS_ROWS_MAX, span + 8),
                orderBy: { column: 'date', dir: 'asc' },
                signal,
              })
            : null),
        ])
        const daily = toDailyRows(current.rows)
        const totals = daily.length > 0 ? aggregateMetrics(current.rows) : null
        const prevTotals = previous && previous.rows.length > 0 ? aggregateMetrics(previous.rows) : null
        return {
          window,
          coverage,
          totals,
          prevTotals,
          daily,
          dataStates: collectStates(site, ['searchConsole'], now(), [current.dataState, previous?.dataState ?? null]),
          warnings: [...current.warnings, ...warnings],
          source: 'hosted',
        }
      }

      const dimension: 'page' | 'query' | 'device' | 'country'
        = query.kind === 'pages'
          ? 'page'
          : query.kind === 'devices'
            ? 'device'
            : query.kind === 'countries'
              ? 'country'
              : 'query'
      const orderBy = orderByForSort(query.sort)
      // A page that lost its clicks is not in the top rows of the current window, so clicks-change needs all rows.
      const fetchLimit = query.sort === 'clicks-change'
        ? ANALYTICS_ROWS_MAX
        : Math.min(500, Math.max(query.limit ?? 25, wantComparison ? 200 : 50))
      const [current, { previous, warnings }] = await Promise.all([
        queryRows(site, [dimension], window, searchType, {
          page,
          query: searchQuery,
          rowLimit: fetchLimit,
          orderBy,
          signal,
        }),
        readComparison(wantComparison && window.comparison
          ? queryRows(site, [dimension], window.comparison, searchType, {
              page,
              query: searchQuery,
              rowLimit: fetchLimit,
              orderBy,
              signal,
            })
          : null),
      ])

      const currentTruncated = current.rows.length >= fetchLimit
      const previousTruncated = Boolean(previous && previous.rows.length >= fetchLimit)
      const rows = mergeDimensionRows(current.rows, previous?.rows, dimension, {
        currentTruncated,
        previousTruncated,
      })
      return {
        window,
        coverage,
        totals: current.rows.length > 0 ? aggregateMetrics(current.rows) : null,
        prevTotals: previous && previous.rows.length > 0 ? aggregateMetrics(previous.rows) : null,
        rows,
        totalRows: rows.length,
        rowsTruncated: currentTruncated || previousTruncated,
        dataStates: collectStates(site, ['searchConsole'], now(), [current.dataState, previous?.dataState ?? null]),
        warnings: [...current.warnings, ...warnings],
        source: 'hosted',
      }
    },

    async readIndexing(site: OpenSiteEntry, query: OpenIndexingQuery): Promise<OpenIndexingData> {
      try {
        const status = query.status ?? 'not_indexed'
        const limit = Math.min(500, Math.max(1, query.limit ?? 25))
        const days = Math.min(90, Math.max(1, query.days ?? 28))
        const [summaryResp, urlsResp] = await Promise.all([
          client.getSiteIndexing({ params: { siteId: site.siteId }, query: { days } }, { signal: query.signal }),
          client.listSiteIndexingUrls(
            {
              params: { siteId: site.siteId },
              query: {
                status,
                ...(query.search ? { search: query.search } : {}),
                limit,
                offset: 0,
              },
            },
            { signal: query.signal },
          ),
        ])
        const summary = summaryResp.data.summary
        const rawCapture = summaryResp.data.capture
        const capture: OpenIndexingCapture | undefined = !rawCapture
          ? undefined
          : rawCapture._tag === 'empty'
            ? { source: 'empty' }
            : {
                source: rawCapture.source,
                capturedAt: rawCapture.capturedAt,
                scope: rawCapture.scope,
                oldestVerdictAt: rawCapture.oldestVerdictAt,
                newestVerdictAt: rawCapture.newestVerdictAt,
                ...(rawCapture.freshness._tag === 'measured'
                  ? {
                      verdicts: rawCapture.freshness.verdicts,
                      olderThan7dPercent: rawCapture.freshness.olderThan7dPercent,
                      olderThan30dPercent: rawCapture.freshness.olderThan30dPercent,
                    }
                  : {}),
              }

        return {
          totalUrls: summary.totalUrls,
          indexed: summary.indexed,
          notIndexed: summary.notIndexed,
          pending: summary.pending,
          oldestCheck: summary.oldestCheck,
          newestCheck: summary.newestCheck,
          inspectionEnabled: typeof summaryResp.data.meta.inspectionEnabled === 'boolean' ? summaryResp.data.meta.inspectionEnabled : undefined,
          capture,
          urls: urlsResp.data.urls.map(row => ({
            url: row.url,
            verdict: row.verdict,
            coverageState: row.coverageState,
            lastCrawlTime: row.lastCrawlTime,
            lastCheckedAt: row.lastCheckedAt,
            googleCanonical: row.googleCanonical,
            userCanonical: row.userCanonical,
          })),
          urlsTotal: urlsResp.data.pagination.total,
          hasMore: urlsResp.data.pagination.hasMore,
          dataStates: collectStates(site, ['indexing'], now(), [
            fromAnswerDataState(summaryResp.meta.dataState),
            fromAnswerDataState(urlsResp.meta.dataState),
          ]),
        }
      }
      catch (error) {
        throw toOpenFailure(error)
      }
    },

    async readPageInspection(site: OpenSiteEntry, url: string, opts?: { signal?: AbortSignal }): Promise<OpenPageInspection> {
      try {
        const targetHost = hostOfSiteUrl(url)
        const targetPath = rawPathOf(url)
        const alternatePath = otherSlash(targetPath)
        // No operation takes one exact URL. `search` finds a part of a URL, so
        // `/docs` also returns each page below it, and `/` returns every URL.
        // Read on until the URL is there. Without its last slash, the text
        // finds both spellings of a path.
        const search = targetPath.replace(/\/$/, '') || '/'
        let state: OpenDataStateNotice | null = null
        type StoredUrl = Awaited<ReturnType<typeof client.listSiteIndexingUrls>>['data']['urls'][number]
        let exact: StoredUrl | undefined
        let samePath: StoredUrl | undefined
        let otherPath: StoredUrl | undefined
        let offset = 0
        let hasMore = true
        for (let page = 0; page < INSPECTION_PAGES_MAX && hasMore && !exact; page++) {
          const response = await client.listSiteIndexingUrls(
            {
              params: { siteId: site.siteId },
              query: { search, limit: INSPECTION_PAGE_ROWS, offset, count: 0 },
            },
            { signal: opts?.signal },
          )
          const { urls, pagination } = response.data
          const sameHost = urls.filter(row => hostOfSiteUrl(row.url) === targetHost)
          state ??= fromAnswerDataState(response.meta.dataState)
          exact = urls.find(row => isSameUrl(row.url, url))
          samePath ??= sameHost.find(row => rawPathOf(row.url) === targetPath)
          otherPath ??= sameHost.find(row => rawPathOf(row.url) === alternatePath)
          offset += urls.length
          hasMore = pagination.hasMore
          // An empty answer that promises more rows cannot move the offset.
          if (urls.length === 0)
            break
        }
        const incomplete = hasMore && !exact ? { incomplete: true } : {}
        const dataStates = collectStates(site, ['indexing'], now(), [state])
        const match = exact ?? samePath ?? otherPath
        if (!match) {
          return {
            found: false,
            url,
            verdict: null,
            coverageState: null,
            lastCrawlTime: null,
            lastCheckedAt: null,
            dataStates,
            ...incomplete,
            note: hasMore
              ? `The lookup stopped after ${offset} stored verdicts, and this Site has more.`
              : 'The Hosted list can leave out a URL that is not in the current Sitemaps.',
          }
        }
        return {
          found: true,
          url: match.url,
          verdict: match.verdict,
          coverageState: match.coverageState,
          lastCrawlTime: match.lastCrawlTime,
          lastCheckedAt: match.lastCheckedAt,
          googleCanonical: match.googleCanonical,
          userCanonical: match.userCanonical,
          dataStates,
          ...incomplete,
        }
      }
      catch (error) {
        throw toOpenFailure(error)
      }
    },

    async readSitemaps(site: OpenSiteEntry, opts?: { signal?: AbortSignal }): Promise<OpenSitemapsData> {
      try {
        const response = await client.getSiteSitemaps({ params: { siteId: site.siteId } }, { signal: opts?.signal })
        const data = response.data
        return {
          generation: data.generation
            ? { id: data.generation.id, observedAt: new Date(data.generation.observedAt).toISOString() }
            : null,
          sitemaps: data.sitemaps.map(sm => ({
            path: sm.path,
            urlCount: sm.urlCount,
            errors: sm.errors,
            warnings: sm.warnings,
            isPending: sm.isPending,
            lastDownloaded: sm.lastDownloaded ?? null,
            lastError: sm.lastError ?? null,
            feedStatus: sm.feed?._tag ?? 'unknown',
            ...(sm.feed?._tag === 'dropped'
              ? {
                  droppedStatus: sm.feed.status,
                  droppedSince: new Date(sm.feed.since).toISOString().slice(0, 10),
                }
              : {}),
          })),
          excludedCount: data.meta.sitemapScope.excludedCount,
          duplicateCount: data.meta.sitemapScope.duplicateCount,
          dataStates: collectStates(site, ['sitemaps'], now(), [fromAnswerDataState(response.meta.dataState)]),
        }
      }
      catch (error) {
        throw toOpenFailure(error)
      }
    },

    async readBing(site: OpenSiteEntry, query: OpenBingQuery): Promise<OpenBingData> {
      try {
        const connResp = await client.getSiteBingConnection({ params: { siteId: site.siteId } }, { signal: query.signal })
        const connection = connResp.data
        if (connection._tag !== 'connected') {
          return {
            connectionState: connection._tag,
            dataset: query.dataset,
            syncState: 'unconnected',
            window: query.window,
            rows: [],
            totalRows: 0,
            dataStates: collectStates(site, ['bing'], now(), [fromAnswerDataState(connResp.meta.dataState)]),
          }
        }

        const limit = Math.min(500, Math.max(1, query.limit ?? 15))
        if (query.dataset === 'pages' || query.dataset === 'keywords') {
          const resp = await client.getSiteBingDataTotals(
            {
              params: { siteId: site.siteId },
              query: {
                dataset: query.dataset,
                startDate: query.window.startDate,
                endDate: query.window.endDate,
                ...(query.window.comparison
                  ? {
                      compareStartDate: query.window.comparison.startDate,
                      compareEndDate: query.window.comparison.endDate,
                    }
                  : {}),
                sort: 'clicks',
                direction: 'desc',
                limit,
                offset: 0,
              },
            },
            { signal: query.signal },
          )
          const data = resp.data
          const rows: OpenBingRow[] = data.dataset === 'pages'
            ? data.rows.map(row => ({
                key: row.page,
                clicks: row.clicks,
                impressions: row.impressions,
                position: row.averageImpressionPosition ?? row.averageClickPosition,
                prevClicks: row.prevClicks,
                prevImpressions: row.prevImpressions,
              }))
            : data.rows.map(row => ({
                key: row.keyword,
                clicks: row.clicks,
                impressions: row.impressions,
                position: row.averageImpressionPosition ?? row.averageClickPosition,
                prevClicks: row.prevClicks,
                prevImpressions: row.prevImpressions,
              }))
          return {
            connectionState: 'connected',
            dataset: query.dataset,
            syncState: data.sync._tag,
            observedAt: data.sync._tag === 'missing' ? null : data.sync.observedAt,
            providerStartDate: data.sync._tag === 'missing' ? null : data.sync.providerStartDate,
            providerEndDate: data.sync._tag === 'missing' ? null : data.sync.providerEndDate,
            window: query.window,
            totals: data.totals,
            prevTotals: data.prevTotals,
            rows,
            totalRows: data.pagination.total,
            dataStates: collectStates(site, ['bing'], now(), [fromAnswerDataState(resp.meta.dataState)]),
            notes: ['Bing ranked rows are not complete Site totals.'],
          }
        }

        const readPage = (offset: number): ReturnType<typeof client.getSiteBingData> => client.getSiteBingData(
          {
            params: { siteId: site.siteId },
            query: {
              dataset: query.dataset,
              startDate: query.window.startDate,
              endDate: query.window.endDate,
              limit: 500,
              offset,
            },
          },
          { signal: query.signal },
        )
        const resp = await readPage(0)
        const data = resp.data
        const states = [fromAnswerDataState(resp.meta.dataState)]
        let rows: OpenBingRow[] = []
        let totals: { clicks: number, impressions: number } | undefined
        if (data.dataset === 'traffic') {
          let clicks = 0
          let impressions = 0
          const traffic = [...data.rows]
          let page = data
          while (page.pagination.hasMore) {
            if (!page.rows.length || traffic.length >= data.pagination.total)
              throw new OpenFailure('Bing traffic pagination is incomplete.')
            const next = await readPage(traffic.length)
            if (next.data.dataset !== 'traffic' || next.data.pagination.offset !== traffic.length)
              throw new OpenFailure('Bing returned an unexpected traffic page.')
            states.push(fromAnswerDataState(next.meta.dataState))
            page = next.data
            traffic.push(...page.rows)
          }
          if (traffic.length !== data.pagination.total)
            throw new OpenFailure('Bing traffic pagination is incomplete.')
          rows = traffic.map((row) => {
            clicks += row.clicks
            impressions += row.impressions
            return { key: row.date, clicks: row.clicks, impressions: row.impressions }
          })
          totals = { clicks, impressions }
        }
        else if (data.dataset === 'crawl') {
          rows = data.rows.slice(-limit).map(row => ({
            key: row.date,
            crawledPages: row.crawledPages,
            inIndex: row.inIndex,
            crawlErrors: row.crawlErrors,
            code4xx: row.code4xx,
            code5xx: row.code5xx,
          }))
        }
        return {
          connectionState: 'connected',
          dataset: query.dataset,
          syncState: data.sync._tag,
          observedAt: data.sync._tag === 'missing' ? null : data.sync.observedAt,
          providerStartDate: data.sync._tag === 'missing' ? null : data.sync.providerStartDate,
          providerEndDate: data.sync._tag === 'missing' ? null : data.sync.providerEndDate,
          window: query.window,
          ...(totals ? { totals } : {}),
          rows,
          totalRows: data.pagination.total,
          dataStates: collectStates(site, ['bing'], now(), states),
        }
      }
      catch (error) {
        throw toOpenFailure(error)
      }
    },

    async readTables(site: OpenSiteEntry, query: OpenTablesQuery): Promise<OpenTablesData> {
      try {
        const response = await client.getAnalyticsSqlSchema(
          {
            params: { siteId: site.siteId },
            query: { ...(query.searchType ? { searchType: query.searchType } : {}) },
          },
          { signal: query.signal },
        )
        const data = response.data
        return {
          tables: data.tables.map(entry => ({
            name: entry.name,
            source: entry.source,
            available: entry.available,
            grain: entry.grain,
            dateRange: entry.dateRange,
            rowCount: entry.rowCount,
            columns: entry.columns.map(col => ({ name: col.name, type: col.type })),
          })),
          macros: data.macros,
          notes: data.notes,
          dataStates: collectStates(site, ['searchConsole'], now(), [fromAnswerDataState(response.meta.dataState)]),
        }
      }
      catch (error) {
        throw toOpenFailure(error)
      }
    },
  }
}
