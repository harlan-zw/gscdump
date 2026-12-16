import type { AnalysisParams } from '@gscdump/engine/analysis-types'
import type { Row } from '@gscdump/engine/contracts'
import type { AnalysisPeriod } from '@gscdump/engine/period'
import { fetchBudgetOf } from '@gscdump/engine/analysis-types'
import { defineAnalyzer } from '@gscdump/engine/analyzer'
import { comparisonOf } from '@gscdump/engine/period'
import { enumeratePartitions } from '@gscdump/engine/planner'
import { getDateRange } from 'gscdump/dates'
import { datesQueryState } from '../analyzer/adapt-rows'

interface SiteTotals {
  clicks: number
  impressions: number
  ctr: number | null
  position: number | null
}

export interface SiteChange {
  previous: SiteTotals
  current: SiteTotals
  clicksChange: number
  impressionClicks: number | null
  ctrClicks: number | null
}

function count(value: unknown): number {
  if (typeof value !== 'number' && typeof value !== 'bigint')
    return Number.NaN
  return Number(value)
}

// The dates table has one row per Site per day. Never pad a missing day.
function totals(rows: Row[], period: AnalysisPeriod): SiteTotals | undefined {
  const dates = new Set(getDateRange(period.startDate, period.endDate))
  if (!dates.size || rows.length !== dates.size)
    return
  let clicks = 0
  let impressions = 0
  let weightedPosition = 0
  for (const row of rows) {
    if (typeof row.date !== 'string' || !dates.delete(row.date))
      return
    const c = count(row.clicks)
    const i = count(row.impressions)
    if (!Number.isSafeInteger(c) || c < 0 || !Number.isSafeInteger(i) || i < 0 || (i === 0 && c > 0))
      return
    clicks += c
    impressions += i
    if (i > 0)
      weightedPosition += typeof row.position === 'number' && row.position > 0 ? row.position * i : Number.NaN
  }
  return {
    clicks,
    impressions,
    ctr: impressions ? clicks / impressions : null,
    position: impressions && Number.isFinite(weightedPosition) ? weightedPosition / impressions : null,
  }
}

function siteChange(rows: { current: Row[], previous: Row[] }, params: AnalysisParams): { results: SiteChange[] } {
  const periods = comparisonOf(params)
  const previous = totals(rows.previous, periods.previous)
  const current = totals(rows.current, periods.current)
  if (!previous || !current)
    return { results: [] }

  const clicksChange = current.clicks - previous.clicks
  // Split the joint effect equally between impressions and CTR. Round once
  // away from zero on ties so reversing the windows reverses both signs.
  const impressionsChange = current.impressions - previous.impressions
  const impressionClicks = previous.ctr == null || current.ctr == null
    ? null
    : Math.sign(impressionsChange) * Math.round(Math.abs(impressionsChange) * (previous.ctr + current.ctr) / 2)
  return {
    results: [{
      previous,
      current,
      clicksChange,
      impressionClicks,
      ctrClicks: impressionClicks == null ? null : clicksChange - impressionClicks,
    }],
  }
}

function dailySql(files: string, period: string): string {
  return `
    SELECT '${period}' AS period, strftime(CAST(date AS DATE), '%Y-%m-%d') AS date,
      clicks, impressions, sum_position / NULLIF(impressions, 0) + 1 AS position
    FROM read_parquet(${files}, union_by_name = true)
    WHERE date >= ? AND date <= ?
  `.trim()
}

export const siteChangeAnalyzer = defineAnalyzer<AnalysisParams, Row, SiteChange[]>({
  id: 'site-change',

  buildSql(params) {
    const { current, previous } = comparisonOf(params)
    return {
      sql: `${dailySql('{{FILES}}', 'current')} UNION ALL ${dailySql('{{FILES_PREV}}', 'previous')}`,
      params: [current.startDate, current.endDate, previous.startDate, previous.endDate],
      current: { table: 'dates', partitions: enumeratePartitions(current.startDate, current.endDate) },
      previous: { table: 'dates', partitions: enumeratePartitions(previous.startDate, previous.endDate) },
    }
  },

  reduceSql(rows, params) {
    const days = Array.isArray(rows) ? rows : []
    return siteChange({
      current: days.filter(day => day.period === 'current'),
      previous: days.filter(day => day.period === 'previous'),
    }, params)
  },

  buildRows(params) {
    const { current, previous } = comparisonOf(params)
    return {
      current: datesQueryState(current, fetchBudgetOf(params)),
      previous: datesQueryState(previous, fetchBudgetOf(params)),
    }
  },

  reduceRows(rows, params) {
    if (Array.isArray(rows))
      return { results: [] }
    return siteChange({ current: rows.current ?? [], previous: rows.previous ?? [] }, params)
  },
})
