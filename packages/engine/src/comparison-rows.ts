/**
 * Which compared rows a metric threshold keeps, for every engine that joins two
 * windows. A row that fails is absent. It never comes back with zero clicks.
 *
 * Only type imports: the columnar pack runs in browsers without the SQL compiler.
 */

import type { ComparisonFilter } from 'gscdump/query'

type Metric = 'clicks' | 'impressions' | 'ctr' | 'position'
type ThresholdOperator = 'metricGte' | 'metricGt' | 'metricLte' | 'metricLt'

/** One limit on one metric. A range is a minimum and a maximum. */
export interface Threshold {
  metric: Metric
  operator: ThresholdOperator
  value: number
}

/** The list that a comparison read asks for. */
export type ComparisonList = ComparisonFilter | 'by-change' | 'plain'

/**
 * The window that a threshold tests.
 * - `shown`: the current window, or the previous window of a lost row.
 * - `either`: one window that meets the threshold is enough.
 */
export type ThresholdWindow = 'current' | 'previous' | 'shown' | 'either'

type ThresholdKind = 'minimum-amount' | 'minimum-ctr' | 'maximum' | 'position'

const THRESHOLD_WINDOWS = {
  // A drop below the minimum is the change that these lists look for. `movers` has the same rule.
  'minimum-amount': { 'plain': 'shown', 'by-change': 'either', 'improving': 'either', 'declining': 'either', 'new': 'current', 'lost': 'previous' },
  'minimum-ctr': { 'plain': 'shown', 'by-change': 'shown', 'improving': 'shown', 'declining': 'shown', 'new': 'current', 'lost': 'previous' },
  // A lost row has no clicks, impressions, or CTR now, so it meets every maximum.
  'maximum': { 'plain': 'current', 'by-change': 'current', 'improving': 'current', 'declining': 'current', 'new': 'current', 'lost': 'current' },
  // A lost row has no position now. Its earlier one is the only value to test.
  'position': { 'plain': 'shown', 'by-change': 'shown', 'improving': 'shown', 'declining': 'shown', 'new': 'current', 'lost': 'previous' },
} as const satisfies Record<ThresholdKind, Record<ComparisonList, ThresholdWindow>>

function thresholdKind({ metric, operator }: Threshold): ThresholdKind {
  if (metric === 'position')
    return 'position'
  if (operator === 'metricLte' || operator === 'metricLt')
    return 'maximum'
  return metric === 'ctr' ? 'minimum-ctr' : 'minimum-amount'
}

export function thresholdWindow(threshold: Threshold, list: ComparisonList): ThresholdWindow {
  return THRESHOLD_WINDOWS[thresholdKind(threshold)][list]
}

/** A filter decides the list. Without one, an order by change does. */
export function comparisonList(filter: ComparisonFilter | undefined, ordersByChange: boolean): ComparisonList {
  return filter ?? (ordersByChange ? 'by-change' : 'plain')
}

export function toThresholds(filter: { metric: Metric, operator: ThresholdOperator | 'metricBetween', value: number, value2?: number }): Threshold[] {
  const { metric, operator, value, value2 } = filter
  if (operator !== 'metricBetween')
    return [{ metric, operator, value }]
  return [{ metric, operator: 'metricGte', value }, { metric, operator: 'metricLte', value: value2 ?? Number.NaN }]
}

/** {@link isLostRow} over the join aliases `c` (current) and `p` (previous). */
export const LOST_ROW_SQL = 'COALESCE(p.impressions, 0) > 0 AND COALESCE(c.impressions, 0) = 0'

/** A lost row had impressions in the previous window and has none in the current window. */
export function isLostRow(currentImpressions: number, previousImpressions: number): boolean {
  return previousImpressions > 0 && currentImpressions === 0
}

export type WindowMetrics = Record<Metric, number>

function meetsLimit(metrics: WindowMetrics, { metric, operator, value }: Threshold): boolean {
  // A window without impressions has no position, and zero would pass as the best one.
  if (metric === 'position' && metrics.impressions === 0)
    return false
  switch (operator) {
    case 'metricGte':
      return metrics[metric] >= value
    case 'metricGt':
      return metrics[metric] > value
    case 'metricLte':
      return metrics[metric] <= value
    case 'metricLt':
      return metrics[metric] < value
  }
}

/** Whether a compared row meets one threshold in the window that its list tests. */
export function meetsThreshold(threshold: Threshold, list: ComparisonList, current: WindowMetrics, previous: WindowMetrics): boolean {
  switch (thresholdWindow(threshold, list)) {
    case 'current':
      return meetsLimit(current, threshold)
    case 'previous':
      return meetsLimit(previous, threshold)
    case 'either':
      return meetsLimit(current, threshold) || meetsLimit(previous, threshold)
    case 'shown':
      return meetsLimit(isLostRow(current.impressions, previous.impressions) ? previous : current, threshold)
  }
}
