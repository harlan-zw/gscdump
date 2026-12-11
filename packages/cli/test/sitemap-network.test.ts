import { describe, expect, it, vi } from 'vitest'
import { discoverLiveSitemap, loadSitemapUrls } from '../src/sitemap'

const PUBLIC_IP = '93.184.215.14'

function urlset(...locs: string[]): string {
  return `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locs.map(loc => `<url><loc>${loc}</loc></url>`).join('')}</urlset>`
}

function sitemapIndex(...locs: string[]): string {
  return `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locs.map(loc => `<sitemap><loc>${loc}</loc></sitemap>`).join('')}</sitemapindex>`
}

interface Route { status: number, body?: string, location?: string }

/** A fake network: `routes` answers by URL, everything else is a 404. */
function network(routes: Record<string, Route>, dns: Record<string, string[]> = {}) {
  const fetch = vi.fn(async (input: string | URL | Request) => {
    const url = String(input)
    const route = routes[url] ?? { status: 404 }
    const headers = new Headers({ 'content-type': url.endsWith('.txt') ? 'text/plain' : 'application/xml' })
    if (route.location)
      headers.set('location', route.location)
    return new Response(route.status >= 300 && route.status < 400 ? null : (route.body ?? ''), { status: route.status, headers })
  })
  const lookup = vi.fn(async (hostname: string) => {
    const addresses = dns[hostname]
    if (!addresses)
      throw new Error(`getaddrinfo ENOTFOUND ${hostname}`)
    return addresses
  })
  return { fetch: fetch as unknown as typeof globalThis.fetch, lookup, requested: () => fetch.mock.calls.map(call => String(call[0])) }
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
    'http://metadata.google.internal',
  ])('refuses to probe %s', async (input) => {
    const net = network({}, { 'localhost': ['127.0.0.1'], 'metadata.google.internal': ['169.254.169.254'] })
    const result = await discoverLiveSitemap(input, net)
    expect(net.requested()).toEqual([])
    expect(result).toMatchObject({ _tag: 'incomplete' })
    expect(JSON.stringify(result)).toContain('public network')
  })

  it('refuses a host name that resolves to any private address', async () => {
    const net = network({}, { 'rebind.example': [PUBLIC_IP, '10.1.2.3'] })
    const result = await discoverLiveSitemap('rebind.example', net)
    expect(net.requested()).toEqual([])
    expect(result).toMatchObject({ _tag: 'incomplete' })
  })

  it('refuses a redirect from a public sitemap into the metadata service', async () => {
    const net = network({
      'https://site.example/sitemap.xml': { status: 302, location: 'http://169.254.169.254/latest/meta-data/' },
    }, { 'site.example': [PUBLIC_IP] })
    const result = await discoverLiveSitemap('site.example', net)
    expect(net.requested()).not.toContain('http://169.254.169.254/latest/meta-data/')
    expect(result).toMatchObject({ _tag: 'incomplete' })
    expect(JSON.stringify(result)).toContain('169.254.169.254')
  })

  it('refuses a robots.txt reference into a private network', async () => {
    const net = network({
      'https://site.example/robots.txt': { status: 200, body: 'Sitemap: http://10.0.0.1/sitemap.xml\n' },
    }, { 'site.example': [PUBLIC_IP] })
    const result = await discoverLiveSitemap('site.example', net)
    expect(net.requested()).toContain('https://site.example/robots.txt')
    expect(net.requested()).not.toContain('http://10.0.0.1/sitemap.xml')
    expect(result).toMatchObject({ _tag: 'incomplete' })
  })

  it('finds a sitemap on a public host', async () => {
    const net = network({
      'https://site.example/robots.txt': { status: 200, body: 'Sitemap: https://cdn.example/sitemap.xml\n' },
      'https://cdn.example/sitemap.xml': { status: 200, body: urlset('https://site.example/') },
    }, { 'site.example': [PUBLIC_IP], 'cdn.example': ['2606:2800:220:1:248:1893:25c8:1946'] })
    await expect(discoverLiveSitemap('site.example', net)).resolves.toEqual({ _tag: 'found', url: 'https://cdn.example/sitemap.xml', source: 'robots' })
  })

  it('refuses a sitemap index child in a private network', async () => {
    const net = network({
      'https://site.example/sitemap.xml': { status: 200, body: sitemapIndex('https://site.example/a.xml', 'http://192.168.0.10/b.xml') },
      'https://site.example/a.xml': { status: 200, body: urlset('https://site.example/a') },
    }, { 'site.example': [PUBLIC_IP] })
    const result = await loadSitemapUrls('https://site.example/sitemap.xml', {}, net)
    expect(net.requested()).not.toContain('http://192.168.0.10/b.xml')
    expect(result).toMatchObject({ _tag: 'ok', value: { urls: ['https://site.example/a'], complete: false } })
  })
})
