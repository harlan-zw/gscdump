// The actionable issue rows of one indexing reading.
//
// Ported from nuxtseo.com `layers/pro/gsc/shared/site-indexing-issues.ts`.
// request-indexing holds the same rules in its own copy.
//
// Only rows a user can act on. The "Expected behaviour" group in
// `./indexing-issues` (noindex, redirect, alternate canonical) is absent on
// purpose: a row that offers to fix an intentional redirect is noise.

import type { IndexingTrendReading } from './readings'

export type SiteIndexingIssuePoint = Pick<IndexingTrendReading, 'issues' | 'coverage' | 'signals' | 'coverageStates'>

export interface SiteIndexingIssue {
  /** Kebab-case row id, such as `crawled-not-indexed`. */
  id: string
  label: string
  count: number
  /** The URLs list filter that shows this row's URLs. */
  filter: { key: 'issue' | 'facet', value: string }
}

// Tuple: [id, label, rank, bucket (0=issues, 1=coverage, 2=signals), field, hasCoverageCount, isFacet?]
type IssueSpec = readonly [string, string, 0 | 1, 0 | 1 | 2, string, 0 | 1, 1?]

const BUCKETS = ['issues', 'coverage', 'signals'] as const

const ISSUE_SPECS: readonly IssueSpec[] = [
  ['server-error', 'Server error', 0, 0, 'serverError', 1],
  ['access-forbidden', 'Blocked: forbidden (403)', 0, 0, 'accessForbidden', 1],
  ['access-denied', 'Blocked: unauthorized (401)', 0, 0, 'accessDenied', 1],
  ['blocked-4xx', 'Blocked: other 4xx', 0, 0, 'blocked4xx', 1],
  ['redirect-error', 'Redirect error', 0, 0, 'redirectError', 1],
  ['crawl-error', 'Crawl error', 0, 0, 'crawlError', 0],
  ['not-found', 'Not found', 0, 0, 'notFound', 1],
  ['soft-404', 'Soft 404', 0, 0, 'soft404', 1],
  ['crawled-not-indexed', 'Crawled, not indexed', 0, 1, 'crawledNotIndexed', 1],
  ['discovered-not-indexed', 'Discovered, not crawled', 1, 1, 'discoveredNotCrawled', 1],
  ['unknown-to-google', 'Unknown to Google', 1, 1, 'unknownToGoogle', 1],
  ['blocked-robots', 'Blocked by robots.txt', 1, 0, 'blockedByRobots', 1],
  ['rich-results', 'Rich result errors', 1, 2, 'richResultsFail', 0, 1],
]

/** The positive-count issue rows of one reading: failures first, then larger counts. */
export function getSiteIndexingIssues(point: SiteIndexingIssuePoint | null | undefined): SiteIndexingIssue[] {
  if (!point)
    return []

  const counts = point.coverageStates?._tag === 'counted' ? point.coverageStates.counts as Record<string, number | undefined> : undefined
  const out: Array<SiteIndexingIssue & { rank: number }> = []
  for (const [id, label, rank, bucketIdx, field, hasCoverage, isFacet] of ISSUE_SPECS) {
    const value = id.replaceAll('-', '_')
    const group = point[BUCKETS[bucketIdx]] as Record<string, number | undefined> | undefined
    const n = group?.[field] ?? (hasCoverage ? counts?.[value] : undefined) ?? 0
    if (n > 0)
      out.push({ id, label, count: n, rank, filter: { key: isFacet ? 'facet' : 'issue', value } })
  }
  return out
    .sort((a, b) => a.rank - b.rank || b.count - a.count)
    .map(({ id, label, count, filter }) => ({ id, label, count, filter }))
}
