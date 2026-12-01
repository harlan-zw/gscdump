import type { AnalysisParams, AnalysisResult, AnalysisTool } from '@gscdump/engine/analysis-types'
import type { ReportCoverage, ReportSection, ReportSectionArtifact } from '@gscdump/engine/report'

export function reportRows<T>(result: AnalysisResult | undefined): T[] {
  return (result?.results ?? []) as unknown as T[]
}

/** `partial` when the step failed or read only part of its rows. */
export function sectionCoverage(result: AnalysisResult | undefined): ReportCoverage {
  return result && result.meta.coverage?.kind !== 'truncated' ? 'full' : 'partial'
}

/**
 * Full match count for a step: the analyzer's `meta.total` when it reports
 * one, else the row count. Use it when the section keeps every row it reads,
 * so `truncated.total` counts rows the step's output `limit` dropped.
 */
export function resultTotal(result: AnalysisResult | undefined, fallback: number): number {
  const total = result?.meta.total
  return typeof total === 'number' ? Math.max(total, fallback) : fallback
}

export function sectionArtifact(
  result: AnalysisResult | undefined,
  analyzer: AnalysisTool,
  params: Omit<AnalysisParams, 'type'> = {},
): ReportSectionArtifact | undefined {
  return result
    ? { analyzer, params: { type: analyzer, ...params } as AnalysisParams }
    : undefined
}

export function truncation(total: number, kept: number): ReportSection['truncated'] {
  return total > kept ? { kept, total } : undefined
}

/**
 * `cannibalizationAnalyzer` returns SQL-mode `CannibalizationEvent` rows
 * (`keyword`, `competitorCount`, `competitors[].url`) or row-mode
 * `CannibalizationResult` rows (`query`, `pages[].page`). Normalize both shapes
 * once so reports never emit empty entities or zero page counts on row sources.
 */
export interface CannibalizationReportRow {
  keyword?: string
  query?: string
  variants?: string[]
  totalClicks: number
  totalImpressions: number
  competitorCount?: number
  competitors?: { url: string }[]
  pages?: { page: string }[]
}

export function cannibalizationRowSummary(row: CannibalizationReportRow): {
  keyword: string
  pageCount: number
  urls: string[]
} {
  const urls = row.competitors?.map(c => c.url) ?? row.pages?.map(p => p.page) ?? []
  return {
    keyword: row.keyword ?? row.query ?? '',
    pageCount: row.competitorCount ?? urls.length,
    urls,
  }
}
