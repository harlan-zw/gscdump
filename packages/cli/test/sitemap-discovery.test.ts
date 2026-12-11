import { afterEach, expect, it, vi } from 'vitest'
import { discoverLiveSitemap } from '../src/sitemap'

const { lookup } = vi.hoisted(() => ({ lookup: vi.fn() }))
vi.mock('node:dns/promises', () => ({ lookup }))
afterEach(() => vi.resetAllMocks())
const xml = '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com/page</loc></url></urlset>'

it.each(['127.0.0.1', '2130706433', '10.0.0.1', '169.254.169.254', '100.64.0.1', '224.0.0.1', '[::1]', '[::ffff:127.0.0.1]', '[fc00::1]', '[fe80::1]', '[2002:7f00:1::]'])('blocks private discovery at %s before fetching', async (host) => {
  const fetch = vi.fn().mockResolvedValue(new Response(xml))
  expect(await discoverLiveSitemap(`http://${host}`, fetch)).toMatchObject({ _tag: 'incomplete' })
  expect(fetch).not.toHaveBeenCalled()
})

it('blocks a hostname with any private DNS answer', async () => {
  lookup.mockResolvedValue([{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 }])
  const fetch = vi.fn().mockResolvedValue(new Response(xml))
  expect(await discoverLiveSitemap('example.com', fetch)).toMatchObject({ _tag: 'incomplete' })
  expect(fetch).not.toHaveBeenCalled()
})

it.each(['redirect', 'robots'])('blocks private %s destinations', async (source) => {
  lookup.mockResolvedValue([{ address: '8.8.8.8', family: 4 }])
  const fetch = vi.fn(async (url: string) => {
    if (url.includes('127.0.0.1'))
      return new Response(xml)
    if (source === 'redirect' && url.endsWith('/sitemap.xml'))
      return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/private.xml' } })
    return url.endsWith('/robots.txt')
      ? new Response('Sitemap: http://127.0.0.1/private.xml')
      : new Response(null, { status: 404 })
  })
  expect(await discoverLiveSitemap('example.com', fetch as typeof globalThis.fetch)).toMatchObject({ _tag: 'incomplete' })
  expect(fetch.mock.calls.every(([url]) => !url.includes('127.0.0.1'))).toBe(true)
})

it('follows public sitemap redirects', async () => {
  lookup.mockResolvedValue([{ address: '8.8.8.8', family: 4 }])
  const fetch = vi.fn(async (url: string) => url.endsWith('/sitemap.xml')
    ? new Response(null, { status: 302, headers: { location: '/actual.xml' } })
    : new Response(xml))
  expect(await discoverLiveSitemap('example.com', fetch as typeof globalThis.fetch)).toEqual({
    _tag: 'found',
    url: 'https://example.com/actual.xml',
    source: 'common_path',
  })
})

it('reads a public sitemap referenced by robots.txt', async () => {
  lookup.mockResolvedValue([{ address: '8.8.8.8', family: 4 }])
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith('/robots.txt'))
      return new Response('Sitemap: https://feeds.example.com/public.xml')
    return url.endsWith('/public.xml') ? new Response(xml) : new Response(null, { status: 404 })
  })
  expect(await discoverLiveSitemap('example.com', fetch as typeof globalThis.fetch)).toEqual({
    _tag: 'found',
    url: 'https://feeds.example.com/public.xml',
    source: 'robots',
  })
})

it('reports DNS failures without fetching', async () => {
  lookup.mockRejectedValue(new Error('DNS unavailable'))
  const fetch = vi.fn()
  const result = await discoverLiveSitemap('example.com', fetch)
  expect(result).toMatchObject({ _tag: 'incomplete', failures: expect.arrayContaining([expect.stringContaining('DNS unavailable')]) })
  expect(fetch).not.toHaveBeenCalled()
})
