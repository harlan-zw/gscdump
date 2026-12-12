import { encodeBingTotalsFacets } from '@gscdump/contracts/v1'
import { createGscdumpV1Client } from '@gscdump/sdk/v1'
import { describe, expect, it, vi } from 'vitest'

describe('bing public dataset client', () => {
  it('reads ranked Pages through the Site boundary and preserves future fields', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
      const requested = new URL(String(url), 'https://example.com')
      expect(requested.pathname).toBe('/api/_gscdump/partner/v1/sites/s_site/bing/data')
      expect(Object.fromEntries(requested.searchParams)).toEqual({ dataset: 'pages', startDate: '2026-08-01', endDate: '2026-08-31', limit: '25', offset: '25' })
      expect(init?.method).toBe('GET')
      return Response.json({ data: {
        searchEngine: 'bing',
        siteUrl: 'https://nuxtseo.com/',
        dataset: 'pages',
        semantics: 'ranked-pages',
        sync: { _tag: 'ready', observedAt: '2026-09-01T08:00:00.000Z', providerStartDate: '2026-08-01', providerEndDate: '2026-08-31', futureSync: true },
        rows: [{ date: '2026-08-21', page: 'https://nuxtseo.com/', clicks: 3, impressions: 20, averageClickPosition: null, averageImpressionPosition: 4, futureRow: true }],
        pagination: { total: 26, limit: 25, offset: 25, hasMore: false },
      }, meta: { requestId: 'req_bing', surface: 'partner', version: '1.0' } })
    })
    const client = createGscdumpV1Client({ apiRoot: '/api/_gscdump', credential: 'user_secret', fetch })
    const result = await client.getSiteBingData({ params: { siteId: 's_site' }, query: { dataset: 'pages', startDate: '2026-08-01', endDate: '2026-08-31', limit: 25, offset: 25 } })
    expect(result.data).toMatchObject({ dataset: 'pages', semantics: 'ranked-pages', sync: { futureSync: true }, rows: [{ averageClickPosition: null, futureRow: true }] })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('reads ranked keyword totals in one request', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (url) => {
      const requested = new URL(String(url), 'https://example.com')
      expect(requested.pathname).toBe('/api/_gscdump/partner/v1/sites/s_site/bing/data/totals')
      expect(Object.fromEntries(requested.searchParams)).toEqual({ dataset: 'keywords', startDate: '2025-12-01', endDate: '2026-11-30', limit: '3', offset: '0' })
      return Response.json({ data: {
        searchEngine: 'bing',
        siteUrl: 'https://nuxtseo.com/',
        dataset: 'keywords',
        semantics: 'ranked-keyword-totals',
        sync: { _tag: 'ready', observedAt: '2026-12-01T08:00:00.000Z', providerStartDate: '2025-12-01', providerEndDate: '2026-11-30' },
        totals: { clicks: 40, impressions: 900, futureTotal: true },
        rows: [{ keyword: 'nuxt seo', clicks: 30, impressions: 400, averageClickPosition: 1.5, averageImpressionPosition: 3.2 }],
        pagination: { total: 4000, limit: 3, offset: 0, hasMore: true },
      }, meta: { requestId: 'req_bing', surface: 'partner', version: '1.0' } })
    })
    const client = createGscdumpV1Client({ apiRoot: '/api/_gscdump', credential: 'user_secret', fetch })
    const result = await client.getSiteBingDataTotals({ params: { siteId: 's_site' }, query: { dataset: 'keywords', startDate: '2025-12-01', endDate: '2026-11-30', limit: 3, offset: 0 } })
    expect(result.data).toMatchObject({ semantics: 'ranked-keyword-totals', totals: { clicks: 40, futureTotal: true }, pagination: { total: 4000 } })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('forwards sort, search, facets, and comparison params for keyword totals', async () => {
    const facets = encodeBingTotalsFacets([{ op: 'regex', value: '^how\\b' }])
    const fetch = vi.fn<typeof globalThis.fetch>(async (url) => {
      const requested = new URL(String(url), 'https://example.com')
      expect(requested.pathname).toBe('/api/_gscdump/partner/v1/sites/s_site/bing/data/totals')
      expect(Object.fromEntries(requested.searchParams)).toEqual({
        compareEndDate: '2026-07-31',
        compareStartDate: '2026-07-01',
        dataset: 'keywords',
        direction: 'desc',
        endDate: '2026-08-31',
        facets,
        limit: '5',
        offset: '0',
        search: 'nuxt',
        sort: 'impressions',
        startDate: '2026-08-01',
      })
      return Response.json({ data: {
        searchEngine: 'bing',
        siteUrl: 'https://nuxtseo.com/',
        dataset: 'keywords',
        semantics: 'ranked-keyword-totals',
        sync: { _tag: 'ready', observedAt: '2026-09-01T08:00:00.000Z', providerStartDate: '2026-07-01', providerEndDate: '2026-08-31' },
        totals: { clicks: 10, impressions: 200 },
        prevTotals: { clicks: 8, impressions: 150 },
        rows: [{
          keyword: 'how to use nuxt seo',
          clicks: 10,
          impressions: 200,
          averageClickPosition: 2.1,
          averageImpressionPosition: 3.4,
          prevClicks: 8,
          prevImpressions: 150,
          prevAverageClickPosition: 2.5,
          prevAverageImpressionPosition: 4.0,
        }],
        pagination: { total: 1, limit: 5, offset: 0, hasMore: false },
      }, meta: { requestId: 'req_bing', surface: 'partner', version: '1.0' } })
    })
    const client = createGscdumpV1Client({ apiRoot: '/api/_gscdump', credential: 'user_secret', fetch })
    const result = await client.getSiteBingDataTotals({
      params: { siteId: 's_site' },
      query: {
        dataset: 'keywords',
        startDate: '2026-08-01',
        endDate: '2026-08-31',
        limit: 5,
        offset: 0,
        sort: 'impressions',
        direction: 'desc',
        search: 'nuxt',
        facets,
        compareStartDate: '2026-07-01',
        compareEndDate: '2026-07-31',
      },
    })
    expect(result.data).toMatchObject({
      prevTotals: { clicks: 8, impressions: 150 },
      rows: [{ keyword: 'how to use nuxt seo', prevClicks: 8, prevImpressions: 150 }],
    })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['[invalid', 'unclosed character class'],
    ['(?=lookahead)', 'lookaround'],
    ['^*', 'quantified assertion'],
  ])('rejects invalid Bing regex facet %s (%s) before sending a request', async (pattern) => {
    const fetch = vi.fn<typeof globalThis.fetch>()
    const client = createGscdumpV1Client({ apiRoot: '/api/_gscdump', credential: 'user_secret', fetch })
    await expect(client.getSiteBingDataTotals({
      params: { siteId: 's_site' },
      query: {
        dataset: 'keywords',
        startDate: '2026-08-01',
        endDate: '2026-08-31',
        facets: encodeBingTotalsFacets([{ op: 'regex', value: pattern }]),
      },
    })).rejects.toMatchObject({ code: 'request_validation' })
    expect(fetch).not.toHaveBeenCalled()
  })
})
