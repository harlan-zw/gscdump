import type { RequestListener, Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createServer } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFetch, googleSearchConsole } from '../../src'

let server: Server | undefined

/** A server whose nth request gets the nth handler. The last handler serves the rest. */
async function serve(...handlers: RequestListener[]): Promise<{ url: string, requests: () => number }> {
  let count = 0
  const started = createServer((request, response) => handlers[Math.min(count++, handlers.length - 1)]!(request, response))
  await new Promise<void>(resolve => started.listen(0, '127.0.0.1', resolve))
  server = started
  return { url: `http://127.0.0.1:${(started.address() as AddressInfo).port}/`, requests: () => count }
}

const silent: RequestListener = () => {}
const answer: RequestListener = (_request, response) => {
  response.setHeader('content-type', 'application/json')
  response.end('{"ok":true}')
}
const busy: RequestListener = (_request, response) => {
  response.statusCode = 503
  response.setHeader('retry-after', '30')
  response.end()
}
const stalled: RequestListener = (_request, response) => {
  response.setHeader('content-type', 'application/json')
  response.write('{"ok":')
}

afterEach(() => {
  server?.closeAllConnections()
  server?.close()
  server = undefined
  vi.unstubAllGlobals()
})

describe('google request deadline', () => {
  it.each([
    ['without a signal', undefined],
    ['with a signal that never aborts', new AbortController().signal],
  ])('ends a request that gets no answer, %s', async (_, signal) => {
    const { url } = await serve(silent)
    const started = performance.now()

    await expect(createFetch('t', { timeout: 60, retry: 0 })(url, { signal })).rejects.toThrow('timeout')
    expect(performance.now() - started).toBeLessThan(2_000)
  })

  it('ends an answer that stops inside its body', async () => {
    const { url } = await serve(stalled)

    await expect(createFetch('t', { timeout: 60, retry: 0 })(url)).rejects.toThrow('timeout')
  })

  it.each([
    ['without a signal', undefined],
    ['with a signal', new AbortController().signal],
  ])('asks Google again after a time out, %s', async (_, signal) => {
    const { url, requests } = await serve(silent, silent, answer)

    await expect(createFetch('t', { timeout: 60, retry: 2, retryDelay: 0 })(url, { signal })).resolves.toEqual({ ok: true })
    expect(requests()).toBe(3)
  })

  it.each([
    ['during a request', silent, undefined],
    ['during a request, with its own reason', silent, new Error('the user left')],
    ['between two attempts', busy, undefined],
  ])('stops at once when the caller aborts %s', async (_, handler, reason) => {
    const { url, requests } = await serve(handler)
    const controller = new AbortController()
    const started = performance.now()
    const request = createFetch('t', { retry: 3 })(url, { signal: controller.signal })
    setTimeout(() => controller.abort(reason), 60)

    await expect(request).rejects.toThrow()
    expect(performance.now() - started).toBeLessThan(900)
    expect(requests()).toBe(1)
  })
})

describe('google calls that use up a quota', () => {
  const client = () => googleSearchConsole('t', { fetchOptions: { retryDelay: 0 } })
  const site = 'sc-domain:example.com'

  it.each([
    ['a URL Inspection', () => client().inspect(site, 'https://example.com/')],
    ['an Indexing API notification', () => client().indexing.publish('https://example.com/', 'URL_UPDATED')],
    ['a Sitemap submission', () => client().sitemaps.submit(site, 'https://example.com/sitemap.xml')],
  ])('sends %s once when no answer comes back', async (_, call) => {
    const fetch = vi.fn().mockRejectedValue(new TypeError('fetch failed'))
    vi.stubGlobal('fetch', fetch)

    await expect(call()).rejects.toThrow('fetch failed')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('repeats a read when no answer comes back', async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError('fetch failed'))
    vi.stubGlobal('fetch', fetch)

    await expect(client().sites()).rejects.toThrow('fetch failed')
    expect(fetch).toHaveBeenCalledTimes(4)
  })
})
