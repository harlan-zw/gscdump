import type { RunReportV1Data } from '@gscdump/contracts/v1'
import { describe, expect, it } from 'vitest'
import { formatHostedReport, hostedReportRequest } from '../src/hosted-report'

const ESC = '\x1B'

describe('hosted report arguments', () => {
  it('preserves the caller findings cap and movers threshold', () => {
    expect(hostedReportRequest('movers', { 'max-findings': '1', 'min-clicks-change': '3', 'period': '28d' })).toMatchObject({ reportId: 'movers', maxFindings: 1, minClicksChange: 3, period: 'last-28d' })
  })

  it('rejects a brand pattern, which only a local report runs', () => {
    expect(() => hostedReportRequest('brand', { 'brand-terms': 'h&m', 'brand-pattern': 'h.m' })).toThrow('--brand-pattern')
  })
})

describe('hosted report text', () => {
  const hostile = (label: string): string => `${label}${ESC}]8;;https://evil.example${ESC}\\${ESC}[2J\r\n${ESC}[31mspoof`
  const report = {
    site: hostile('sc-domain:example.com'),
    generatedAt: '2026-12-01T00:00:00.000Z',
    cached: false,
    window: { start: hostile('2026-11-01'), end: hostile('2026-11-28'), days: 28 },
    meta: { durationMs: 1, rowsScanned: 1, degraded: true, steps: [] },
    sections: [{
      id: hostile('decliners'),
      title: hostile('Declining pages'),
      summary: {},
      coverage: 'partial',
      truncated: { kept: 1, total: 2 },
      findings: [{ entity: { kind: 'page', value: hostile('/a') }, metrics: { [hostile('clicks')]: 3 } }],
    }],
  } as unknown as RunReportV1Data

  it('flags partial page counts even if every step ran and all returned pages fit', () => {
    const { lines } = formatHostedReport('opportunities', {
      ...report,
      meta: { ...report.meta, degraded: false },
      sections: [{
        id: 'opportunity-pages',
        title: 'Pages by distinct queries',
        coverage: 'partial',
        summary: {},
        findings: [{ entity: { kind: 'page', value: '/docs' }, metrics: { queryCount: 3 } }],
      }],
    })
    expect(lines).toContain('Pages by distinct queries (partial)')
    expect(lines).toContain('/docs: queryCount=3')
  })

  it('prints each response field on its own line without terminal control sequences', () => {
    const { lines, warnings } = formatHostedReport('movers', report)
    for (const line of [...lines, ...warnings])
      // eslint-disable-next-line no-control-regex
      expect(line).not.toMatch(/[\x00-\x1F\x7F-\x9F]/)
    expect(lines.join('\n')).toContain('/a')
    expect(lines.join('\n')).toContain('clicks')
    expect(lines.join('\n')).toContain('Declining pages')
    expect(lines.filter(line => line.includes('/a'))).toHaveLength(1)
  })

  it('shows both windows and the Site summary even without page findings', () => {
    const { lines } = formatHostedReport('movers', {
      ...report,
      window: { ...report.window, comparison: { start: '2026-10-04', end: '2026-10-31' } },
      sections: [{
        id: 'site-change',
        title: 'Site change',
        summary: { delta: -18, magnitudeLabel: hostile('Clicks fell by 18.') },
        coverage: 'full',
        findings: [],
      }],
    })
    expect(lines).toContain('vs 2026-10-04 to 2026-10-31')
    expect(lines.at(-1)).toContain('Clicks fell by 18.')
    expect(lines.at(-1)).not.toContain(ESC)
    expect(lines.at(-1)).not.toContain('\n')
  })

  it('shows the page comparison without exposing raw ratios', () => {
    const { lines } = formatHostedReport('movers', {
      ...report,
      sections: [{
        ...report.sections[0],
        findings: [{
          entity: { kind: 'page', value: '/a' },
          metrics: { clicks: 40, lostClicks: 60, declinePercent: 0.6, siteClicksChangePercent: -1, gapPercentagePoints: 59 },
          why: 'Page clicks fell 60%. Site clicks fell 1%.',
        }],
      }],
    })
    expect(lines.at(-1)).toContain('Page clicks fell 60%. Site clicks fell 1%.')
    expect(lines.at(-1)).toContain('lostClicks=60')
    expect(lines.at(-1)).not.toContain('declinePercent')
  })
})
