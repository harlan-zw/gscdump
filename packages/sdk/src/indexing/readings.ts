// A Site's indexing read, parsed once at the boundary.
//
// Ported from the ingestion step in nuxtseo.com
// `layers/saas/app/composables/useDashboardSiteData.ts`, which request-indexing
// copied as `readSiteIndexing` in `app/utils/fleet-indexing.ts`.
//
// The index rate is the share of inspected URLs indexed, so it caps at 100%.
// When the denominator collapses upstream, the hosted figure can pass 100%
// (one Site read over 1700%), so the parse clamps it once. A null indexed count
// means unknown. Reading it as zero would report every URL as not indexed, so
// the parse derives it from the clamped rate instead.

import type { CoverageStatesPoint, GscdumpIndexingResponse, GscdumpIndexingTrendPoint } from '@gscdump/contracts'

type IssueKey
  = | 'notFound'
    | 'soft404'
    | 'serverError'
    | 'blockedByRobots'
    | 'accessForbidden'
    | 'accessDenied'
    | 'blocked4xx'
    | 'redirectError'
    | 'crawlError'
type CoverageKey = 'crawledNotIndexed' | 'discoveredNotCrawled' | 'unknownToGoogle'
type SignalKey = 'richResultsPass' | 'richResultsFail'

interface LooseTrendIssues {
  notFound?: number | null
  soft404?: number | null
  serverError?: number | null
  blockedByRobots?: number | null
  accessForbidden?: number | null
  accessDenied?: number | null
  blocked4xx?: number | null
  redirectError?: number | null
  crawlError?: number | null
}

/**
 * One day of a Site's indexing trend, with no null counts and a rate within
 * 0 to 100. The field names are those of `GscdumpIndexingTrendPoint`.
 */
export interface IndexingTrendReading {
  /** `YYYY-MM-DD`. */
  date: GscdumpIndexingTrendPoint['date']
  totalUrls: number
  indexedCount: number
  /** 0 to 100. */
  indexedPercent: number
  issues?: { [Key in IssueKey]?: number }
  /** Google's "knows about it and chose not to index it" counts. */
  coverage?: { [Key in CoverageKey]?: number }
  /** Coverage-state counts per day when the host supplies them. */
  coverageStates?: CoverageStatesPoint
  signals?: { [Key in SignalKey]?: number }
}

/** A Site's latest indexing summary, with its rate changes in points. */
export interface IndexingSummaryReading {
  indexed: number
  totalUrls: number
  /** 0 to 100. */
  indexedPercent: number
  change7d?: number | null
  change28d?: number | null
}

export interface SiteIndexingReadings {
  summary: IndexingSummaryReading
  /** Oldest first, as the hosted read returns it. */
  trend: IndexingTrendReading[]
}

/** Clamp an index rate to 0 to 100. */
export function clampIndexedPercent(value: number): number {
  return Math.max(0, Math.min(100, value))
}

function count(value: number | null | undefined): number | undefined {
  return value ?? undefined
}

/** Parse one hosted Site indexing read into the readings every portfolio function takes. */
export function readSiteIndexing(response: Pick<GscdumpIndexingResponse, 'summary' | 'trend'>): SiteIndexingReadings {
  return {
    summary: {
      indexed: response.summary.indexed,
      totalUrls: response.summary.totalUrls,
      indexedPercent: clampIndexedPercent(response.summary.indexedPercent),
      change7d: response.summary.change7d,
      change28d: response.summary.change28d,
    },
    trend: response.trend.map((point) => {
      const indexedPercent = clampIndexedPercent(point.indexedPercent)
      const counted = point.coverageStates?._tag === 'counted' ? point.coverageStates.counts : undefined
      const rawIssues = point.issues as LooseTrendIssues
      return {
        date: point.date,
        indexedPercent,
        indexedCount: point.indexedCount ?? Math.round(point.totalUrls * indexedPercent / 100),
        totalUrls: point.totalUrls,
        issues: {
          notFound: count(rawIssues.notFound ?? counted?.not_found),
          soft404: count(rawIssues.soft404 ?? counted?.soft_404),
          serverError: count(rawIssues.serverError ?? counted?.server_error),
          blockedByRobots: count(rawIssues.blockedByRobots ?? counted?.blocked_robots),
          accessForbidden: count(rawIssues.accessForbidden ?? counted?.access_forbidden),
          accessDenied: count(rawIssues.accessDenied ?? counted?.access_denied),
          blocked4xx: count(rawIssues.blocked4xx ?? counted?.blocked_4xx),
          redirectError: count(rawIssues.redirectError ?? counted?.redirect_error),
          crawlError: count(rawIssues.crawlError),
        },
        coverage: {
          crawledNotIndexed: count(point.coverage?.crawledNotIndexed ?? counted?.crawled_not_indexed),
          discoveredNotCrawled: count(point.coverage?.discoveredNotCrawled ?? counted?.discovered_not_indexed),
          unknownToGoogle: count(counted?.unknown_to_google),
        },
        ...(point.coverageStates ? { coverageStates: point.coverageStates } : {}),
        signals: {
          richResultsPass: count(point.signals.richResultsPass),
          richResultsFail: count(point.signals.richResultsFail),
        },
      }
    }),
  }
}

/** Inspected URLs that are not indexed on this day. Never negative. */
export function notIndexedCount(point: Pick<IndexingTrendReading, 'indexedCount' | 'totalUrls'>): number {
  return Math.max(0, point.totalUrls - (point.indexedCount ?? 0))
}

export interface CrawlErrorPoint {
  issues?: LooseTrendIssues
  coverageStates?: CoverageStatesPoint
}

/**
 * Crawl errors on one reading: 404, soft 404, 5xx, 403 forbidden, 401
 * unauthorized, other 4xx blocks, redirect errors, and internal crawl errors.
 */
export function crawlErrorCount(point: CrawlErrorPoint): number {
  const counted = point.coverageStates?._tag === 'counted' ? point.coverageStates.counts : undefined
  return (point.issues?.notFound ?? counted?.not_found ?? 0)
    + (point.issues?.soft404 ?? counted?.soft_404 ?? 0)
    + (point.issues?.serverError ?? counted?.server_error ?? 0)
    + (point.issues?.accessForbidden ?? counted?.access_forbidden ?? 0)
    + (point.issues?.accessDenied ?? counted?.access_denied ?? 0)
    + (point.issues?.blocked4xx ?? counted?.blocked_4xx ?? 0)
    + (point.issues?.redirectError ?? counted?.redirect_error ?? 0)
    + (point.issues?.crawlError ?? 0)
}
