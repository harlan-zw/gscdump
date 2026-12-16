/**
 * `movers` report — comparison-shaped. Surfaces who's rising / declining /
 * within striking distance over a current vs prior window.
 *
 * Plan steps:
 *   - site-change (optional)         — whole Site totals from daily rows
 *   - movers-rising / movers-declining (required) — current vs prior mover rows, one direction each
 *   - decay (optional)               — pages losing clicks
 *   - striking-distance (optional)   — queries on positions 4–20
 */

import type { AnalysisResult } from '@gscdump/engine/analysis-types'
import type { ReportFinding, ReportSection } from '@gscdump/engine/report'
import type { DecayResult } from '../../analyzers/decay'
import type { SiteChange } from '../../analyzers/site-change'
import { defineReport } from '@gscdump/engine/report'
import { hiddenPageDeclines } from '../hidden-page-declines'
import { requireComparisonWindow } from '../require'
import { reportRows, resultTotal, sectionArtifact, sectionCoverage, truncation } from '../sections'

export interface MoversReportParams {
  /** Cap findings per section. Default 5. */
  maxFindings?: number
  /** Lower bound for absolute click change to qualify as "moved". Default 5. */
  minClicksChange?: number
}

const DEFAULT_MAX = 5
const DEFAULT_MIN_CHANGE = 5

export const moversReport = defineReport<MoversReportParams>({
  id: 'movers',
  description: 'Risers, decliners, and striking-distance opportunities over a current vs prior window.',
  defaultPeriod: 'last-7d',
  defaultComparison: 'prev-period',
  argsSpec: {
    'max-findings': { type: 'number', description: 'Cap findings per section', default: DEFAULT_MAX },
    'min-clicks-change': { type: 'number', description: 'Min absolute click change', default: DEFAULT_MIN_CHANGE },
  },
  plan: (_params, window) => {
    const comparison = requireComparisonWindow('movers', window, 'movers report requires a comparison window — pass --vs prev-period')
    const cur = { startDate: window.start, endDate: window.end }
    const prev = { prevStartDate: comparison.start, prevEndDate: comparison.end }
    return [
      // One step per direction: a shared top-N by absolute delta lets large
      // gains crowd every decline out of the page, and the reverse.
      { key: 'movers-rising', type: 'movers', params: { ...cur, ...prev, direction: 'rising', limit: 200 }, required: true, feeds: ['rising'] },
      { key: 'movers-declining', type: 'movers', params: { ...cur, ...prev, direction: 'declining', limit: 200 }, required: true, feeds: ['decliners'] },
      { key: 'site-change', type: 'site-change', params: { ...cur, ...prev }, feeds: ['site-change', 'hidden-page-declines'] },
      { key: 'decay', type: 'decay', params: { ...cur, ...prev, limit: 100 }, feeds: ['decliners', 'hidden-page-declines'] },
      { key: 'striking', type: 'striking-distance', params: { ...cur, limit: 100 }, feeds: ['striking-distance'] },
    ]
  },
  reduce: (results, ctx) => {
    const max = ctx.params.maxFindings ?? DEFAULT_MAX
    const minChange = ctx.params.minClicksChange ?? DEFAULT_MIN_CHANGE

    const sections: ReportSection[] = []
    const risingRes = results['movers-rising'] as AnalysisResult | undefined
    const decliningRes = results['movers-declining'] as AnalysisResult | undefined
    const decayRes = results.decay as AnalysisResult | undefined
    const strikingRes = results.striking as AnalysisResult | undefined

    const siteRes = results['site-change'] as AnalysisResult | undefined
    const site = sectionCoverage(siteRes) === 'full' ? reportRows<SiteChange>(siteRes)[0] : undefined
    const comparisons = site && sectionCoverage(decayRes) === 'full'
      ? hiddenPageDeclines(reportRows<DecayResult>(decayRes), {
          previousClicks: site.previous.clicks,
          currentClicks: site.current.clicks,
        }, { minClicksChange: minChange })
      : []
    const byPage = new Map(comparisons.map(finding => [finding.entity.value, finding]))

    sections.push(buildSiteSection(site))
    sections.push(buildMoversSection(risingRes, 'rising', max, minChange))
    const decliners = buildDeclinersSection(decliningRes, decayRes, max, minChange, byPage)
    sections.push(decliners)
    for (const finding of decliners.findings) {
      if (finding.entity.kind === 'page')
        byPage.delete(finding.entity.value)
    }
    if (byPage.size) {
      const findings = [...byPage.values()].slice(0, max)
      sections.push({
        id: 'hidden-page-declines',
        title: 'Hidden page declines',
        severity: 'medium',
        summary: { magnitudeLabel: 'These pages fell at least 20 percentage points behind the Site.' },
        coverage: 'full',
        findings,
        truncated: truncation(byPage.size, findings.length),
      })
    }
    sections.push(buildStrikingSection(strikingRes, max))
    return { sections }
  },
})

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value)
}

function buildSiteSection(site: SiteChange | undefined): ReportSection {
  const section = { id: 'site-change', title: 'Site change', findings: [] }
  if (!site) {
    return {
      ...section,
      severity: 'unknown',
      coverage: 'partial',
      summary: { magnitudeLabel: 'Site change unavailable. Both windows need complete daily data.' },
    }
  }
  const { previous, current, clicksChange, impressionClicks, ctrClicks } = site
  const labels = [`Clicks ${previous.clicks} to ${current.clicks} (${signed(clicksChange)}).`]
  const impressions = `Impressions ${previous.impressions} to ${current.impressions}`
  if (impressionClicks != null && ctrClicks != null && previous.ctr != null && current.ctr != null) {
    labels.push(`${impressions} (${signed(impressionClicks)} clicks).`)
    labels.push(`CTR ${Number((previous.ctr * 100).toFixed(2))}% to ${Number((current.ctr * 100).toFixed(2))}% (${signed(ctrClicks)} clicks).`)
  }
  else {
    labels.push(`${impressions}. CTR split unavailable. One or both windows had no impressions.`)
  }
  if (previous.position != null && current.position != null)
    labels.push(`Average position ${Number(previous.position.toFixed(2))} to ${Number(current.position.toFixed(2))}.`)
  return {
    ...section,
    severity: 'info',
    coverage: 'full',
    summary: {
      delta: clicksChange,
      direction: clicksChange > 0 ? 'up' : clicksChange < 0 ? 'down' : 'flat',
      magnitudeLabel: labels.join(' '),
    },
  }
}

interface MoverRow {
  keyword: string
  page: string | null
  recentClicks: number
  baselineClicks: number
  clicksChange: number
  clicksChangePercent: number
  /** `null` for brand-new keywords with no previous-period position to diff against. */
  positionChange: number | null
  direction: 'rising' | 'declining' | 'stable'
}

function buildMoversSection(
  res: AnalysisResult | undefined,
  direction: 'rising' | 'declining',
  max: number,
  minChange: number,
): ReportSection {
  const rows = reportRows<MoverRow>(res)
    .filter(r => r.direction === direction && Math.abs(r.clicksChange) >= minChange)
    .sort((a, b) => Math.abs(b.clicksChange) - Math.abs(a.clicksChange))

  const total = resultTotal(res, rows.length)
  const kept = rows.slice(0, max)
  const findings: ReportFinding[] = kept.map(r => ({
    entity: { kind: 'query', value: r.keyword },
    metrics: {
      clicks: r.recentClicks,
      clicksChange: r.clicksChange,
      clicksChangePercent: r.clicksChangePercent,
      // Omit rather than fake a 0 — `ReportFinding.metrics` is a plain
      // Record<string, number>, and this is null for brand-new keywords.
      ...(r.positionChange != null ? { positionChange: r.positionChange } : {}),
    },
    delta: {
      metric: 'clicks',
      prior: r.baselineClicks,
      current: r.recentClicks,
      pct: r.clicksChangePercent,
    },
    why: r.page ? `on ${r.page}` : undefined,
  }))

  const totalDelta = kept.reduce((sum, r) => sum + r.clicksChange, 0)
  return {
    id: direction,
    title: direction === 'rising' ? 'Rising queries' : 'Declining queries',
    severity: direction === 'rising' ? 'info' : 'medium',
    summary: {
      delta: totalDelta,
      direction: totalDelta > 0 ? 'up' : totalDelta < 0 ? 'down' : 'flat',
    },
    findings,
    truncated: truncation(total, kept.length),
    coverage: sectionCoverage(res),
    artifact: sectionArtifact(res, 'movers'),
  }
}

function buildDeclinersSection(
  moversRes: AnalysisResult | undefined,
  decayRes: AnalysisResult | undefined,
  max: number,
  minChange: number,
  comparisons: ReadonlyMap<string, ReportFinding>,
): ReportSection {
  const decliningRows = reportRows<MoverRow>(moversRes)
    .filter(r => r.direction === 'declining' && Math.abs(r.clicksChange) >= minChange)
    .sort((a, b) => Math.abs(b.clicksChange) - Math.abs(a.clicksChange))
  const decliningQueries = decliningRows.slice(0, max)

  const lostPages = reportRows<DecayResult>(decayRes)
    .sort((a, b) => b.lostClicks - a.lostClicks)
    .slice(0, max)

  const findings: ReportFinding[] = [
    ...decliningQueries.map((r): ReportFinding => ({
      entity: { kind: 'query', value: r.keyword },
      metrics: { clicks: r.recentClicks, clicksChange: r.clicksChange },
      delta: { metric: 'clicks', prior: r.baselineClicks, current: r.recentClicks, pct: r.clicksChangePercent },
    })),
    ...lostPages.map((r): ReportFinding => comparisons.get(r.page) ?? ({
      entity: { kind: 'page', value: r.page },
      metrics: { clicks: r.currentClicks, lostClicks: r.lostClicks, declinePercent: r.declinePercent },
      delta: { metric: 'clicks', prior: r.previousClicks, current: r.currentClicks, pct: -r.declinePercent * 100 },
      why: 'page-level decay',
    })),
  ]

  // A click can appear in both breakdowns. Use the higher severity and
  // only publish a numeric delta when a single breakdown contributes.
  const queryLoss = decliningQueries.reduce((s, r) => s + Math.abs(r.clicksChange), 0)
  const pageLoss = lostPages.reduce((s, r) => s + r.lostClicks, 0)
  const largestLoss = Math.max(queryLoss, pageLoss)
  const severity = largestLoss >= 100 ? 'high' : largestLoss >= 25 ? 'medium' : 'low'
  const summary: ReportSection['summary'] = queryLoss && pageLoss
    ? {
        direction: 'down',
        magnitudeLabel: `Shown queries lost ${queryLoss} clicks. Shown pages lost ${pageLoss} clicks. Losses may overlap.`,
      }
    : {
        delta: -largestLoss,
        direction: largestLoss > 0 ? 'down' : 'flat',
        magnitudeLabel: `${Math.round(largestLoss)} clicks lost`,
      }

  return {
    id: 'decliners',
    title: 'Decliners',
    severity,
    summary,
    findings,
    truncated: truncation(resultTotal(moversRes, decliningRows.length), decliningQueries.length),
    coverage: sectionCoverage(moversRes) === 'full' && sectionCoverage(decayRes) === 'full' ? 'full' : 'partial',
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
  const total = resultTotal(res, rows.length)

  const findings: ReportFinding[] = kept.map(r => ({
    entity: { kind: 'query', value: r.keyword },
    metrics: {
      position: r.position,
      impressions: r.impressions,
      clicks: r.clicks,
      potentialClicks: r.potentialClicks,
    },
    why: r.page ? `currently on ${r.page}` : undefined,
  }))

  return {
    id: 'striking-distance',
    title: 'Striking-distance opportunities',
    severity: 'low',
    summary: { magnitudeLabel: `${kept.reduce((s, r) => s + r.potentialClicks, 0)} potential clicks` },
    findings,
    truncated: truncation(total, kept.length),
    coverage: sectionCoverage(res),
    artifact: sectionArtifact(res, 'striking-distance'),
  }
}
