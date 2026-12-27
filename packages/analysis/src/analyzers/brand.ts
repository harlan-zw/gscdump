/**
 * `brand` — segments queries into brand vs non-brand traffic. Both paths
 * require `params.brandPattern` or `params.brandTerms?.length` else throw.
 * A pattern is a regex over the lowercased query and decides alone. Terms
 * match as literal substrings. SQL applies the regex `segment` label inline;
 * the row path partitions a keyword stream with the same regex. Reducers
 * preserve the legacy result shapes exactly so downstream consumers continue
 * to receive the same `meta.summary`.
 */

import type { AnalysisParams } from '@gscdump/engine/analysis-types'
import type { Row } from '@gscdump/engine/contracts'
import type { Result } from 'gscdump/result'
import type { AnalysisError } from '../errors'
import type { QueriesRow } from '../types'
import { fetchBudgetOf, num } from '@gscdump/engine/analysis-types'
import { defineAnalyzer } from '@gscdump/engine/analyzer'
import { foldLatinDiacritics, foldLatinDiacriticsSql, isAsciiPattern } from '@gscdump/engine/latin-fold'
import { periodOf } from '@gscdump/engine/period'
import { enumeratePartitions } from '@gscdump/engine/planner'
import { METRIC_EXPR } from '@gscdump/engine/sql-fragments'
import { err, ok, unwrapResult } from 'gscdump/result'
import { queriesQueryState } from '../analyzer/adapt-rows'
import { paginateClause, paginateSortedInMemory, TOTAL_COUNT_SELECT, totalCountOf } from '../analyzer/paginate'
import { rowString as str } from '../analyzer/row-values'
import { analysisErrors, analysisErrorToException } from '../errors'

export interface BrandSegmentationOptions {
  /** Brand terms to match against keywords as substrings (case-insensitive). */
  brandTerms?: string[]
  /**
   * A ready regex over the lowercased query. When set, it decides brand and
   * `brandTerms` is ignored. Write it in the syntax RE2 and JavaScript share,
   * because the SQL path runs it in DuckDB and the row path in JavaScript.
   */
  brandPattern?: string
  /** Minimum impressions for a keyword to be included. Default: 10 */
  minImpressions?: number
}

export interface BrandSegmentationRow {
  query?: string
  keyword?: string
  variants?: readonly string[]
  clicks?: number | null
  impressions?: number | null
}

export interface BrandSummary {
  brandClicks: number
  nonBrandClicks: number
  brandShare: number
  brandImpressions: number
  nonBrandImpressions: number
}

export interface BrandSegmentationResult<T extends BrandSegmentationRow = QueriesRow> {
  brand: T[]
  nonBrand: T[]
  summary: BrandSummary
}

export interface BrandResultRow {
  query: string
  page?: string
  clicks: number
  impressions: number
  ctr: number
  position: number
  segment: 'brand' | 'non-brand'
}

function escapeRegexAlt(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * `Result`-returning guard for the brand analyzer's one caller-actionable
 * precondition: the run must carry a brand pattern or brand terms to segment
 * by. Modelled (not a defect) — a caller can re-run with `--brand-terms`. The
 * `defineAnalyzer` callbacks below are synchronous and the engine dispatcher
 * expects them to throw, so they call `requireBrandRegex`, the throwing wrapper that maps the
 * typed error through `analysisErrorToException`; the verbatim message
 * ("Brand analysis requires brandTerms") is preserved for existing assertions.
 */
function brandRegexResult(
  options: Pick<BrandSegmentationOptions, 'brandTerms' | 'brandPattern'>,
): Result<string, AnalysisError> {
  if (options.brandPattern)
    return ok(options.brandPattern)
  return options.brandTerms?.length
    ? ok(`(${options.brandTerms.map(t => escapeRegexAlt(t.toLowerCase())).join('|')})`)
    : err(analysisErrors.missingBrandTerms())
}

/**
 * Compile a brand regex with Unicode property support (`\p{L}`, `\p{N}`) to
 * match DuckDB RE2 semantics, falling back to non-Unicode mode only for legacy
 * Annex-B escapes that RE2 still accepts.
 */
function compileBrandRegExp(pattern: string): RegExp {
  try {
    return new RegExp(pattern, 'u')
  }
  catch {
    return new RegExp(pattern)
  }
}

/**
 * The regex both paths match against the lowercased (or Latin-diacritic-folded
 * for ASCII patterns) query. An invalid pattern throws here, before either
 * path runs it.
 */
function requireBrandRegex(options: Pick<BrandSegmentationOptions, 'brandTerms' | 'brandPattern'>): string {
  const regex = unwrapResult(brandRegexResult(options), analysisErrorToException)
  void compileBrandRegExp(regex)
  return regex
}

/**
 * Pure helper: segment keywords into brand and non-brand based on a brand
 * pattern or brand terms. Re-exported from `@gscdump/analysis` for portable callers.
 */
export function analyzeBrandSegmentation(
  keywords: QueriesRow[],
  options: BrandSegmentationOptions,
): BrandSegmentationResult<QueriesRow>
export function analyzeBrandSegmentation<T extends BrandSegmentationRow>(
  keywords: T[],
  options: BrandSegmentationOptions,
): BrandSegmentationResult<T>
export function analyzeBrandSegmentation<T extends BrandSegmentationRow>(
  keywords: T[],
  options: BrandSegmentationOptions,
): BrandSegmentationResult<T> {
  const { minImpressions = 10 } = options
  const pattern = requireBrandRegex(options)
  const brandRegex = compileBrandRegExp(pattern)
  const foldDiacritics = isAsciiPattern(pattern)

  const brand: T[] = []
  const nonBrand: T[] = []
  let brandClicks = 0
  let nonBrandClicks = 0
  let brandImpressions = 0
  let nonBrandImpressions = 0

  for (const row of keywords) {
    const impressions = num(row.impressions)
    if (impressions < minImpressions)
      continue

    const clicks = num(row.clicks)
    const terms = row.variants?.length
      ? row.variants
      : [row.query ?? row.keyword ?? '']
    const isBrand = terms.some(query => brandRegex.test(foldDiacritics ? foldLatinDiacritics(query) : query.toLowerCase()))

    if (isBrand) {
      brand.push(row)
      brandClicks += clicks
      brandImpressions += impressions
    }
    else {
      nonBrand.push(row)
      nonBrandClicks += clicks
      nonBrandImpressions += impressions
    }
  }

  const totalClicks = brandClicks + nonBrandClicks

  return {
    brand,
    nonBrand,
    summary: {
      brandClicks,
      nonBrandClicks,
      brandShare: totalClicks > 0 ? brandClicks / totalClicks : 0,
      brandImpressions,
      nonBrandImpressions,
    },
  }
}

export const brandAnalyzer = defineAnalyzer<AnalysisParams, Row, BrandResultRow[]>({
  id: 'brand',

  buildSql(params) {
    const regex = requireBrandRegex(params)
    const queryExpr = isAsciiPattern(regex) ? foldLatinDiacriticsSql('query') : 'LOWER(query)'
    const { startDate, endDate } = periodOf(params)
    const minImpressions = params.minImpressions ?? 10
    const limit = params.limit ?? 10000

    const sql = `
    WITH agg AS (
      SELECT
        query,
        url AS page,
        ${METRIC_EXPR.clicks} AS clicks,
        ${METRIC_EXPR.impressions} AS impressions,
        ${METRIC_EXPR.ctr} AS ctr,
        ${METRIC_EXPR.position} AS position
      FROM read_parquet({{FILES}}, union_by_name = true)
      WHERE date >= ? AND date <= ?
      GROUP BY query, url
      HAVING SUM(impressions) >= ?
    ),
    segmented AS (
      SELECT
        query, page, clicks, impressions, ctr, position,
        CASE WHEN regexp_matches(${queryExpr}, ?) THEN 'brand' ELSE 'non-brand' END AS segment
      FROM agg
    )
    SELECT
      query, page, clicks, impressions, ctr, position, segment,
      SUM(CASE WHEN segment = 'brand' THEN clicks ELSE 0 END) OVER () AS brandClicks,
      SUM(CASE WHEN segment = 'brand' THEN 0 ELSE clicks END) OVER () AS nonBrandClicks,
      SUM(CASE WHEN segment = 'brand' THEN impressions ELSE 0 END) OVER () AS brandImpressions,
      SUM(CASE WHEN segment = 'brand' THEN 0 ELSE impressions END) OVER () AS nonBrandImpressions,
      ${TOTAL_COUNT_SELECT}
    FROM segmented
    ORDER BY clicks DESC
    ${paginateClause({ limit, offset: params.offset })}
  `

    return {
      sql,
      params: [startDate, endDate, minImpressions, regex],
      current: { table: 'page_queries', partitions: enumeratePartitions(startDate, endDate) },
    }
  },

  reduceSql(rows) {
    const arr = Array.isArray(rows) ? rows : []
    const normalized: BrandResultRow[] = arr.map(r => ({
      query: str(r.query),
      page: r.page == null ? undefined : str(r.page),
      clicks: num(r.clicks),
      impressions: num(r.impressions),
      ctr: num(r.ctr),
      position: num(r.position),
      segment: str(r.segment) as 'brand' | 'non-brand',
    }))
    // The window sums run before LIMIT, so the summary covers every row.
    const first = arr[0]
    const brandClicks = num(first?.brandClicks)
    const nonBrandClicks = num(first?.nonBrandClicks)
    const totalClicks = brandClicks + nonBrandClicks
    return {
      results: normalized,
      meta: {
        total: totalCountOf(arr),
        returned: normalized.length,
        summary: {
          brandClicks,
          nonBrandClicks,
          brandShare: totalClicks > 0 ? brandClicks / totalClicks : 0,
          brandImpressions: num(first?.brandImpressions),
          nonBrandImpressions: num(first?.nonBrandImpressions),
        },
      },
    }
  },

  buildRows(params) {
    return {
      queries: queriesQueryState(periodOf(params), fetchBudgetOf(params)),
    }
  },

  reduceRows(rows, params) {
    const keywords = (Array.isArray(rows) ? rows : []) as unknown as QueriesRow[]
    const result = analyzeBrandSegmentation(keywords, {
      brandTerms: params.brandTerms,
      brandPattern: params.brandPattern,
      minImpressions: params.minImpressions,
    })
    const segmented = [
      ...result.brand.map(r => ({ ...r, segment: 'brand' as const })),
      ...result.nonBrand.map(r => ({ ...r, segment: 'non-brand' as const })),
    ] as BrandResultRow[]
    const paged = paginateSortedInMemory(
      segmented,
      { limit: params.limit, offset: params.offset },
      (left, right) => right.clicks - left.clicks,
    )
    return {
      results: paged,
      meta: { total: segmented.length, returned: paged.length, summary: result.summary },
    }
  },
})
