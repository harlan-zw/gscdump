import type { Analyzer, AnalyzerRegistry, RowQueriesPlan } from '@gscdump/engine/analyzer'
import type { ResolvedWindow } from '@gscdump/engine/period'
import type { ReportContext } from '@gscdump/engine/report'
import { describe, expect, it } from 'vitest'
import { defaultAnalyzerRegistry } from '../src/default-registry'
import { defaultReportRegistry, runReport } from '../src/report'
import { healthReport } from '../src/report/reports/health'
import { moversReport } from '../src/report/reports/movers'
import { createInMemoryQuerySource } from '../src/source'

function stubAnalyzer(id: string, results: unknown[], meta?: Record<string, unknown>): Analyzer {
  return {
    id,
    requires: [],
    build: (): RowQueriesPlan => ({ kind: 'rows', queries: {} }),
    reduce: () => ({ results: results as never[], ...(meta ? { meta } : {}) }),
  }
}

function stubRegistry(analyzers: Analyzer[]): AnalyzerRegistry {
  const byId = new Map(analyzers.map(a => [a.id, a]))
  return {
    listAnalyzerIds: () => [...byId.keys()].sort(),
    getAnalyzerVariants: id => byId.has(id) ? { rows: byId.get(id)! } : undefined,
    resolveAnalyzer: id => byId.get(id),
    listAnalyzersFor: () => [...byId.values()],
    listAnalyzerIdsFor: () => [...byId.keys()].sort(),
  }
}

const SITE = 'sc-domain:example.com'
const source = createInMemoryQuerySource({ queryRows: () => [] })

describe('movers report', () => {
  const window: ResolvedWindow = {
    start: '2025-01-22',
    end: '2025-01-28',
    days: 7,
    comparison: { start: '2025-01-15', end: '2025-01-21' },
  }

  it('keeps the same lost clicks separate across query and page breakdowns', async () => {
    const ctx: ReportContext = { site: SITE, window, params: {}, registryVersion: 't' }
    const analyzers = stubRegistry([
      stubAnalyzer('movers', [
        { keyword: 'widgets', page: '/widgets', baselineClicks: 80, recentClicks: 20, clicksChange: -60, clicksChangePercent: -75, direction: 'declining' },
      ]),
      stubAnalyzer('decay', [
        { page: '/widgets', previousClicks: 80, currentClicks: 20, lostClicks: 60, declinePercent: 0.75 },
      ]),
      stubAnalyzer('striking-distance', []),
    ])

    const report = await runReport(moversReport, { source, analyzers, ctx })
    const section = report.sections.find(s => s.id === 'decliners')!
    expect(section.summary).toEqual({
      direction: 'down',
      magnitudeLabel: 'Shown queries lost 60 clicks. Shown pages lost 60 clicks. Losses may overlap.',
    })
    expect(section.severity).toBe('medium')
    expect(section.findings.map(f => f.entity.kind)).toEqual(['query', 'page'])
  })

  it('produces rising / decliners / striking-distance sections', async () => {
    const ctx: ReportContext = { site: SITE, window, params: {}, registryVersion: 't' }
    const analyzers = stubRegistry([
      stubAnalyzer('movers', [
        { keyword: 'best widgets', page: '/a', recentClicks: 120, baselineClicks: 50, recentImpressions: 1000, baselineImpressions: 800, recentPosition: 5, baselinePosition: 7, clicksChange: 70, clicksChangePercent: 1.4, impressionsChangePercent: 0.25, positionChange: -2, direction: 'rising' },
        { keyword: 'cheap widgets', page: '/b', recentClicks: 10, baselineClicks: 80, recentImpressions: 200, baselineImpressions: 600, recentPosition: 12, baselinePosition: 6, clicksChange: -70, clicksChangePercent: -0.875, impressionsChangePercent: -0.66, positionChange: 6, direction: 'declining' },
      ]),
      stubAnalyzer('decay', [
        { page: '/c', currentClicks: 5, previousClicks: 100, lostClicks: 95, declinePercent: 0.95, currentPosition: 9, previousPosition: 4, positionDrop: 5 },
      ]),
      stubAnalyzer('striking-distance', [
        { keyword: 'widget guide', page: '/guide', clicks: 8, impressions: 4000, ctr: 0.002, position: 11, potentialClicks: 600 },
      ]),
    ])
    const out = await runReport(moversReport, { source, analyzers, ctx })
    expect(out.sections.map(s => s.id)).toEqual(['site-change', 'rising', 'decliners', 'striking-distance'])
    const [site, rising, decliners, striking] = out.sections
    expect(site).toMatchObject({ severity: 'unknown', coverage: 'partial' })
    expect(rising!.findings[0]!.entity.value).toBe('best widgets')
    expect(decliners!.severity).toBe('medium')
    expect(decliners!.summary.magnitudeLabel).toBe('Shown queries lost 70 clicks. Shown pages lost 95 clicks. Losses may overlap.')
    expect(striking!.findings[0]!.metrics.potentialClicks).toBe(600)
    expect(out.meta.degraded).toBe(true)
  })

  it('throws when called without a comparison window', async () => {
    const noCmpWindow: ResolvedWindow = { start: '2025-01-22', end: '2025-01-28', days: 7 }
    const ctx: ReportContext = { site: SITE, window: noCmpWindow, params: {}, registryVersion: 't' }
    const analyzers = stubRegistry([
      stubAnalyzer('movers', []),
      stubAnalyzer('decay', []),
      stubAnalyzer('striking-distance', []),
    ])
    await expect(runReport(moversReport, { source, analyzers, ctx }))
      .rejects
      .toThrow(/comparison window/)
  })

  it('counts every rising match in truncated.total, not just the returned page', async () => {
    const ctx: ReportContext = { site: SITE, window, params: {}, registryVersion: 't' }
    const risingRows = Array.from({ length: 10 }, (_, i) => ({
      keyword: `rising ${i}`,
      page: '/p',
      recentClicks: 100 - i,
      baselineClicks: 10,
      recentImpressions: 1000,
      baselineImpressions: 800,
      recentPosition: 5,
      baselinePosition: 7,
      clicksChange: 90 - i,
      clicksChangePercent: 9,
      impressionsChangePercent: 0.25,
      positionChange: -2,
      direction: 'rising',
    }))
    const moversAnalyzer: Analyzer = {
      id: 'movers',
      requires: [],
      build: (): RowQueriesPlan => ({ kind: 'rows', queries: {} }),
      reduce: () => ({ results: risingRows as never[], meta: { total: 500 } }),
    }
    const analyzers = stubRegistry([
      moversAnalyzer,
      stubAnalyzer('decay', []),
      stubAnalyzer('striking-distance', []),
    ])
    const out = await runReport(moversReport, { source, analyzers, ctx })
    expect(out.sections.find(s => s.id === 'rising')!.truncated).toEqual({ kept: 5, total: 500 })
  })

  it('counts every declining match in truncated.total, not just the returned page', async () => {
    const ctx: ReportContext = { site: SITE, window, params: {}, registryVersion: 't' }
    const decliningRows = Array.from({ length: 10 }, (_, i) => ({
      keyword: `declining ${i}`,
      page: '/p',
      recentClicks: 10,
      baselineClicks: 100 - i,
      recentImpressions: 1000,
      baselineImpressions: 800,
      recentPosition: 7,
      baselinePosition: 5,
      clicksChange: -(90 - i),
      clicksChangePercent: -0.9,
      impressionsChangePercent: -0.25,
      positionChange: 2,
      direction: 'declining',
    }))
    const moversAnalyzer: Analyzer = {
      id: 'movers',
      requires: [],
      build: (): RowQueriesPlan => ({ kind: 'rows', queries: {} }),
      reduce: () => ({ results: decliningRows as never[], meta: { total: 500 } }),
    }
    const analyzers = stubRegistry([
      moversAnalyzer,
      stubAnalyzer('decay', []),
      stubAnalyzer('striking-distance', []),
    ])
    const out = await runReport(moversReport, { source, analyzers, ctx })
    expect(out.sections.find(s => s.id === 'decliners')!.truncated).toEqual({ kept: 5, total: 500 })
  })
})

describe('health report', () => {
  const window: ResolvedWindow = { start: '2025-01-01', end: '2025-01-28', days: 28 }

  it('produces ctr-anomaly / change-point / position-volatility sections', async () => {
    const ctx: ReportContext = { site: SITE, window, params: {}, registryVersion: 't' }
    const analyzers = stubRegistry([
      stubAnalyzer('ctr-anomaly', [
        { keyword: 'foo', page: '/a', breachDaysDown: 4, breachDaysUp: 0, clicksLost: 50, severity: 0.8, maxZ: 3.1, baselineCtr: 0.12, baselinePosition: 4, totalImpressions: 800, totalClicks: 30, series: [] },
      ]),
      stubAnalyzer('change-point', [
        { keyword: 'bar', page: '/b', totalDays: 28, totalImpressions: 9000, changeDate: '2025-01-15', llr: 12.3, leftMean: 0.05, rightMean: 0.02, delta: -0.03, leftStddev: 0.01, rightStddev: 0.01, direction: 'worsened', series: [] },
      ]),
      stubAnalyzer('position-volatility', [
        { page: '/x', avgVolatility: 1.4, peakVolatility: 4.2, totalImpressions: 5000, days: [] },
      ]),
    ])
    const out = await runReport(healthReport, { source, analyzers, ctx })
    expect(out.sections.map(s => s.id)).toEqual(['ctr-anomaly', 'change-point', 'position-volatility'])
    expect(out.sections[0]!.findings[0]!.metrics.clicksLost).toBe(50)
    expect(out.sections[1]!.findings[0]!.entity.value).toBe('bar')
    expect(out.sections[2]!.findings[0]!.metrics.peakVolatility).toBe(4.2)
  })

  it('marks coverage partial when an optional step fails', async () => {
    const ctx: ReportContext = { site: SITE, window, params: {}, registryVersion: 't' }
    const analyzers = stubRegistry([
      stubAnalyzer('ctr-anomaly', []),
      // change-point + position-volatility absent → AnalyzerCapabilityError → step status 'error'
    ])
    const out = await runReport(healthReport, { source, analyzers, ctx })
    expect(out.meta.degraded).toBe(true)
    expect(out.sections[1]!.coverage).toBe('partial')
    expect(out.sections[2]!.coverage).toBe('partial')
  })
})

describe('opportunities report', () => {
  const window: ResolvedWindow = { start: '2025-01-01', end: '2025-01-28', days: 28 }
  const opportunitiesReport = defaultReportRegistry.getReport('opportunities')!

  it('keeps query migration separate from page counts and preserves observed low CTR clicks', async () => {
    const ctx: ReportContext = { site: SITE, window, params: {}, registryVersion: 't' }
    const analyzers = stubRegistry([
      stubAnalyzer('striking-distance', [
        { keyword: 'k1', page: '/p1', clicks: 1, impressions: 200, ctr: 0.005, position: 9, potentialClicks: 30 },
      ]),
      stubAnalyzer('opportunity', [
        { keyword: 'k2', page: '/p2', clicks: 5, impressions: 1000, ctr: 0.005, position: 6, opportunityScore: 0.8, potentialClicks: 50, factors: {} },
      ]),
      // A row the analyzer can return: top-10 position, CTR under 3%, and
      // some clicks. The section must not call it "0 clicks".
      stubAnalyzer('zero-click', [
        { query: 'k3', page: '/p3', clicks: 12, impressions: 1500, ctr: 0.008, position: 2.4 },
      ]),
      stubAnalyzer('query-migration', [
        { sourcePage: '/old', targetPage: '/new', weight: 0.9, queryCount: 12, exactCount: 8, fuzzyCount: 4, examples: [] },
      ]),
    ])
    const out = await runReport(opportunitiesReport, { source, analyzers, ctx })
    expect(out.sections.find(s => s.id === 'opportunity-pages')?.findings.map(f => f.entity.value)).toEqual(['/p1', '/p2', '/p3'])
    expect(out.meta.degraded).toBe(false)
    const zeroClick = out.sections.find(s => s.id === 'zero-click')!.findings[0]!
    expect(zeroClick.why).toBe('0.8% CTR at position 2.4 on /p3')
    expect(zeroClick.metrics.clicks).toBe(12)
  })

  it('marks a section partial and counts every match when its step was truncated', async () => {
    const ctx: ReportContext = { site: SITE, window, params: { maxFindings: 2 }, registryVersion: 't' }
    const striking = Array.from({ length: 3 }, (_, i) => ({ keyword: `k${i}`, page: '/p', clicks: 1, impressions: 200, ctr: 0.005, position: 9, potentialClicks: 30 - i }))
    // Its one row query fills a 1-row budget, so dispatch reports truncation.
    const truncatedStriking: Analyzer = {
      id: 'striking-distance',
      requires: [],
      build: (): RowQueriesPlan => ({ kind: 'rows', queries: { q: { state: { dimensions: ['query'], rowLimit: 1 } } } }),
      reduce: () => ({ results: striking as never[], meta: { total: 40 } }),
    }
    const analyzers = stubRegistry([
      truncatedStriking,
      stubAnalyzer('opportunity', []),
      stubAnalyzer('zero-click', []),
      stubAnalyzer('query-migration', []),
    ])
    const oneRowSource = createInMemoryQuerySource({ queryRows: () => [{ query: 'x' }] })
    const out = await runReport(opportunitiesReport, { source: oneRowSource, analyzers, ctx })
    const section = out.sections.find(s => s.id === 'striking-distance')!
    expect(section.coverage).toBe('partial')
    expect(section.truncated).toEqual({ kept: 2, total: 40 })
    expect(out.meta.steps.find(s => s.key === 'striking')!.coverage).toEqual({ kind: 'truncated', fetched: 1 })
    expect(out.sections.find(s => s.id === 'opportunity-pages')).toMatchObject({
      coverage: 'partial',
      findings: [{ entity: { kind: 'page', value: '/p' }, metrics: { queryCount: 3 } }],
    })
  })

  it('keeps zero scores from displacing a page with an observed CTR gap', async () => {
    const ctx: ReportContext = { site: SITE, window, params: { maxFindings: 1 }, registryVersion: 't' }
    const rows = [
      { query: 'brand', page: '/healthy', clicks: 80, impressions: 200, ctr: 0.4, position: 1 },
      { query: 'brand home', page: '/healthy', clicks: 80, impressions: 200, ctr: 0.4, position: 1 },
      { query: 'guide', page: '/weak', clicks: 0, impressions: 200, ctr: 0, position: 8 },
    ]
    const { sections } = await runReport(opportunitiesReport, {
      source: createInMemoryQuerySource({ queryRows: () => rows }),
      analyzers: defaultAnalyzerRegistry,
      ctx,
    })
    const pages = sections.find(s => s.id === 'opportunity-pages')!
    expect(pages.findings).toMatchObject([{ entity: { value: '/weak' }, metrics: { queryCount: 1, opportunityCount: 1 } }])
    expect(pages.truncated).toBeUndefined()
    const queries = sections.find(s => s.id === 'low-ctr')!
    expect(queries.coverage).toBe('full')
    expect(queries.truncated).toBeUndefined()
  })

  it('keeps independent page signals for a query with a zero opportunity score', async () => {
    const ctx: ReportContext = { site: SITE, window, params: {}, registryVersion: 't' }
    const rows = [{ query: 'guide', page: '/guide', clicks: 30, impressions: 1500, ctr: 0.02, position: 10 }]
    const { sections } = await runReport(opportunitiesReport, {
      source: createInMemoryQuerySource({ queryRows: () => rows }),
      analyzers: defaultAnalyzerRegistry,
      ctx,
    })
    expect(sections.find(s => s.id === 'low-ctr')?.findings).toEqual([])
    expect(sections.find(s => s.id === 'opportunity-pages')?.findings).toEqual([
      { entity: { kind: 'page', value: '/guide' }, metrics: { queryCount: 1, opportunityCount: 0, strikingDistanceCount: 1, lowCtrCount: 1 } },
    ])
  })

  it('counts distinct queries before trimming each section and keeps exact page variants apart', async () => {
    const ctx: ReportContext = { site: SITE, window, params: { maxFindings: 2 }, registryVersion: 't' }
    const repeated = { keyword: 'test', page: '/p', potentialClicks: 10 }
    const analyzers = stubRegistry([
      stubAnalyzer('striking-distance', [
        { ...repeated, page: '/p/' },
        { ...repeated, page: '/P' },
        repeated,
        repeated,
        { ...repeated, keyword: 'Test' },
      ]),
      stubAnalyzer('opportunity', [{ keyword: 'test', page: '/p', opportunityScore: 60 }, { keyword: 'other', page: '/p', opportunityScore: 40 }]),
      stubAnalyzer('zero-click', [{ query: 'test', page: '/p', ctr: 0.01, position: 6 }]),
      stubAnalyzer('query-migration', []),
    ])
    const { sections } = await runReport(opportunitiesReport, { source, analyzers, ctx })
    const pages = sections.find(s => s.id === 'opportunity-pages')!
    expect(pages.coverage).toBe('full')
    expect(pages.truncated).toEqual({ kept: 2, total: 3 })
    expect(pages.findings).toEqual([
      { entity: { kind: 'page', value: '/p' }, metrics: { queryCount: 3, strikingDistanceCount: 2, opportunityCount: 2, lowCtrCount: 1 } },
      { entity: { kind: 'page', value: '/P' }, metrics: { queryCount: 1, strikingDistanceCount: 1, opportunityCount: 0, lowCtrCount: 0 } },
    ])
  })

  it.each([
    ['unassigned page', stubAnalyzer('opportunity', [{ keyword: 'other', page: null, opportunityScore: 60 }])],
    ['empty query', stubAnalyzer('opportunity', [{ keyword: '', page: '/p', opportunityScore: 60 }])],
    ['failed analyzer', undefined],
  ] as const)('keeps observed page evidence despite missing inputs (%s)', async (_, optional) => {
    const ctx: ReportContext = { site: SITE, window, params: {}, registryVersion: 't' }
    const analyzers = stubRegistry([
      stubAnalyzer('striking-distance', [{ keyword: 'test', page: '/p', potentialClicks: 10 }]),
      ...(optional ? [optional] : []),
      stubAnalyzer('zero-click', []),
      stubAnalyzer('query-migration', []),
    ])
    const { sections } = await runReport(opportunitiesReport, { source, analyzers, ctx })
    const pages = sections.find(s => s.id === 'opportunity-pages')!
    expect(pages).toMatchObject({
      coverage: 'partial',
      findings: [{ entity: { kind: 'page', value: '/p' }, metrics: { queryCount: 1 } }],
    })
    if (!optional)
      expect(pages.findings[0]?.metrics).not.toHaveProperty('opportunityCount')
  })

  it.each([
    { matches: 1, fetchBudget: 1, coverage: 'partial', queryCount: 1 },
    { matches: 100, fetchBudget: 500, coverage: 'full', queryCount: 100 },
    { matches: 101, fetchBudget: 500, coverage: 'partial', queryCount: 100 },
  ])('distinguishes source and analyzer caps from page trimming ($matches matches)', async ({ matches, fetchBudget, coverage, queryCount }) => {
    const ctx: ReportContext = { site: SITE, window, params: { maxFindings: 1000 }, registryVersion: 't', fetchBudget }
    const rows = Array.from({ length: matches }, (_, i) => ({
      query: `q${i}`,
      page: '/p',
      clicks: 1,
      impressions: 250,
      ctr: 0.004,
      position: 25,
    }))
    const report = await runReport(opportunitiesReport, {
      source: createInMemoryQuerySource({ queryRows: () => rows }),
      analyzers: defaultAnalyzerRegistry,
      ctx,
    })
    const pages = report.sections.find(s => s.id === 'opportunity-pages')!
    expect(pages.coverage).toBe(coverage)
    expect(pages.truncated).toBeUndefined()
    expect(pages.findings[0]?.metrics.queryCount).toBe(queryCount)
    const queries = report.sections.find(s => s.id === 'low-ctr')!
    expect(queries.coverage).toBe(coverage)
    expect(queries.truncated).toBeUndefined()
  })
})

describe('risks report', () => {
  const window: ResolvedWindow = {
    start: '2025-01-01',
    end: '2025-01-28',
    days: 28,
    comparison: { start: '2024-12-04', end: '2024-12-31' },
  }

  it('produces 4 sections; severity scales with lost clicks', async () => {
    const ctx: ReportContext = { site: SITE, window, params: {}, registryVersion: 't' }
    const analyzers = stubRegistry([
      stubAnalyzer('decay', [
        { page: '/dying', currentClicks: 5, previousClicks: 300, lostClicks: 295, declinePercent: 0.98, currentPosition: 11, previousPosition: 5, positionDrop: 6 },
      ]),
      stubAnalyzer('cannibalization', [
        { keyword: 'cannibal', totalClicks: 50, totalImpressions: 2000, competitorCount: 2, competitors: [{ url: '/a' }, { url: '/b' }] },
      ]),
      stubAnalyzer('dark-traffic', [
        { url: '/dark', totalClicks: 100, attributedClicks: 30, darkClicks: 70, darkPercent: 0.7, keywordCount: 12 },
      ]),
      stubAnalyzer('device-gap', [
        { date: '2025-01-15', desktop: { ctr: 0.04, position: 5 }, mobile: { ctr: 0.02, position: 9 }, gaps: { ctrGap: 0.02, positionGap: -4 } },
      ]),
    ])
    const { risksReport } = await import('../src/report/reports/risks')
    expect(risksReport.plan({}, window).find(s => s.key === 'cannibalization')?.params.fuzzy).toBe(true)
    const out = await runReport(risksReport, { source, analyzers, ctx })
    expect(out.sections.map(s => s.id)).toEqual(['decay', 'cannibalization', 'dark-traffic', 'device-gap'])
    expect(out.sections[0]!.severity).toBe('high')
    expect(out.sections[1]!.findings[0]!.metrics.pages).toBe(2)
  })

  it('throws without a comparison window', async () => {
    const noCmp: ResolvedWindow = { start: '2025-01-01', end: '2025-01-28', days: 28 }
    const ctx: ReportContext = { site: SITE, window: noCmp, params: {}, registryVersion: 't' }
    const analyzers = stubRegistry([
      stubAnalyzer('decay', []),
      stubAnalyzer('cannibalization', []),
      stubAnalyzer('dark-traffic', []),
      stubAnalyzer('device-gap', []),
    ])
    const { risksReport } = await import('../src/report/reports/risks')
    await expect(runReport(risksReport, { source, analyzers, ctx })).rejects.toThrow(/comparison window/)
  })
})

describe('triage report', () => {
  const window: ResolvedWindow = { start: '2025-01-01', end: '2025-03-31', days: 90 }

  it('filters change-points + volatility to the target page', async () => {
    const ctx: ReportContext = {
      site: SITE,
      window,
      params: { target: '/blog/foo', targetKind: 'page' },
      registryVersion: 't',
    }
    const analyzers = stubRegistry([
      stubAnalyzer('change-point', [
        { keyword: 'k1', page: '/blog/foo', changeDate: '2025-02-15', delta: -0.05, llr: 8.2, leftMean: 0.05, rightMean: 0.0, leftStddev: 0.01, rightStddev: 0.01, totalDays: 90, totalImpressions: 1000, direction: 'worsened', series: [] },
        { keyword: 'k2', page: '/other', changeDate: '2025-02-20', delta: -0.1, llr: 12.0, leftMean: 0.05, rightMean: 0.0, leftStddev: 0.01, rightStddev: 0.01, totalDays: 90, totalImpressions: 1000, direction: 'worsened', series: [] },
      ]),
      stubAnalyzer('query-migration', [
        { sourcePage: '/blog/foo', targetPage: '/blog/bar', weight: 0.7, queryCount: 5, exactCount: 3, fuzzyCount: 2, examples: [] },
      ]),
      stubAnalyzer('position-volatility', [
        { page: '/blog/foo', avgVolatility: 1.2, peakVolatility: 3.5, totalImpressions: 4000, days: [] },
        { page: '/other', avgVolatility: 2.0, peakVolatility: 5.0, totalImpressions: 8000, days: [] },
      ]),
    ])
    const { triageReport } = await import('../src/report/reports/triage')
    const out = await runReport(triageReport, { source, analyzers, ctx })
    expect(out.sections.map(s => s.id)).toEqual(['change-point', 'query-migration', 'position-volatility'])
    expect(out.sections[0]!.findings).toHaveLength(1)
    expect(out.sections[0]!.findings[0]!.entity.value).toBe('/blog/foo')
    expect(out.sections[1]!.findings).toHaveLength(1)
    expect(out.sections[2]!.findings).toHaveLength(1)
    expect(out.sections[2]!.findings[0]!.entity.value).toBe('/blog/foo')
  })

  it('throws without a target', async () => {
    const ctx: ReportContext = { site: SITE, window, params: {}, registryVersion: 't' }
    const analyzers = stubRegistry([
      stubAnalyzer('change-point', []),
      stubAnalyzer('query-migration', []),
      stubAnalyzer('position-volatility', []),
    ])
    const { triageReport } = await import('../src/report/reports/triage')
    await expect(runReport(triageReport, { source, analyzers, ctx })).rejects.toThrow(/--target/)
  })
})

describe('pre-publish report', () => {
  const window: ResolvedWindow = { start: '2025-01-01', end: '2025-03-31', days: 90 }

  it('surfaces cannibalization + striking-distance entries that touch the topic', async () => {
    const ctx: ReportContext = {
      site: SITE,
      window,
      params: { topic: 'widget' },
      registryVersion: 't',
    }
    const analyzers = stubRegistry([
      stubAnalyzer('cannibalization', [
        { keyword: 'best widget guide', totalClicks: 30, totalImpressions: 1500, competitorCount: 2, competitors: [{ url: '/a' }, { url: '/b' }] },
        { keyword: 'schema validator', variants: ['schema validator', 'widget schema checker'], totalClicks: 10, totalImpressions: 400, competitorCount: 2, competitors: [{ url: '/d' }, { url: '/e' }] },
        { keyword: 'unrelated', totalClicks: 90, totalImpressions: 6000, competitorCount: 1, competitors: [{ url: '/c' }] },
      ]),
      stubAnalyzer('striking-distance', [
        { keyword: 'cheap widgets', page: '/p1', clicks: 2, impressions: 1200, ctr: 0.001, position: 9, potentialClicks: 80 },
        { keyword: 'apples', page: '/p2', clicks: 1, impressions: 200, ctr: 0.005, position: 12, potentialClicks: 20 },
      ]),
    ])
    const { prePublishReport } = await import('../src/report/reports/pre-publish')
    expect(prePublishReport.plan({ topic: 'widget' }, window).find(s => s.key === 'cannibalization')?.params.fuzzy).toBe(true)
    const out = await runReport(prePublishReport, { source, analyzers, ctx })
    expect(out.sections.map(s => s.id)).toEqual(['cannibalization-risk', 'striking-peers'])
    expect(out.sections[0]!.findings).toHaveLength(2)
    expect(out.sections[0]!.findings.map(f => f.entity.value)).toEqual(['best widget guide', 'schema validator'])
    expect(out.sections[1]!.findings).toHaveLength(1)
    expect(out.sections[1]!.findings[0]!.entity.value).toBe('cheap widgets')
  })

  it('throws without a topic', async () => {
    const ctx: ReportContext = { site: SITE, window, params: {}, registryVersion: 't' }
    const analyzers = stubRegistry([
      stubAnalyzer('cannibalization', []),
      stubAnalyzer('striking-distance', []),
    ])
    const { prePublishReport } = await import('../src/report/reports/pre-publish')
    await expect(runReport(prePublishReport, { source, analyzers, ctx })).rejects.toThrow(/--topic/)
  })
})

describe('growth report', () => {
  const window: ResolvedWindow = { start: '2024-08-07', end: '2024-11-04', days: 90 }

  it('aggregates across 5 strategic signals; url-clusters and long-tail have page findings', async () => {
    const ctx: ReportContext = { site: SITE, window, params: {}, registryVersion: 't' }
    const analyzers = stubRegistry([
      stubAnalyzer('content-velocity', [
        { week: '2024-W36', newKeywords: 30, totalKeywords: 200 },
        { week: '2024-W37', newKeywords: 25, totalKeywords: 215 },
      ]),
      stubAnalyzer('keyword-breadth', [
        { bucket: '1-5', pageCount: 80 },
        { bucket: '6-20', pageCount: 30 },
      ]),
      stubAnalyzer('intent-atlas', [
        { clusterKey: 'guides', keywordCount: 40, totalImpressions: 5000, totalClicks: 200, ctr: 0.04, avgPosition: 7 },
        { clusterKey: 'reviews', keywordCount: 25, totalImpressions: 3000, totalClicks: 150, ctr: 0.05, avgPosition: 5 },
      ]),
      stubAnalyzer('url-clusters', [
        { url: '/tools/schema-validator', leadQuery: 'schema validator', keywordCount: 12, totalImpressions: 9000, totalClicks: 300, meanDominanceShare: 0.96 },
        { url: '/learn-seo/open-graph', leadQuery: 'og tags', keywordCount: 8, totalImpressions: 4200, totalClicks: 140, meanDominanceShare: 0.88 },
      ], { synonymPairs: [{ queryA: 'og tags', queryB: 'open graph seo', cosine: 0.94, sharedUrls: 2, combinedImpressions: 800, topSharedUrl: '/learn-seo/open-graph' }] }),
      stubAnalyzer('long-tail', [
        { page: '/a', queryCount: 500, totalImpressions: 9000, totalClicks: 200, slope: -0.5, intercept: 1, r2: 0.9, headImpressions: 7200, headShare: 0.8, fingerprint: 'head-heavy', points: [] },
        { page: '/b', queryCount: 200, totalImpressions: 4000, totalClicks: 100, slope: -0.3, intercept: 1, r2: 0.8, headImpressions: 1500, headShare: 0.4, fingerprint: 'balanced', points: [] },
      ]),
    ])
    const { growthReport } = await import('../src/report/reports/growth')
    expect(growthReport.plan({}, window).find(s => s.key === 'intent-atlas')?.params.fuzzy).toBe(true)
    expect(growthReport.plan({}, window).find(s => s.key === 'url-clusters')?.type).toBe('url-clusters')
    const out = await runReport(growthReport, { source, analyzers, ctx })
    expect(out.sections.map(s => s.id)).toEqual(['content-velocity', 'keyword-breadth', 'intent-atlas', 'url-clusters', 'long-tail'])
    expect(out.sections[0]!.summary.magnitudeLabel).toContain('55 search queries first observed within this window')
    expect(out.sections[3]!.summary.magnitudeLabel).toContain('2 URL topic clusters covering 20 search queries; 1 cross-lexical synonym pair')
    expect(out.sections[3]!.findings).toHaveLength(2)
    expect(out.sections[3]!.findings[0]!.entity).toEqual({ kind: 'page', value: '/tools/schema-validator' })
    expect(out.sections[3]!.findings[0]!.why).toContain('"schema validator" + 11 related queries')
    expect(out.sections[4]!.findings).toHaveLength(2)
    expect(out.sections[4]!.findings[0]!.entity.value).toBe('/a')
  })
})

describe('brand report', () => {
  const window: ResolvedWindow = { start: '2025-01-01', end: '2025-01-28', days: 28 }

  it('surfaces top brand keywords + concentration', async () => {
    const ctx: ReportContext = {
      site: SITE,
      window,
      params: { brandTerms: 'acme,acme corp' },
      registryVersion: 't',
    }
    const brandResult = {
      results: [
        { query: 'acme product', clicks: 100, impressions: 800, ctr: 0.125, position: 2, segment: 'brand' },
        { query: 'best widgets', clicks: 50, impressions: 1500, ctr: 0.033, position: 6, segment: 'non-brand' },
      ],
      meta: {
        summary: { brandClicks: 100, nonBrandClicks: 50, brandShare: 0.667, brandImpressions: 800, nonBrandImpressions: 1500 },
      },
    }
    const analyzers: Parameters<typeof runReport>[1]['analyzers'] = {
      listAnalyzerIds: () => ['brand', 'concentration'],
      getAnalyzerVariants: () => undefined,
      resolveAnalyzer: (id: string) => ({
        id,
        requires: [],
        build: () => ({ kind: 'rows' as const, queries: {} }),
        reduce: () => id === 'brand'
          ? brandResult
          : { results: [{ giniCoefficient: 0.6, hhi: 1800, topNConcentration: 0.45, topNItems: [{ identifier: 'acme product', clicks: 100, share: 0.45 }], totalItems: 100, totalClicks: 220, riskLevel: 'medium' }] },
      }),
      listAnalyzersFor: () => [],
      listAnalyzerIdsFor: () => ['brand', 'concentration'],
    }
    const { brandReport } = await import('../src/report/reports/brand')
    const out = await runReport(brandReport, { source, analyzers, ctx })
    expect(out.sections.map(s => s.id)).toEqual(['brand-split', 'concentration'])
    expect(out.sections[0]!.findings[0]!.entity.value).toBe('acme product')
    expect(out.sections[0]!.summary.magnitudeLabel).toContain('brand share 66.7%')
    expect(out.sections[1]!.severity).toBe('medium')
  })

  it('throws without --brand-terms', async () => {
    const ctx: ReportContext = { site: SITE, window, params: {}, registryVersion: 't' }
    const analyzers = stubRegistry([
      stubAnalyzer('brand', []),
      stubAnalyzer('concentration', []),
    ])
    const { brandReport } = await import('../src/report/reports/brand')
    await expect(runReport(brandReport, { source, analyzers, ctx })).rejects.toThrow(/--brand-terms/)
  })
})
