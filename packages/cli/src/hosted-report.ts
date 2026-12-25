import type { RunReportV1Data, RunReportV1Request } from '@gscdump/contracts/v1'
import { runReportV1RequestSchema } from '@gscdump/contracts/v1'
import { withDataState } from './hosted-inspections'
import { resolveHostedSite } from './hosted-site'
import { cleanText } from './render/layout'

type HostedReport = Omit<RunReportV1Data, 'meta'> & { meta: RunReportV1Data['meta'] & { requestId: string, source: 'hosted' } }

/** Preserve server-selected windows. A Hosted report never guesses the record's newest complete day. */
export function hostedReportRequest(reportId: string, args: Record<string, unknown>): RunReportV1Request {
  if (args['prev-start'] || args['prev-end'] || args['fetch-budget'])
    throw new Error('Hosted reports do not accept --prev-start, --prev-end, or --fetch-budget. Use --vs for comparison.')
  if (args['brand-pattern'])
    throw new Error('Hosted reports do not accept --brand-pattern. Pass --brand-terms. The Hosted brand report matches them with the shared brand matcher.')
  const period = args.period ? String(args.period).replace(/^(\d+d)$/, 'last-$1') : undefined
  return runReportV1RequestSchema.parse({
    reportId,
    period,
    comparison: args.vs,
    start: args.start,
    end: args.end,
    target: args.target,
    targetKind: args['target-kind'],
    brandTerms: args['brand-terms'],
    topic: args.topic,
    maxFindings: args['max-findings'] !== undefined ? Number(args['max-findings']) : undefined,
    minClicksChange: args['min-clicks-change'] !== undefined ? Number(args['min-clicks-change']) : undefined,
    force: Boolean(args.force),
  })
}

export async function runHostedReport(reportId: string, args: Record<string, unknown>): Promise<HostedReport> {
  const body = hostedReportRequest(reportId, args)
  const { client, site } = await resolveHostedSite(args, { name: `report ${reportId}`, localAlternative: 'run the report against your Store' })
  const response = await client.runReport({ params: { siteId: site.siteId }, body })
  return withDataState({ ...response.data, meta: { ...response.data.meta, requestId: response.meta.requestId, source: 'hosted' as const } }, response.meta)
}

/**
 * Text lines and warnings for a Hosted report. Every response value passes
 * through `cleanText`, so it cannot send terminal control sequences or add rows.
 */
export function formatHostedReport(reportId: string, result: Pick<RunReportV1Data, 'site' | 'window' | 'sections' | 'meta'>): { lines: string[], warnings: string[] } {
  const lines = [`${reportId}: ${cleanText(result.site)}`, `${cleanText(result.window.start)} to ${cleanText(result.window.end)}`]
  if (result.window.comparison)
    lines.push(`vs ${cleanText(result.window.comparison.start)} to ${cleanText(result.window.comparison.end)}`)
  const warnings: string[] = []
  for (const section of result.sections) {
    const status = section.dataUnavailable ? ' (unavailable)' : section.coverage === 'partial' ? ' (partial)' : ''
    lines.push('', `${cleanText(section.title)}${status}`)
    if (section.id === 'site-change' && section.summary.magnitudeLabel)
      lines.push(cleanText(section.summary.magnitudeLabel))
    for (const finding of section.findings) {
      const comparison = finding.metrics.gapPercentagePoints != null && finding.why
      const metrics = Object.entries(finding.metrics)
        .filter(([key]) => !comparison || !['declinePercent', 'siteClicksChangePercent', 'gapPercentagePoints'].includes(key))
        .map(([key, value]) => `${cleanText(key)}=${cleanText(value)}`)
      lines.push(`${cleanText(finding.entity.value)}: ${metrics.join(', ')}${comparison ? `  ${cleanText(comparison)}` : ''}`)
    }
    if (section.truncated)
      warnings.push(`${cleanText(section.id)}: ${cleanText(section.truncated.kept)} of ${cleanText(section.truncated.total)} findings returned.`)
  }
  if (result.meta.degraded)
    warnings.push('Report evidence is incomplete. Read section coverage before drawing conclusions.')
  return { lines, warnings }
}
