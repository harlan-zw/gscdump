import type { GscSearchType } from '@gscdump/contracts'
import type {
  OpenAdapter,
  OpenAnalyticsQuery,
  OpenAnalyticsResult,
  OpenBingData,
  OpenBingQuery,
  OpenDailyRow,
  OpenDataStateNotice,
  OpenDimensionRow,
  OpenIndexingData,
  OpenIndexingQuery,
  OpenPageInspection,
  OpenSearchMetrics,
  OpenSiteEntry,
  OpenSitemapsData,
  OpenTablesData,
  OpenTablesQuery,
  OpenWindow,
} from '@gscdump/sdk/open'
import type { Filter } from 'gscdump/query'
import type { LocalStore, TableName, Watermark } from './local-store'
import { createSitemapListStore, createSitemapStore } from '@gscdump/engine/entities'
import { hostOfSiteUrl, inclusiveDayCount, OpenFailure, rawPathOf } from '@gscdump/sdk/open'
import { and, between, contains, date as dateCol, eq, page as pageCol, query as queryCol } from 'gscdump/query'
import { GSC_SQL_MACROS } from 'gscdump/sql'
import { loadInspectionState } from './local-entities'
import { describeSqlViews } from './sql-runner'
import { openSqlViews } from './sql-views'
import { listStoreSites } from './store-sites'

export interface LocalOpenAdapterOptions {
  store: LocalStore
  now?: number
}

/** The most rows of one window that `sort=clicks-change` ranks. The Hosted API has the same limit. */
const CHANGE_ROWS_MAX = 25_000
const AGGREGATE_TABLES: readonly TableName[] = ['dates', 'pages', 'countries']

function toOpenFailure(error: unknown, code = 'local_read_error'): OpenFailure {
  if (error instanceof OpenFailure)
    return error
  return new OpenFailure(error instanceof Error ? error.message : String(error), code)
}

function formatDateValue(value: unknown): string {
  if (value instanceof Date && Number.isFinite(value.getTime()))
    return value.toISOString().slice(0, 10)
  if (typeof value === 'number' && Number.isFinite(value))
    return new Date(value > 1e10 ? value : value * 86_400_000).toISOString().slice(0, 10)
  if (typeof value === 'bigint') {
    const num = Number(value)
    return new Date(num > 1e10 ? num : num * 86_400_000).toISOString().slice(0, 10)
  }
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

function dimensionKey(row: Record<string, unknown>, dimension: 'page' | 'query' | 'country'): string {
  if (dimension === 'page')
    return String(row.page ?? row.url ?? '')
  return String(row[dimension] ?? '')
}

function toDimensionMap(
  rows: readonly Record<string, unknown>[],
  dimension: 'page' | 'query' | 'country',
): Map<string, OpenSearchMetrics> {
  const out = new Map<string, OpenSearchMetrics>()
  for (const row of rows) {
    const key = dimensionKey(row, dimension)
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
  dimension: 'page' | 'query' | 'country',
  truncation: { currentTruncated: boolean, previousTruncated: boolean },
): OpenDimensionRow[] {
  const currMap = toDimensionMap(current, dimension)
  const prevMap = previous ? toDimensionMap(previous, dimension) : undefined
  const keys = new Set<string>(currMap.keys())
  if (prevMap && !truncation.currentTruncated) {
    for (const key of prevMap.keys())
      keys.add(key)
  }
  const out: OpenDimensionRow[] = []
  for (const key of keys) {
    const curr = currMap.get(key)
    const prev = prevMap?.get(key)
    out.push({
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
  return out
}

function orderByForSort(sort: OpenAnalyticsQuery['sort']): { column: 'clicks' | 'impressions' | 'position', dir: 'asc' | 'desc' } {
  if (sort === 'impressions')
    return { column: 'impressions', dir: 'desc' }
  if (sort === 'position')
    return { column: 'position', dir: 'asc' }
  return { column: 'clicks', dir: 'desc' }
}

/** The same path with or without its last slash. The query string stays as it is. */
function otherSlash(path: string): string {
  const query = path.indexOf('?')
  const pathname = query < 0 ? path : path.slice(0, query)
  return `${pathname.endsWith('/') ? pathname.slice(0, -1) || '/' : `${pathname}/`}${path.slice(pathname.length)}`
}

function buildLocalFilter(range: { startDate: string, endDate: string }, page?: string, query?: string): Filter<any> {
  const parts: Filter<any>[] = [between(dateCol, range.startDate, range.endDate)]
  if (page)
    parts.push(page.startsWith('/') ? eq(pageCol, page) : contains(pageCol, page))
  if (query)
    parts.push(contains(queryCol, query))
  return parts.length === 1 ? parts[0]! : and(...parts)
}

function pickLocalTable(
  query: OpenAnalyticsQuery,
  watermarks: readonly Watermark[],
  siteId: string,
): { table: TableName, watermark: Watermark | undefined } {
  const siteMarks = watermarks.filter(w => w.siteId === siteId && (w.searchType ?? 'web') === query.searchType)
  const find = (table: TableName): Watermark | undefined => siteMarks.find(w => w.table === table && w.newestDateSynced)

  if (query.kind === 'timeseries') {
    if (query.page && query.query)
      return { table: 'page_queries', watermark: find('page_queries') }
    if (query.page)
      return { table: 'pages', watermark: find('pages') }
    if (query.query)
      return { table: 'queries', watermark: find('queries') }
    for (const candidate of AGGREGATE_TABLES) {
      const mark = find(candidate)
      if (mark)
        return { table: candidate, watermark: mark }
    }
    return { table: 'dates', watermark: undefined }
  }
  if (query.kind === 'pages')
    return { table: 'pages', watermark: find('pages') }
  if (query.kind === 'queries')
    return { table: 'queries', watermark: find('queries') }
  if (query.kind === 'page-queries')
    return { table: 'page_queries', watermark: find('page_queries') }
  if (query.kind === 'devices')
    return { table: 'dates', watermark: find('dates') }
  return { table: 'countries', watermark: find('countries') }
}

function localCoverageAndState(
  site: OpenSiteEntry,
  table: TableName,
  watermark: Watermark | undefined,
  window: OpenWindow,
  nowMs: number,
): { coverage: OpenAnalyticsResult['coverage'], dataStates: OpenDataStateNotice[] } {
  if (!watermark || !watermark.oldestDateSynced || !watermark.newestDateSynced) {
    return {
      coverage: { startDate: null, endDate: null, complete: false },
      dataStates: [{
        id: 'searchConsole',
        view: 'unconnected',
        message: `Local Store has no synced ${table} table for ${site.host}. Run \`gscdump sync --site ${site.host} --tables ${table}\`.`,
      }],
    }
  }

  const oldest = watermark.oldestDateSynced
  const newest = watermark.newestDateSynced
  const complete = oldest <= window.startDate && newest >= window.endDate
  const notices: string[] = []
  const ageDays = Math.floor((nowMs - Date.parse(`${newest}T00:00:00Z`)) / 86_400_000)
  if (ageDays > 10)
    notices.push('stale')
  if (!complete)
    notices.push('partial')

  const dataStates: OpenDataStateNotice[] = []
  if (notices.length > 0) {
    const reasons: string[] = []
    if (notices.includes('partial'))
      reasons.push(`Local Store ${table} covers ${oldest} to ${newest}, not the full ${window.startDate} to ${window.endDate} window.`)
    if (notices.includes('stale'))
      reasons.push(`Newest synced day in Local Store is ${newest}.`)
    dataStates.push({
      id: 'searchConsole',
      view: 'ready',
      notices,
      covers: { from: oldest, to: newest },
      message: reasons.join(' '),
    })
  }
  return {
    coverage: { startDate: oldest, endDate: newest, complete },
    dataStates,
  }
}

const PIVOTED_DEVICES = [
  { key: 'DESKTOP', suffix: 'desktop' },
  { key: 'MOBILE', suffix: 'mobile' },
  { key: 'TABLET', suffix: 'tablet' },
] as const

async function queryLocalDevices(
  store: LocalStore,
  siteId: string,
  searchType: GscSearchType,
  range: { startDate: string, endDate: string },
): Promise<OpenDimensionRow[]> {
  const views = await openSqlViews(store, {
    siteIds: [siteId],
    searchType,
    startDate: range.startDate,
    endDate: range.endDate,
    isolated: true,
  })
  try {
    const result = await views.run(`
      SELECT
        COALESCE(SUM(clicks_desktop), 0) AS clicks_desktop,
        COALESCE(SUM(impressions_desktop), 0) AS impressions_desktop,
        COALESCE(SUM(sum_position_desktop), 0) AS sum_position_desktop,
        COALESCE(SUM(clicks_mobile), 0) AS clicks_mobile,
        COALESCE(SUM(impressions_mobile), 0) AS impressions_mobile,
        COALESCE(SUM(sum_position_mobile), 0) AS sum_position_mobile,
        COALESCE(SUM(clicks_tablet), 0) AS clicks_tablet,
        COALESCE(SUM(impressions_tablet), 0) AS impressions_tablet,
        COALESCE(SUM(sum_position_tablet), 0) AS sum_position_tablet
      FROM dates
    `)
    const row = result.rows[0]
    if (!row)
      return []
    const devices: OpenDimensionRow[] = []
    for (const { key, suffix } of PIVOTED_DEVICES) {
      const clicks = toFiniteNumber(row[`clicks_${suffix}`])
      const impressions = toFiniteNumber(row[`impressions_${suffix}`])
      const sumPosition = toFiniteNumber(row[`sum_position_${suffix}`])
      if (clicks === 0 && impressions === 0)
        continue
      devices.push({
        key,
        clicks,
        impressions,
        ctr: impressions > 0 ? clicks / impressions : 0,
        position: impressions > 0 ? sumPosition / impressions + 1 : null,
      })
    }
    return devices
  }
  finally {
    views.close()
  }
}

/**
 * Create a Local Store `OpenAdapter` backed by `@gscdump/engine` (`LocalStore`).
 * Strictly read-only over synced local Parquet files and saved entities: never
 * spends Google API quota.
 */
export function createLocalOpenAdapter(options: LocalOpenAdapterOptions): OpenAdapter {
  const { store } = options
  const nowMs = (): number => options.now ?? Date.now()
  let watermarksPromise: Promise<Watermark[]> | undefined
  const getWatermarks = (): Promise<Watermark[]> => watermarksPromise ??= store.engine.getWatermarks({ userId: store.userId })

  return {
    mode: 'local',

    async listSites(): Promise<readonly OpenSiteEntry[]> {
      try {
        const [sites, watermarks] = await Promise.all([
          listStoreSites(store.dataDir, store.userId),
          getWatermarks(),
        ])
        return sites.map((site): OpenSiteEntry => {
          const marks = watermarks.filter(w => w.siteId === site.siteId && (w.searchType ?? 'web') === 'web')
          const preferred = AGGREGATE_TABLES.map(t => marks.find(w => w.table === t && w.newestDateSynced)).find(Boolean)
            ?? marks.find(w => w.newestDateSynced)
          return {
            siteId: site.siteId,
            siteUrl: site.siteUrl,
            host: hostOfSiteUrl(site.siteUrl),
            gscPropertyUrl: site.siteUrl,
            syncStatus: preferred ? 'synced' : 'unsynced',
            oldestDateSynced: preferred?.oldestDateSynced ?? null,
            newestDateSynced: preferred?.newestDateSynced ?? null,
          }
        })
      }
      catch (error) {
        throw toOpenFailure(error, 'list_sites_failed')
      }
    },

    async readAnalytics(site: OpenSiteEntry, query: OpenAnalyticsQuery): Promise<OpenAnalyticsResult> {
      try {
        const watermarks = await getWatermarks()
        const { table, watermark } = pickLocalTable(query, watermarks, site.siteId)
        const { coverage, dataStates } = localCoverageAndState(site, table, watermark, query.window, nowMs())

        if (!watermark || !watermark.oldestDateSynced || !watermark.newestDateSynced) {
          return {
            window: query.window,
            coverage,
            totals: null,
            prevTotals: null,
            daily: [],
            rows: [],
            totalRows: 0,
            dataStates,
            source: 'local',
          }
        }

        const wantComparison = query.includeComparison !== false && Boolean(query.window.comparison)
        // Require full coverage of BOTH the current window and the comparison
        // window so deltas never compare a partial window against a full window.
        const comparisonCovered = Boolean(
          wantComparison
          && query.window.comparison
          && coverage?.complete
          && watermark.oldestDateSynced <= query.window.comparison.startDate
          && watermark.newestDateSynced >= query.window.comparison.endDate,
        )
        const currentOverlaps = watermark.oldestDateSynced <= query.window.endDate && watermark.newestDateSynced >= query.window.startDate

        if (query.kind === 'devices') {
          const rows = currentOverlaps
            ? await queryLocalDevices(store, site.siteId, query.searchType, query.window)
            : []
          const totals = rows.length > 0
            ? {
                clicks: rows.reduce((s, r) => s + r.clicks, 0),
                impressions: rows.reduce((s, r) => s + r.impressions, 0),
                ctr: 0,
                position: null as number | null,
              }
            : null
          if (totals && totals.impressions > 0)
            totals.ctr = totals.clicks / totals.impressions
          return {
            window: query.window,
            coverage,
            totals,
            prevTotals: null,
            rows,
            totalRows: rows.length,
            dataStates,
            source: 'local',
          }
        }

        const tenant = { userId: store.userId, siteId: site.siteId, table, searchType: query.searchType }

        if (query.kind === 'timeseries') {
          const span = inclusiveDayCount(query.window.startDate, query.window.endDate)
          const [currentRes, prevRes] = await Promise.all([
            currentOverlaps
              ? store.engine.query(tenant, {
                  dimensions: ['date'],
                  filter: buildLocalFilter(query.window, query.page, query.query),
                  orderBy: { column: 'date', dir: 'asc' },
                  rowLimit: span + 8,
                })
              : Promise.resolve({ rows: [] as Record<string, unknown>[] }),
            comparisonCovered && query.window.comparison
              ? store.engine.query(tenant, {
                  dimensions: ['date'],
                  filter: buildLocalFilter(query.window.comparison, query.page, query.query),
                  orderBy: { column: 'date', dir: 'asc' },
                  rowLimit: span + 8,
                })
              : Promise.resolve(null),
          ])
          const currentRows = currentRes.rows as Record<string, unknown>[]
          const prevRows = prevRes ? (prevRes.rows as Record<string, unknown>[]) : null
          const daily = toDailyRows(currentRows)
          return {
            window: query.window,
            coverage,
            totals: daily.length > 0 ? aggregateMetrics(currentRows) : null,
            prevTotals: prevRows && prevRows.length > 0 ? aggregateMetrics(prevRows) : null,
            daily,
            dataStates,
            source: 'local',
          }
        }

        const dimension: 'page' | 'query' | 'country'
          = query.kind === 'pages'
            ? 'page'
            : query.kind === 'countries'
              ? 'country'
              : 'query'
        const orderBy = orderByForSort(query.sort)
        // A page that lost its clicks is not in the top rows of the current window, so clicks-change needs all rows.
        const rowLimit = query.sort === 'clicks-change'
          ? CHANGE_ROWS_MAX
          : Math.min(500, Math.max(query.limit ?? 25, comparisonCovered ? 200 : 50))
        const [currentRes, prevRes] = await Promise.all([
          currentOverlaps
            ? store.engine.query(tenant, {
                dimensions: [dimension],
                filter: buildLocalFilter(query.window, query.page, query.query),
                orderBy,
                rowLimit,
              })
            : Promise.resolve({ rows: [] as Record<string, unknown>[] }),
          comparisonCovered && query.window.comparison
            ? store.engine.query(tenant, {
                dimensions: [dimension],
                filter: buildLocalFilter(query.window.comparison, query.page, query.query),
                orderBy,
                rowLimit,
              })
            : Promise.resolve(null),
        ])
        const currentRows = currentRes.rows as Record<string, unknown>[]
        const prevRows = prevRes ? (prevRes.rows as Record<string, unknown>[]) : undefined
        const currentTruncated = currentRows.length >= rowLimit
        const previousTruncated = Boolean(prevRows && prevRows.length >= rowLimit)
        const rows = mergeDimensionRows(currentRows, prevRows, dimension, {
          currentTruncated,
          previousTruncated,
        })
        return {
          window: query.window,
          coverage,
          totals: currentRows.length > 0 ? aggregateMetrics(currentRows) : null,
          prevTotals: prevRows && prevRows.length > 0 ? aggregateMetrics(prevRows) : null,
          rows,
          totalRows: rows.length,
          rowsTruncated: currentTruncated || previousTruncated,
          dataStates,
          source: 'local',
        }
      }
      catch (error) {
        throw toOpenFailure(error, 'analytics_read_failed')
      }
    },

    async readIndexing(site: OpenSiteEntry, query: OpenIndexingQuery): Promise<OpenIndexingData> {
      try {
        const tenant = { userId: store.userId, siteId: site.siteId }
        const { latest } = await loadInspectionState(store.dataSource, tenant, new Date(nowMs()))
        const records = [...latest.values()]
        if (records.length === 0) {
          return {
            totalUrls: 0,
            indexed: 0,
            notIndexed: 0,
            pending: 0,
            oldestCheck: null,
            newestCheck: null,
            urls: [],
            urlsTotal: 0,
            hasMore: false,
            notes: [`Run \`gscdump inspect --site ${site.host} <url>\` or \`gscdump sync --site ${site.host}\` to save URL Inspection verdicts locally.`],
          }
        }

        let indexed = 0
        let notIndexed = 0
        let pending = 0
        let oldestCheck: string | null = null
        let newestCheck: string | null = null
        for (const rec of records) {
          if (rec.indexStatus === 'PASS')
            indexed++
          else if (!rec.indexStatus || rec.indexStatus === 'VERDICT_UNSPECIFIED')
            pending++
          else
            notIndexed++
          if (!oldestCheck || rec.inspectedAt < oldestCheck)
            oldestCheck = rec.inspectedAt
          if (!newestCheck || rec.inspectedAt > newestCheck)
            newestCheck = rec.inspectedAt
        }

        const status = query.status ?? 'not_indexed'
        const filtered = records
          .filter((rec) => {
            if (status === 'indexed' && rec.indexStatus !== 'PASS')
              return false
            if (status === 'pending' && rec.indexStatus && rec.indexStatus !== 'VERDICT_UNSPECIFIED')
              return false
            if (status === 'not_indexed' && (rec.indexStatus === 'PASS' || !rec.indexStatus || rec.indexStatus === 'VERDICT_UNSPECIFIED'))
              return false
            if (query.search && !rec.url.includes(query.search))
              return false
            return true
          })
          .sort((a, b) => a.url.localeCompare(b.url))

        const limit = Math.min(500, Math.max(1, query.limit ?? 25))
        const slice = filtered.slice(0, limit)
        return {
          totalUrls: records.length,
          indexed,
          notIndexed,
          pending,
          oldestCheck,
          newestCheck,
          urls: slice.map(rec => ({
            url: rec.url,
            verdict: rec.indexStatus ?? null,
            coverageState: rec.coverageState ?? null,
            lastCrawlTime: rec.lastCrawlTime ?? null,
            lastCheckedAt: rec.inspectedAt,
            googleCanonical: rec.googleCanonical ?? null,
            userCanonical: rec.userCanonical ?? null,
          })),
          urlsTotal: filtered.length,
          hasMore: filtered.length > slice.length,
        }
      }
      catch (error) {
        throw toOpenFailure(error, 'indexing_read_failed')
      }
    },

    async readPageInspection(site: OpenSiteEntry, url: string): Promise<OpenPageInspection> {
      try {
        const tenant = { userId: store.userId, siteId: site.siteId }
        const { latest } = await loadInspectionState(store.dataSource, tenant, new Date(nowMs()))
        const targetHost = hostOfSiteUrl(url)
        const targetHref = URL.parse(url)?.href ?? url
        const targetPath = rawPathOf(url)
        const alternatePath = otherSlash(targetPath)
        const sameHost = (candidateUrl: string): boolean => hostOfSiteUrl(candidateUrl) === targetHost
        const records = [...latest.values()]
        const match = latest.get(url)
          ?? records.find(rec => (URL.parse(rec.url)?.href ?? rec.url) === targetHref)
          ?? records.find(rec => sameHost(rec.url) && rawPathOf(rec.url) === targetPath)
          ?? records.find(rec => sameHost(rec.url) && rawPathOf(rec.url) === alternatePath)
        if (!match) {
          return {
            found: false,
            url,
            verdict: null,
            coverageState: null,
            lastCrawlTime: null,
            lastCheckedAt: null,
            note: `No saved local inspection for this URL. Run \`gscdump inspect --site ${site.host} ${url}\` to inspect it.`,
          }
        }
        return {
          found: true,
          url: match.url,
          verdict: match.indexStatus ?? null,
          coverageState: match.coverageState ?? null,
          lastCrawlTime: match.lastCrawlTime ?? null,
          lastCheckedAt: match.inspectedAt,
          googleCanonical: match.googleCanonical ?? null,
          userCanonical: match.userCanonical ?? null,
        }
      }
      catch (error) {
        throw toOpenFailure(error, 'page_inspection_read_failed')
      }
    },

    async readSitemaps(site: OpenSiteEntry): Promise<OpenSitemapsData> {
      try {
        const tenant = { userId: store.userId, siteId: site.siteId }
        const [listDoc, generation] = await Promise.all([
          createSitemapListStore({ dataSource: store.dataSource }).load(tenant),
          createSitemapStore({ dataSource: store.dataSource, withMutation: (_ctx, fn) => fn(), now: nowMs }).getSitemapGeneration(tenant),
        ])
        const sitemaps = (listDoc?.sitemaps ?? []).map((entry) => {
          const submitted = entry.contents.reduce((sum, item) => sum + item.submitted, 0)
          return {
            path: entry.path,
            urlCount: submitted > 0 ? submitted : null,
            errors: entry.errors,
            warnings: entry.warnings,
            isPending: entry.isPending,
            lastDownloaded: entry.lastDownloaded,
            feedStatus: 'counted' as const,
          }
        })
        return {
          generation: generation._tag === 'available'
            ? { id: generation.manifest.generationId, observedAt: new Date(generation.manifest.observedAt).toISOString() }
            : null,
          sitemaps,
          ...(sitemaps.length === 0 ? { notes: [`No saved sitemaps in local Store. Run \`gscdump sync --site ${site.host}\` to save them.`] } : {}),
        }
      }
      catch (error) {
        throw toOpenFailure(error, 'sitemaps_read_failed')
      }
    },

    async readBing(_site: OpenSiteEntry, query: OpenBingQuery): Promise<OpenBingData> {
      return {
        connectionState: 'local_unsupported',
        dataset: query.dataset,
        syncState: 'unconnected',
        window: query.window,
        rows: [],
        totalRows: 0,
        notes: ['Bing datasets are read from the Hosted record (`--mode hosted`). In Local mode, use `gscdump bing dump --mode local`.'],
      }
    },

    async readTables(site: OpenSiteEntry, query: OpenTablesQuery): Promise<OpenTablesData> {
      try {
        const views = await openSqlViews(store, {
          siteIds: [site.siteId],
          ...(query.searchType ? { searchType: query.searchType as GscSearchType } : {}),
          isolated: true,
        })
        try {
          const schema = await describeSqlViews(views)
          return {
            tables: views.views.map((view, idx) => {
              const described = schema.rows[idx] as { rows?: number, start?: string | null, end?: string | null } | undefined
              const rowCount = Number(described?.rows ?? 0)
              return {
                name: view.table,
                source: 'gsc',
                available: view.sources.length > 0,
                dateRange: described?.start && described?.end ? { start: String(described.start), end: String(described.end) } : null,
                rowCount: view.sources.length > 0 ? rowCount : null,
                columns: view.columns,
              }
            }),
            macros: GSC_SQL_MACROS.map(({ name, signature, description }) => ({ name, signature, description })),
            notes: ['Rows are per day; use SUM and GROUP BY, and gsc_position(sum_position, impressions) for weighted average position.'],
          }
        }
        finally {
          views.close()
        }
      }
      catch (error) {
        throw toOpenFailure(error, 'tables_failed')
      }
    },
  }
}
