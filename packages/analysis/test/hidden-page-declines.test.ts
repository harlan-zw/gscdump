import { describe, expect, it } from 'vitest'
import { hiddenPageDeclines } from '../src/report/hidden-page-declines'

const flatSite = { previousClicks: 1000, currentClicks: 1000 }
const options = { minClicksChange: 5 }

function row(page: string, previousClicks: number, currentClicks: number, currentPosition: number | null = 3) {
  return { page, previousClicks, currentClicks, currentPosition }
}

describe('page declines compared with the whole Site', () => {
  it('includes a page exactly 20 percentage points below a declining Site', () => {
    const results = hiddenPageDeclines([row('/docs', 100, 70)], { previousClicks: 1000, currentClicks: 900 }, options)
    expect(results).toEqual([{
      entity: { kind: 'page', value: '/docs' },
      delta: { metric: 'clicks', prior: 100, current: 70, pct: -30 },
      metrics: { clicks: 70, lostClicks: 30, declinePercent: 0.3, siteClicksChangePercent: -10, gapPercentagePoints: 20 },
      why: 'Page clicks fell 30%. Site clicks fell 10%.',
    }])
  })

  it('detects a loss despite Site growth and leaves small changes alone', () => {
    const rows = [row('/docs', 50, 40), row('/guide', 500, 420), row('/small', 15, 1)]
    const results = hiddenPageDeclines(rows, { previousClicks: 1000, currentClicks: 1100 }, options)
    expect(results.map(r => r.why)).toEqual(['Page clicks fell 20%. Site clicks rose 10%.'])
  })

  it('ignores a large loss that tracks the Site and one just below the gap threshold', () => {
    const rows = [row('/guide', 500, 350), row('/docs', 300, 151)]
    expect(hiddenPageDeclines(rows, { previousClicks: 1000, currentClicks: 700 }, options)).toEqual([])
  })

  it('keeps measured zero clicks distinct from a missing page', () => {
    const rows = [row('/seen', 50, 0), row('/missing', 100, 0, null)]
    expect(hiddenPageDeclines(rows, flatSite, options).map(r => r.entity.value)).toEqual(['/seen'])
  })

  it('honours a higher minimum click change, then sorts losses by size and URL', () => {
    const rows = [row('/z', 60, 30), row('/below', 50, 21), row('/a', 100, 70), row('/b', 150, 90)]
    const results = hiddenPageDeclines(rows, flatSite, { minClicksChange: 30 })
    expect(results.map(r => r.entity.value)).toEqual(['/b', '/a', '/z'])
  })

  it.each([
    { previousClicks: 0, currentClicks: 1000 },
    { previousClicks: 1000, currentClicks: Number.NaN },
  ])('cannot compare with invalid Site totals %j', (site) => {
    expect(hiddenPageDeclines([row('/guide', 100, 50)], site, options)).toEqual([])
  })
})
