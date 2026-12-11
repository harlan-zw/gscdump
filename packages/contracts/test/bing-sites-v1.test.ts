import { createGscdumpV1Protocol } from '@gscdump/contracts/v1'
import { describe, expect, it } from 'vitest'

const meta = { requestId: 'req_bing_sites', surface: 'partner' as const, version: '1.0' as const }
const protocol = createGscdumpV1Protocol()
const operations = protocol.surfaces.partner.operations

const collecting = {
  siteId: 's_1',
  siteUrl: 'https://example.com/',
  teamId: 't_1',
  callerCanAct: true,
  state: {
    _tag: 'collecting',
    remoteSiteUrl: 'https://example.com/',
    lastEvidenceAt: null,
    sitemap: { _tag: 'awaiting-bing', checkedAt: '2026-09-30T00:00:00.000Z', lastSubmittedAt: '2026-09-30T00:00:00.000Z' },
  },
}

function fleet(sites: unknown[]) {
  return { data: { searchEngine: 'bing', grant: { _tag: 'authorized', scopes: ['webmaster.manage'] }, sites }, meta }
}

describe('bing fleet v1', () => {
  it('publishes one tagged state per Site and a Sitemap view only while collecting', () => {
    const response = operations.listUserBingSites.responses[200].producer
    const linkable = { ...collecting, siteId: 's_2', state: { _tag: 'linkable', reason: 'permission-lost' } }
    expect(response.parse(fleet([collecting, linkable]))).toEqual(fleet([collecting, linkable]))
    expect(response.safeParse(fleet([{ ...linkable, state: { ...linkable.state, sitemap: { _tag: 'unknown' } } }])).success).toBe(false)
  })

  it('refuses a Sitemap view that invites a second submit or hides the wait', () => {
    const response = operations.listUserBingSites.responses[200].producer
    const withSitemap = (sitemap: unknown) => fleet([{ ...collecting, state: { ...collecting.state, sitemap } }])
    expect(response.safeParse(withSitemap({ _tag: 'awaiting-bing', checkedAt: null, lastSubmittedAt: null })).success).toBe(false)
    expect(response.safeParse(withSitemap({ _tag: 'submitted', checkedAt: '2026-09-30T00:00:00.000Z', sitemapCount: 0, urlCount: null, lastCrawledAt: null, sitemaps: [] })).success).toBe(false)
  })

  it('lets an older client read a Site with fields added later', () => {
    const client = operations.listUserBingSites.responses[200].client
    const later = fleet([{ ...collecting, addedLater: true }])
    expect(client.parse(later).data.sites[0]).toMatchObject({ siteId: 's_1', addedLater: true })
  })

  it('rejects a team filter that is not a public Team id', () => {
    const query = operations.listUserBingSites.request.query
    expect(query.safeParse({ teamId: 't_1' }).success).toBe(true)
    expect(query.safeParse({ teamId: '12' }).success).toBe(false)
  })

  it('accepts optional Bing health summary on collecting Sites', () => {
    const response = operations.listUserBingSites.responses[200].producer
    const withHealth = fleet([{
      ...collecting,
      state: {
        ...collecting.state,
        health: {
          trafficSync: { state: 'ready', providerStartDate: '2026-08-01', providerEndDate: '2026-09-29', lastSuccessAt: '2026-09-30T00:00:00.000Z', lastAttemptAt: '2026-09-30T00:00:00.000Z', errorReason: null },
          crawlSync: { state: 'missing', providerStartDate: null, providerEndDate: null, lastSuccessAt: null, lastAttemptAt: null, errorReason: null },
          traffic: {
            current28dClicks: 140,
            prior28dClicks: 100,
            current28dImpressions: 3200,
            prior28dImpressions: 2400,
            coveredDays: 56,
            weekly: [{ weekStart: '2026-09-23', clicks: 40, impressions: 900, days: 7 }],
          },
          crawl: null,
        },
      },
    }])
    expect(response.parse(withHealth)).toEqual(withHealth)
  })
})

describe('indexnow fleet v1', () => {
  it('publishes connection, latest receipt summary, and weekly buckets per Site', () => {
    const response = operations.listUserIndexNowSites.responses[200].producer
    const payload = {
      data: {
        sites: [{
          siteId: 's_1',
          siteUrl: 'https://example.com/',
          teamId: 't_1',
          connection: {
            _tag: 'connected',
            host: 'example.com',
            keyLocation: 'https://example.com/key.txt',
            verifiedAt: '2026-09-30T00:00:00.000Z',
            automaticSending: { _tag: 'on', since: '2026-09-30T00:00:00.000Z', lastCheck: null },
          },
          latestReceipt: {
            _tag: 'accepted',
            id: 'sub_1',
            trigger: 'automatic',
            urlCount: 4,
            httpStatus: 200,
            reason: null,
            createdAt: '2026-09-30T00:00:00.000Z',
            updatedAt: '2026-09-30T00:00:05.000Z',
            retryAt: null,
          },
          acceptedUrls30d: 12,
          weekly: [{ weekStart: '2026-09-23', acceptedUrls: 4, acceptedCount: 1, failedCount: 0, retryingCount: 0 }],
        }],
      },
      meta,
    }
    expect(response.parse(payload)).toEqual(payload)
    expect(operations.listUserIndexNowSites.request.query.safeParse({ teamId: 't_1' }).success).toBe(true)
    expect(operations.listUserIndexNowSites.request.query.safeParse({ teamId: 'bad' }).success).toBe(false)
  })
})

describe('bing link, authorization, and Sitemap submit v1', () => {
  it('returns the linked Site state, or the grant step the owner owes', () => {
    const response = operations.linkSiteBing.responses[200].producer
    expect(response.parse({ data: { _tag: 'linked', site: collecting }, meta }).data).toEqual({ _tag: 'linked', site: collecting })
    expect(response.parse({ data: { _tag: 'grant-required', reason: 'grant-missing' }, meta }).data._tag).toBe('grant-required')
    expect(response.safeParse({ data: { _tag: 'linked' }, meta }).success).toBe(false)
  })

  it('bounds the return URL and answers with an authorize URL', () => {
    const operation = operations.createSiteBingAuthorization
    expect(operation.request.body.safeParse({ returnUrl: `https://nuxtseo.com/${'a'.repeat(2_048)}` }).success).toBe(false)
    expect(operation.request.body.safeParse({ redirect: '/app' }).success).toBe(false)
    expect(operation.responses[200].producer.parse({
      data: { authorizeUrl: 'https://www.bing.com/webmasters/oauth/authorize?state=x', expiresAt: '2026-09-30T00:10:00.000Z' },
      meta,
    }).data.authorizeUrl).toContain('bing.com')
  })

  it('takes a partner browser challenge as an S256 base64url digest', () => {
    const body = operations.createSiteBingAuthorization.request.body
    const challenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'
    expect(body.safeParse({ returnUrl: 'https://nuxtseo.com/return', browserChallenge: challenge }).success).toBe(true)
    expect(body.safeParse({ browserChallenge: `${challenge}=` }).success).toBe(false)
    expect(body.safeParse({ browserChallenge: 'short' }).success).toBe(false)
    expect(body.safeParse({ browserChallenge: `${challenge.slice(0, 42)}N` }).success, 'no 32-byte digest ends in N').toBe(false)
    expect(body.safeParse({ returnUrl: 'https://nuxtseo.com/return' }).success, 'the challenge stays optional').toBe(true)
  })

  it('confirms a partner consent with the returned handoff and the starting browser verifier', () => {
    const operation = operations.confirmSiteBingAuthorization
    expect(operation.method).toBe('POST')
    expect(operation.path).toContain('/indexing/bing/authorization/confirm')
    expect(operation.request.body.safeParse({ handoff: 'h'.repeat(43), browserVerifier: 'v'.repeat(43) }).success).toBe(true)
    expect(operation.request.body.safeParse({ handoff: 'h'.repeat(43) }).success).toBe(false)
    expect(operation.request.body.safeParse({ handoff: 'h'.repeat(43), browserVerifier: 'short' }).success).toBe(false)
    const response = operation.responses[200].producer
    expect(response.parse({ data: { _tag: 'linked', site: collecting }, meta }).data._tag).toBe('linked')
    expect(response.parse({ data: { _tag: 'failed', reason: 'handoff-invalid', retryable: false }, meta }).data._tag).toBe('failed')
    expect(response.safeParse({ data: { _tag: 'grant-required', reason: 'grant-missing' }, meta }).success).toBe(false)
  })

  it('opts into the account-mismatch failure without changing the legacy request', () => {
    const operation = operations.confirmSiteBingAuthorization
    const body = { handoff: 'h'.repeat(43), browserVerifier: 'v'.repeat(43) }
    expect(operation.request.body.parse(body)).toEqual(body)
    expect(operation.request.body.parse({ ...body, reportAccountMismatch: true })).toEqual({ ...body, reportAccountMismatch: true })
    const response = { data: { _tag: 'failed', reason: 'account-mismatch', retryable: false }, meta }
    expect(operation.responses[200].producer.parse(response)).toEqual(response)
    expect(operation.responses[200].client.parse(response)).toEqual(response)
    const retryable = { ...response, data: { ...response.data, retryable: true } }
    expect(operation.responses[200].producer.safeParse(retryable).success).toBe(false)
    expect(operation.responses[200].client.safeParse(retryable).success).toBe(false)
  })

  it('accepts only an http or https Sitemap URL and names the submitted URL', () => {
    const operation = operations.submitSiteBingSitemap
    expect(operation.request.body.safeParse({}).success).toBe(true)
    expect(operation.request.body.safeParse({ url: 'ftp://example.com/sitemap.xml' }).success).toBe(false)
    expect(operation.responses[200].producer.safeParse({
      data: { _tag: 'submitted', sitemap: { _tag: 'unknown' } },
      meta,
    }).success).toBe(false)
  })
})
