import type { AddressInfo } from 'node:net'
import { createServer } from 'node:http'
import { createServer as createTcpServer } from 'node:net'
import { deflateRawSync, deflateSync, gzipSync } from 'node:zlib'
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

  it('rejects a protocol upgrade instead of waiting for a response', async () => {
    const raw = createTcpServer(socket => socket.once('data', () => socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: other\r\n\r\n')))
    await new Promise<void>(resolve => raw.listen(0, ALLOWED, resolve))
    try {
      const fetch = createPublicFetch({ ...network, idleTimeoutMs: 10_000 })
      await expect(fetch(`http://site.test:${(raw.address() as AddressInfo).port}/`)).rejects.toThrow('101')
    }
    finally {
      raw.close()
    }
  }, 3_000)

  it('times out a host name that never resolves', async () => {
    const fetch = createPublicFetch({ ...network, resolveHost: () => new Promise(() => {}), deadlineMs: 50 })
    await expect(fetch(`${origin('site.test')}/`)).rejects.toMatchObject({ name: 'TimeoutError' })
  }, 3_000)

  it.each([
    ['deflate', (text: string) => deflateSync(text)],
    ['deflate', (text: string) => deflateRawSync(text)],
    ['deflate, gzip', (text: string) => gzipSync(deflateSync(text))],
    ['gzip, identity', (text: string) => gzipSync(text)],
  ])('decodes a %s body', async (encoding, encode) => {
    routes['/'] = res => res.writeHead(200, { 'content-encoding': encoding }).end(encode('Sitemap: https://site.test/a.xml'))
    const response = await createPublicFetch(network)(`${origin('site.test')}/`)
    await expect(new Response(response.body).text()).resolves.toBe('Sitemap: https://site.test/a.xml')
  })

  it('rejects a content encoding it cannot decode', async () => {
    routes['/'] = res => res.writeHead(200, { 'content-encoding': 'zstd' }).end('x')
    await expect(createPublicFetch(network)(`${origin('site.test')}/`)).rejects.toThrow('zstd')
  })

  it('follows a redirect whose unused body has an unknown encoding', async () => {
    routes['/sitemap.xml'] = res => res.writeHead(302, { 'location': '/real.xml', 'content-encoding': 'zstd' }).end('x')
    routes['/real.xml'] = res => res.writeHead(200, { 'content-type': 'application/xml' }).end(urlset(`${origin('site.test')}/a`))
    await expect(loadSitemapUrls(`${origin('site.test')}/sitemap.xml`, {}, network)).resolves.toMatchObject({ _tag: 'ok', value: { urls: [`${origin('site.test')}/a`] } })
  })

  it('fails a body that never finishes once the whole-request deadline passes', async () => {
    routes['/drip'] = (res) => {
      res.writeHead(200)
      const timer = setInterval(() => res.write('x'), 10)
      res.on('close', () => clearInterval(timer))
    }
    const response = await createPublicFetch({ ...network, idleTimeoutMs: 5_000, deadlineMs: 150 })(`${origin('site.test')}/drip`)
    await expect(new Response(response.body).text()).rejects.toMatchObject({ name: 'TimeoutError' })
  }, 3_000)
})
