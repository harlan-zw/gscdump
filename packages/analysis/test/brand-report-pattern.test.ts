/**
 * The brand report must split brand traffic exactly as the brand analyzer
 * does for the same queries and brand pattern. A report that drops the
 * pattern falls back to substring terms and disagrees on short terms.
 */

import type { ResolvedWindow } from '@gscdump/engine/period'
import { runAnalyzerFromSource } from '@gscdump/engine/analyzer'
import { describe, expect, it } from 'vitest'
import { defaultAnalyzerRegistry } from '../src/default-registry'
import { defaultReportRegistry, runReport } from '../src/report'
import { createInMemoryQuerySource } from '../src/source/in-memory'

// brandQueryPattern(['c++', 'h&m']) from @nuxtseo/pro-search.
const PATTERN = '((^|[^a-z0-9])c\\+\\+($|[^a-z0-9])|^[^a-z0-9]*c[^a-z0-9]*$|(^|[^a-z0-9])h[^a-z0-9]+m($|[^a-z0-9])|^[^a-z0-9]*h[^a-z0-9]*m[^a-z0-9]*$)'
const window: ResolvedWindow = { start: '2026-04-01', end: '2026-04-28', days: 28 }
const QUERIES: Array<[query: string, clicks: number]> = [
  ['c++ tutorial', 40],
  ['c tutorial', 30],
  ['learn c', 20],
  ['h&m jeans', 15],
  ['h & m sale', 12],
  ['ohm meter', 8],
  ['shampoo', 5],
]
const rows = QUERIES.map(([query, clicks], i) => ({ query, page: `/p${i}`, clicks, impressions: 100, ctr: clicks / 100, position: 3 }))
const source = createInMemoryQuerySource({ queryRows: () => rows })
const brandReport = defaultReportRegistry.getReport('brand')!

async function analyzerSplit(): Promise<{ brand: string[], summary: unknown }> {
  const direct = await runAnalyzerFromSource(source, { type: 'brand', startDate: window.start, endDate: window.end, brandPattern: PATTERN } as never, defaultAnalyzerRegistry)
  const results = direct.results as Array<{ query: string, segment: string }>
  return { brand: results.filter(r => r.segment === 'brand').map(r => r.query).sort(), summary: direct.meta?.summary }
}

async function reportSplit(params: Record<string, unknown>): Promise<{ brand: string[], magnitudeLabel?: string }> {
  const out = await runReport(brandReport, {
    source,
    analyzers: defaultAnalyzerRegistry,
    ctx: { site: 'sc-domain:example.com', window, params: { ...params, maxFindings: 100 }, registryVersion: 't' },
  })
  const section = out.sections.find(s => s.id === 'brand-split')!
  return { brand: section.findings.map(f => f.entity.value).sort(), magnitudeLabel: section.summary.magnitudeLabel }
}

describe('brand report with a brand pattern', () => {
  it.each([
    ['a pattern alone', { brandPattern: PATTERN }],
    ['a pattern with terms', { brandPattern: PATTERN, brandTerms: 'c++,h&m' }],
  ])('splits like the analyzer for %s', async (_, params) => {
    const direct = await analyzerSplit()
    expect(direct.brand).toEqual(['c++ tutorial', 'h & m sale', 'h&m jeans'])
    expect(direct.summary).toMatchObject({ brandClicks: 67, nonBrandClicks: 63 })

    const report = await reportSplit(params)
    expect(report.brand).toEqual(direct.brand)
    expect(report.magnitudeLabel).toContain('(67 brand vs 63 non-brand clicks)')
  })

  it('rejects a pattern that is not a valid regex', async () => {
    await expect(reportSplit({ brandPattern: 'c++(' })).rejects.toThrow('--brand-pattern is not a valid regex')
  })

  it('still asks for brand terms when neither terms nor a pattern is given', async () => {
    await expect(reportSplit({})).rejects.toThrow(/--brand-terms/)
  })
})
