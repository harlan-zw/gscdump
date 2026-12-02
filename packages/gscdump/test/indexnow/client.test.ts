import { describe, expect, it, vi } from 'vitest'
import { indexNow } from '../../src/indexnow'

const key = 'abc12345'
const input = { host: 'example.com', key, keyLocation: `https://example.com/${key}.txt`, urls: ['https://example.com/page'] }

describe('indexNow client', () => {
  it.each([[200, 'accepted'], [202, 'pending'], [403, 'rejected'], [429, 'retrying'], [503, 'retrying']] as const)('maps %s to %s without claiming indexing', async (status, tag) => {
    const fetch = vi.fn(async () => new Response(null, { status, headers: { 'retry-after': '30' } }))
    const result = await indexNow({ fetch }).submit(input)
    expect(result).toMatchObject({ ok: true, value: { _tag: tag, httpStatus: status } })
    expect(fetch.mock.calls).toHaveLength(1)
  })
  it('sends the protocol request', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 200 }))
    await indexNow({ fetch }).submit(input)
    expect(fetch).toHaveBeenCalledWith('https://api.indexnow.org/indexnow', expect.objectContaining({ method: 'POST', body: JSON.stringify({ host: input.host, key, keyLocation: input.keyLocation, urlList: input.urls }) }))
  })
  it('sends the protocol request to a configured endpoint', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 200 }))
    const result = await indexNow({ fetch, endpoint: 'https://yandex.com/indexnow' }).submit(input)
    expect(result).toMatchObject({ ok: true, value: { _tag: 'accepted' } })
    expect(fetch.mock.calls).toEqual([['https://yandex.com/indexnow', expect.objectContaining({ method: 'POST', body: JSON.stringify({ host: input.host, key, keyLocation: input.keyLocation, urlList: input.urls }) })]])
  })
  it.each(['https://evil.com/page', 'https://www.example.com/page', 'https://example.com:8080/page', 'ftp://example.com/page', 'https://user:pass@example.com/page'])('rejects outside-host URL %s before fetch', async (url) => {
    const fetch = vi.fn()
    expect(await indexNow({ fetch }).submit({ ...input, urls: [url] })).toMatchObject({ ok: false, error: { _tag: 'InvalidRequest' } })
    expect(fetch).not.toHaveBeenCalled()
  })
  it('rejects URLs outside the key directory', async () => {
    expect(await indexNow({ fetch: vi.fn() }).submit({ ...input, keyLocation: 'https://example.com/blog/key.txt' })).toMatchObject({ ok: false, error: { _tag: 'InvalidRequest' } })
  })
  it('verifies only a bounded matching key file', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(`${key}\n`))
    expect(await indexNow({ fetch }).verify(input)).toEqual({ ok: true, value: { _tag: 'verified' } })
  })
  it.each([key.repeat(200), 'different'])('rejects oversized or mismatched key content', async (content) => {
    expect(await indexNow({ fetch: async () => new Response(content) }).verify(input)).toMatchObject({ ok: true, value: { _tag: 'verification-required' } })
  })
  it('preserves retry guidance from an HTTP date', async () => {
    const result = await indexNow({ fetch: async () => new Response(null, { status: 429, headers: { 'retry-after': 'Wed, 30 Sep 2026 00:00:30 GMT' } }), clock: () => new Date('2026-09-30T00:00:00.000Z') }).submit(input)
    expect(result).toMatchObject({ ok: true, value: { _tag: 'retrying', retryAfterMs: 30_000 } })
  })
  it.each(['verify', 'submit'] as const)('runs %s on an edge fetch that refuses redirect error mode', async (operation) => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
      if (init?.redirect === 'error')
        throw new TypeError('Invalid redirect value, must be follow or manual')
      return new Response(key)
    })
    expect(await indexNow({ fetch })[operation](input)).toMatchObject({ ok: true, value: { _tag: operation === 'verify' ? 'verified' : 'accepted' } })
  })
  it.each([301, 302, 303, 307, 308])('refuses HTTP %s redirects for key files and provider submissions', async (status) => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
      if (init?.redirect === 'error')
        throw new TypeError('Invalid redirect value, must be follow or manual')
      if (init?.redirect === 'manual')
        return new Response(null, { status, headers: { location: 'https://other.example.com/key.txt' } })
      return new Response(key)
    })
    expect(await indexNow({ fetch }).verify(input)).toEqual({
      ok: true,
      value: {
        _tag: 'verification-required',
        reason: 'key-file-redirected',
        diagnostic: { httpStatus: status, redirectTo: 'https://other.example.com/key.txt', contentType: null },
      },
    })
    expect(await indexNow({ fetch }).submit(input)).toEqual({ ok: true, value: { _tag: 'failed', httpStatus: status, reason: 'unexpected-response', retryAfterMs: null } })
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it('classifies apex-to-www and www-to-apex redirects separately', async () => {
    const wwwFetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 308, headers: { location: `https://www.example.com/${key}.txt` } }))
    expect(await indexNow({ fetch: wwwFetch }).verify(input)).toEqual({
      ok: true,
      value: {
        _tag: 'verification-required',
        reason: 'key-file-redirected-www',
        diagnostic: { httpStatus: 308, redirectTo: `https://www.example.com/${key}.txt`, contentType: null },
      },
    })

    const apexFetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 301, headers: { location: `https://example.com/${key}.txt` } }))
    expect(await indexNow({ fetch: apexFetch }).verify({ host: 'www.example.com', key, keyLocation: `https://www.example.com/${key}.txt` })).toEqual({
      ok: true,
      value: {
        _tag: 'verification-required',
        reason: 'key-file-redirected-apex',
        diagnostic: { httpStatus: 301, redirectTo: `https://example.com/${key}.txt`, contentType: null },
      },
    })
  })
  it.each([
    [404, 'key-file-not-found'],
    [403, 'key-file-blocked'],
    [502, 'key-file-server-error'],
  ] as const)('classifies HTTP %s key file failures with diagnostic status', async (status, reason) => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response('nope', { status, headers: { 'content-type': 'text/html; charset=utf-8' } }))
    expect(await indexNow({ fetch }).verify(input)).toEqual({
      ok: true,
      value: {
        _tag: 'verification-required',
        reason,
        diagnostic: { httpStatus: status, redirectTo: null, contentType: 'text/html' },
      },
    })
  })
  it('classifies HTML 200 fallbacks as key-file-html instead of too-large or mismatch', async () => {
    const htmlHeaderFetch = vi.fn<typeof globalThis.fetch>(async () => new Response(`<!DOCTYPE html><html>${'x'.repeat(2000)}</html>`, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }))
    expect(await indexNow({ fetch: htmlHeaderFetch }).verify(input)).toEqual({
      ok: true,
      value: {
        _tag: 'verification-required',
        reason: 'key-file-html',
        diagnostic: { httpStatus: 200, redirectTo: null, contentType: 'text/html' },
      },
    })

    const htmlBodyFetch = vi.fn<typeof globalThis.fetch>(async () => new Response('<!DOCTYPE html><html><body>SPA</body></html>', { status: 200, headers: { 'content-type': 'text/plain' } }))
    expect(await indexNow({ fetch: htmlBodyFetch }).verify(input)).toEqual({
      ok: true,
      value: {
        _tag: 'verification-required',
        reason: 'key-file-html',
        diagnostic: { httpStatus: 200, redirectTo: null, contentType: 'text/plain' },
      },
    })
  })
  it('bounds a hanging key body with the request signal', async () => {
    const fetch: typeof globalThis.fetch = async (_url, init) => new Response(new ReadableStream({
      start(controller) {
        init?.signal?.addEventListener('abort', () => controller.error(new Error('aborted')))
      },
    }))
    await expect(indexNow({ fetch, timeoutMs: 10 }).verify(input)).rejects.toThrow('aborted')
  })
  it('propagates infrastructure failures', async () => {
    await expect(indexNow({ fetch: async () => {
      throw new Error('network')
    } }).submit(input)).rejects.toThrow('network')
  })
})
