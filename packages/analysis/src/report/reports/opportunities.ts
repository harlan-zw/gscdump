/**
 * `opportunities` report — surfaces queries we could win cheaply: striking
 * distance (positions 4–20), opportunity-score winners, zero-click queries,
 * and queries migrating between pages.
 *
 * No comparison required; default 28d.
 */

import type { AnalysisResult } from '@gscdump/engine/analysis-types'
import type { ReportFinding, ReportSection } from '@gscdump/engine/report'
import { defineReport } from '@gscdump/engine/report'
import { reportRows, resultTotal, sectionArtifact, sectionCoverage, truncation } from '../sections'

export interface OpportunitiesReportParams {
  maxFindings?: number
}

const DEFAULT_MAX = 5

export const opportunitiesReport = defineReport<OpportunitiesReportParams>({
  id: 'opportunities',
  description: 'Striking-distance, low-CTR, and query-migration opportunities.',
  defaultPeriod: 'last-28d',
  defaultComparison: 'none',
  argsSpec: {
    'max-findings': { type: 'number', description: 'Cap findings per section', default: DEFAULT_MAX },
  },
  plan: (_params, window) => {
    const dates = { startDate: window.start, endDate: window.end }
    return [
      { key: 'striking', type: 'striking-distance', params: { ...dates, limit: 100 }, required: true, feeds: ['striking-distance', 'opportunity-pages'] },
      { key: 'opportunity', type: 'opportunity', params: { ...dates, limit: 100 }, feeds: ['low-ctr', 'opportunity-pages'] },
      { key: 'zero-click', type: 'zero-click', params: { ...dates, limit: 100 }, feeds: ['zero-click', 'opportunity-pages'] },
      { key: 'query-migration', type: 'query-migration', params: { ...dates, limit: 50 } },
    ]
  },
  reduce: (results, ctx) => {
    const max = ctx.params.maxFindings ?? DEFAULT_MAX
    return {
      sections: [
        buildStrikingSection(results.striking, max),
        buildOpportunitySection(results.opportunity, max),
        buildLowCtrQueriesSection(results['zero-click'], max),
        buildMigrationSection(results['query-migration'], max),
        buildPageSection(results, max),
      ],
    }
  },
})

function hasPartialInput(source: AnalysisResult | undefined): boolean {
  return !source || sectionCoverage(source) === 'partial' || resultTotal(source, source.results.length) > source.results.length
}

// The scorer also returns queries whose CTR already meets expectations.
function hasPositiveScore(score: unknown): boolean {
  return typeof score === 'number' && Number.isFinite(score) && score > 0
}

// Each analyzer can flag the same query. Count it once per exact page and once
// per reason. Use analyzer rows before the query sections apply maxFindings.
function buildPageSection(results: Record<string, AnalysisResult>, max: number): ReportSection {
  const sources = [
    [results.striking, 'keyword', 'strikingDistanceCount'],
    [results.opportunity, 'keyword', 'opportunityCount'],
    [results['zero-click'], 'query', 'lowCtrCount'],
  ] as const
  type Reason = typeof sources[number][2]
  const pages = new Map<string, Record<Reason | 'queries', Set<string>>>()
  let partial = false

  for (const [source, key, reason] of sources) {
    if (hasPartialInput(source))
      partial = true
    for (const row of source?.results ?? []) {
      if (reason === 'opportunityCount' && !hasPositiveScore(row.opportunityScore))
        continue
      const page = row.page
      const query = row[key]
      if (typeof page !== 'string' || !page.trim() || typeof query !== 'string' || !query.trim()) {
        partial = true
        continue
      }
      let counts = pages.get(page)
      if (!counts) {
        counts = { queries: new Set(), strikingDistanceCount: new Set(), opportunityCount: new Set(), lowCtrCount: new Set() }
        pages.set(page, counts)
      }
      counts.queries.add(query)
      counts[reason].add(query)
    }
  }

  const ranked = [...pages].sort(([a, left], [b, right]) =>
    right.queries.size - left.queries.size || (a < b ? -1 : a > b ? 1 : 0))
  const findings: ReportFinding[] = ranked.slice(0, max).map(([page, counts]) => {
    const metrics: Record<string, number> = { queryCount: counts.queries.size }
    for (const [source, , reason] of sources) {
      if (source)
        metrics[reason] = counts[reason].size
    }
    return { entity: { kind: 'page', value: page }, metrics }
  })
  return {
    id: 'opportunity-pages',
    title: 'Pages by distinct queries',
    severity: 'info',
    summary: partial ? { magnitudeLabel: 'Incomplete results. Counts include only observed queries.' } : {},
    coverage: partial ? 'partial' : 'full',
    truncated: truncation(pages.size, findings.length),
    findings,
  }
}

interface StrikingRow {
  keyword: string
  page: string | null
  clicks: number
  impressions: number
  ctr: number
  position: number
  potentialClicks: number
}

function buildStrikingSection(res: AnalysisResult | undefined, max: number): ReportSection {
  const rows = reportRows<StrikingRow>(res)
    .sort((a, b) => b.potentialClicks - a.potentialClicks)
  const kept = rows.slice(0, max)
  const findings: ReportFinding[] = kept.map(r => ({
    entity: { kind: 'query', value: r.keyword },
    metrics: { position: r.position, impressions: r.impressions, clicks: r.clicks, potentialClicks: r.potentialClicks },
    why: r.page ? `on ${r.page}` : undefined,
  }))
  const totalPotential = kept.reduce((s, r) => s + r.potentialClicks, 0)
  return {
    id: 'striking-distance',
    title: 'Striking distance',
    severity: 'low',
    summary: { magnitudeLabel: `${Math.round(totalPotential)} potential clicks` },
    findings,
    truncated: truncation(resultTotal(res, rows.length), kept.length),
    coverage: sectionCoverage(res),
    artifact: sectionArtifact(res, 'striking-distance'),
  }
}

interface OpportunityRow {
  keyword: string
  page: string | null
  clicks: number
  impressions: number
  ctr: number
  position: number
  opportunityScore: number
  potentialClicks: number
}

function buildOpportunitySection(res: AnalysisResult | undefined, max: number): ReportSection {
  const rows = reportRows<OpportunityRow>(res)
    .filter(row => hasPositiveScore(row.opportunityScore))
    .sort((a, b) => b.opportunityScore - a.opportunityScore)
  const kept = rows.slice(0, max)
  const findings: ReportFinding[] = kept.map(r => ({
    entity: { kind: 'query', value: r.keyword },
    metrics: {
      opportunityScore: r.opportunityScore,
      ctr: r.ctr,
      position: r.position,
      impressions: r.impressions,
      potentialClicks: r.potentialClicks,
    },
    why: r.page ? `low CTR on ${r.page}` : 'low CTR vs position',
  }))
  return {
    id: 'low-ctr',
    title: 'Underperforming CTR',
    severity: 'low',
    summary: {},
    findings,
    truncated: truncation(rows.length, kept.length),
    coverage: hasPartialInput(res) ? 'partial' : 'full',
    artifact: sectionArtifact(res, 'opportunity'),
  }
}

interface ZeroClickRow {
  query: string
  page: string
  clicks: number
  impressions: number
  ctr: number
  position: number
}

/**
 * The analyzer flags low CTR at a top position, not zero clicks. Say that,
 * with the real numbers, so a row with clicks never reads as "0 clicks".
 */
function zeroClickWhy(r: ZeroClickRow): string {
  const ctr = `${(r.ctr * 100).toFixed(1)}% CTR`
  return `${ctr} at position ${r.position.toFixed(1)} on ${r.page}`
}

function buildLowCtrQueriesSection(res: AnalysisResult | undefined, max: number): ReportSection {
  const rows = reportRows<ZeroClickRow>(res)
    .sort((a, b) => b.impressions - a.impressions)
  const kept = rows.slice(0, max)
  const findings: ReportFinding[] = kept.map(r => ({
    entity: { kind: 'query', value: r.query },
    metrics: { impressions: r.impressions, clicks: r.clicks, position: r.position, ctr: r.ctr },
    why: zeroClickWhy(r),
  }))
  return {
    id: 'zero-click',
    title: 'Low-CTR queries',
    severity: 'info',
    summary: { magnitudeLabel: `${kept.reduce((s, r) => s + r.impressions, 0)} impressions at low CTR` },
    findings,
    truncated: truncation(resultTotal(res, rows.length), kept.length),
    coverage: sectionCoverage(res),
    artifact: sectionArtifact(res, 'zero-click'),
  }
}

interface MigrationRow {
  sourcePage: string
  targetPage: string
  weight: number
  queryCount: number
}

function buildMigrationSection(res: AnalysisResult | undefined, max: number): ReportSection {
  const rows = reportRows<MigrationRow>(res)
    .sort((a, b) => b.weight - a.weight)
  const kept = rows.slice(0, max)
  const findings: ReportFinding[] = kept.map(r => ({
    entity: { kind: 'page', value: r.targetPage },
    metrics: { weight: r.weight, queryCount: r.queryCount },
    why: `migrating from ${r.sourcePage}`,
  }))
  return {
    id: 'query-migration',
    title: 'Query migration',
    severity: 'info',
    summary: {},
    findings,
    truncated: truncation(resultTotal(res, rows.length), kept.length),
    coverage: sectionCoverage(res),
    artifact: sectionArtifact(res, 'query-migration'),
  }
}
