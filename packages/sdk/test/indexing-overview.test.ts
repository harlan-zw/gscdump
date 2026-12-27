import type { IndexingDiagnosisActionId, IndexingDiagnosisReason, IndexingOverviewInput, TrustGateInput } from '../src/indexing'
import { describe, expect, it, vi } from 'vitest'
import {
  buildIndexingOverviewModel,
  classifyCurrentSitemapDrop,
  compareCurrentSitemapScope,
  computeTrustGate,
  countInspectionStages,
  indexingActionForIssue,
  isTrustDegraded,
  sitemapHistoryCollapsed,
} from '../src/indexing'

const now = new Date('2026-10-02T14:00:00Z')

const gateInput: TrustGateInput = {
  connected: true,
  inspectedCount: 100,
  totalUrls: 100,
  indexingStatus: 'complete',
  sitemapsPending: false,
  noSitemapsSubmitted: false,
  liveness: null,
  lastDownloadedAt: now.toISOString(),
  sitemapCollapsed: false,
  now,
}

const staleDownload = '2026-09-25T13:43:01.441Z'
const failedProbe = { status: 'error', statusCode: 503 } as const

describe('computeTrustGate', () => {
  it('checks setup before liveness', () => {
    expect(computeTrustGate({ ...gateInput, connected: false, liveness: failedProbe }).state).toBe('not_connected')
    expect(computeTrustGate({ ...gateInput, noSitemapsSubmitted: true, liveness: { status: 'reachable' } }))
      .toEqual({ state: 'no_sitemap', reason: 'Sitemap is reachable but not submitted in Search Console.' })
    expect(computeTrustGate({ ...gateInput, liveness: { status: 'error', statusCode: 404 } }).state).toBe('no_sitemap')
  })

  // Ported from request-indexing `shared/trust-gate.test.ts`.
  it('attributes the wait to Google only when its sitemap report is pending', () => {
    expect(computeTrustGate({ ...gateInput, inspectedCount: 0, totalUrls: 0, sitemapsPending: true }))
      .toMatchObject({ state: 'pending', reason: 'Sitemap is submitted and waiting for Google to parse it.' })
  })

  // request-indexing returns `broken` here, before inspection starts. nuxtseo.com
  // waits for an inspection first, and that rule is kept.
  it('keeps a corroborated probe failure pending until the first inspection', () => {
    expect(computeTrustGate({ ...gateInput, inspectedCount: 0, totalUrls: 0, indexingStatus: 'pending', lastDownloadedAt: staleDownload, liveness: failedProbe }).state).toBe('pending')
  })

  it('reads a partial sync as data and other statuses as still syncing', () => {
    expect(computeTrustGate({ ...gateInput, indexingStatus: 'partial' }).state).toBe('ok')
    expect(computeTrustGate({ ...gateInput, indexingStatus: 'pending' }).state).toBe('pending')
  })

  it('needs corroboration before a probe failure turns red', () => {
    expect(computeTrustGate({ ...gateInput, liveness: failedProbe }).state).toBe('blip')
    expect(computeTrustGate({ ...gateInput, liveness: failedProbe, lastDownloadedAt: staleDownload }).state).toBe('broken')
    expect(computeTrustGate({ ...gateInput, liveness: { status: 'timeout' }, sitemapCollapsed: true }))
      .toEqual({ state: 'broken', reason: 'Sitemap is timing out, so indexing cannot be confirmed.' })
  })

  // gscdump.com runs no probe and demotes a stale download to `blip`. nuxtseo.com
  // reads it as `unknown`, and that rule is kept.
  it('cannot confirm an unprobed Site with corroborated stored evidence', () => {
    expect(computeTrustGate({ ...gateInput, lastDownloadedAt: staleDownload }).state).toBe('unknown')
    expect(computeTrustGate(gateInput).state).toBe('ok')
    expect(isTrustDegraded('unknown')).toBe(true)
    expect(isTrustDegraded('ok')).toBe(false)
  })
})

// nuxtseo.com handed date-ascending counts to helpers that read newest first, so
// a growing Site read as a collapse. gscdump.com fixed the order. The helpers
// now take dated points and order them themselves.
describe('sitemap count history', () => {
  const growth = [
    { date: '2026-09-01', urlCount: 4 },
    { date: '2026-09-02', urlCount: 500 },
    { date: '2026-09-03', urlCount: 1000 },
  ]
  const collapse = [
    { date: '2026-09-03', urlCount: 30 },
    { date: '2026-09-01', urlCount: 1000 },
    { date: '2026-09-02', urlCount: 990 },
  ]

  it('never reads growth as a collapse, in any input order', () => {
    expect(sitemapHistoryCollapsed(growth)).toBe(false)
    expect(sitemapHistoryCollapsed(growth.toReversed())).toBe(false)
    expect(compareCurrentSitemapScope(growth)).toEqual({ current: 1000, highWater: 500, collapsed: false })
  })

  it('finds a drop below 20% of the earlier peak', () => {
    expect(sitemapHistoryCollapsed(collapse)).toBe(true)
    expect(compareCurrentSitemapScope(collapse)).toEqual({ current: 30, highWater: 1000, collapsed: true })
    expect(classifyCurrentSitemapDrop([...collapse, { date: '2026-08-31', urlCount: 1000 }])).toMatchObject({ _tag: 'awaiting_confirmation', current: 30 })
  })

  it('does not treat a positive rolling-feed drop as a collapse', () => {
    expect(sitemapHistoryCollapsed(collapse, { isNewsSitemap: true })).toBe(false)
    expect(compareCurrentSitemapScope(collapse, { rollingFeed: true })).toEqual({ current: 30, highWater: 1000, collapsed: false })
    expect(classifyCurrentSitemapDrop([...collapse, { date: '2026-08-31', urlCount: 1000 }], { rollingFeed: true })).toEqual({ _tag: 'none' })
  })
})

describe('countInspectionStages', () => {
  const rows = [
    { verdict: 'PASS' },
    { verdict: 'NEUTRAL', pageFetchState: 'SUCCESSFUL', indexingState: 'INDEXING_ALLOWED', robotsTxtState: 'ALLOWED' },
    { verdict: 'NEUTRAL', pageFetchState: 'SUCCESSFUL', indexingState: 'INDEXING_ALLOWED', robotsTxtState: 'DISALLOWED' },
    { verdict: 'NEUTRAL', lastCrawlTime: '2026-09-01T00:00:00Z', pageFetchState: 'SERVER_ERROR' },
    { verdict: 'NEUTRAL' },
  ]

  it('counts each stage from complete rows', () => {
    expect(countInspectionStages({ urls: rows, pagination: { total: 5, hasMore: false }, inspectedCount: 5 }))
      .toEqual({ _tag: 'available', inspected: 5, crawled: 4, indexable: 2, indexed: 1 })
  })

  it('keeps crawled-not-indexed URLs with missing or unspecified indexability signals in Indexable', () => {
    const crawledNotIndexedRows = [
      { verdict: 'PASS', lastCrawlTime: '2026-09-01T00:00:00Z' },
      { verdict: 'NEUTRAL', lastCrawlTime: '2026-09-01T00:00:00Z', pageFetchState: 'SUCCESSFUL', indexingState: 'INDEXING_STATE_UNSPECIFIED', coverageState: 'Crawled - currently not indexed' },
      { verdict: 'NEUTRAL', lastCrawlTime: '2026-09-01T00:00:00Z', pageFetchState: null, indexingState: null, coverageState: 'Crawled - currently not indexed' },
      { verdict: 'NEUTRAL', lastCrawlTime: '2026-09-01T00:00:00Z', pageFetchState: 'PAGE_FETCH_STATE_UNSPECIFIED', indexingState: null },
      { verdict: 'NEUTRAL', lastCrawlTime: '2026-09-01T00:00:00Z', pageFetchState: 'SUCCESSFUL', indexingState: 'BLOCKED_BY_META_TAG' },
      { verdict: 'NEUTRAL', lastCrawlTime: '2026-09-01T00:00:00Z', pageFetchState: 'SUCCESSFUL', indexingState: 'INDEXING_ALLOWED', coverageState: 'Soft 404' },
      { verdict: 'NEUTRAL', lastCrawlTime: '2026-09-01T00:00:00Z', pageFetchState: 'ACCESS_FORBIDDEN', coverageState: 'Blocked due to access forbidden (403)' },
    ]
    expect(countInspectionStages({ urls: crawledNotIndexedRows, pagination: { total: 7, hasMore: false }, inspectedCount: 7 }))
      .toEqual({ _tag: 'available', inspected: 7, crawled: 7, indexable: 4, indexed: 1 })
  })

  // Ported from gscdump.com `tests/indexing-snapshot-counts.test.ts`.
  it('refuses a partial page and a population mismatch', () => {
    expect(countInspectionStages({ urls: rows, pagination: { total: 1000, hasMore: true }, inspectedCount: 200 }))
      .toEqual({ _tag: 'unavailable', reason: 'partial_rows' })
    expect(countInspectionStages({ urls: rows, pagination: { total: 5, hasMore: false }, inspectedCount: 200 }))
      .toEqual({ _tag: 'unavailable', reason: 'scope_mismatch' })
  })
})

interface TestDiagnosis {
  reason: IndexingDiagnosisReason
  recommendedActions: Array<{ id: IndexingDiagnosisActionId, title: string }>
}

function diagnosis(reason: IndexingDiagnosisReason, ...ids: IndexingDiagnosisActionId[]): TestDiagnosis {
  return { reason, recommendedActions: ids.map(id => ({ id, title: id })) }
}

const overviewInput: IndexingOverviewInput = {
  totalUrls: 200,
  indexed: 187,
  issues: [
    { type: 'discovered_not_indexed', label: 'Discovered, not indexed', count: 5, severity: 'warning' },
    { type: 'crawled_not_indexed', label: 'Crawled, not indexed', count: 5, severity: 'warning' },
    { type: 'unknown_to_google', label: 'Unknown to Google', count: 3 },
    { type: 'not_indexed', label: 'Not indexed', count: 13 },
  ],
  indexingStatus: 'complete',
  inspectedCount: 200,
  sitemapTotal: 200,
  sitemapHistory: [{ date: '2026-09-01', urlCount: 4 }, { date: '2026-09-02', urlCount: 200 }],
  stages: { _tag: 'available', inspected: 200, crawled: 195, indexable: 190, indexed: 187 },
  trust: { state: 'ok', reason: 'Google is indexing the pages it discovers.' },
}

describe('buildIndexingOverviewModel', () => {
  it('waits without diagnosing while setup is pending', () => {
    const diagnose = vi.fn()
    const model = buildIndexingOverviewModel({ ...overviewInput, trust: { state: 'not_connected', reason: 'Search Console is not connected.' } }, diagnose)
    expect(model).toEqual({ _tag: 'waiting', state: 'not_connected', reason: 'Search Console is not connected.', progress: { inspected: 200, total: 200 } })
    expect(diagnose).not.toHaveBeenCalled()
  })

  it('shows a trust failure, then a collapsed sitemap scope, before any diagnosis', () => {
    const diagnose = vi.fn()
    expect(buildIndexingOverviewModel({ ...overviewInput, trust: { state: 'broken', reason: 'x' } }, diagnose)._tag).toBe('trust_failure')
    const collapsed = buildIndexingOverviewModel({ ...overviewInput, sitemapHistory: [{ date: '2026-09-02', urlCount: 30 }, { date: '2026-09-01', urlCount: 1000 }] }, diagnose)
    expect(collapsed).toMatchObject({ _tag: 'verify_scope', current: 30, highWater: 1000 })
    expect(diagnose).not.toHaveBeenCalled()
  })

  it('holds a clean diagnosis as partial scope until every sitemap URL is inspected', () => {
    const model = buildIndexingOverviewModel({ ...overviewInput, sitemapTotal: 1377, indexingStatus: 'partial' }, () => diagnosis('none'))
    expect(model).toMatchObject({ _tag: 'partial_scope', reason: '200 of 1,377 sitemap URLs are inspected. Keep collecting evidence before calling coverage complete.' })
  })

  // Ported from gscdump.com `tests/indexing-snapshot-counts.test.ts`: the
  // diagnostic numerator and denominator stay paired.
  it('pairs every count with the inspected denominator and leads with the aligned action', () => {
    const model = buildIndexingOverviewModel(overviewInput, () => diagnosis('discovered_not_crawled', 'run-url-level-triage', 'strengthen-crawl-priority'))
    if (model._tag !== 'diagnosis')
      throw new Error(`expected a diagnosis, got ${model._tag}`)
    expect(model.scope).toMatchObject({ inspected: 200, indexedLabel: '187 of 200 inspected', complete: true })
    expect(model.counts.slice(0, 2)).toEqual([
      { id: 'indexed', value: 187, label: '187 of 200 inspected' },
      { id: 'not-indexed', value: 13, label: '13 of 200 inspected' },
    ])
    expect(model.primaryAction).toMatchObject({ engineActionId: 'strengthen-crawl-priority', issueType: 'discovered_not_indexed', buttonLabel: 'Review uncrawled URLs' })
    expect(model.reasonGroups.map(group => group.id)).toEqual(['discovery', 'selection', 'unknown'])
    expect(model.stages).toMatchObject({ _tag: 'available', largestLoss: { from: 'Inspected', to: 'Crawled', count: 5 } })
  })

  it('drops the stages when their population differs from the counted summary', () => {
    const model = buildIndexingOverviewModel({ ...overviewInput, stages: { _tag: 'available', inspected: 1000, crawled: 900, indexable: 800, indexed: 564 } }, () => diagnosis('discovered_not_crawled'))
    expect(model).toMatchObject({ _tag: 'diagnosis', stages: { _tag: 'unavailable', reason: 'scope_mismatch' }, primaryAction: null })
  })

  it('carries a blip as a note on the diagnosis', () => {
    const model = buildIndexingOverviewModel({ ...overviewInput, trust: { state: 'blip', reason: 'Could not reach the sitemap just now, retrying.' } }, () => diagnosis('crawl_blocked'))
    expect(model).toMatchObject({ _tag: 'diagnosis', trustNote: 'Could not reach the sitemap just now, retrying.' })
  })

  it('accounts for unexplained not_indexed URLs instead of hiding them', () => {
    const onlyGeneric = buildIndexingOverviewModel({
      ...overviewInput,
      totalUrls: 100,
      indexed: 88,
      inspectedCount: 100,
      sitemapTotal: 100,
      issues: [{ type: 'not_indexed', label: 'Not indexed', count: 12, severity: 'error' }],
      stages: { _tag: 'available', inspected: 100, crawled: 100, indexable: 100, indexed: 88 },
    }, () => diagnosis('not_indexed_unspecified', 'run-url-level-triage'))
    if (onlyGeneric._tag !== 'diagnosis')
      throw new Error(`expected a diagnosis, got ${onlyGeneric._tag}`)
    expect(onlyGeneric.reasonGroups).toEqual([{
      id: 'other',
      label: 'Other indexing reasons',
      countLabel: '12 of 100 inspected',
      reasons: [{
        issueType: 'not_indexed',
        label: 'Not indexed',
        count: 12,
        countLabel: '12 of 100 inspected',
        severity: 'error',
      }],
    }])

    const partialBreakdown = buildIndexingOverviewModel({
      ...overviewInput,
      totalUrls: 200,
      indexed: 180,
      issues: [
        { type: 'crawled_not_indexed', label: 'Crawled, not indexed', count: 8, severity: 'error' },
        { type: 'discovered_not_indexed', label: 'Discovered, not indexed', count: 5, severity: 'warning' },
        { type: 'not_indexed', label: 'Not indexed', count: 20, severity: 'error' },
      ],
    }, () => diagnosis('crawled_not_indexed_quality_selection', 'improve-or-consolidate-content'))
    if (partialBreakdown._tag !== 'diagnosis')
      throw new Error(`expected a diagnosis, got ${partialBreakdown._tag}`)
    const accountedTotal = partialBreakdown.reasonGroups
      .flatMap(group => group.reasons)
      .reduce((sum, reason) => sum + reason.count, 0)
    expect(accountedTotal).toBe(20)
    expect(partialBreakdown.reasonGroups.find(group => group.id === 'other')?.reasons)
      .toEqual([expect.objectContaining({ issueType: 'not_indexed', count: 7 })])
  })

  it('keeps all non-indexed reason groups and reasons without truncating past three', () => {
    const model = buildIndexingOverviewModel({
      ...overviewInput,
      totalUrls: 200,
      indexed: 170,
      issues: [
        { type: 'not_found', label: '404 Not Found', count: 4, severity: 'error' },
        { type: 'server_error', label: 'Server error', count: 3, severity: 'error' },
        { type: 'access_forbidden', label: 'Blocked: forbidden (403)', count: 2, severity: 'error' },
        { type: 'blocked_4xx', label: 'Blocked: other 4xx', count: 1, severity: 'error' },
        { type: 'discovered_not_indexed', label: 'Discovered, not indexed', count: 6, severity: 'warning' },
        { type: 'alternate_canonical', label: 'Alternate page with canonical', count: 5, severity: 'info' },
        { type: 'crawled_not_indexed', label: 'Crawled, not indexed', count: 4, severity: 'error' },
        { type: 'unknown_to_google', label: 'Unknown to Google', count: 3, severity: 'warning' },
        { type: 'redirect', label: 'Redirect', count: 2, severity: 'info' },
        { type: 'stale_crawl', label: 'Not crawled in 30+ days', count: 40, severity: 'info' },
        { type: 'not_indexed', label: 'Not indexed', count: 30, severity: 'error' },
      ],
    }, () => diagnosis('crawl_blocked', 'fix-crawl-access'))
    if (model._tag !== 'diagnosis')
      throw new Error(`expected a diagnosis, got ${model._tag}`)
    expect(model.reasonGroups).toHaveLength(6)
    expect(model.reasonGroups.find(group => group.id === 'crawl_fetch')?.reasons).toHaveLength(4)
    const reasonTotal = model.reasonGroups
      .flatMap(group => group.reasons)
      .reduce((sum, reason) => sum + reason.count, 0)
    expect(reasonTotal).toBe(30)
  })

  it('counts disjoint redirect and sitemap_redirect without synthesizing a phantom remainder', () => {
    const exact = buildIndexingOverviewModel({
      ...overviewInput,
      totalUrls: 200,
      indexed: 180,
      issues: [
        { type: 'crawled_not_indexed', label: 'Crawled, not indexed', count: 10, severity: 'warning' },
        { type: 'redirect', label: 'Redirect', count: 6, severity: 'info' },
        { type: 'sitemap_redirect', label: 'Sitemap redirect', count: 4, severity: 'warning' },
        { type: 'not_indexed', label: 'Not indexed', count: 20, severity: 'error' },
      ],
    }, () => diagnosis('crawled_not_indexed_quality_selection', 'improve-or-consolidate-content'))
    if (exact._tag !== 'diagnosis')
      throw new Error(`expected a diagnosis, got ${exact._tag}`)

    const otherGroup = exact.reasonGroups.find(group => group.id === 'other')
    expect(otherGroup).toEqual({
      id: 'other',
      label: 'Other indexing reasons',
      countLabel: '10 of 200 inspected',
      reasons: [
        { issueType: 'redirect', label: 'Redirect', count: 6, countLabel: '6 of 200 inspected', severity: 'info' },
        { issueType: 'sitemap_redirect', label: 'Sitemap redirect', count: 4, countLabel: '4 of 200 inspected', severity: 'warning' },
      ],
    })
    const exactTotal = exact.reasonGroups
      .flatMap(group => group.reasons)
      .reduce((sum, reason) => sum + reason.count, 0)
    expect(exactTotal).toBe(20)
    expect(exact.counts.find(count => count.id === 'not_indexed')).toBeUndefined()

    const withRemainder = buildIndexingOverviewModel({
      ...overviewInput,
      totalUrls: 200,
      indexed: 175,
      issues: [
        { type: 'crawled_not_indexed', label: 'Crawled, not indexed', count: 10, severity: 'warning' },
        { type: 'redirect', label: 'Redirect', count: 6, severity: 'info' },
        { type: 'sitemap_redirect', label: 'Sitemap redirect', count: 4, severity: 'warning' },
        { type: 'not_indexed', label: 'Not indexed', count: 25, severity: 'error' },
      ],
    }, () => diagnosis('crawled_not_indexed_quality_selection', 'improve-or-consolidate-content'))
    if (withRemainder._tag !== 'diagnosis')
      throw new Error(`expected a diagnosis, got ${withRemainder._tag}`)

    expect(withRemainder.reasonGroups.find(group => group.id === 'other')).toEqual({
      id: 'other',
      label: 'Other indexing reasons',
      countLabel: '15 of 200 inspected',
      reasons: [
        { issueType: 'redirect', label: 'Redirect', count: 6, countLabel: '6 of 200 inspected', severity: 'info' },
        { issueType: 'not_indexed', label: 'Other not indexed', count: 5, countLabel: '5 of 200 inspected', severity: 'error' },
        { issueType: 'sitemap_redirect', label: 'Sitemap redirect', count: 4, countLabel: '4 of 200 inspected', severity: 'warning' },
      ],
    })
  })

  it('keeps disjoint redirect intact when overlapping signal issues push total issues above not indexed', () => {
    const model = buildIndexingOverviewModel({
      ...overviewInput,
      totalUrls: 200,
      indexed: 180,
      issues: [
        { type: 'crawled_not_indexed', label: 'Crawled, not indexed', count: 12, severity: 'warning' },
        { type: 'redirect', label: 'Redirect', count: 4, severity: 'info' },
        { type: 'sitemap_redirect', label: 'Sitemap redirect', count: 4, severity: 'warning' },
        { type: 'canonical_mismatch', label: 'Canonical mismatch', count: 15, severity: 'warning' },
        { type: 'noindex', label: 'Excluded by noindex', count: 5, severity: 'info' },
        { type: 'not_indexed', label: 'Not indexed', count: 20, severity: 'error' },
      ],
    }, () => diagnosis('canonical_or_indexability_blocked', 'align-indexability-signals'))
    if (model._tag !== 'diagnosis')
      throw new Error(`expected a diagnosis, got ${model._tag}`)

    expect(model.reasonGroups.find(group => group.id === 'other')).toEqual({
      id: 'other',
      label: 'Other indexing reasons',
      countLabel: '8 of 200 inspected',
      reasons: [
        { issueType: 'redirect', label: 'Redirect', count: 4, countLabel: '4 of 200 inspected', severity: 'info' },
        { issueType: 'sitemap_redirect', label: 'Sitemap redirect', count: 4, countLabel: '4 of 200 inspected', severity: 'warning' },
      ],
    })
  })

  it('reconciles legacy overlapping redirect and sitemap_redirect without double-counting or phantom remainder', () => {
    const partialOverlap = buildIndexingOverviewModel({
      ...overviewInput,
      totalUrls: 200,
      indexed: 180,
      issues: [
        { type: 'crawled_not_indexed', label: 'Crawled, not indexed', count: 10, severity: 'warning' },
        { type: 'redirect', label: 'Redirect', count: 10, severity: 'info' },
        { type: 'sitemap_redirect', label: 'Sitemap redirect', count: 4, severity: 'warning' },
        { type: 'not_indexed', label: 'Not indexed', count: 20, severity: 'error' },
      ],
    }, () => diagnosis('crawled_not_indexed_quality_selection', 'improve-or-consolidate-content'))
    if (partialOverlap._tag !== 'diagnosis')
      throw new Error(`expected a diagnosis, got ${partialOverlap._tag}`)

    expect(partialOverlap.reasonGroups.find(group => group.id === 'other')).toEqual({
      id: 'other',
      label: 'Other indexing reasons',
      countLabel: '10 of 200 inspected',
      reasons: [
        { issueType: 'redirect', label: 'Redirect', count: 6, countLabel: '6 of 200 inspected', severity: 'info' },
        { issueType: 'sitemap_redirect', label: 'Sitemap redirect', count: 4, countLabel: '4 of 200 inspected', severity: 'warning' },
      ],
    })
    const partialTotal = partialOverlap.reasonGroups
      .flatMap(group => group.reasons)
      .reduce((sum, reason) => sum + reason.count, 0)
    expect(partialTotal).toBe(20)
    expect(partialOverlap.counts).toEqual(expect.arrayContaining([
      { id: 'redirect', value: 6, label: '6 of 200 inspected' },
      { id: 'sitemap_redirect', value: 4, label: '4 of 200 inspected' },
    ]))

    const fullOverlap = buildIndexingOverviewModel({
      ...overviewInput,
      totalUrls: 50,
      indexed: 0,
      inspectedCount: 50,
      sitemapTotal: 50,
      stages: { _tag: 'available', inspected: 50, crawled: 50, indexable: 0, indexed: 0 },
      issues: [
        { type: 'redirect', label: 'Redirect', count: 50, severity: 'info' },
        { type: 'sitemap_redirect', label: 'Sitemap redirect', count: 50, severity: 'warning' },
        { type: 'not_indexed', label: 'Not indexed', count: 50, severity: 'error' },
      ],
    }, () => diagnosis('mixed_indexing_failure', 'run-url-level-triage'))
    if (fullOverlap._tag !== 'diagnosis')
      throw new Error(`expected a diagnosis, got ${fullOverlap._tag}`)

    expect(fullOverlap.reasonGroups).toEqual([{
      id: 'other',
      label: 'Other indexing reasons',
      countLabel: '50 of 50 inspected',
      reasons: [
        { issueType: 'sitemap_redirect', label: 'Sitemap redirect', count: 50, countLabel: '50 of 50 inspected', severity: 'warning' },
      ],
    }])

    const smallerRedirect = buildIndexingOverviewModel({
      ...overviewInput,
      totalUrls: 100,
      indexed: 85,
      inspectedCount: 100,
      sitemapTotal: 100,
      stages: { _tag: 'available', inspected: 100, crawled: 100, indexable: 85, indexed: 85 },
      issues: [
        { type: 'crawled_not_indexed', label: 'Crawled, not indexed', count: 10, severity: 'warning' },
        { type: 'redirect', label: 'Redirect', count: 3, severity: 'info' },
        { type: 'sitemap_redirect', label: 'Sitemap redirect', count: 5, severity: 'warning' },
        { type: 'not_indexed', label: 'Not indexed', count: 15, severity: 'error' },
      ],
    }, () => diagnosis('crawled_not_indexed_quality_selection', 'improve-or-consolidate-content'))
    if (smallerRedirect._tag !== 'diagnosis')
      throw new Error(`expected a diagnosis, got ${smallerRedirect._tag}`)

    expect(smallerRedirect.reasonGroups.find(group => group.id === 'other')).toEqual({
      id: 'other',
      label: 'Other indexing reasons',
      countLabel: '8 of 100 inspected',
      reasons: [
        { issueType: 'sitemap_redirect', label: 'Sitemap redirect', count: 5, countLabel: '5 of 100 inspected', severity: 'warning' },
        { issueType: 'redirect', label: 'Redirect', count: 3, countLabel: '3 of 100 inspected', severity: 'info' },
      ],
    })
  })
})

describe('indexingActionForIssue', () => {
  it('finds the action that addresses an issue type', () => {
    const found = diagnosis('mixed_indexing_failure', 'fix-crawl-access', 'align-indexability-signals')
    expect(indexingActionForIssue(found, 'soft_404')?.id).toBe('fix-crawl-access')
    expect(indexingActionForIssue(found, 'alternate_canonical')?.id).toBe('align-indexability-signals')
    expect(indexingActionForIssue(found, 'unknown_to_google')).toBeUndefined()
  })
})
