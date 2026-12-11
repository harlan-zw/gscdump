import { describe, expect, it, vi } from 'vitest'
import { isPublicAddress } from '../src/public-network'
import { discoverLiveSitemap, loadSitemapUrls, ROBOTS_MAX_BYTES } from '../src/sitemap'

function urlset(...locs: string[]): string {
  return `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locs.map(loc => `<url><loc>${loc}</loc></url>`).join('')}</urlset>`
}

function sitemapIndex(...locs: string[]): string {
  return `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locs.map(loc => `<sitemap><loc>${loc}</loc></sitemap>`).join('')}</sitemapindex>`
}

interface Route { status: number, body?: string, location?: string }

/** A fake fetch: `routes` answers by URL, everything else is a 404. Host names are checked in public-fetch.test.ts. */
function network(routes: Record<string, Route>) {
  const fetch = vi.fn(async (input: string | URL | Request) => {
    const url = String(input)
    const route = routes[url] ?? { status: 404 }
    const headers = new Headers({ 'content-type': url.endsWith('.txt') ? 'text/plain' : 'application/xml' })
    if (route.location)
      headers.set('location', route.location)
    return new Response(route.status >= 300 && route.status < 400 ? null : (route.body ?? ''), { status: route.status, headers })
  })
  return { fetch, requested: () => fetch.mock.calls.map(call => String(call[0])) }
}

describe('live sitemap network policy', () => {
  it.each([
    'http://127.0.0.1',
    'http://127.1',
    'http://0x7f.0.0.1',
    'http://2130706433',
    'http://0.0.0.0',
    'http://[::1]',
    'http://[::ffff:127.0.0.1]',
    'http://[::ffff:a9fe:a9fe]',
    'http://10.0.0.5',
    'http://172.16.4.2',
    'http://192.168.1.1',
    'http://169.254.169.254',
    'http://100.100.100.200',
    'http://[fd00::1]',
    'http://[fe80::1]',
    'http://localhost',
    'http://app.localhost',
    'http://168.63.129.16',
    'http://[3fff::1]',
    'http://[4000::1]',
    'http://[2001:db8::1]',
  ])('refuses to probe %s', async (input) => {
    const net = network({})
    const result = await discoverLiveSitemap(input, net)
    expect(net.requested()).toEqual([])
    expect(result).toMatchObject({ _tag: 'incomplete' })
    expect(JSON.stringify(result)).toContain('public network')
  })

  it('refuses a redirect from a public sitemap into the metadata service', async () => {
    const net = network({
      'https://site.example/sitemap.xml': { status: 302, location: 'http://169.254.169.254/latest/meta-data/' },
    })
    const result = await discoverLiveSitemap('site.example', net)
    expect(net.requested()).not.toContain('http://169.254.169.254/latest/meta-data/')
    expect(result).toMatchObject({ _tag: 'incomplete' })
    expect(JSON.stringify(result)).toContain('169.254.169.254')
  })

  it('refuses a robots.txt reference into a private network', async () => {
    const net = network({
      'https://site.example/robots.txt': { status: 200, body: 'Sitemap: http://10.0.0.1/sitemap.xml\n' },
    })
    const result = await discoverLiveSitemap('site.example', net)
    expect(net.requested()).toContain('https://site.example/robots.txt')
    expect(net.requested()).not.toContain('http://10.0.0.1/sitemap.xml')
    expect(result).toMatchObject({ _tag: 'incomplete' })
  })

  it('finds a sitemap on a public host', async () => {
    const net = network({
      'https://site.example/robots.txt': { status: 200, body: 'Sitemap: https://cdn.example/sitemap.xml\n' },
      'https://cdn.example/sitemap.xml': { status: 200, body: urlset('https://site.example/') },
    })
    await expect(discoverLiveSitemap('site.example', net)).resolves.toEqual({ _tag: 'found', url: 'https://cdn.example/sitemap.xml', source: 'robots' })
  })

  it('refuses a sitemap index child in a private network', async () => {
    const net = network({
      'https://site.example/sitemap.xml': { status: 200, body: sitemapIndex('https://site.example/a.xml', 'http://192.168.0.10/b.xml') },
      'https://site.example/a.xml': { status: 200, body: urlset('https://site.example/a') },
    })
    const result = await loadSitemapUrls('https://site.example/sitemap.xml', {}, net)
    expect(net.requested()).not.toContain('http://192.168.0.10/b.xml')
    expect(result).toMatchObject({ _tag: 'ok', value: { urls: ['https://site.example/a'], complete: false } })
  })

  it.each([
    ['93.184.215.14', true],
    ['2606:4700:4700::1111', true],
    ['168.63.129.16', false],
    ['3fff:0:1::1', false],
    ['4000::1', false],
    ['ff02::1', false],
    ['2001:db8::1', false],
  ])('treats %s as public: %s', (address, expected) => {
    expect(isPublicAddress(address)).toBe(expected)
  })

  it('refuses a URL with credentials and keeps them out of the result', async () => {
    const net = network({
      'https://site.example/robots.txt': { status: 200, body: 'Sitemap: https://user:secret@cdn.example/sitemap.xml\n' },
    })
    const result = await discoverLiveSitemap('site.example', net)
    expect(net.requested().some(url => url.includes('cdn.example'))).toBe(false)
    expect(JSON.stringify(result)).toContain('user name or password')
    expect(JSON.stringify(result)).not.toContain('secret')
    await expect(loadSitemapUrls('https://user:secret@cdn.example/sitemap.xml', {}, net)).resolves.toMatchObject({ _tag: 'error' })
  })

  it('reads robots.txt only up to its size cap', async () => {
    const net = network({
      'https://site.example/robots.txt': { status: 200, body: `Sitemap: https://site.example/early.xml\n${'#'.repeat(ROBOTS_MAX_BYTES)}\nSitemap: https://site.example/late.xml\n` },
    })
    await discoverLiveSitemap('site.example', net)
    expect(net.requested()).toContain('https://site.example/early.xml')
    expect(net.requested()).not.toContain('https://site.example/late.xml')
  })
})
