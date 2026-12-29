import type {
  AnswerDataStateClient,
  GscSearchType,
  LegacyHistoryNotice,
  OpenList,
  OpenTarget,
  SiteDataStatesClient,
} from '@gscdump/contracts'
import type { SiteDataView } from '../site-data-state'
import { siteHost } from '@gscdump/contracts'
import { readSiteDataStates, viewOf } from '../site-data-state'

export interface OpenSiteEntry {
  siteId: string
  siteUrl: string
  host: string
  gscPropertyUrl?: string | null
  syncStatus?: string | null
  oldestDateSynced?: string | null
  newestDateSynced?: string | null
  hold?: string | null
  holdMessage?: string | null
  dataStates?: SiteDataStatesClient
}

export interface OpenDataStateNotice {
  id: string
  view: string
  reason?: string
  notices?: readonly string[]
  covers?: { from: string, to: string }
  lastRowDate?: string
  message: string
  fix?: { who?: string, action: string, url?: string }
}

export interface OpenWindow {
  startDate: string
  endDate: string
  comparison?: {
    startDate: string
    endDate: string
  }
}

export interface OpenSearchMetrics {
  clicks: number
  impressions: number
  ctr: number
  position: number | null
}

export interface OpenDailyRow extends OpenSearchMetrics {
  date: string
}

export interface OpenDimensionRow extends OpenSearchMetrics {
  key: string
  /** Absent when no comparison window exists; `null` when comparison was truncated so the prior value is unknown. */
  prevClicks?: number | null
  prevImpressions?: number | null
  prevCtr?: number | null
  prevPosition?: number | null
}

export type OpenSortKey = 'clicks' | 'impressions' | 'clicks-change' | 'position'

export interface OpenAnalyticsResult {
  window: OpenWindow
  coverage?: {
    startDate: string | null
    endDate: string | null
    complete: boolean
  }
  totals: OpenSearchMetrics | null
  prevTotals: OpenSearchMetrics | null
  daily?: readonly OpenDailyRow[]
  rows?: readonly OpenDimensionRow[]
  totalRows?: number
  /** True when the underlying source query reached its row cap, so lower-ranked keys were omitted. */
  rowsTruncated?: boolean
  dataStates?: readonly OpenDataStateNotice[]
  warnings?: readonly string[]
  legacyHistory?: LegacyHistoryNotice
  source?: 'hosted' | 'local' | 'live'
}

export interface OpenFleetSiteRow {
  siteId: string
  siteUrl: string
  host: string
  status: 'ok' | 'empty' | 'not_synced' | 'unavailable'
  totals?: OpenSearchMetrics
  prevTotals?: OpenSearchMetrics
  coverage?: {
    startDate: string | null
    endDate: string | null
    complete: boolean
    legacyHistory?: LegacyHistoryNotice
  }
  oldestDateSynced?: string | null
  newestDateSynced?: string | null
  reason?: string
  dataStates?: readonly OpenDataStateNotice[]
}

export interface OpenFleetResult {
  window: OpenWindow
  sites: readonly OpenFleetSiteRow[]
  totalSites: number
  warnings?: readonly string[]
}

export interface OpenIndexingUrlRow {
  url: string
  verdict: string | null
  coverageState: string | null
  lastCrawlTime: string | null
  lastCheckedAt: string | null
  googleCanonical?: string | null
  userCanonical?: string | null
}

export interface OpenIndexingCapture {
  source: 'stored' | 'live' | 'empty'
  capturedAt?: string
  scope?: string
  oldestVerdictAt?: string | null
  newestVerdictAt?: string | null
  verdicts?: number
  olderThan7dPercent?: number
  olderThan30dPercent?: number
}

export interface OpenIndexingData {
  totalUrls: number
  indexed: number
  notIndexed: number
  pending: number
  oldestCheck: string | null
  newestCheck: string | null
  inspectionEnabled?: boolean
  capture?: OpenIndexingCapture
  urls: readonly OpenIndexingUrlRow[]
  urlsTotal: number
  hasMore: boolean
  dataStates?: readonly OpenDataStateNotice[]
  notes?: readonly string[]
}

export interface OpenPageInspection {
  found: boolean
  url: string
  verdict: string | null
  coverageState: string | null
  lastCrawlTime: string | null
  lastCheckedAt: string | null
  googleCanonical?: string | null
  userCanonical?: string | null
  dataStates?: readonly OpenDataStateNotice[]
  note?: string
}

export interface OpenSitemapRow {
  path: string
  urlCount: number | null
  errors: number
  warnings: number
  isPending?: boolean
  lastDownloaded?: string | null
  lastError?: string | null
  feedStatus?: 'counted' | 'dropped' | 'unknown'
  droppedStatus?: number
  droppedSince?: string
}

export interface OpenSitemapsData {
  generation?: {
    id: string
    observedAt: string
  } | null
  sitemaps: readonly OpenSitemapRow[]
  excludedCount?: number
  duplicateCount?: number
  dataStates?: readonly OpenDataStateNotice[]
  notes?: readonly string[]
}

export type OpenBingDataset = 'traffic' | 'pages' | 'keywords' | 'crawl'

export interface OpenBingRow {
  key: string
  clicks?: number
  impressions?: number
  position?: number | null
  prevClicks?: number
  prevImpressions?: number
  crawledPages?: number
  inIndex?: number
  crawlErrors?: number
  code4xx?: number
  code5xx?: number
}

export interface OpenBingData {
  connectionState: string
  dataset: OpenBingDataset
  syncState: 'ready' | 'missing' | 'unavailable' | 'unconnected'
  observedAt?: string | null
  providerStartDate?: string | null
  providerEndDate?: string | null
  window: OpenWindow
  totals?: { clicks: number, impressions: number }
  prevTotals?: { clicks: number, impressions: number }
  rows: readonly OpenBingRow[]
  totalRows: number
  dataStates?: readonly OpenDataStateNotice[]
  notes?: readonly string[]
}

export interface OpenSqlTableInfo {
  name: string
  source: string
  available: boolean
  grain?: string
  dateRange: { start: string, end: string } | null
  rowCount: number | null
  columns: readonly { name: string, type: string }[]
}

export interface OpenTablesData {
  tables: readonly OpenSqlTableInfo[]
  macros: readonly { name: string, signature: string, description: string }[]
  notes: readonly string[]
  dataStates?: readonly OpenDataStateNotice[]
}

export interface OpenAnalyticsQuery {
  kind: 'timeseries' | 'pages' | 'queries' | 'page-queries' | 'devices' | 'countries'
  window: OpenWindow
  searchType: GscSearchType
  page?: string
  query?: string
  limit?: number
  sort?: OpenSortKey
  includeComparison?: boolean
  signal?: AbortSignal
}

export interface OpenIndexingQuery {
  status?: 'indexed' | 'not_indexed' | 'pending'
  search?: string
  limit?: number
  days?: number
  signal?: AbortSignal
}

export interface OpenBingQuery {
  dataset: OpenBingDataset
  window: OpenWindow
  limit?: number
  signal?: AbortSignal
}

export interface OpenTablesQuery {
  searchType?: GscSearchType
  signal?: AbortSignal
}

/**
 * Storage- and transport-agnostic read adapter for `open`.
 * Every operation is strictly read-only and never spends live write/inspection quota.
 */
export interface OpenAdapter {
  readonly mode: 'hosted' | 'local'
  listSites: (options?: { signal?: AbortSignal }) => Promise<readonly OpenSiteEntry[]>
  readFleet?: (query: { window: OpenWindow, searchType: GscSearchType, signal?: AbortSignal }) => Promise<OpenFleetResult>
  readAnalytics: (site: OpenSiteEntry, query: OpenAnalyticsQuery) => Promise<OpenAnalyticsResult>
  readIndexing: (site: OpenSiteEntry, query: OpenIndexingQuery) => Promise<OpenIndexingData>
  readPageInspection: (site: OpenSiteEntry, url: string, options?: { signal?: AbortSignal }) => Promise<OpenPageInspection>
  readSitemaps: (site: OpenSiteEntry, options?: { signal?: AbortSignal }) => Promise<OpenSitemapsData>
  readBing: (site: OpenSiteEntry, query: OpenBingQuery) => Promise<OpenBingData>
  readTables: (site: OpenSiteEntry, query: OpenTablesQuery) => Promise<OpenTablesData>
}

export interface OpenRequest {
  /** 1 to 20 targets (or up to 100 items when `at` is set). */
  targets: readonly string[]
  /** Optional list target for exact-item lookup, such as `example.com:indexing`. */
  at?: string
  /** Default window length in days when not overridden by target filters. Defaults to 28. */
  days?: number
  /** Default inclusive start date (`YYYY-MM-DD`), paired with `endDate`. */
  startDate?: string
  /** Default inclusive end date (`YYYY-MM-DD`), paired with `startDate`. */
  endDate?: string
  /** Default Search Console search type. Defaults to `web`. */
  searchType?: GscSearchType
  /** Output hints for CLI vs MCP callers. Defaults to `cli`. */
  surface?: 'cli' | 'mcp'
  /** Reference clock in epoch ms for Site data state freshness. Defaults to `Date.now()`. */
  now?: number
  signal?: AbortSignal
}

export interface OpenedTargetMeta {
  kind: OpenTarget['_tag']
  list?: OpenList
  siteId?: string
  siteUrl?: string
  window?: OpenWindow
  dataStates?: readonly OpenDataStateNotice[]
}

export interface OpenedTarget {
  _tag: 'Opened' | 'Failed'
  target: string
  text: string
  meta?: OpenedTargetMeta
  error?: {
    code: string
    message: string
    retryable?: boolean
  }
}

export class OpenFailure extends Error {
  constructor(
    message: string,
    readonly code = 'open_error',
    readonly retryable = false,
  ) {
    super(message)
    this.name = 'OpenFailure'
  }
}

const MS_PER_DAY = 86_400_000
const DEFAULT_GSC_LAG_DAYS = 3

/** The API lists the URLs of the current Sitemaps, and it has no lookup for one exact URL. */
export const HOSTED_LIST_NOTE = 'The Hosted list can leave out a URL that is not in the current Sitemaps.'

function isoDay(epochMs: number): string {
  return new Date(epochMs).toISOString().slice(0, 10)
}

function shiftIsoDate(iso: string, deltaDays: number): string {
  return isoDay(Date.parse(`${iso}T00:00:00Z`) + deltaDays * MS_PER_DAY)
}

export function inclusiveDayCount(startDate: string, endDate: string): number {
  const start = Date.parse(`${startDate}T00:00:00Z`)
  const end = Date.parse(`${endDate}T00:00:00Z`)
  return Math.max(1, Math.floor((end - start) / MS_PER_DAY) + 1)
}

/** Resolve an inclusive date window and equal-length preceding comparison window. */
export function resolveOpenWindow(
  input: { days?: number, startDate?: string, endDate?: string, anchorDate?: string | null, now?: number },
): OpenWindow {
  let startDate: string
  let endDate: string
  if (input.startDate && input.endDate) {
    startDate = input.startDate
    endDate = input.endDate
  }
  else {
    const days = input.days ?? 28
    const fallbackEnd = isoDay((input.now ?? Date.now()) - DEFAULT_GSC_LAG_DAYS * MS_PER_DAY)
    endDate = input.anchorDate && /^\d{4}-\d{2}-\d{2}$/.test(input.anchorDate) ? input.anchorDate : fallbackEnd
    startDate = shiftIsoDate(endDate, -(days - 1))
  }
  const span = inclusiveDayCount(startDate, endDate)
  const prevEnd = shiftIsoDate(startDate, -1)
  const prevStart = shiftIsoDate(prevEnd, -(span - 1))
  return {
    startDate,
    endDate,
    comparison: { startDate: prevStart, endDate: prevEnd },
  }
}

/** Extract a normalized host from a GSC property URL (`sc-domain:example.com`, `https://example.com/`). */
export function hostOfSiteUrl(siteUrl: string): string {
  const trimmed = siteUrl.trim()
  if (trimmed.toLowerCase().startsWith('sc-domain:'))
    return siteHost(trimmed.slice('sc-domain:'.length))
  const parsed = URL.parse(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
  return parsed?.hostname ? siteHost(parsed.hostname) : siteHost(trimmed)
}

export function domainPropertyHost(site: OpenSiteEntry, mode: OpenAdapter['mode']): string | null {
  // Hosted Sites register one host, even when the associated property covers more.
  if (mode !== 'local')
    return null
  const property = site.gscPropertyUrl ?? site.siteUrl
  return property.toLowerCase().startsWith('sc-domain:') ? hostOfSiteUrl(property) : null
}

function urlPrefixCovers(siteUrl: string, targetUrl: string): boolean {
  if (!/^https?:\/\//i.test(siteUrl))
    return false
  const site = URL.parse(siteUrl)
  const target = URL.parse(targetUrl)
  if (!site || !target)
    return false
  if (site.protocol !== target.protocol || site.port !== target.port)
    return false
  if (siteHost(site.hostname) !== siteHost(target.hostname))
    return false
  const prefix = site.pathname.endsWith('/') ? site.pathname : `${site.pathname}/`
  return target.pathname === site.pathname || target.pathname.startsWith(prefix)
}

/** Match a parsed target's Site token (`siteId`, `sc-domain:host`, or `host`) against available Sites. */
export function matchOpenSite(
  sites: readonly OpenSiteEntry[],
  target: Exclude<OpenTarget, { _tag: 'Sites' }>,
  mode: OpenAdapter['mode'],
): OpenSiteEntry {
  const byId = sites.find(entry => entry.siteId === target.site)
  if (byId)
    return byId

  const exactUrl = sites.filter(entry => entry.siteUrl.toLowerCase() === target.site.toLowerCase())
  if (exactUrl.length === 1)
    return exactUrl[0]!

  const wantedHost = target.host ?? siteHost(target.site)
  const matches = sites.filter(entry => entry.host === wantedHost)
  if (matches.length === 1)
    return matches[0]!
  if (matches.length > 1) {
    // Prefer an exact sc-domain match when the caller explicitly passed `sc-domain:...`.
    if (target.site.toLowerCase().startsWith('sc-domain:')) {
      const domainMatch = matches.filter(entry => domainPropertyHost(entry, mode) === wantedHost)
      if (domainMatch.length === 1)
        return domainMatch[0]!
    }
    // For a Page target, prefer the most specific covering URL-prefix property when one exists.
    if (target._tag === 'Page') {
      const prefixMatches = matches
        .filter(entry => urlPrefixCovers(entry.siteUrl, target.url))
        .map(entry => ({ entry, prefixLen: URL.parse(entry.siteUrl)?.pathname.length ?? 0 }))
        .sort((a, b) => b.prefixLen - a.prefixLen)
      const [best, next] = prefixMatches
      if (best && (!next || best.prefixLen > next.prefixLen))
        return best.entry
      // A Page target cannot name a Site ID, so an error could not help here.
      const domainMatch = matches.filter(entry => domainPropertyHost(entry, mode) === wantedHost)
      if (!best && domainMatch.length === 1)
        return domainMatch[0]!
    }
    throw new OpenFailure(
      `Multiple Sites match ${target.site}: ${matches.map(entry => `${entry.siteId} (${entry.siteUrl})`).join(', ')}. Use a Site ID (for example ${matches[0]!.siteId}).`,
      'site_ambiguous',
    )
  }

  // Prefer the most specific enclosing Domain property (`sc-domain:<apex>`) before www/apex aliases.
  const domainMatches = sites.flatMap((entry) => {
    const domain = domainPropertyHost(entry, mode)
    return domain && (wantedHost === domain || wantedHost.endsWith(`.${domain}`)) ? [{ entry, domain }] : []
  })
  const [first, second] = domainMatches.sort((a, b) => b.domain.length - a.domain.length)
  if (first) {
    if (!second || first.domain.length > second.domain.length)
      return first.entry
    throw new OpenFailure(
      `Multiple Sites match ${target.site}: ${domainMatches.map(({ entry }) => `${entry.siteId} (${entry.siteUrl})`).join(', ')}. Use a Site ID (for example ${first.entry.siteId}).`,
      'site_ambiguous',
    )
  }

  // Only Site and List shortcuts can alias www and apex. A Page needs a property covering its URL.
  const counterpart = wantedHost.startsWith('www.') ? wantedHost.slice(4) : `www.${wantedHost}`
  const counterpartMatches = target._tag === 'Page' ? [] : sites.filter(entry => entry.host === counterpart)
  if (counterpartMatches.length === 1)
    return counterpartMatches[0]!
  if (counterpartMatches.length > 1) {
    if (target.site.toLowerCase().startsWith('sc-domain:')) {
      const domainMatch = counterpartMatches.filter(entry => domainPropertyHost(entry, mode) === counterpart)
      if (domainMatch.length === 1)
        return domainMatch[0]!
    }
    throw new OpenFailure(
      `Multiple Sites match ${target.site}: ${counterpartMatches.map(entry => `${entry.siteId} (${entry.siteUrl})`).join(', ')}. Use a Site ID (for example ${counterpartMatches[0]!.siteId}).`,
      'site_ambiguous',
    )
  }

  const available = sites.length > 0
    ? `Sites: ${sites.map(entry => entry.host).join(', ')}.`
    : 'No Sites are available.'
  throw new OpenFailure(`No Site matches ${target.site}. ${available}`, 'site_not_found')
}

export function fromAnswerDataState(state: AnswerDataStateClient | undefined): OpenDataStateNotice | null {
  if (!state)
    return null
  return {
    id: state.id,
    view: state.view,
    ...(state.reason ? { reason: state.reason } : {}),
    ...(state.notices?.length ? { notices: state.notices } : {}),
    ...(state.covers ? { covers: state.covers } : {}),
    ...(state.lastRowDate ? { lastRowDate: state.lastRowDate } : {}),
    message: state.message,
    ...(state.fix ? { fix: state.fix } : {}),
  }
}

function siteDataViewMessage(id: string, view: SiteDataView): string {
  switch (view._tag) {
    case 'not_applicable':
      return `${id} is not applicable (${view.reason}).`
    case 'unconnected':
      return `${id} is unconnected (${view.gap}).`
    case 'sync_failed':
      return `${id} sync failed (${view.cause}).`
    case 'paused':
      return `${id} is paused (${view.by}).`
    case 'pending':
      return `${id} sync is ${view.step}.`
    case 'no_data':
      return `${id} backfill completed with no rows from the provider.`
    case 'ready': {
      if (view.notices.includes('broken'))
        return `${id} access is broken; saved data remains readable.`
      if (view.notices.includes('disconnected'))
        return `${id} is disconnected; saved data remains readable.`
      if (view.notices.includes('paused'))
        return `${id} is paused; saved data remains readable.`
      if (view.notices.includes('refresh_failed'))
        return `${id} latest refresh failed; saved data remains readable.`
      if (view.notices.includes('stale'))
        return `${id} data is stale${view.covers ? ` (through ${isoDay(view.covers.to)})` : ''}.`
      if (view.notices.includes('partial'))
        return `${id} coverage is partial${view.notices.includes('refreshing') ? ' (backfill still running)' : ''}.`
      if (view.notices.includes('quiet'))
        return `${id} has no rows${view.lastRowAt !== null ? ` after ${isoDay(view.lastRowAt)}` : ' recently'}.`
      return ''
    }
    default:
      return ''
  }
}

/** Project raw `SiteDataStatesClient` into compact `OpenDataStateNotice` lines for selected data sets. */
export function noticesFromSiteDataStates(
  dataStates: SiteDataStatesClient | undefined,
  dataSetIds: readonly string[],
  now: number,
): OpenDataStateNotice[] {
  if (!dataStates)
    return []
  const factsMap = readSiteDataStates(dataStates, now)
  const out: OpenDataStateNotice[] = []
  for (const id of dataSetIds) {
    const facts = factsMap[id as keyof typeof factsMap]
    if (!facts)
      continue
    const view = viewOf(facts, now)
    if (view._tag === 'unknown')
      continue
    const notices = view._tag === 'ready' || view._tag === 'no_data' ? view.notices : []
    if (view._tag === 'ready' && notices.length === 0)
      continue
    const covers = view._tag === 'ready' && view.covers
      ? { from: isoDay(view.covers.from), to: isoDay(view.covers.to) }
      : undefined
    const lastRowDate = view._tag === 'ready' && view.lastRowAt !== null
      ? isoDay(view.lastRowAt)
      : undefined
    const reason = view._tag === 'unconnected'
      ? view.gap
      : view._tag === 'sync_failed'
        ? view.cause
        : view._tag === 'paused'
          ? view.by
          : view._tag === 'pending'
            ? view.step
            : view._tag === 'not_applicable'
              ? view.reason
              : undefined
    out.push({
      id,
      view: view._tag,
      ...(reason ? { reason } : {}),
      ...(notices.length > 0 ? { notices } : {}),
      ...(covers ? { covers } : {}),
      ...(lastRowDate ? { lastRowDate } : {}),
      message: siteDataViewMessage(id, view),
    })
  }
  return out
}
