import type { GscSearchType, LegacyHistoryNotice, OpenList } from '@gscdump/contracts'
import type {
  OpenAdapter,
  OpenAnalyticsResult,
  OpenBingDataset,
  OpenDataStateNotice,
  OpenDimensionRow,
  OpenFleetSiteRow,
  OpenIndexingCapture,
  OpenSearchMetrics,
  OpenSiteEntry,
  OpenSortKey,
  OpenWindow,
} from './types'
import { GSC_SEARCH_TYPES, OPEN_MAX_DAYS, OPEN_TARGET_MAX_CHARS, parseOpenTarget } from '@gscdump/contracts'
import { change, count, ctrText, day, formatDataStates, lines, pathOf, percent, quoted, table, visibleLine } from './text'
import { domainPropertyHost, HOSTED_LIST_NOTE, hostOfSiteUrl, inclusiveDayCount, noticesFromSiteDataStates, OpenFailure, resolveOpenWindow } from './types'

export interface ViewContext {
  adapter: OpenAdapter
  site: OpenSiteEntry
  targetHost?: string | null
  filters: Readonly<Record<string, string>>
  items: readonly string[]
  defaultDays?: number
  defaultStartDate?: string
  defaultEndDate?: string
  defaultSearchType: GscSearchType
  surface: 'cli' | 'mcp'
  now: number
  signal?: AbortSignal
  dataStates: OpenDataStateNotice[]
}

const PARALLEL = 6
const DEFAULT_ROWS = 15
const MAX_ROWS = 100
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const POSITIVE_INT_RE = /^\d+$/
const HTTP_SCHEME_RE = /^https?:\/\//i
const ZERO_METRICS: OpenSearchMetrics = { clicks: 0, impressions: 0, ctr: 0, position: null }

export async function mapParallel<TItem, TResult>(
  items: readonly TItem[],
  run: (item: TItem) => Promise<TResult>,
): Promise<TResult[]> {
  const results = Array.from<TResult>({ length: items.length })
  let next = 0
  const workers = Math.min(PARALLEL, items.length)
  await Promise.all(Array.from({ length: workers }, async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await run(items[index]!)
    }
  }))
  return results
}

function normalizePageFilter(raw: string, site: OpenSiteEntry): string {
  const trimmed = raw.trim()
  if (!HTTP_SCHEME_RE.test(trimmed))
    return trimmed
  const parsed = parseOpenTarget(trimmed)
  if (parsed._tag === 'Err' || parsed.value._tag !== 'Page' || parsed.value.host !== site.host)
    throw new OpenFailure(`Use a Page URL on ${site.host} for this Site.`, 'invalid_filter')
  return parsed.value.path
}

function domainScope(ctx: ViewContext): string | null {
  return domainPropertyHost(ctx.site, ctx.adapter.mode)
    ? 'Search and query totals include all hosts in the Domain property.'
    : null
}

function displayPageFilter(raw: string): string {
  const trimmed = raw.trim()
  if (HTTP_SCHEME_RE.test(trimmed) || trimmed.startsWith('/'))
    return pathOf(trimmed)
  return quoted(trimmed)
}

function analyticsUnavailableReason(data: OpenAnalyticsResult): string | null {
  const blocked = data.dataStates?.find(state =>
    state.view === 'unconnected'
    || state.view === 'sync_failed'
    || state.view === 'paused'
    || state.view === 'pending',
  )
  if (blocked)
    return blocked.message ? visibleLine(blocked.message) : `${blocked.id} is ${blocked.view}`
  if (data.coverage && !data.coverage.complete)
    return `coverage is incomplete (${data.coverage.startDate ?? 'none'}..${data.coverage.endDate ?? 'none'})`
  return null
}

type Settled<T> = { _tag: 'Read', data: T } | { _tag: 'Unknown', reason: string }

async function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (data): Settled<T> => ({ _tag: 'Read', data }),
    (error: unknown): Settled<T> => {
      if (error instanceof OpenFailure)
        return { _tag: 'Unknown', reason: error.message }
      throw error
    },
  )
}

function part<T>(settled: Settled<T>, label: string, render: (data: T) => string | null): string | null {
  return settled._tag === 'Unknown' ? `${label}: unknown. ${visibleLine(settled.reason)}` : render(settled.data)
}

function recordStates(ctx: ViewContext, states: readonly OpenDataStateNotice[] | undefined): void {
  if (!states?.length)
    return
  ctx.dataStates.push(...states)
}

function assertAllowedFilters(filters: Readonly<Record<string, string>>, allowed: readonly string[], list: string): void {
  const unknown = Object.keys(filters).filter(key => !allowed.includes(key))
  if (unknown.length > 0)
    throw new OpenFailure(`List ${list} does not accept filter ${unknown.join(', ')}. Valid filters: ${allowed.join(', ')}.`, 'invalid_filter')
}

function parsePositiveInt(raw: string | undefined, name: string, min: number, max: number): number | undefined {
  if (raw === undefined)
    return undefined
  if (!POSITIVE_INT_RE.test(raw))
    throw new OpenFailure(`Filter ${name} must be an integer between ${min} and ${max}.`, 'invalid_filter')
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new OpenFailure(`Filter ${name} must be an integer between ${min} and ${max}.`, 'invalid_filter')
  return value
}

function parseIsoDateFilter(raw: string | undefined, name: string): string | undefined {
  if (raw === undefined)
    return undefined
  if (!ISO_DATE_RE.test(raw))
    throw new OpenFailure(`Filter ${name} must be YYYY-MM-DD.`, 'invalid_filter')
  const [y, m, d] = raw.split('-').map(Number)
  const utc = new Date(Date.UTC(y!, m! - 1, d!))
  if (utc.getUTCFullYear() !== y || utc.getUTCMonth() !== m! - 1 || utc.getUTCDate() !== d)
    throw new OpenFailure(`Filter ${name} is not a valid calendar date.`, 'invalid_filter')
  return raw
}

const VALID_SEARCH_TYPES = Object.values(GSC_SEARCH_TYPES) as readonly GscSearchType[]

function parseSearchTypeFilter(raw: string | undefined, fallback: GscSearchType): GscSearchType {
  if (!raw)
    return fallback
  if ((VALID_SEARCH_TYPES as readonly string[]).includes(raw))
    return raw as GscSearchType
  throw new OpenFailure(`Unknown searchType ${JSON.stringify(raw)}. Valid: ${VALID_SEARCH_TYPES.join(', ')}.`, 'invalid_filter')
}

function resolveCtxWindow(ctx: ViewContext): OpenWindow {
  const targetDays = parsePositiveInt(ctx.filters.days, 'days', 1, OPEN_MAX_DAYS)
  const targetStart = parseIsoDateFilter(ctx.filters.startDate ?? ctx.filters.start, 'startDate')
  const targetEnd = parseIsoDateFilter(ctx.filters.endDate ?? ctx.filters.end, 'endDate')
  if (Boolean(targetStart) !== Boolean(targetEnd))
    throw new OpenFailure('Provide both startDate and endDate together.', 'invalid_filter')
  if (targetDays !== undefined && targetStart)
    throw new OpenFailure('Use either days or startDate/endDate on one target, not both.', 'invalid_filter')

  // When a target sets its own `days=` filter, ignore call-level default dates.
  const startDate = targetDays !== undefined ? undefined : (targetStart ?? ctx.defaultStartDate)
  const endDate = targetDays !== undefined ? undefined : (targetEnd ?? ctx.defaultEndDate)
  const days = targetDays ?? ctx.defaultDays
  if (Boolean(startDate) !== Boolean(endDate))
    throw new OpenFailure('Provide both startDate and endDate together.', 'invalid_filter')
  if (startDate && endDate && startDate > endDate)
    throw new OpenFailure('endDate must be on or after startDate.', 'invalid_filter')
  if (startDate && endDate && inclusiveDayCount(startDate, endDate) > OPEN_MAX_DAYS)
    throw new OpenFailure(`Date range cannot exceed ${OPEN_MAX_DAYS} days.`, 'invalid_filter')
  return resolveOpenWindow({
    days,
    startDate,
    endDate,
    anchorDate: ctx.site.newestDateSynced,
    now: ctx.now,
  })
}

function windowLabel(window: OpenWindow): string {
  return window.comparison
    ? `${window.startDate} to ${window.endDate} (vs ${window.comparison.startDate} to ${window.comparison.endDate})`
    : `${window.startDate} to ${window.endDate}`
}

function hasAnyImpressions(after: OpenSearchMetrics | null, before: OpenSearchMetrics | null): boolean {
  return Boolean((after && after.impressions > 0) || (before && before.impressions > 0))
}

function metricsSummaryLine(totals: OpenSearchMetrics, prevTotals: OpenSearchMetrics | null): string {
  if (!prevTotals)
    return `clicks ${count(totals.clicks)}, impressions ${count(totals.impressions)}, CTR ${ctrText(totals.ctr)}, position ${count(totals.position)}`
  return `clicks ${change(prevTotals.clicks, totals.clicks)} (${percent(prevTotals.clicks, totals.clicks)}), impressions ${change(prevTotals.impressions, totals.impressions)} (${percent(prevTotals.impressions, totals.impressions)}), CTR ${ctrText(prevTotals.ctr)}→${ctrText(totals.ctr)}, position ${change(prevTotals.position, totals.position)}`
}

function coverageLine(coverage: { startDate: string | null, endDate: string | null, complete: boolean } | undefined): string | null {
  if (!coverage)
    return null
  const range = coverage.startDate && coverage.endDate ? `${coverage.startDate} to ${coverage.endDate}` : 'unknown range'
  return `coverage: ${range} (${coverage.complete ? 'complete' : 'partial'})`
}

function mergeLegacyHistories(...notices: ReadonlyArray<LegacyHistoryNotice | undefined>): LegacyHistoryNotice | undefined {
  const dates = [...new Set(notices.flatMap(notice => notice?.dates ?? []))].sort()
  if (dates.length === 0)
    return undefined
  return {
    _tag: 'LegacyHistory',
    historicalHostScope: 'unverified',
    dates,
  }
}

function legacyHistoryLine(notice: LegacyHistoryNotice | undefined, prefix?: string): string | null {
  if (!notice?.dates.length)
    return null
  const sorted = [...new Set(notice.dates)].sort()
  const range = sorted.length === 1 ? sorted[0]! : `${sorted[0]!}..${sorted.at(-1)!}`
  const label = prefix ? `warning (${prefix})` : 'warning'
  return `${label}: host scope is unverified for ${sorted.length} legacy ${sorted.length === 1 ? 'date' : 'dates'} (${range}); rows may include other hosts.`
}

function dedupeWarnings(...lists: ReadonlyArray<readonly string[] | undefined>): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const list of lists) {
    for (const item of list ?? []) {
      const clean = visibleLine(item)
      if (clean && !seen.has(clean)) {
        seen.add(clean)
        out.push(clean)
      }
    }
  }
  return out
}

function canonicalHref(value: string): string {
  return URL.parse(value)?.href ?? value
}

function dimensionCells(row: OpenDimensionRow, includeComparison: boolean): string[] {
  if (includeComparison && row.prevClicks !== undefined) {
    return [
      change(row.prevClicks, row.clicks),
      change(row.prevImpressions, row.impressions),
      ctrText(row.ctr),
      change(row.prevPosition, row.position),
    ]
  }
  return [
    count(row.clicks),
    count(row.impressions),
    ctrText(row.ctr),
    count(row.position),
  ]
}

function sortDimensionRows(rows: readonly OpenDimensionRow[], sort: OpenSortKey): OpenDimensionRow[] {
  const copy = [...rows]
  switch (sort) {
    case 'impressions':
      return copy.sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks || a.key.localeCompare(b.key))
    case 'clicks-change':
      return copy.sort((a, b) => {
        const aDelta = typeof a.prevClicks === 'number' ? a.clicks - a.prevClicks : Number.POSITIVE_INFINITY
        const bDelta = typeof b.prevClicks === 'number' ? b.clicks - b.prevClicks : Number.POSITIVE_INFINITY
        return aDelta - bDelta || b.impressions - a.impressions || a.key.localeCompare(b.key)
      })
    case 'position':
      return copy.sort((a, b) => (a.position ?? Number.POSITIVE_INFINITY) - (b.position ?? Number.POSITIVE_INFINITY) || b.impressions - a.impressions || a.key.localeCompare(b.key))
    default:
      return copy.sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions || a.key.localeCompare(b.key))
  }
}

function unusedChangeSort(rows: readonly OpenDimensionRow[], sort: OpenSortKey): string | null {
  return sort === 'clicks-change' && rows.length > 0 && rows.every(row => row.prevClicks === undefined)
    ? 'sort=clicks-change was not used, because no comparison window was read. Rows are in order of impressions.'
    : null
}

function parseSortFilter(raw: string | undefined, fallback: OpenSortKey = 'clicks'): OpenSortKey {
  if (!raw)
    return fallback
  if (raw === 'clicks' || raw === 'impressions' || raw === 'clicks-change' || raw === 'position')
    return raw
  throw new OpenFailure(`Unknown sort ${JSON.stringify(raw)}. Valid: clicks, impressions, clicks-change, position.`, 'invalid_filter')
}

function emptySearchNotice(ctx: ViewContext, coverage: { complete: boolean } | undefined): string {
  const hasStateNote = ctx.dataStates.some(state => state.id === 'searchConsole' && (state.view !== 'ready' || Boolean(state.notices?.length)))
  if (hasStateNote)
    return 'No impressions are stored for this window.'
  if (coverage && !coverage.complete)
    return 'No impressions are stored for this window, and date coverage is partial. Unknown, not zero.'
  return 'No impressions are stored for this window. Check date coverage and Site data state before reading this as zero.'
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export async function renderSites(
  adapter: OpenAdapter,
  sites: readonly OpenSiteEntry[],
  options: { days?: number, startDate?: string, endDate?: string, searchType: GscSearchType, now: number, signal?: AbortSignal },
): Promise<{ text: string, window: OpenWindow, dataStates: OpenDataStateNotice[] }> {
  const window = resolveOpenWindow({
    days: options.days,
    startDate: options.startDate,
    endDate: options.endDate,
    now: options.now,
  })
  const siteLimit = 25
  let totalSites = sites.length
  const fleetRows: OpenFleetSiteRow[] = []
  let resolvedWindow = window
  const warnings: string[] = []

  if (adapter.readFleet) {
    const fleet = await adapter.readFleet({ window, searchType: options.searchType, signal: options.signal })
    totalSites = fleet.totalSites
    resolvedWindow = fleet.window
    fleetRows.push(...fleet.sites)
    if (fleet.warnings?.length)
      warnings.push(...fleet.warnings)
  }
  else {
    const settled = await mapParallel(sites, async (site): Promise<OpenFleetSiteRow> => {
      try {
        const res = await adapter.readAnalytics(site, {
          kind: 'timeseries',
          window,
          searchType: options.searchType,
          includeComparison: true,
          signal: options.signal,
        })
        if (!hasAnyImpressions(res.totals, res.prevTotals)) {
          return {
            siteId: site.siteId,
            siteUrl: site.siteUrl,
            host: site.host,
            status: res.coverage?.complete ? 'empty' : 'not_synced',
            coverage: res.coverage ? { ...res.coverage, ...(res.legacyHistory ? { legacyHistory: res.legacyHistory } : {}) } : undefined,
            oldestDateSynced: site.oldestDateSynced,
            newestDateSynced: site.newestDateSynced,
            dataStates: res.dataStates,
            reason: res.coverage?.complete ? 'no rows in window' : 'not covered in Store',
          }
        }
        return {
          siteId: site.siteId,
          siteUrl: site.siteUrl,
          host: site.host,
          status: 'ok',
          totals: res.totals ?? ZERO_METRICS,
          ...(res.prevTotals ? { prevTotals: res.prevTotals } : {}),
          coverage: res.coverage ? { ...res.coverage, ...(res.legacyHistory ? { legacyHistory: res.legacyHistory } : {}) } : undefined,
          oldestDateSynced: site.oldestDateSynced,
          newestDateSynced: site.newestDateSynced,
          dataStates: res.dataStates,
        }
      }
      catch (error) {
        return {
          siteId: site.siteId,
          siteUrl: site.siteUrl,
          host: site.host,
          status: 'unavailable',
          oldestDateSynced: site.oldestDateSynced,
          newestDateSynced: site.newestDateSynced,
          reason: error instanceof Error ? error.message : String(error),
        }
      }
    })
    settled.sort((a, b) => {
      const aDelta = a.status === 'ok' && a.totals && a.prevTotals ? a.totals.clicks - a.prevTotals.clicks : Number.POSITIVE_INFINITY
      const bDelta = b.status === 'ok' && b.totals && b.prevTotals ? b.totals.clicks - b.prevTotals.clicks : Number.POSITIVE_INFINITY
      return aDelta - bDelta || a.host.localeCompare(b.host)
    })
    fleetRows.push(...settled)
  }

  const siteById = new Map(sites.map(site => [site.siteId, site]))
  const collectedStates: OpenDataStateNotice[] = []
  const shown = fleetRows.slice(0, siteLimit)
  const omittedRows = fleetRows.slice(siteLimit)
  if (omittedRows.length > 0) {
    const named = omittedRows.slice(0, 10).map(row => row.host).join(', ')
    const extra = omittedRows.length > 10 ? ` (+${omittedRows.length - 10} more)` : ''
    warnings.push(`Showing top ${siteLimit} of ${totalSites} Sites ranked by click change. Remaining Sites: ${named}${extra}.`)
  }
  const tableRows = shown.map((row) => {
    const siteEntry = siteById.get(row.siteId)
    const rowStates: OpenDataStateNotice[] = [...(row.dataStates ?? [])]
    const coveredIds = new Set(rowStates.map(entry => entry.id))
    for (const notice of noticesFromSiteDataStates(siteEntry?.dataStates, ['searchConsole'], options.now)) {
      if (!coveredIds.has(notice.id))
        rowStates.push(notice)
    }

    const stateTags: string[] = []
    const addTag = (tag: string): void => {
      const clean = visibleLine(tag)
      if (clean && !stateTags.includes(clean))
        stateTags.push(clean)
    }

    if (siteEntry?.hold) {
      addTag(`hold:${siteEntry.hold}`)
      collectedStates.push({
        id: `${row.host}:hold`,
        view: visibleLine(siteEntry.hold),
        message: siteEntry.holdMessage ? visibleLine(siteEntry.holdMessage) : `Site is on ${visibleLine(siteEntry.hold)} hold.`,
      })
    }

    for (const state of rowStates) {
      const notices = state.notices?.filter(Boolean) ?? []
      if (state.view !== 'ready')
        addTag(state.view)
      for (const notice of notices)
        addTag(notice)
      if (state.view !== 'ready' || notices.length > 0 || Boolean(state.message))
        collectedStates.push({ ...state, id: `${row.host}:${state.id}` })
    }
    if (row.coverage?.complete === false)
      addTag('partial')
    if (row.coverage?.legacyHistory?.dates.length) {
      addTag('legacy-host-scope')
      const line = legacyHistoryLine(row.coverage.legacyHistory, row.host)
      if (line)
        warnings.push(line)
    }

    const clicksCell = row.status === 'ok' && row.totals
      ? row.prevTotals
        ? `${change(row.prevTotals.clicks, row.totals.clicks)} (${percent(row.prevTotals.clicks, row.totals.clicks)})`
        : count(row.totals.clicks)
      : 'unknown'
    const imprCell = row.status === 'ok' && row.totals ? count(row.totals.impressions) : 'unknown'
    const ctrCell = row.status === 'ok' && row.totals ? ctrText(row.totals.ctr) : '-'
    const posCell = row.status === 'ok' && row.totals ? count(row.totals.position) : '-'
    const covCell = row.oldestDateSynced && row.newestDateSynced
      ? `${row.oldestDateSynced}..${row.newestDateSynced}`
      : row.coverage?.startDate && row.coverage?.endDate
        ? `${row.coverage.startDate}..${row.coverage.endDate}`
        : 'none'
    const stateCell = row.status === 'ok'
      ? (stateTags.length > 0 ? stateTags.join(',') : 'ok')
      : `${[row.status, ...stateTags.filter(tag => tag !== row.status)].join(',')}${row.reason ? ` (${quoted(row.reason, 60)})` : ''}`
    return [row.host, clicksCell, imprCell, ctrCell, posCell, covCell, stateCell]
  })

  const text = lines(
    `sites  ${shown.length} of ${totalSites} (${adapter.mode}), ${windowLabel(resolvedWindow)}`,
    shown.length > 0
      ? table(['site', 'clicks', 'impressions', 'ctr', 'pos', 'coverage', 'state'], tableRows)
      : 'No Sites are available.',
    ...formatDataStates(collectedStates),
    ...warnings.map(visibleLine),
    shown.length > 0 && 'unknown means no impressions are stored or the read was unavailable, never zero.',
    'next: <site> | <site>:clicks | <site>:pages | <site>:queries | <site>:indexing | <site>:sitemaps',
  )
  return { text, window: resolvedWindow, dataStates: collectedStates }
}

export async function renderSite(ctx: ViewContext): Promise<{ text: string, window: OpenWindow }> {
  const window = resolveCtxWindow(ctx)
  const searchType = parseSearchTypeFilter(ctx.filters.searchType, ctx.defaultSearchType)

  const [trend, indexing, sitemaps] = await Promise.all([
    settle(ctx.adapter.readAnalytics(ctx.site, { kind: 'timeseries', window, searchType, includeComparison: true, signal: ctx.signal })),
    settle(ctx.adapter.readIndexing(ctx.site, { limit: 1, days: 28, signal: ctx.signal })),
    settle(ctx.adapter.readSitemaps(ctx.site, { signal: ctx.signal })),
  ])

  if (trend._tag === 'Read')
    recordStates(ctx, trend.data.dataStates)
  if (indexing._tag === 'Read')
    recordStates(ctx, indexing.data.dataStates)
  if (sitemaps._tag === 'Read')
    recordStates(ctx, sitemaps.data.dataStates)

  const cov = trend._tag === 'Read' ? trend.data.coverage : undefined
  const host = ctx.site.host
  const text = lines(
    `${host}  ${ctx.site.siteUrl} (${ctx.adapter.mode})  ${windowLabel(window)}`,
    ctx.site.hold ? `hold: ${visibleLine(ctx.site.hold)}${ctx.site.holdMessage ? ` (${visibleLine(ctx.site.holdMessage)})` : ''}` : null,
    ...formatDataStates(ctx.dataStates),
    coverageLine(cov) ?? (ctx.site.oldestDateSynced && ctx.site.newestDateSynced ? `coverage: ${ctx.site.oldestDateSynced} to ${ctx.site.newestDateSynced}` : 'coverage: unknown'),
    part(trend, 'search', (data) => {
      if (!hasAnyImpressions(data.totals, data.prevTotals))
        return `search: ${emptySearchNotice(ctx, data.coverage)}`
      return `search (${searchType}): ${metricsSummaryLine(data.totals ?? ZERO_METRICS, data.prevTotals)}`
    }),
    trend._tag === 'Read' ? legacyHistoryLine(trend.data.legacyHistory) : null,
    ...(trend._tag === 'Read' ? dedupeWarnings(trend.data.warnings) : []),
    part(indexing, 'indexing', (data) => {
      if (data.totalUrls === 0)
        return 'indexing: no stored URL Inspection verdicts (unknown, not zero or indexed)'
      return `indexing: ${count(data.indexed)} indexed, ${count(data.notIndexed)} not indexed, ${count(data.pending)} pending of ${count(data.totalUrls)} checked URLs (oldest check ${day(data.oldestCheck)}, newest ${day(data.newestCheck)})`
    }),
    part(sitemaps, 'sitemaps', (data) => {
      const totalUrls = data.sitemaps.reduce((sum, sm) => sum + (sm.urlCount ?? 0), 0)
      const errors = data.sitemaps.reduce((sum, sm) => sum + sm.errors, 0)
      const dropped = data.sitemaps.filter(sm => sm.feedStatus === 'dropped').length
      return `sitemaps: ${count(data.sitemaps.length)} feeds, ${count(totalUrls)} URLs${errors > 0 ? `, ${count(errors)} errors` : ''}${dropped > 0 ? `, ${count(dropped)} dropped` : ''}${data.generation ? `, generation ${day(data.generation.observedAt)}` : ''}`
    }),
    `next: ${host}:clicks | ${host}:pages | ${host}:queries | ${host}:indexing | ${host}:sitemaps | ${host}:bing | ${host}:tables`,
  )
  return { text, window }
}

async function renderClicks(ctx: ViewContext): Promise<{ text: string, window: OpenWindow }> {
  assertAllowedFilters(ctx.filters, ['days', 'startDate', 'endDate', 'start', 'end', 'searchType', 'limit'], 'clicks')
  const window = resolveCtxWindow(ctx)
  const searchType = parseSearchTypeFilter(ctx.filters.searchType, ctx.defaultSearchType)
  const limit = parsePositiveInt(ctx.filters.limit, 'limit', 1, 25) ?? 8

  const [trend, pages, queries, devices, countries] = await Promise.all([
    ctx.adapter.readAnalytics(ctx.site, { kind: 'timeseries', window, searchType, includeComparison: true, signal: ctx.signal }),
    settle(ctx.adapter.readAnalytics(ctx.site, { kind: 'pages', window, searchType, limit: 100, includeComparison: true, signal: ctx.signal })),
    settle(ctx.adapter.readAnalytics(ctx.site, { kind: 'queries', window, searchType, limit: 100, includeComparison: true, signal: ctx.signal })),
    settle(ctx.adapter.readAnalytics(ctx.site, { kind: 'devices', window, searchType, limit: 5, includeComparison: false, signal: ctx.signal })),
    settle(ctx.adapter.readAnalytics(ctx.site, { kind: 'countries', window, searchType, limit: 5, includeComparison: true, signal: ctx.signal })),
  ])
  recordStates(ctx, trend.dataStates)
  if (pages._tag === 'Read')
    recordStates(ctx, pages.data.dataStates)
  if (queries._tag === 'Read')
    recordStates(ctx, queries.data.dataStates)
  if (devices._tag === 'Read')
    recordStates(ctx, devices.data.dataStates)
  if (countries._tag === 'Read')
    recordStates(ctx, countries.data.dataStates)
  const host = ctx.site.host
  const clicksLegacy = mergeLegacyHistories(
    trend.legacyHistory,
    pages._tag === 'Read' ? pages.data.legacyHistory : undefined,
    queries._tag === 'Read' ? queries.data.legacyHistory : undefined,
    devices._tag === 'Read' ? devices.data.legacyHistory : undefined,
    countries._tag === 'Read' ? countries.data.legacyHistory : undefined,
  )
  const clicksWarnings = dedupeWarnings(
    trend.warnings,
    pages._tag === 'Read' ? pages.data.warnings : undefined,
    queries._tag === 'Read' ? queries.data.warnings : undefined,
    devices._tag === 'Read' ? devices.data.warnings : undefined,
    countries._tag === 'Read' ? countries.data.warnings : undefined,
  )

  if (!hasAnyImpressions(trend.totals, trend.prevTotals)) {
    return {
      window,
      text: lines(
        `${host}:clicks  ${windowLabel(window)}`,
        ...formatDataStates(ctx.dataStates),
        coverageLine(trend.coverage),
        legacyHistoryLine(clicksLegacy),
        emptySearchNotice(ctx, trend.coverage),
        ...clicksWarnings,
      ),
    }
  }

  const text = lines(
    `${host}:clicks  ${windowLabel(window)} (${searchType})`,
    ...formatDataStates(ctx.dataStates),
    coverageLine(trend.coverage),
    metricsSummaryLine(trend.totals ?? ZERO_METRICS, trend.prevTotals),
    legacyHistoryLine(clicksLegacy),
    ...clicksWarnings,
    part(pages, 'pages', (data) => {
      const rows = sortDimensionRows(data.rows ?? [], 'clicks').slice(0, limit)
      if (!rows.length) {
        const reason = analyticsUnavailableReason(data)
        return reason ? `pages: unknown (${reason})` : 'pages: none in window'
      }
      return lines(
        '\ntop pages:',
        table(['page', 'clicks', 'impressions', 'ctr', 'pos'], rows.map(row => [pathOf(row.key), ...dimensionCells(row, Boolean(trend.prevTotals))])),
      )
    }),
    part(queries, 'queries', (data) => {
      const rows = sortDimensionRows(data.rows ?? [], 'clicks').slice(0, limit)
      if (!rows.length) {
        const reason = analyticsUnavailableReason(data)
        return reason ? `queries: unknown (${reason})` : 'queries: none reported in window'
      }
      return lines(
        '\ntop queries:',
        table(['query', 'clicks', 'impressions', 'ctr', 'pos'], rows.map(row => [quoted(row.key), ...dimensionCells(row, Boolean(trend.prevTotals))])),
        'Google omits rare queries, so Site totals can exceed listed query rows.',
      )
    }),
    part(devices, 'devices', (data) => {
      const rows = sortDimensionRows(data.rows ?? [], 'clicks')
      return rows.length ? `devices: ${rows.map(r => `${r.key} ${count(r.clicks)}`).join(', ')}` : null
    }),
    part(countries, 'countries', (data) => {
      const rows = sortDimensionRows(data.rows ?? [], 'clicks').slice(0, 5)
      return rows.length ? `countries: ${rows.map(r => `${r.key} ${r.prevClicks !== undefined ? change(r.prevClicks, r.clicks) : count(r.clicks)}`).join(', ')}` : null
    }),
    `next: ${host}:daily | ${host}:pages | ${host}:queries | https://${host}/<path>`,
  )
  return { text, window }
}

async function renderDaily(ctx: ViewContext): Promise<{ text: string, window: OpenWindow }> {
  assertAllowedFilters(ctx.filters, ['days', 'startDate', 'endDate', 'start', 'end', 'searchType', 'page', 'pageUrl', 'query'], 'daily')
  const window = resolveCtxWindow(ctx)
  const searchType = parseSearchTypeFilter(ctx.filters.searchType, ctx.defaultSearchType)
  const pageFilter = ctx.filters.page ?? ctx.filters.pageUrl
  const queryFilter = ctx.filters.query
  const data = await ctx.adapter.readAnalytics(ctx.site, {
    kind: 'timeseries',
    window,
    searchType,
    page: pageFilter ? normalizePageFilter(pageFilter, ctx.site) : undefined,
    query: queryFilter,
    includeComparison: true,
    signal: ctx.signal,
  })
  recordStates(ctx, data.dataStates)
  const about = [pageFilter && displayPageFilter(pageFilter), queryFilter && quoted(queryFilter)].filter(Boolean).join(' + ') || 'whole Site'
  const daily = data.daily ?? []
  const text = lines(
    `${ctx.site.host}:daily  ${about}, ${windowLabel(window)} (${searchType})`,
    domainScope(ctx),
    ...formatDataStates(ctx.dataStates),
    coverageLine(data.coverage),
    legacyHistoryLine(data.legacyHistory),
    !hasAnyImpressions(data.totals, data.prevTotals)
      ? emptySearchNotice(ctx, data.coverage)
      : lines(
          `total: ${metricsSummaryLine(data.totals ?? ZERO_METRICS, data.prevTotals)}`,
          daily.length > 0
            ? table(['date', 'clicks', 'impressions', 'ctr', 'pos'], daily.map(row => [row.date, count(row.clicks), count(row.impressions), ctrText(row.ctr), count(row.position)]))
            : 'No daily rows in the current window.',
        ),
    ...dedupeWarnings(data.warnings),
    'filters: days, startDate, endDate, searchType, page, query',
  )
  return { text, window }
}

async function renderPages(ctx: ViewContext): Promise<{ text: string, window: OpenWindow }> {
  assertAllowedFilters(ctx.filters, ['days', 'startDate', 'endDate', 'start', 'end', 'searchType', 'limit', 'sort', 'page'], 'pages')
  const window = resolveCtxWindow(ctx)
  const searchType = parseSearchTypeFilter(ctx.filters.searchType, ctx.defaultSearchType)
  const limit = parsePositiveInt(ctx.filters.limit, 'limit', 1, MAX_ROWS) ?? DEFAULT_ROWS
  const sort = parseSortFilter(ctx.filters.sort, 'clicks')

  const data = await ctx.adapter.readAnalytics(ctx.site, {
    kind: 'pages',
    window,
    searchType,
    page: ctx.filters.page ? normalizePageFilter(ctx.filters.page, ctx.site) : undefined,
    limit: Math.max(limit, 50),
    sort,
    includeComparison: true,
    signal: ctx.signal,
  })
  recordStates(ctx, data.dataStates)
  if (sort === 'clicks-change' && data.rowsTruncated)
    throw new OpenFailure(`sort=clicks-change cannot rank accurately when the source hits its row cap. Narrow the slice with page=, or run SQL via ${ctx.site.host}:tables.`, 'sort_truncated')
  const sorted = sortDimensionRows(data.rows ?? [], sort).slice(0, limit)
  const hasComp = Boolean(data.prevTotals)
  const countSummary = data.rowsTruncated
    ? `showing ${sorted.length} (source capped; more rows exist)`
    : `${sorted.length} of ${data.totalRows ?? sorted.length}`
  const text = lines(
    `${ctx.site.host}:pages  ${windowLabel(window)} (${searchType}). ${countSummary}.`,
    domainScope(ctx),
    ...formatDataStates(ctx.dataStates),
    coverageLine(data.coverage),
    legacyHistoryLine(data.legacyHistory),
    sorted.length > 0
      ? table(['page', 'clicks', 'impressions', 'ctr', 'pos'], sorted.map(row => [pathOf(row.key), ...dimensionCells(row, hasComp)]))
      : emptySearchNotice(ctx, data.coverage),
    unusedChangeSort(sorted, sort),
    ...dedupeWarnings(data.warnings),
    'filters: days, startDate, endDate, searchType, limit, sort=clicks|impressions|clicks-change|position, page',
  )
  return { text, window }
}

async function renderQueries(ctx: ViewContext): Promise<{ text: string, window: OpenWindow }> {
  assertAllowedFilters(ctx.filters, ['days', 'startDate', 'endDate', 'start', 'end', 'searchType', 'limit', 'sort', 'page', 'pageUrl', 'query'], 'queries')
  const window = resolveCtxWindow(ctx)
  const searchType = parseSearchTypeFilter(ctx.filters.searchType, ctx.defaultSearchType)
  const limit = parsePositiveInt(ctx.filters.limit, 'limit', 1, MAX_ROWS) ?? DEFAULT_ROWS
  const sort = parseSortFilter(ctx.filters.sort, 'clicks')
  const pageFilter = ctx.filters.page ?? ctx.filters.pageUrl
  const normalizedPage = pageFilter ? normalizePageFilter(pageFilter, ctx.site) : undefined

  const data = await ctx.adapter.readAnalytics(ctx.site, {
    kind: normalizedPage ? 'page-queries' : 'queries',
    window,
    searchType,
    page: normalizedPage,
    query: ctx.filters.query,
    limit: Math.max(limit, 50),
    sort,
    includeComparison: true,
    signal: ctx.signal,
  })
  recordStates(ctx, data.dataStates)
  if (sort === 'clicks-change' && data.rowsTruncated)
    throw new OpenFailure(`sort=clicks-change cannot rank accurately when the source hits its row cap. Narrow the slice with page= or query=, or run SQL via ${ctx.site.host}:tables.`, 'sort_truncated')
  const sorted = sortDimensionRows(data.rows ?? [], sort).slice(0, limit)
  const hasComp = Boolean(data.prevTotals)
  const countSummary = data.rowsTruncated
    ? `showing ${sorted.length} (source capped; more rows exist)`
    : `${sorted.length} of ${data.totalRows ?? sorted.length}`
  const unavailableReason = sorted.length === 0 ? analyticsUnavailableReason(data) : null
  const text = lines(
    `${ctx.site.host}:queries${pageFilter ? ` for ${displayPageFilter(pageFilter)}` : ''}  ${windowLabel(window)} (${searchType}). ${countSummary}.`,
    domainScope(ctx),
    ...formatDataStates(ctx.dataStates),
    coverageLine(data.coverage),
    legacyHistoryLine(data.legacyHistory),
    sorted.length > 0
      ? table(['query', 'clicks', 'impressions', 'ctr', 'pos'], sorted.map(row => [quoted(row.key), ...dimensionCells(row, hasComp)]))
      : normalizedPage
        ? (unavailableReason
            ? `queries: unknown (${unavailableReason})`
            : 'No search queries reported for this page in this window. Google omits rare queries, so the page can still hold clicks.')
        : emptySearchNotice(ctx, data.coverage),
    unusedChangeSort(sorted, sort),
    sorted.length > 0 && 'Google omits rare queries, so listed query clicks can be lower than Site or page totals.',
    ...dedupeWarnings(data.warnings),
    'filters: days, startDate, endDate, searchType, limit, sort=clicks|impressions|clicks-change|position, page, query',
  )
  return { text, window }
}

function captureSummaryLine(capture: OpenIndexingCapture | undefined): string | null {
  if (!capture)
    return null
  if (capture.source === 'empty')
    return 'count freshness: no URL Inspection verdicts stored'
  const parts = [
    `count freshness: ${capture.source}${capture.capturedAt ? ` at ${day(capture.capturedAt)}` : ''}`,
    capture.scope ? `scope ${capture.scope}` : null,
    capture.oldestVerdictAt || capture.newestVerdictAt ? `verdicts ${day(capture.oldestVerdictAt)}..${day(capture.newestVerdictAt)}` : null,
    capture.olderThan7dPercent !== undefined ? `${count(capture.olderThan7dPercent)}% >7d, ${count(capture.olderThan30dPercent)}% >30d` : null,
  ].filter(Boolean)
  return parts.join('; ')
}

async function renderIndexing(ctx: ViewContext): Promise<{ text: string }> {
  assertAllowedFilters(ctx.filters, ['status', 'search', 'limit', 'days'], 'indexing')
  const host = ctx.site.host

  // Exact-URL lookup mode: `--at example.com:indexing /a /b`
  if (ctx.items.length > 0) {
    const lookupHost = ctx.targetHost ?? host
    const scheme = /^http:/i.test(ctx.site.siteUrl) ? 'http' : 'https'
    const urls = ctx.items.map(item => HTTP_SCHEME_RE.test(item) ? item : `${scheme}://${lookupHost}${item.startsWith('/') ? item : `/${item}`}`)
    if (ctx.adapter.mode === 'hosted' && (lookupHost !== host || urls.some(url => hostOfSiteUrl(url) !== host)))
      throw new OpenFailure(`Use URLs on the registered host ${host} for this Site.`, 'invalid_target')
    const lookups = await mapParallel(urls, async (url) => {
      try {
        const inspection = await ctx.adapter.readPageInspection(ctx.site, url, { signal: ctx.signal })
        recordStates(ctx, inspection.dataStates)
        // A Page can describe a nearby stored URL. Each batch row is an exact canonical URL lookup.
        const exact = inspection.found && canonicalHref(inspection.url) === canonicalHref(url) ? inspection : null
        return { url, status: 'read' as const, inspection: exact }
      }
      catch (error) {
        if (error instanceof OpenFailure)
          return { url, status: 'failed' as const, error }
        throw error
      }
    })
    if (lookups.length > 0 && lookups.every(entry => entry.status === 'failed' && entry.error.code !== 'lookup_incomplete'))
      throw lookups[0]!.error
    const rows = lookups.map((entry) => {
      if (entry.status === 'failed') {
        return [
          quoted(entry.url, OPEN_TARGET_MAX_CHARS),
          'unknown',
          quoted(entry.error.message, 60),
          '-',
          'unknown',
        ]
      }
      const { url, inspection } = entry
      return [
        quoted(url, OPEN_TARGET_MAX_CHARS),
        inspection ? (inspection.verdict ?? 'unknown') : 'not_inspected',
        inspection ? quoted(inspection.coverageState ?? 'unknown', 60) : 'unknown',
        inspection ? day(inspection.lastCrawlTime) : '-',
        inspection ? day(inspection.lastCheckedAt) : 'unknown',
      ]
    })
    return {
      text: lines(
        `${lookupHost}:indexing  ${ctx.items.length} URLs checked against stored Google URL Inspection verdicts`,
        ...formatDataStates(ctx.dataStates),
        table(['url', 'verdict', 'coverage state', 'last crawl', 'checked'], rows),
        'not_inspected means no stored URL Inspection verdict was found; it does not mean excluded or indexed.',
        ctx.adapter.mode === 'hosted' && lookups.some(entry => entry.status === 'read' && !entry.inspection) && HOSTED_LIST_NOTE,
      ),
    }
  }

  const statusRaw = ctx.filters.status ?? 'not_indexed'
  if (statusRaw !== 'indexed' && statusRaw !== 'not_indexed' && statusRaw !== 'pending')
    throw new OpenFailure('Filter status must be indexed, not_indexed, or pending.', 'invalid_filter')
  const limit = parsePositiveInt(ctx.filters.limit, 'limit', 1, MAX_ROWS) ?? 25
  const days = parsePositiveInt(ctx.filters.days, 'days', 1, 90) ?? 28

  const data = await ctx.adapter.readIndexing(ctx.site, {
    status: statusRaw,
    search: ctx.filters.search,
    limit,
    days,
    signal: ctx.signal,
  })
  recordStates(ctx, data.dataStates)

  if (data.totalUrls === 0) {
    return {
      text: lines(
        `${host}:indexing  0 checked URLs`,
        ...formatDataStates(ctx.dataStates),
        data.inspectionEnabled === false
          ? 'URL Inspection is disabled for this Site. No verdicts are stored.'
          : 'No URL Inspection verdicts are stored for this Site. Unknown, not indexed or healthy.',
        ...(data.notes ?? []),
      ),
    }
  }

  const grouped = new Map<string, typeof data.urls[number][]>()
  for (const row of data.urls) {
    const key = row.coverageState ?? row.verdict ?? 'Unknown coverage state'
    const bucket = grouped.get(key)
    if (bucket)
      bucket.push(row)
    else
      grouped.set(key, [row])
  }

  const groupLines: string[] = []
  for (const [coverageState, items] of grouped) {
    groupLines.push(`${quoted(coverageState, 80)} (${items.length}):`)
    for (const item of items)
      groupLines.push(`  ${quoted(item.url, OPEN_TARGET_MAX_CHARS)}  crawl ${day(item.lastCrawlTime)}  checked ${day(item.lastCheckedAt)}`)
  }

  return {
    text: lines(
      `${host}:indexing  ${count(data.indexed)} indexed, ${count(data.notIndexed)} not indexed, ${count(data.pending)} pending of ${count(data.totalUrls)} checked URLs`,
      ...formatDataStates(ctx.dataStates),
      captureSummaryLine(data.capture) ?? `verdicts checked ${day(data.oldestCheck)}..${day(data.newestCheck)}`,
      `${statusRaw} (${data.urls.length} of ${data.urlsTotal}${data.hasMore ? ', more available' : ''}):`,
      ...(groupLines.length > 0 ? groupLines : ['none matching filter']),
      ...(data.notes ?? []),
      'Counts are stored URL Inspection verdicts, not Google\'s live index.',
      `filters: status=indexed|not_indexed|pending, search, limit, days`,
    ),
  }
}

async function renderSitemaps(ctx: ViewContext): Promise<{ text: string }> {
  assertAllowedFilters(ctx.filters, [], 'sitemaps')
  const data = await ctx.adapter.readSitemaps(ctx.site, { signal: ctx.signal })
  recordStates(ctx, data.dataStates)
  const host = ctx.site.host
  const rows = data.sitemaps.map((sm) => {
    const feed = sm.feedStatus === 'dropped'
      ? `dropped (${sm.droppedStatus ?? '?'} since ${sm.droppedSince ?? 'unknown'})`
      : sm.isPending
        ? 'pending'
        : sm.feedStatus ?? 'unknown'
    return [
      pathOf(sm.path),
      sm.urlCount === null ? 'unknown' : count(sm.urlCount),
      count(sm.errors),
      count(sm.warnings),
      day(sm.lastDownloaded),
      feed,
    ]
  })
  const scopeNote = (data.excludedCount || data.duplicateCount)
    ? `scope: ${count(data.excludedCount ?? 0)} excluded, ${count(data.duplicateCount ?? 0)} duplicate URLs`
    : null
  return {
    text: lines(
      `${host}:sitemaps  ${count(data.sitemaps.length)} feeds${data.generation ? `, generation ${data.generation.id} observed ${day(data.generation.observedAt)}` : ', no canonical generation'}`,
      ...formatDataStates(ctx.dataStates),
      rows.length > 0
        ? table(['sitemap', 'urls', 'errors', 'warnings', 'downloaded', 'feed'], rows)
        : 'No sitemaps stored for this Site.',
      scopeNote,
      ...(data.notes ?? []),
    ),
  }
}

async function renderBing(ctx: ViewContext): Promise<{ text: string, window: OpenWindow }> {
  assertAllowedFilters(ctx.filters, ['dataset', 'days', 'startDate', 'endDate', 'start', 'end', 'limit'], 'bing')
  const datasetRaw = ctx.filters.dataset ?? 'traffic'
  if (datasetRaw !== 'traffic' && datasetRaw !== 'pages' && datasetRaw !== 'keywords' && datasetRaw !== 'crawl')
    throw new OpenFailure('Filter dataset must be traffic, pages, keywords, or crawl.', 'invalid_filter')
  const dataset: OpenBingDataset = datasetRaw
  const limit = parsePositiveInt(ctx.filters.limit, 'limit', 1, MAX_ROWS) ?? DEFAULT_ROWS
  const window = resolveCtxWindow(ctx)

  const data = await ctx.adapter.readBing(ctx.site, { dataset, window, limit, signal: ctx.signal })
  recordStates(ctx, data.dataStates)
  const host = ctx.site.host

  if (data.syncState === 'unconnected') {
    return {
      window,
      text: lines(
        `${host}:bing  connection ${data.connectionState}`,
        ...formatDataStates(ctx.dataStates),
        ...(data.notes ?? ['Bing Webmaster Tools is not connected for this Site.']),
      ),
    }
  }

  if (data.syncState !== 'ready') {
    return {
      window,
      text: lines(
        `${host}:bing  dataset ${dataset}, sync ${data.syncState}`,
        ...formatDataStates(ctx.dataStates),
        data.observedAt ? `observed ${day(data.observedAt)}` : null,
        `Bing ${dataset} data is ${data.syncState}. Unknown, not zero.`,
        ...(data.notes ?? []),
      ),
    }
  }

  const headerMeta = [
    `dataset ${dataset}`,
    windowLabel(data.window),
    data.observedAt ? `observed ${day(data.observedAt)}` : null,
    data.providerStartDate && data.providerEndDate ? `provider ${data.providerStartDate}..${data.providerEndDate}` : null,
  ].filter(Boolean).join(', ')

  let body: string | null = null
  if (dataset === 'traffic') {
    const shown = data.rows.slice(-limit)
    body = lines(
      data.totals ? `total: clicks ${count(data.totals.clicks)}, impressions ${count(data.totals.impressions)}` : null,
      shown.length > 0
        ? table(['date', 'clicks', 'impressions'], shown.map(r => [r.key, count(r.clicks), count(r.impressions)]))
        : 'No Bing traffic rows stored for this window.',
    )
  }
  else if (dataset === 'crawl') {
    const shown = data.rows.slice(-limit)
    body = shown.length > 0
      ? table(['date', 'crawled', 'in_index', 'errors', '4xx', '5xx'], shown.map(r => [r.key, count(r.crawledPages), count(r.inIndex), count(r.crawlErrors), count(r.code4xx), count(r.code5xx)]))
      : 'No Bing crawl rows stored for this window.'
  }
  else {
    const shown = data.rows.slice(0, limit)
    const label = dataset === 'pages' ? 'page' : 'keyword'
    body = lines(
      data.totals
        ? `ranked totals: clicks ${data.prevTotals ? change(data.prevTotals.clicks, data.totals.clicks) : count(data.totals.clicks)}, impressions ${data.prevTotals ? change(data.prevTotals.impressions, data.totals.impressions) : count(data.totals.impressions)}`
        : null,
      shown.length > 0
        ? table([label, 'clicks', 'impressions', 'pos'], shown.map(r => [
            dataset === 'pages' ? pathOf(r.key) : quoted(r.key),
            r.prevClicks !== undefined ? change(r.prevClicks, r.clicks) : count(r.clicks),
            r.prevImpressions !== undefined ? change(r.prevImpressions, r.impressions) : count(r.impressions),
            count(r.position),
          ]))
        : `No Bing ${dataset} rows stored for this window.`,
    )
  }

  return {
    window,
    text: lines(
      `${host}:bing  ${headerMeta}`,
      ...formatDataStates(ctx.dataStates),
      body,
      ...(data.notes ?? []),
      'filters: dataset=traffic|pages|keywords|crawl, days, startDate, endDate, limit',
    ),
  }
}

async function renderTables(ctx: ViewContext): Promise<{ text: string }> {
  assertAllowedFilters(ctx.filters, ['searchType'], 'tables')
  const searchType = ctx.filters.searchType ? parseSearchTypeFilter(ctx.filters.searchType, ctx.defaultSearchType) : undefined
  const data = await ctx.adapter.readTables(ctx.site, { searchType, signal: ctx.signal })
  recordStates(ctx, data.dataStates)
  const available = data.tables.filter(t => t.available)
  const unavailable = data.tables.filter(t => !t.available)
  const host = ctx.site.host
  const runnerHint = ctx.surface === 'mcp'
    ? `run-sql with ${JSON.stringify({ siteUrl: host, sql: '<SELECT ...>' })}`
    : `gscdump sql "<SELECT ...>" --site ${host}`

  return {
    text: lines(
      `${host}:tables  ${available.length} available (${ctx.adapter.mode}), for ${runnerHint}`,
      ...formatDataStates(ctx.dataStates),
      ...available.map(entry => `${entry.name}(${entry.columns.map(c => c.name).join(', ')})  ${entry.source}  ${entry.dateRange ? `${entry.dateRange.start}..${entry.dateRange.end}` : 'no dates'}${entry.rowCount !== null ? `  ${count(entry.rowCount)} rows` : ''}`),
      unavailable.length > 0 && `no data stored: ${unavailable.map(entry => entry.name).join(', ')}`,
      ...data.macros.map(macro => `macro: ${macro.signature} — ${macro.description}`),
      ...data.notes,
    ),
  }
}

export async function renderList(ctx: ViewContext, list: OpenList): Promise<{ text: string, window?: OpenWindow }> {
  if (ctx.items.length > 0 && list !== 'indexing')
    throw new OpenFailure(`--at only works with ${ctx.site.host}:indexing.`, 'invalid_target')

  switch (list) {
    case 'clicks': return renderClicks(ctx)
    case 'daily': return renderDaily(ctx)
    case 'pages': return renderPages(ctx)
    case 'queries': return renderQueries(ctx)
    case 'indexing': return renderIndexing(ctx)
    case 'sitemaps': return renderSitemaps(ctx)
    case 'bing': return renderBing(ctx)
    case 'tables': return renderTables(ctx)
  }
}

export async function renderPage(ctx: ViewContext, url: string, path: string): Promise<{ text: string, window: OpenWindow }> {
  const window = resolveCtxWindow(ctx)
  const searchType = ctx.defaultSearchType
  const host = ctx.site.host
  const pageHost = ctx.targetHost ?? host
  const hasHostMetrics = pageHost === host && !domainPropertyHost(ctx.site, ctx.adapter.mode)
  const unscoped = { _tag: 'Unknown', reason: 'This Site stores paths without the host.' } as const

  const [trend, queries, inspection] = await Promise.all([
    hasHostMetrics
      ? settle(ctx.adapter.readAnalytics(ctx.site, { kind: 'timeseries', window, searchType, page: path, includeComparison: true, signal: ctx.signal }))
      : unscoped,
    hasHostMetrics
      ? settle(ctx.adapter.readAnalytics(ctx.site, { kind: 'page-queries', window, searchType, page: path, limit: 10, includeComparison: true, signal: ctx.signal }))
      : unscoped,
    settle(ctx.adapter.readPageInspection(ctx.site, url, { signal: ctx.signal })),
  ])

  if (trend._tag === 'Read')
    recordStates(ctx, trend.data.dataStates)
  if (queries._tag === 'Read')
    recordStates(ctx, queries.data.dataStates)
  if (inspection._tag === 'Read')
    recordStates(ctx, inspection.data.dataStates)

  const pageLegacy = mergeLegacyHistories(
    trend._tag === 'Read' ? trend.data.legacyHistory : undefined,
    queries._tag === 'Read' ? queries.data.legacyHistory : undefined,
  )
  const pageWarnings = dedupeWarnings(
    trend._tag === 'Read' ? trend.data.warnings : undefined,
    queries._tag === 'Read' ? queries.data.warnings : undefined,
  )

  const text = lines(
    `${pageHost}${path}  ${windowLabel(window)} (${searchType})`,
    ...formatDataStates(ctx.dataStates),
    part(trend, 'search', (data) => {
      if (!hasAnyImpressions(data.totals, data.prevTotals))
        return `search: ${emptySearchNotice(ctx, data.coverage)}`
      return `search: ${metricsSummaryLine(data.totals ?? ZERO_METRICS, data.prevTotals)}`
    }),
    legacyHistoryLine(pageLegacy),
    part(inspection, 'indexing', (data) => {
      if (!data.found)
        return `indexing: no stored URL Inspection verdict (unknown)${data.note ? `. ${visibleLine(data.note)}` : ''}`
      const canonicalNote = data.googleCanonical && data.userCanonical && data.googleCanonical !== data.userCanonical
        ? `  googleCanonical ${quoted(data.googleCanonical, 120)} (user ${quoted(data.userCanonical, 120)})`
        : data.googleCanonical && pathOf(data.googleCanonical) !== path
          ? `  googleCanonical ${quoted(data.googleCanonical, 120)}`
          : ''
      const storedAs = canonicalHref(data.url) !== canonicalHref(url) ? ` (stored as ${quoted(data.url, 120)})` : ''
      return `indexing: verdict ${data.verdict ?? 'unknown'}, coverage ${quoted(data.coverageState ?? 'unknown', 80)}, crawl ${day(data.lastCrawlTime)}, checked ${day(data.lastCheckedAt)}${storedAs}${canonicalNote}`
    }),
    part(queries, 'queries', (data) => {
      const rows = sortDimensionRows(data.rows ?? [], 'clicks').slice(0, 10)
      if (!rows.length) {
        const reason = analyticsUnavailableReason(data)
        return reason
          ? `queries: unknown (${reason})`
          : 'queries: none reported for this page in this window (Google omits rare queries)'
      }
      const hasComp = Boolean(data.prevTotals)
      return lines(
        '\ntop queries:',
        table(['query', 'clicks', 'impressions', 'ctr', 'pos'], rows.map(row => [quoted(row.key), ...dimensionCells(row, hasComp)])),
        'Google omits rare queries, so page clicks can exceed listed query clicks.',
      )
    }),
    ...pageWarnings,
    hasHostMetrics
      ? `next: ${host}:daily,page=${path} | ${host}:queries,page=${path} | ${host}:indexing`
      : `next: ${pageHost}:indexing`,
  )
  return { text, window }
}
