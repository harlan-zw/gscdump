import type { GscdumpV1Client, GscdumpV1OperationInput } from '@gscdump/sdk/v1'
import {
  createGscdumpV1Client,
  GscdumpV1Error,
  isGscdumpV1Error,
} from '@gscdump/sdk/v1'
import { describe, expect, it, vi } from 'vitest'

const { createProtocolSpy, registryOperationFailure } = vi.hoisted(() => ({
  createProtocolSpy: vi.fn(),
  registryOperationFailure: { value: null as Error | null },
}))

vi.mock(import('@gscdump/contracts/v1/http'), async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    createGscdumpV1Protocol() {
      createProtocolSpy()
      return actual.createGscdumpV1Protocol()
    },
    createHttpV1Registry(protocol: Parameters<typeof actual.createHttpV1Registry>[0]) {
      const registry = actual.createHttpV1Registry(protocol)
      return {
        ...registry,
        operation(id: Parameters<typeof registry.operation>[0]) {
          if (registryOperationFailure.value)
            throw registryOperationFailure.value
          return registry.operation(id)
        },
      }
    },
  }
})

async function settle(turns = 20): Promise<void> {
  for (let index = 0; index < turns; index++)
    await Promise.resolve()
}

const successMeta = {
  requestId: 'req_test',
  surface: 'realtime' as const,
  version: '1.0' as const,
}

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
    ...init,
  })
}

function errorResponse(
  status: number,
  code: 'forbidden' | 'realtime_unavailable' | 'service_unavailable',
  retryable: boolean,
  headers?: HeadersInit,
): Response {
  return jsonResponse({
    error: {
      code,
      message: `Failure: ${code}`,
      requestId: 'req_error',
      retryable,
      details: {},
    },
  }, { status, headers })
}

describe('@gscdump/sdk/v1 HTTP executor', () => {
  it('builds one protocol runtime across clients', async () => {
    const firstFetch = vi.fn<typeof globalThis.fetch>(async (_request, init) => {
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer first_secret')
      return jsonResponse({
        data: { head: { streamId: 'user:u_test', sequence: '0' } },
        meta: successMeta,
      })
    })
    const secondFetch = vi.fn<typeof globalThis.fetch>(async (_request, init) => {
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer second_secret')
      return jsonResponse({
        data: { head: { streamId: 'user:u_test', sequence: '0' } },
        meta: successMeta,
      })
    })
    const first = createGscdumpV1Client({ credential: 'first_secret', fetch: firstFetch })
    const second = createGscdumpV1Client({ credential: 'second_secret', fetch: secondFetch })

    await first.getRealtimeStreamHead()
    await second.getRealtimeStreamHead()

    expect(createProtocolSpy).toHaveBeenCalledTimes(1)
    expect(firstFetch).toHaveBeenCalledTimes(1)
    expect(secondFetch).toHaveBeenCalledTimes(1)
  })

  it('validates strict input once and executes the registered path with Bearer auth', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (request, init) => {
      expect(request).toBe('/api/_gscdump/analytics/v1/sites/s_site/rows')
      expect(init?.method).toBe('POST')
      const headers = new Headers(init?.headers)
      expect(headers.get('authorization')).toBe('Bearer user_secret')
      expect(headers.get('x-request-id')).toBe('req_client')
      expect(JSON.parse(String(init?.body))).toEqual({
        dimensions: ['query'],
        metrics: ['clicks'],
        rowLimit: 10,
      })
      return jsonResponse({
        data: { rows: [], futureDataField: true },
        meta: {
          requestId: 'req_client',
          surface: 'analytics',
          version: '1.0',
          sourceName: 'primary',
          sourceKind: 'sql',
          queryMs: 2,
          futureMetaField: 'compatible',
        },
        futureEnvelopeField: true,
      })
    })
    const client = createGscdumpV1Client({
      apiRoot: '/api/_gscdump',
      credential: async () => 'user_secret',
      fetch,
    })

    const result = await client.queryAnalyticsRows({
      params: { siteId: 's_site' },
      body: { dimensions: ['query'], metrics: ['clicks'], rowLimit: 10 },
    }, { requestId: 'req_client' })

    expect(result.data.rows).toEqual([])
    expect((result.data as Record<string, unknown>).futureDataField).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(1)

    const invalid = {
      params: { siteId: 's_site' },
      body: { dimensions: ['query'], accidental: true },
    } as unknown as GscdumpV1OperationInput<'analytics.rows.query'>
    await expect(client.queryAnalyticsRows(invalid)).rejects.toMatchObject({
      tag: 'GscdumpV1Error',
      code: 'request_validation',
      retryable: false,
    })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('hands on the state that the host sends beside the numbers', async () => {
    const dataState = { id: 'searchConsole', view: 'ready', notices: ['stale'], lastRowDate: '2026-10-20', message: 'The newest day is 2026-10-20.', laterKey: true }
    const client = createGscdumpV1Client({
      credential: 'user_secret',
      fetch: async () => jsonResponse({
        data: { rows: [] },
        meta: { requestId: 'req_state', surface: 'analytics', version: '1.0', sourceName: 'primary', sourceKind: 'sql', queryMs: 2, dataState },
      }),
    })

    const { meta } = await client.queryAnalyticsRows({ params: { siteId: 's_site' }, body: { dimensions: ['query'], metrics: ['clicks'], rowLimit: 10 } })

    expect(meta.dataState).toEqual(dataState)
  })

  it('executes the response-compatible report family through registered v1 paths', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (request, init) => {
      if (request === '/api/_gscdump/analytics/v1/sites/s_site/reports') {
        expect(JSON.parse(String(init?.body))).toEqual({
          state: { dimensions: ['query'], searchType: 'web' },
          comparison: { dimensions: ['query'], searchType: 'image' },
          filter: 'new',
        })
        return jsonResponse({
          data: {
            rows: [],
            totalCount: 0,
            totals: { clicks: 0, impressions: 0, ctr: 0, position: 0 },
            meta: {
              siteUrl: 'sc-domain:example.com',
              syncStatus: 'synced',
              newestDateSynced: null,
              oldestDateSynced: null,
            },
          },
          meta: {
            requestId: 'req_report_list',
            surface: 'analytics',
            version: '1.0',
            sourceName: 'hosted-report',
            sourceKind: 'sql',
            queryMs: 1,
          },
        })
      }
      expect(request).toBe('/api/_gscdump/analytics/v1/sites/s_site/reports/detail')
      expect(JSON.parse(String(init?.body))).toEqual({
        state: { dimensions: ['date'], searchType: 'web' },
      })
      return jsonResponse({
        data: {
          daily: [],
          totals: { clicks: 0, impressions: 0, ctr: 0, position: 0 },
          meta: {
            siteUrl: 'sc-domain:example.com',
            syncStatus: 'synced',
            newestDateSynced: null,
            oldestDateSynced: null,
            dataDelay: '0 days',
          },
        },
        meta: {
          requestId: 'req_report',
          surface: 'analytics',
          version: '1.0',
          sourceName: 'hosted-report',
          sourceKind: 'sql',
          queryMs: 1,
        },
      })
    })
    const client = createGscdumpV1Client({
      apiRoot: '/api/_gscdump',
      credential: 'user_secret',
      fetch,
    })

    await expect(client.queryAnalyticsReport({
      params: { siteId: 's_site' },
      body: {
        state: { dimensions: ['query'], searchType: 'web' },
        comparison: { dimensions: ['query'], searchType: 'image' },
        filter: 'new',
      },
    })).resolves.toMatchObject({ data: { rows: [], totalCount: 0 } })

    await expect(client.queryAnalyticsReportDetail({
      params: { siteId: 's_site' },
      body: { state: { dimensions: ['date'], searchType: 'web' } },
    })).resolves.toMatchObject({ data: { daily: [], totals: { clicks: 0 } } })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('lists indexing transitions through the registered partner operation', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (request, init) => {
      expect(request).toBe('/api/_gscdump/partner/v1/sites/s_site/indexing/transitions?endDate=2026-07-26&field=coverageState&limit=50&startDate=2026-06-01')
      expect(init?.method).toBe('GET')
      return jsonResponse({
        data: {
          transitions: [],
          observationWindow: {
            _tag: 'empty',
            gapDaysMedian: null,
            gapDaysP90: null,
            sampleSize: 0,
          },
          pagination: { total: 0, limit: 50, offset: 0, hasMore: false },
          meta: {
            siteUrl: 'sc-domain:example.com',
            startDate: '2026-06-01',
            endDate: '2026-07-26',
          },
        },
        meta: {
          requestId: 'req_transitions',
          surface: 'partner',
          version: '1.0',
        },
      })
    })
    const client = createGscdumpV1Client({
      apiRoot: '/api/_gscdump',
      credential: 'user_secret',
      fetch,
    })

    await expect(client.listSiteIndexingTransitions({
      params: { siteId: 's_site' },
      query: {
        startDate: '2026-06-01',
        endDate: '2026-07-26',
        field: 'coverageState',
        limit: 50,
      },
    })).resolves.toMatchObject({
      data: {
        transitions: [],
        observationWindow: { _tag: 'empty', sampleSize: 0 },
      },
    })
  })

  it('sends an indexing Sitemap filter as repeated query values', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (request) => {
      expect(request).toBe('/api/_gscdump/partner/v1/sites/s_site/indexing/urls?excludeFeedpath=https%3A%2F%2Fexample.com%2Fa.xml&excludeFeedpath=https%3A%2F%2Fexample.com%2Fb.xml&limit=5')
      return jsonResponse({
        data: {
          urls: [],
          pagination: { total: 0, limit: 5, offset: 0, hasMore: false },
          meta: { siteUrl: 'sc-domain:example.com', status: 'all', issue: null },
        },
        meta: { requestId: 'req_urls', surface: 'partner', version: '1.0' },
      })
    })
    const client = createGscdumpV1Client({ apiRoot: '/api/_gscdump', credential: 'user_secret', fetch })

    await client.listSiteIndexingUrls({
      params: { siteId: 's_site' },
      query: { limit: 5, excludeFeedpath: ['https://example.com/a.xml', 'https://example.com/b.xml'] },
    })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('refuses an indexing read that names both Sitemap filter keys before it fetches', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
    const client = createGscdumpV1Client({ apiRoot: '/api/_gscdump', credential: 'user_secret', fetch })

    await expect(client.getSiteIndexingDiagnostics({
      params: { siteId: 's_site' },
      query: { feedpath: 'https://example.com/a.xml', excludeFeedpath: 'https://example.com/b.xml' },
    })).rejects.toMatchObject({ code: 'request_validation', details: { location: 'query' } })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('parses the stable error envelope into one tagged error', async () => {
    const client = createGscdumpV1Client({
      credential: 'partner_secret',
      fetch: vi.fn(async () => errorResponse(403, 'forbidden', false)),
    })

    const failure = await client.getRealtimeStreamHead().catch(error => error)
    expect(failure).toBeInstanceOf(GscdumpV1Error)
    expect(isGscdumpV1Error(failure)).toBe(true)
    expect(failure).toMatchObject({
      code: 'forbidden',
      status: 403,
      requestId: 'req_error',
      retryable: false,
      details: {},
    })
  })

  it('retries only descriptor-declared idempotent operations and honors Retry-After', async () => {
    const readFetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(errorResponse(503, 'realtime_unavailable', true, { 'retry-after': '0' }))
      .mockResolvedValueOnce(jsonResponse({
        data: { head: { streamId: 'user:u_test', sequence: '7' } },
        meta: successMeta,
      }))
    const reads = createGscdumpV1Client({
      credential: 'user_secret',
      fetch: readFetch,
      retry: { maxAttempts: 3, baseDelayMs: 0, maxDelayMs: 0 },
    })
    await expect(reads.getRealtimeStreamHead()).resolves.toMatchObject({
      data: { head: { sequence: '7' } },
    })
    expect(readFetch).toHaveBeenCalledTimes(2)

    const mutationFetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValue(errorResponse(503, 'realtime_unavailable', true, { 'retry-after': '0' }))
    const mutations = createGscdumpV1Client({
      credential: 'user_secret',
      fetch: mutationFetch,
      retry: { maxAttempts: 5, baseDelayMs: 0, maxDelayMs: 0 },
    })
    await expect(mutations.createRealtimeTicket({ body: {} })).rejects.toMatchObject({
      code: 'realtime_unavailable',
      retryable: true,
    })
    expect(mutationFetch).toHaveBeenCalledTimes(1)
  })

  it('fails malformed or undeclared success responses closed', async () => {
    const malformed = createGscdumpV1Client({
      credential: 'user_secret',
      fetch: vi.fn(async () => jsonResponse({ data: {}, meta: successMeta })),
    })
    await expect(malformed.getRealtimeStreamHead()).rejects.toMatchObject({
      code: 'response_validation',
      status: 200,
    })

    const undeclared = createGscdumpV1Client({
      credential: 'user_secret',
      fetch: vi.fn(async () => jsonResponse({}, { status: 202 })),
    })
    await expect(undeclared.getRealtimeStreamHead()).rejects.toMatchObject({
      code: 'protocol_error',
      status: 202,
    })
  })

  // What a client gets when the answer comes from the edge, or from a crash before the v1 adapter.
  const unreadable: Array<[string, number, () => Response]> = [
    ['a Cloudflare HTML 502', 502, () => new Response('<html>Bad gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } })],
    ['a 503 with another JSON shape', 503, () => jsonResponse({ error: true, status: 503, message: 'Service Unavailable' }, { status: 503, headers: { 'retry-after': '0' } })],
    ['a Cloudflare text 429', 429, () => new Response('error code: 1015', { status: 429 })],
    ['an empty 504', 504, () => new Response(null, { status: 504 })],
  ]

  it.each(unreadable)('reads again after %s', async (_, status, answer) => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockImplementationOnce(async () => answer())
      .mockImplementationOnce(async () => jsonResponse({
        data: { head: { streamId: 'user:u_test', sequence: '7' } },
        meta: successMeta,
      }))
    const client = createGscdumpV1Client({ credential: 'user_secret', fetch, retry: { baseDelayMs: 0, maxDelayMs: 0 } })
    await expect(client.getRealtimeStreamHead()).resolves.toMatchObject({ data: { head: { sequence: '7' } } })
    expect(fetch).toHaveBeenCalledTimes(2)

    const down = vi.fn<typeof globalThis.fetch>(async () => answer())
    const failing = createGscdumpV1Client({ credential: 'user_secret', fetch: down, retry: { baseDelayMs: 0, maxDelayMs: 0 } })
    await expect(failing.getRealtimeStreamHead()).rejects.toMatchObject({ code: 'upstream_unavailable', status, retryable: true })
    expect(down).toHaveBeenCalledTimes(3)
  })

  it('reads again when the connection breaks inside the body', async () => {
    const broken = (): Response => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"data":'))
        controller.error(new TypeError('terminated'))
      },
    }), { status: 200 })
    const fetch = vi.fn<typeof globalThis.fetch>(async () => broken())
    const client = createGscdumpV1Client({ credential: 'user_secret', fetch, retry: { baseDelayMs: 0, maxDelayMs: 0 } })

    await expect(client.getRealtimeStreamHead()).rejects.toMatchObject({ code: 'network_error', retryable: true })
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  // The host cannot tell a repeat of these from a new call, so a lost answer must reach the caller.
  it.each([
    ['a URL Inspection', (client: GscdumpV1Client) => client.inspectSiteUrls({ params: { siteId: 's_01' }, body: { urls: ['https://example.com/'] } })],
    ['a Sitemap action', (client: GscdumpV1Client) => client.createSitemapAction({ params: { siteId: 's_01' }, body: { action: 'submit', sitemapUrl: 'https://example.com/sitemap.xml' } })],
  ])('sends %s once, whatever goes wrong', async (_, call) => {
    const answers: Array<() => Response> = [
      ...unreadable.map(([, , answer]) => answer),
      () => errorResponse(503, 'service_unavailable', true, { 'retry-after': '0' }),
      () => { throw new TypeError('fetch failed') },
    ]
    for (const answer of answers) {
      const fetch = vi.fn<typeof globalThis.fetch>(async () => answer())
      const client = createGscdumpV1Client({ credential: 'user_secret', fetch, retry: { maxAttempts: 5, baseDelayMs: 0, maxDelayMs: 0 } })
      await expect(call(client)).rejects.toBeInstanceOf(GscdumpV1Error)
      expect(fetch).toHaveBeenCalledTimes(1)
    }
  })

  // A caller that sends the Submission again makes a new key, and then the quota goes down twice.
  it.each([
    ['an IndexNow Submission', (client: GscdumpV1Client) => client.submitSiteIndexNow({ params: { siteId: 's_01' }, body: { urls: ['https://example.com/'], idempotencyKey: 'key_01' } })],
    ['a Google Submission', (client: GscdumpV1Client) => client.createSiteGoogleSubmission({ params: { siteId: 's_01' }, body: { url: 'https://example.com/', idempotencyKey: 'key_01' } })],
  ])('repeats %s with the same key after a lost answer', async (_, call) => {
    const keys: unknown[] = []
    const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
      keys.push(JSON.parse(String(init?.body)).idempotencyKey)
      throw new TypeError('fetch failed')
    })
    const client = createGscdumpV1Client({ credential: 'user_secret', fetch, retry: { baseDelayMs: 0, maxDelayMs: 0 } })

    await expect(call(client)).rejects.toMatchObject({ code: 'network_error', retryable: true })
    expect(keys).toEqual(['key_01', 'key_01', 'key_01'])
  })

  it('stops instead of waiting for a long Retry-After', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response('slow down', { status: 429, headers: { 'retry-after': '3600' } }))
    const client = createGscdumpV1Client({ credential: 'user_secret', fetch })

    await expect(client.getRealtimeStreamHead()).rejects.toMatchObject({
      code: 'upstream_unavailable',
      retryable: true,
      details: { retryAfterMs: 3_600_000 },
    })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('keeps an unreadable refusal a contract failure', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response('<html>Forbidden</html>', { status: 403 }))
    const client = createGscdumpV1Client({ credential: 'user_secret', fetch })

    await expect(client.getRealtimeStreamHead()).rejects.toMatchObject({ code: 'response_validation', status: 403, retryable: false })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('does not retry an aborted idempotent request', async () => {
    const controller = new AbortController()
    controller.abort(new Error('stop'))
    const fetch = vi.fn<typeof globalThis.fetch>()
    const client = createGscdumpV1Client({ credential: 'user_secret', fetch })

    await expect(client.getRealtimeStreamHead({}, { signal: controller.signal })).rejects.toMatchObject({
      code: 'aborted',
      retryable: false,
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('owns Authorization and strips legacy API-key headers', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (_request, init) => {
      const headers = new Headers(init?.headers)
      expect(headers.get('authorization')).toBe('Bearer current_secret')
      expect(headers.has('x-api-key')).toBe(false)
      return jsonResponse({
        data: { head: { streamId: 'user:u_test', sequence: '0' } },
        meta: successMeta,
      })
    })
    const client = createGscdumpV1Client({
      credential: 'current_secret',
      headers: async () => ({
        'authorization': 'Bearer stale_secret',
        'x-api-key': 'legacy_secret',
      }),
      fetch,
    })

    await client.getRealtimeStreamHead()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('resolves base headers and credentials concurrently', async () => {
    const order: string[] = []
    const fetch = vi.fn<typeof globalThis.fetch>(async () => jsonResponse({
      data: { head: { streamId: 'user:u_test', sequence: '0' } },
      meta: successMeta,
    }))
    const client = createGscdumpV1Client({
      headers: async () => {
        order.push('headers:start')
        await new Promise(resolve => setTimeout(resolve, 0))
        order.push('headers:end')
        return { 'x-client': 'test' }
      },
      credential: async () => {
        order.push('credential')
        return 'current_secret'
      },
      fetch,
    })

    await client.getRealtimeStreamHead()
    expect(order.indexOf('credential')).toBeLessThan(order.indexOf('headers:end'))
  })

  it('aborts pending credential resolution before fetch and keeps the tagged error shape', async () => {
    let resolveCredential!: (credential: string) => void
    const credential = new Promise<string>((resolve) => {
      resolveCredential = resolve
    })
    const fetch = vi.fn<typeof globalThis.fetch>()
    const client = createGscdumpV1Client({ credential: () => credential, fetch })
    const controller = new AbortController()

    const request = client.getRealtimeStreamHead({}, { signal: controller.signal })
    await settle(2)
    controller.abort(new Error('stop resolving credentials'))
    await expect(request).rejects.toMatchObject({
      tag: 'GscdumpV1Error',
      code: 'aborted',
      retryable: false,
    })
    expect(fetch).not.toHaveBeenCalled()
    resolveCredential('unused_secret')
    await settle(2)
  })

  it('tags aborts during Retry-After and never spends another attempt', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => (
      errorResponse(503, 'realtime_unavailable', true, { 'retry-after': '60' })
    ))
    const client = createGscdumpV1Client({ credential: 'user_secret', fetch })
    const controller = new AbortController()

    const request = client.getRealtimeStreamHead({}, { signal: controller.signal })
    await settle()
    expect(fetch).toHaveBeenCalledTimes(1)
    controller.abort(new Error('stop retrying'))
    await expect(request).rejects.toMatchObject({
      tag: 'GscdumpV1Error',
      code: 'aborted',
      retryable: false,
    })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('waits for numeric Retry-After even when configured backoff is shorter', async () => {
    vi.useFakeTimers()
    try {
      const fetch = vi.fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(errorResponse(503, 'realtime_unavailable', true, { 'retry-after': '2' }))
        .mockResolvedValueOnce(jsonResponse({
          data: { head: { streamId: 'user:u_test', sequence: '1' } },
          meta: successMeta,
        }))
      const client = createGscdumpV1Client({
        credential: 'user_secret',
        fetch,
        retry: { maxAttempts: 2, baseDelayMs: 0, maxDelayMs: 0 },
      })

      const request = client.getRealtimeStreamHead()
      await settle()
      expect(fetch).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1_999)
      expect(fetch).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      await expect(request).resolves.toMatchObject({ data: { head: { sequence: '1' } } })
      expect(fetch).toHaveBeenCalledTimes(2)
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('fails non-object runtime input as request validation', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
    const client = createGscdumpV1Client({ credential: 'user_secret', fetch })

    await expect(client.getRealtimeStreamHead(null as never)).rejects.toMatchObject({
      code: 'request_validation',
      details: { location: 'input' },
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('rethrows unexpected registry failures', async () => {
    const failure = new Error('registry failed')
    const fetch = vi.fn<typeof globalThis.fetch>()
    const client = createGscdumpV1Client({ credential: 'user_secret', fetch })
    registryOperationFailure.value = failure

    try {
      await expect(client.getRealtimeStreamHead()).rejects.toBe(failure)
      expect(fetch).not.toHaveBeenCalled()
    }
    finally {
      registryOperationFailure.value = null
    }
  })
})

describe('site record export downloads', () => {
  it('gives concurrent callers independent response bodies', async () => {
    const fetch = vi.fn(async () => new Response('file bytes', { headers: { 'content-type': 'application/vnd.apache.parquet' } }))
    const client = createGscdumpV1Client({ credential: 'user_secret', fetch })
    const input = { params: { siteId: 's_01', file: 'google_dates.parquet' } }
    const [first, second] = await Promise.all([client.downloadSiteRecordExportFile(input), client.downloadSiteRecordExportFile(input)])
    await expect(first.text()).resolves.toBe('file bytes')
    await expect(second.text()).resolves.toBe('file bytes')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('rejects a successful response with the wrong media type', async () => {
    const client = createGscdumpV1Client({ credential: 'user_secret', fetch: async () => Response.json({ data: 'unexpected' }) })
    await expect(client.downloadSiteRecordExportFile({ params: { siteId: 's_01', file: 'google_dates.parquet' } }))
      .rejects
      .toMatchObject({ code: 'response_validation' })
  })
})
