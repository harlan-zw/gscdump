import { createGscdumpV1Client } from '@gscdump/sdk/v1'
import { describe, expect, it, vi } from 'vitest'

const params = { siteId: 's_example' }
const query = { startDate: '2026-11-01', endDate: '2026-11-30', searchType: 'web' as const, dimension: 'page' as const }
const alphabet = 'abcdefghijklmnopqrstuvwxyz'
const countryCodes = Array.from({ length: 257 }, (_, index) => `a${alphabet[Math.floor(index / 26)]}${alphabet[index % 26]}`)

describe('hosted generative AI reporting', () => {
  it('reads the captured dates of each table independently', async () => {
    const data = {
      searchType: 'web',
      tables: [
        { table: 'generative_ai_dates', captures: [{ startDate: '2026-11-01', endDate: '2026-11-30' }] },
        { table: 'generative_ai_pages', captures: [] },
      ],
    }
    const fetch = vi.fn<typeof globalThis.fetch>(async (url) => {
      expect(String(url)).toContain('/partner/v1/sites/s_example/generative-ai/coverage')
      return Response.json({ data, meta: { requestId: 'req_test', surface: 'partner', version: '1.0' } })
    })
    const client = createGscdumpV1Client({ apiRoot: '/api/_gscdump', credential: 'user_secret', fetch })

    await expect(client.getSiteGenerativeAiCoverage({ params, query: { searchType: 'web' } })).resolves.toMatchObject({ data })
  })

  it('returns Google metrics without average position', async () => {
    const data = {
      ...query,
      source: 'google',
      responseAggregationType: 'byPage',
      rows: [{ keys: ['https://example.com/guide'], clicks: 2, impressions: 50, ctr: 0.04 }],
    }
    const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
      expect(String(url)).toContain('/partner/v1/sites/s_example/generative-ai?')
      expect(new URL(String(url), 'https://example.test').searchParams.get('dimension')).toBe('page')
      expect(init?.method).toBe('GET')
      return Response.json({ data, meta: { requestId: 'req_test', surface: 'partner', version: '1.0' } })
    })
    const client = createGscdumpV1Client({ apiRoot: '/api/_gscdump', credential: 'user_secret', fetch })

    await expect(client.getSiteGenerativeAiReport({ params, query })).resolves.toMatchObject({ data })
  })

  it.each([
    ['Country and Device filters', { country: 'usa,gbr', device: 'DESKTOP,MOBILE' }],
    ['Discover Country filters', { searchType: 'discover' as const, country: 'usa,gbr' }],
    ['all offered countries', { country: countryCodes.slice(0, 251).join(',') }],
  ] as const)('sends %s', async (_, facets) => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (url) => {
      const search = new URL(String(url), 'https://example.test').searchParams
      expect(search.get('country')).toBe(facets.country)
      expect(search.get('device')).toBe('device' in facets ? facets.device : null)
      return Response.json({
        data: { ...query, searchType: 'searchType' in facets ? facets.searchType : query.searchType, source: 'google', rows: [] },
        meta: { requestId: 'req_test', surface: 'partner', version: '1.0' },
      })
    })
    const client = createGscdumpV1Client({ apiRoot: '/api/_gscdump', credential: 'user_secret', fetch })

    await expect(client.getSiteGenerativeAiReport({ params, query: { ...query, ...facets } })).resolves.toMatchObject({ data: { rows: [] } })
  })

  it.each([
    { searchType: 'discover', dimension: 'device' },
    { searchType: 'discover', dimension: 'date', device: 'MOBILE' },
    { country: 'usa,gbr,' },
    { country: 'usa,gb' },
    { device: 'DESKTOP,TV' },
    { startDate: '2026-02-30' },
    { startDate: '2026-12-01' },
    { limit: 25001 },
    { page: 'ftp://example.com/page' },
    { page: 'https://user:token@example.com/page?v=video' },
    { page: 'https://example.com/page?v=video#private' },
  ])('rejects an unsupported report request %o before fetching', async (overrides) => {
    const fetch = vi.fn<typeof globalThis.fetch>()
    const client = createGscdumpV1Client({ apiRoot: '/api/_gscdump', credential: 'user_secret', fetch })

    await expect(client.execute('partner.sites.generative_ai.get', { params, query: { ...query, ...overrides } } as never))
      .rejects
      .toMatchObject({ code: 'request_validation', details: { location: 'query' } })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('refuses a country list with more than 256 values before fetching', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
    const client = createGscdumpV1Client({ apiRoot: '/api/_gscdump', credential: 'user_secret', fetch })

    await expect(client.getSiteGenerativeAiReport({ params, query: { ...query, country: countryCodes.join(',') } }))
      .rejects
      .toMatchObject({ code: 'request_validation', details: { location: 'query' } })
    expect(fetch).not.toHaveBeenCalled()
  })
})
