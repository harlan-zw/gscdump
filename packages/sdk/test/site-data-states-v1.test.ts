import { resolveSiteDataStates, viewOf } from '@gscdump/sdk/lifecycle'
import { createGscdumpV1Client } from '@gscdump/sdk/v1'
import { describe, expect, it, vi } from 'vitest'

const readAt = Date.parse('2026-12-25T12:00:00.000Z')
const site = {
  siteId: 's_01',
  externalSiteId: null,
  requestedUrl: 'https://www.example.com/',
  gscPropertyUrl: 'sc-domain:example.com',
  permissionLevel: 'siteOwner',
  property: { status: 'linked', nextAction: 'none' },
  analytics: { status: 'ready', progress: { completed: 9, failed: 0, total: 9, percent: 100 }, queryable: true, sourceMode: 'r2', syncedRange: { oldest: '2025-08-25', newest: '2026-12-23' }, nextAction: 'none' },
  sitemaps: { status: 'ready', discoveredCount: 1, nextAction: 'none' },
  indexing: { status: 'ready', eligible: true, reason: null, progress: { completed: 1, failed: 0, total: 1, percent: 100 }, nextAction: 'none' },
  hold: null,
  latestError: null,
  updatedAt: '2026-12-25T06:00:00.000Z',
}

async function lifecycle(sites: unknown[]) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(JSON.stringify({
    data: { userId: 'u_01', partnerId: 'p_01', currentTeamId: null, account: { status: 'ready', grantedScopes: [], missingScopes: [], nextAction: 'none' }, sites },
    meta: { requestId: 'req_lifecycle', surface: 'partner', version: '1.0' },
  }), { status: 200, headers: { 'content-type': 'application/json' } }))
  const client = createGscdumpV1Client({ apiRoot: 'https://gscdump.test/api', credential: 'secret', fetch, retry: { maxAttempts: 1 } })
  return (await client.getUserLifecycle({ params: { userId: 'u_01' } })).data
}

describe('site data states through getUserLifecycle', () => {
  it('reads every Site when a newer host sends one state this version does not know', async () => {
    const { account, sites } = await lifecycle([
      { ...site, dataStates: { bing: { access: { _tag: 'suspended' }, data: { _tag: 'none' }, work: { _tag: 'idle' } } } },
      { ...site, siteId: 's_02', dataStates: { bing: { access: { _tag: 'unlinked', gap: 'not_verified' }, data: { _tag: 'none' }, work: { _tag: 'idle' } } } },
      { ...site, siteId: 's_03' },
    ])
    const states = sites.map(entry => resolveSiteDataStates({ account, site: entry, readAt }))

    expect(states.map(({ bing }) => bing && viewOf(bing, readAt))).toEqual([
      { _tag: 'unknown', why: 'newer_server' },
      { _tag: 'unconnected', gap: 'not_verified' },
      undefined,
    ])
    expect(states.map(({ searchConsole }) => viewOf(searchConsole!, readAt)._tag)).toEqual(['ready', 'ready', 'ready'])
  })
})
