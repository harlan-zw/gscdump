import type { ReportFinding } from '@gscdump/engine/report'
import type { DecayResult } from '../analyzers/decay'

type PeriodClicks = Pick<DecayResult, 'currentClicks' | 'previousClicks'>
type PageClicks = Pick<DecayResult, 'page' | 'currentClicks' | 'previousClicks' | 'currentPosition'>

function describeChange(percent: number): string {
  if (percent === 0)
    return 'held steady'
  const magnitude = Math.abs(percent)
  const label = magnitude < 0.1 ? 'less than 0.1' : Number(magnitude.toFixed(1))
  return `${percent > 0 ? 'rose' : 'fell'} ${label}%`
}

/** Compare measured page losses with the change across the same two Site windows. */
export function hiddenPageDeclines(
  rows: readonly PageClicks[],
  site: PeriodClicks,
  options: { minClicksChange: number },
): ReportFinding[] {
  if (!Number.isFinite(site.previousClicks) || site.previousClicks <= 0 || !Number.isFinite(site.currentClicks) || site.currentClicks < 0)
    return []

  const siteClicksChangePercent = 100 * (site.currentClicks - site.previousClicks) / site.previousClicks
  const minLoss = Math.max(10, options.minClicksChange)
  const findings: ReportFinding[] = []
  for (const { page, previousClicks, currentClicks, currentPosition } of rows) {
    // Decay treats a missing row as zero clicks with no position.
    if (currentClicks === 0 && currentPosition == null)
      continue
    const lostClicks = previousClicks - currentClicks
    if (previousClicks < 50 || lostClicks < minLoss || lostClicks * 5 < previousClicks)
      continue

    // Use the unrounded rates. A 30% page drop against a 10% Site drop qualifies.
    const gapPercentagePoints = 100 * (site.currentClicks * previousClicks - currentClicks * site.previousClicks) / (site.previousClicks * previousClicks)
    if (gapPercentagePoints < 20)
      continue
    const pct = -100 * lostClicks / previousClicks
    findings.push({
      entity: { kind: 'page', value: page },
      metrics: { clicks: currentClicks, lostClicks, declinePercent: lostClicks / previousClicks, siteClicksChangePercent, gapPercentagePoints },
      delta: { metric: 'clicks', prior: previousClicks, current: currentClicks, pct },
      why: `Page clicks ${describeChange(pct)}. Site clicks ${describeChange(siteClicksChangePercent)}.`,
    })
  }
  return findings.sort((a, b) => b.metrics.lostClicks - a.metrics.lostClicks
    || (a.entity.value < b.entity.value ? -1 : a.entity.value > b.entity.value ? 1 : 0))
}
