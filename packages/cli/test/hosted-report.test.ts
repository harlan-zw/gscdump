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
})
