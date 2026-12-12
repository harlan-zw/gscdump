import { createGscdumpV1Client } from '@gscdump/sdk/v1/http'
import { describe, expect, it, vi } from 'vitest'

const siteId = 's_01'
const headers = { 'x-gscdump-site-team': 't_01' }
const bindingId = '11111111-1111-4111-8111-111111111111'
const property = 'sc-creator-profile:x.com/example'
const range = { startDate: '2026-11-01', endDate: '2026-11-30', searchType: 'web' } as const

function partnerResponse(data: unknown) {
  return Response.json({ data, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } })
}

describe('site platform properties', () => {
  it.each(['t_01', '22222222-2222-4222-8222-222222222222'])('forwards a supported partner Team reference %s', async (teamId) => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(partnerResponse([]))
    const client = createGscdumpV1Client({ apiRoot: 'https://example.test/api', credential: 'key', fetch })

    await expect(client.listSitePlatformProperties({
      headers: { 'x-gscdump-site-team': teamId },
      params: { siteId },
    })).resolves.toMatchObject({ data: [] })

    const requestHeaders = new Headers(fetch.mock.calls[0]?.[1]?.headers)
    expect(requestHeaders.get('x-gscdump-site-team')).toBe(teamId)
  })

  it('discovers and attaches the exact provider property before querying by binding', async () => {
    const calls: Array<{ path: string, method: string | undefined, body: unknown }> = []
    const profile = { bindingId, property, platform: 'x', enabled: true }
    const responses = [
      [{ property, platform: 'x' }],
      profile,
      { rows: [{ impressions: 2 }], meta: { warnings: [], truncated: false } },
      { detached: true },
    ]
    const client = createGscdumpV1Client({
      apiRoot: 'https://example.test/api',
      credential: 'key',
      fetch: async (input, init) => {
        calls.push({ path: new URL(String(input)).pathname, method: init?.method, body: init?.body && JSON.parse(String(init.body)) })
        return partnerResponse(responses.shift())
      },
    })

    const params = { siteId, bindingId }
    const sql = 'SELECT SUM(impressions) AS impressions FROM dates'
    await expect(client.listAvailableSitePlatformProperties({ headers, params: { siteId } })).resolves.toMatchObject({ data: [{ property }] })
    await expect(client.attachSitePlatformProperty({ headers, params: { siteId }, body: { property } })).resolves.toMatchObject({ data: profile })
    await expect(client.querySitePlatformPropertySql({ headers, params, body: { ...range, sql } })).resolves.toMatchObject({ data: { rows: [{ impressions: 2 }] } })
    await expect(client.detachSitePlatformProperty({ headers, params })).resolves.toMatchObject({ data: { detached: true } })
    const base = '/api/partner/v1/sites/s_01/platform-properties'
    expect(calls.map(({ path, method }) => [method, path])).toEqual([
      ['GET', `${base}/available`],
      ['POST', base],
      ['POST', `${base}/${bindingId}/sql`],
      ['DELETE', `${base}/${bindingId}`],
    ])
    expect(calls[1]?.body).toEqual({ property })
    expect(calls[2]?.body).toEqual({ ...range, sql })
  })

  it('rejects a website property and reversed SQL dates before contacting the host', async () => {
    const fetch = vi.fn()
    const client = createGscdumpV1Client({ apiRoot: 'https://example.test/api', credential: 'key', fetch })
    await expect(client.attachSitePlatformProperty({ headers, params: { siteId }, body: { property: 'sc-domain:example.com' } })).rejects.toMatchObject({ code: 'request_validation' })
    await expect(client.querySitePlatformPropertySql({
      headers,
      params: { siteId, bindingId },
      body: { ...range, endDate: '2026-10-31', sql: 'SELECT * FROM dates' },
    })).rejects.toMatchObject({ code: 'request_validation' })
    await expect(client.listSitePlatformProperties({ params: { siteId } })).rejects.toMatchObject({ code: 'request_validation' })
    await expect(client.listSitePlatformProperties({ params: { siteId }, headers: { 'x-gscdump-site-team': 'unknown-team' } })).rejects.toMatchObject({ code: 'request_validation' })
    expect(fetch).not.toHaveBeenCalled()
  })
})
