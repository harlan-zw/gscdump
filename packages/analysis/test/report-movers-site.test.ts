import type { QueryRow } from '@gscdump/engine/source'
import { extractDateRange } from 'gscdump/query'
import { describe, expect, it } from 'vitest'
import { defaultAnalyzerRegistry } from '../src/default-registry'
import { moversReport } from '../src/report/reports/movers'
import { runReport } from '../src/report/runtime'
import { createInMemoryQuerySource } from '../src/source/in-memory'

const prior = [
  { date: '2025-03-01', clicks: 20, impressions: 200, position: 1 },
  { date: '2025-03-02', clicks: 80, impressions: 800, position: 6 },
]
const recent = [
  { date: '2026-03-01', clicks: 100, impressions: 1500, position: 5 },
  { date: '2026-03-02', clicks: 10, impressions: 500, position: 9 },
]

function report(current: QueryRow[], previous: QueryRow[] = prior, fetchBudget?: number) {
  const source = createInMemoryQuerySource({
    queryRows(state) {
      const { startDate, endDate } = extractDateRange(state.filter)
      const isCurrent = startDate === '2026-03-01' && endDate === '2026-03-02'
      const isPrevious = startDate === '2025-03-01' && endDate === '2025-03-02'
      if (!isCurrent && !isPrevious)
        return []
      if (state.dimensions.includes('date'))
        return isCurrent ? current : previous
      if (state.dimensions.length === 1 && state.dimensions.includes('page')) {
        return [
          { page: '/a', clicks: isCurrent ? 15 : 80, position: 2 },
          { page: '/b', clicks: isCurrent ? 20 : 50, position: 3 },
        ]
      }
      return []
    },
  })
  return runReport(moversReport, {
    source,
    analyzers: defaultAnalyzerRegistry,
    ctx: {
      site: 'sc-domain:example.com',
      params: { maxFindings: 1 },
      registryVersion: 't',
      fetchBudget,
      window: {
        start: '2026-03-01',
        end: '2026-03-02',
        days: 2,
        comparison: { start: '2025-03-01', end: '2025-03-02' },
      },
    },
  })
}

describe('movers Site change', () => {
  it('reconciles rounded components over the actual windows and weights position by impressions', async () => {
    const { sections } = await report(recent)
    expect(sections[0]).toMatchObject({
      id: 'site-change',
      coverage: 'full',
      summary: {
        delta: 10,
        direction: 'up',
        magnitudeLabel: 'Clicks 100 to 110 (+10). Impressions 1000 to 2000 (+78 clicks). CTR 10% to 5.5% (-68 clicks). Average position 5 to 6.',
      },
    })
  })

  it('compares page losses with the Site once, including losses outside the display cap', async () => {
    const { sections } = await report(recent)
    const pages = sections.flatMap(s => s.findings).filter(f => f.entity.kind === 'page')
    expect(pages.map(p => p.entity.value)).toEqual(['/a', '/b'])
    expect(pages.every(p => p.metrics.siteClicksChangePercent === 10)).toBe(true)
    expect(sections.find(s => s.id === 'hidden-page-declines')?.findings[0]?.entity.value).toBe('/b')
  })

  it('keeps the split symmetric when the windows reverse at a half click', async () => {
    const current = prior.map((row, i) => ({ ...row, date: recent[i]!.date }))
    const previous = recent.map((row, i) => ({ ...row, date: prior[i]!.date }))
    const { sections } = await report(current, previous)
    expect(sections[0]?.summary).toEqual({
      delta: -10,
      direction: 'down',
      magnitudeLabel: 'Clicks 110 to 100 (-10). Impressions 2000 to 1000 (-78 clicks). CTR 5.5% to 10% (+68 clicks). Average position 6 to 5.',
    })
  })

  it.each<[string, QueryRow[], QueryRow[], number?]>([
    ['missing day', recent.slice(1), prior],
    ['duplicate day', [recent[0], recent[0]], prior],
    ['missing comparison', recent, []],
    ['missing clicks', [{ ...recent[0], clicks: null }, recent[1]], prior],
    ['invalid impressions', [{ ...recent[0], impressions: 0 }, recent[1]], prior],
    ['truncated source', recent, prior, 2],
  ])('withholds Site comparisons for %s', async (_, current, previous, budget) => {
    const { sections } = await report(current, previous, budget)
    const site = sections.find(s => s.id === 'site-change')
    expect(site).toMatchObject({ coverage: 'partial', severity: 'unknown' })
    expect(site?.summary.delta).toBeUndefined()
    expect(sections.flatMap(s => s.findings).some(f => 'gapPercentagePoints' in f.metrics)).toBe(false)
  })

  it('keeps a flat click total when gains in impressions offset a CTR decline', async () => {
    const { sections } = await report([{ ...recent[0], position: null }, { ...recent[1], clicks: 0 }])
    expect(sections[0]?.summary).toEqual({
      delta: 0,
      direction: 'flat',
      magnitudeLabel: 'Clicks 100 to 100 (0). Impressions 1000 to 2000 (+75 clicks). CTR 10% to 5% (-75 clicks).',
    })
  })

  it('reports a real zero without inventing a baseline CTR', async () => {
    const { sections } = await report(recent, prior.map(row => ({ ...row, clicks: 0, impressions: 0 })))
    expect(sections[0]?.summary).toMatchObject({ delta: 110, direction: 'up' })
    expect(sections[0]?.summary.magnitudeLabel).toContain('CTR split unavailable')
    expect(sections[0]?.summary.magnitudeLabel).not.toMatch(/NaN|Infinity|position/)
  })
})
