import type { AddressInfo } from 'node:net'
import { createServer } from 'node:http'
import { gzipSync } from 'node:zlib'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createPublicFetch, PublicNetworkError } from '../src/public-network'
import { discoverLiveSitemap, loadSitemapUrls } from '../src/sitemap'

// These tests dial a real local server. 127.0.0.1 stands in for a public
// address, so the policy allows only that address. Fake DNS names the
// destination of each connection.
const ALLOWED = '127.0.0.1'
const DNS: Record<string, string[]> = {
  'site.test': [ALLOWED],
  'private.test': ['10.0.0.7'],
  'mixed.test': [ALLOWED, '169.254.169.254'],
}

function urlset(...locs: string[]): string {
  return `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locs.map(loc => `<url><loc>${loc}</loc></url>`).join('')}</urlset>`
}

let port = 0
let requests: string[] = []
let lastHeaders: import('node:http').IncomingHttpHeaders = {}
let routes: Record<string, (res: import('node:http').ServerResponse) => void> = {}
const server = createServer((req, res) => {
  requests.push(`${req.headers.host}${req.url}`)
  lastHeaders = req.headers
  const route = routes[req.url ?? '']
  if (route)
    return route(res)
  res.writeHead(404).end()
})

const network = {
  resolveHost: async (hostname: string) => DNS[hostname] ?? [],
  isAllowedAddress: (address: string) => address === ALLOWED,
}
const origin = (host: string): string => `http://${host}:${port}`

beforeAll(async () => {
  await new Promise<void>(resolve => server.listen(0, ALLOWED, resolve))
  port = (server.address() as AddressInfo).port
})
beforeEach(() => {
  requests = []
  routes = {}
})
afterAll(() => new Promise<void>(resolve => server.close(() => resolve())))

describe('public fetch connect-time policy', () => {
  it('reads a sitemap from an allowed address', async () => {
    routes['/sitemap.xml'] = res => res.writeHead(200, { 'content-type': 'application/xml' }).end(urlset(`${origin('site.test')}/a`))
    await expect(discoverLiveSitemap(origin('site.test'), network)).resolves.toEqual({ _tag: 'found', url: `${origin('site.test')}/sitemap.xml`, source: 'common_path' })
    expect(requests).toEqual([`site.test:${port}/sitemap.xml`])
  })

  it('never connects when a host name resolves to a private address', async () => {
    routes['/sitemap.xml'] = res => res.writeHead(200).end(urlset('https://leak.test/'))
    const result = await discoverLiveSitemap(origin('private.test'), network)
    expect(requests).toEqual([])
    expect(result).toMatchObject({ _tag: 'incomplete' })
    expect(JSON.stringify(result)).toContain('private.test is not on the public network (resolves to 10.0.0.7)')
  })

  it('never connects when any resolved address is private', async () => {
    const result = await discoverLiveSitemap(origin('mixed.test'), network)
    expect(requests).toEqual([])
    expect(JSON.stringify(result)).toContain('169.254.169.254')
  })

  it('refuses a redirect to the metadata address', async () => {
    routes['/sitemap.xml'] = res => res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' }).end()
    const result = await discoverLiveSitemap(origin('site.test'), network)
    expect(requests).toEqual([`site.test:${port}/sitemap.xml`, `site.test:${port}/sitemap_index.xml`, `site.test:${port}/sitemap-index.xml`, `site.test:${port}/sitemaps.xml`, `site.test:${port}/robots.txt`])
    expect(JSON.stringify(result)).toContain('169.254.169.254 is not on the public network')
  })

  it('refuses a redirect to a host name that resolves to a private address', async () => {
    routes['/sitemap.xml'] = res => res.writeHead(301, { location: `${origin('private.test')}/sitemap.xml` }).end()
    const result = await loadSitemapUrls(`${origin('site.test')}/sitemap.xml`, {}, network)
    expect(requests).toEqual([`site.test:${port}/sitemap.xml`])
    expect(result).toMatchObject({ _tag: 'error' })
    expect(JSON.stringify(result)).toContain('private.test is not on the public network')
  })

  it('reads a compressed robots.txt', async () => {
    routes['/robots.txt'] = res => res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' }).end(gzipSync(`Sitemap: ${origin('site.test')}/feed.xml\n`))
    routes['/feed.xml'] = res => res.writeHead(200, { 'content-type': 'application/xml' }).end(urlset(`${origin('site.test')}/a`))
    await expect(discoverLiveSitemap(origin('site.test'), network)).resolves.toEqual({ _tag: 'found', url: `${origin('site.test')}/feed.xml`, source: 'robots' })
  })

  it('returns an unusual status code instead of throwing', async () => {
    routes['/odd'] = res => res.writeHead(999, 'Odd').end()
    const fetch = createPublicFetch(network)
    await expect(fetch(`${origin('site.test')}/odd`)).resolves.toMatchObject({ ok: false, status: 999 })
    await expect(loadSitemapUrls(`${origin('site.test')}/odd`, {}, network)).resolves.toMatchObject({ _tag: 'error' })
  })

  it('rejects a refused IP literal before it opens a socket', async () => {
    const fetch = createPublicFetch(network)
    await expect(fetch('http://10.0.0.7/')).rejects.toBeInstanceOf(PublicNetworkError)
    expect(requests).toEqual([])
  })

  it('refuses loopback with the default policy', async () => {
    routes['/'] = res => res.writeHead(200).end('ok')
    const fetch = createPublicFetch({ resolveHost: async () => [ALLOWED] })
    await expect(fetch(`${origin('site.test')}/`)).rejects.toThrow('site.test is not on the public network (resolves to 127.0.0.1)')
    expect(requests).toEqual([])
  })

  it('checks the address again for each new connection', async () => {
    routes['/'] = res => res.writeHead(200, { connection: 'close' }).end('ok')
    const answers = [[ALLOWED], ['10.0.0.7']]
    const resolved: string[] = []
    const fetch = createPublicFetch({
      isAllowedAddress: network.isAllowedAddress,
      resolveHost: async (hostname) => {
        resolved.push(hostname)
        return answers.shift() ?? []
      },
    })
    const first = await fetch(`${origin('rebind.test')}/`)
    await first.body?.cancel()
    await expect(fetch(`${origin('rebind.test')}/`)).rejects.toThrow('rebind.test is not on the public network (resolves to 10.0.0.7)')
    expect(resolved).toEqual(['rebind.test', 'rebind.test'])
    expect(requests).toEqual([`rebind.test:${port}/`])
  })

  it('fails a stalled request with a timeout', async () => {
    routes['/stall'] = () => {}
    const fetch = createPublicFetch({ ...network, idleTimeoutMs: 50 })
    await expect(fetch(`${origin('site.test')}/stall`)).rejects.toMatchObject({ name: 'TimeoutError' })
  })

  it('identifies itself and accepts compressed bodies', async () => {
    routes['/'] = res => res.writeHead(200).end('ok')
    const response = await createPublicFetch(network)(`${origin('site.test')}/`)
    await response.body?.cancel()
    expect(lastHeaders).toMatchObject({ 'accept': '*/*', 'accept-encoding': 'gzip, deflate, br', 'user-agent': expect.stringContaining('gscdump') })
  })
})
