import type { AnalysisResult, AnalyzerCoverage } from '@gscdump/engine/analysis-types'
import type { OutputOptions, TableColumn } from './layout'
import { MAX_FETCH_BUDGET } from '@gscdump/engine/analysis-types'
import { parseGscSiteUrl } from 'gscdump'
import { barColumn, calendarBuckets, renderBars, renderShare, renderSparklines } from './charts'
import { renderTable, textLines } from './layout'
import { finite, formatMetric, metricLabel, signed } from './metrics'

export const ANALYZER_DISPLAY: Record<string, { title: string, description: string }> = {
  'site-change': { title: 'Site change', description: 'Compare Site clicks, impressions, CTR and average position across two periods' },
  'zero-click': { title: 'Low-CTR queries', description: 'Find low-CTR search queries with high impressions and strong positions; clicks can be nonzero' },
  'content-velocity': { title: 'Newly observed search queries', description: 'Count search queries first observed within the selected window, by week' },
  'intent-atlas': { title: 'Shared-word query groups', description: 'Group search queries by shared words, without classifying Search Intent' },
  'dark-traffic': { title: 'Clicks without reported queries', description: 'Compare page clicks with clicks attributed to reported search queries' },
  'keyword-breadth': { title: 'Search queries per page', description: 'Count distinct reported search queries with impressions per page' },
  'url-clusters': { title: 'URL co-occurrence query clusters', description: 'Group search queries by shared ranking URLs without ML embeddings' },
  'semantic-clusters': { title: 'Semantic query clusters', description: 'Cluster queries with deterministic UPGMA over stored query_embeddings' },
}

export interface AnalysisDisplayContext {
  id: string
  site: string
  start: string
  end: string
  previous?: { start: string, end: string }
  metric?: 'clicks' | 'impressions'
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function rowLabel(row: Record<string, unknown>): string {
  const query = row.query ?? row.keyword
  const page = row.page ?? row.url
  return query != null && page != null ? `${query} (${page})` : String(query ?? page ?? row.country ?? row.device ?? row.month ?? row.date ?? 'n/a')
}

export function columnsFor(rows: readonly Record<string, unknown>[], keys?: readonly string[]): TableColumn[] {
  const fields = keys ?? [...new Set(rows.flatMap(row => Object.keys(row)))]
  return fields.filter(key => rows.some(row => key in row)).map(key => ({
    key,
    label: metricLabel(key),
    numeric: rows.some(row => typeof row[key] === 'number'),
    format: (value: unknown) => {
      if (value == null)
        return 'n/a'
      if (typeof value === 'number')
        return formatMetric(key, value)
      if (Array.isArray(value))
        return `[${value.length} items]`
      if (typeof value === 'object')
        return JSON.stringify(value, (_key, nested: unknown) => typeof nested === 'bigint' ? nested.toString() : nested)
      return String(value)
    },
  }))
}

/**
 * One-line warning for a run that read only part of its rows, or undefined
 * when coverage is complete. Shared by `analyze` and `report` output.
 */
export function coverageWarning(coverage: AnalyzerCoverage | undefined): string | undefined {
  if (coverage?.kind !== 'truncated')
    return undefined
  return `! Partial data: a fetch stopped at ${coverage.fetched.toLocaleString('en-US')} rows. To read more rows, pass --fetch-budget (max ${MAX_FETCH_BUDGET}).`
}

function renderTrajectory(result: Record<string, unknown>, options: OutputOptions): string[] {
  const window = (value: unknown): string => {
    const w = asRecord(value)
    return w.startDate === undefined ? 'n/a' : `${w.startDate} to ${w.endDate}: ${formatMetric('clicks', finite(w.clicks) ?? 0)} clicks, ${formatMetric('impressions', finite(w.impressions) ?? 0)} impressions`
  }
  const classification = asRecord(result.classification)
  const basis = asRecord(result.basis)
  const ratio = finite(result.latestToPeakRatio)
  const lines = [
    `Shape: ${String(classification._tag)}`,
    `First data: ${String(result.firstDataDate ?? 'n/a')}`,
    `Peak 7 days: ${window(result.peak)}`,
    `Latest 7 days: ${window(result.latest)}`,
    `Latest to peak (${String(basis._tag)}): ${ratio === null ? 'n/a' : `${(ratio * 100).toFixed(1)}%`}`,
    ...(typeof basis.note === 'string' ? [basis.note] : []),
  ]
  for (const caveat of Array.isArray(result.caveats) ? result.caveats : []) {
    const note = asRecord(caveat).note
    if (typeof note === 'string')
      lines.push(`! ${note}`)
  }
  return lines.flatMap(line => textLines(line, options))
}

export function renderAnalysis(result: AnalysisResult, context: AnalysisDisplayContext, options: OutputOptions): string {
  const rows = result.results
  const meta = result.meta
  const start = typeof meta.startDate === 'string' ? meta.startDate : context.start
  const end = typeof meta.endDate === 'string' ? meta.endDate : context.end
  const lines = [
    ...textLines(`${parseGscSiteUrl(context.site).hostname} / ${ANALYZER_DISPLAY[context.id]?.title ?? context.id}`, options, 'accent'),
    ...textLines(`${start} to ${end}`, options, 'muted'),
  ]
  if (context.previous)
    lines.push(...textLines(`vs ${context.previous.start} to ${context.previous.end}`, options, 'muted'))
  const warning = coverageWarning(meta.coverage)
  if (warning)
    lines.push(...textLines(warning, options, 'warning'))
  lines.push('')
  if (!rows.length) {
    lines.push(...textLines(context.id === 'site-change' ? 'Site change unavailable. Both windows need complete daily data.' : 'No results for this period.', options))
    return lines.join('\n')
  }
  if (context.id === 'site-change') {
    const change = asRecord(rows[0])
    const periods = [
      { period: 'Previous', ...asRecord(change.previous) },
      { period: 'Current', ...asRecord(change.current) },
    ]
    lines.push(...renderTable(periods, columnsFor(periods, ['period', 'clicks', 'impressions', 'ctr', 'position']), options), '')
    const impressions = finite(change.impressionClicks)
    const ctr = finite(change.ctrClicks)
    const split = impressions === null || ctr === null ? 'CTR split unavailable.' : `Impressions ${signed(impressions)} clicks. CTR ${signed(ctr)} clicks.`
    lines.push(...textLines(`Click change ${formatMetric('clicks', change.clicksChange)}. ${split}`, options))
    return lines.join('\n')
  }
  if (context.id === 'brand') {
    const summary = asRecord(meta.summary)
    lines.push(...textLines('Click share', options), ...renderShare([
      { label: 'Brand', value: finite(summary.brandClicks) },
      { label: 'Non-brand', value: finite(summary.nonBrandClicks) },
    ], 'clicks', options), '')
  }
  if (context.id === 'trends') {
    const series = rows.map(row => ({
      ...row,
      label: rowLabel(row),
      total: finite(row.totalClicks),
      points: (Array.isArray(row.series) ? row.series : []).map((point) => {
        const value = asRecord(point)
        return { date: String(value.week), value: finite(value.clicks) }
      }),
    }))
    lines.push(...renderSparklines(series, { start, end, unit: 'week' }, 'clicks', options, columnsFor(rows, ['avgPosition'])))
  }
  else if (context.id === 'movers') {
    const displayed = rows.map(row => ({ ...row, entity: rowLabel(row) }))
    lines.push(...renderTable(displayed, [
      { key: 'entity', label: '' },
      ...columnsFor(rows, ['baselineClicks', 'recentClicks']),
      barColumn(rows, 'clicksChange', options, true),
    ], options))
  }
  else if (context.id === 'seasonality') {
    const months = calendarBuckets(start, end, 'month')
    const values = new Map(rows.map(row => [String(row.month), finite(row.value)]))
    const partial = new Set<string>()
    if (!start.endsWith('-01'))
      partial.add(start.slice(0, 7))
    if (new Date(`${end}T00:00:00Z`).getUTCDate() !== new Date(Date.UTC(Number(end.slice(0, 4)), Number(end.slice(5, 7)), 0)).getUTCDate())
      partial.add(end.slice(0, 7))
    lines.push(...textLines(`Monthly ${context.metric ?? 'clicks'}`, options))
    lines.push(...renderBars(months.map(month => ({ label: `${month}${partial.has(month) ? '*' : ''}`, value: values.get(month) ?? null })), context.metric ?? 'clicks', options))
    if (meta.insufficientData === true || values.size < 12)
      lines.push(...textLines(`! ${values.size} of 12 months`, options, 'warning'))
    if (months.some(month => partial.has(month)))
      lines.push(...textLines('* partial month', options, 'muted'))
  }
  else if (context.id === 'trajectory') {
    lines.push(...renderTrajectory(asRecord(rows[0]), options))
  }
  else {
    lines.push(...renderTable(rows, columnsFor(rows), options))
  }
  const total = finite(meta.total)
  if (total !== null && total > rows.length)
    lines.push('', ...textLines(`${rows.length} of ${formatMetric('clicks', total)} rows`, options, 'muted'))
  return lines.join('\n')
}
