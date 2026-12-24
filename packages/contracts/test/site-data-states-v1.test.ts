import { describe, expect, it } from 'vitest'
import { SITE_DATA_ACCESS_FAULTS, SITE_DATA_FAILURES, SITE_DATA_LINK_GAPS, SITE_DATA_NOT_APPLICABLE_REASONS, SITE_DATA_PAUSES, SITE_DATA_SETS, SITE_DATA_WORK_STEPS } from '../src'
import { createGscdumpV1Protocol } from '../src/v1'

const meta = { requestId: 'req_lifecycle', surface: 'partner', version: '1.0' } as const
const { client, producer } = createGscdumpV1Protocol().surfaces.partner.operations.getUserLifecycle.responses[200]

const site = {
  siteId: 's_01',
  externalSiteId: null,
  requestedUrl: 'https://www.example.com/',
  gscPropertyUrl: 'sc-domain:example.com',
  permissionLevel: 'siteOwner',
  property: { status: 'linked', nextAction: 'none' },
  analytics: { status: 'ready', progress: { completed: 1, failed: 0, total: 1, percent: 100 }, queryable: true, sourceMode: 'r2', syncedRange: { oldest: '2025-08-25', newest: '2026-12-23' }, nextAction: 'none' },
  sitemaps: { status: 'ready', discoveredCount: 1, nextAction: 'none' },
  indexing: { status: 'not_requested', eligible: true, reason: null, progress: { completed: 0, failed: 0, total: 0, percent: 0 }, nextAction: 'none' },
  hold: null,
  latestError: null,
  updatedAt: '2026-12-25T00:00:00.000Z',
}

const linked = { _tag: 'linked' }
const none = { _tag: 'none' }
const idle = { _tag: 'idle' }
const at = '2026-12-25T00:00:00.000Z'
const moving = { _tag: 'moving', step: 'running', since: at, waitMs: 86_400_000 }
const held = { _tag: 'held', covers: { from: '2025-08-25', to: '2026-12-23' }, lastRowAt: '2026-12-20', freshUntil: '2026-12-29T00:00:00.000Z', complete: true }
const empty = { _tag: 'empty', askedAt: at, freshUntil: '2026-12-26T00:00:00.000Z', complete: true }

const allDataSets = {
  searchConsole: { access: linked, data: held, work: idle },
  indexing: { access: { _tag: 'unlinked', gap: 'inspection_off' }, data: none, work: idle },
  sitemaps: { access: linked, data: empty, work: idle },
  bing: { access: { _tag: 'broken', fault: 'reauth_required' }, data: { ...held, covers: null, lastRowAt: null }, work: { _tag: 'failed', cause: 'provider' } },
  indexNow: { access: linked, data: none, work: moving },
  generativeAi: { access: linked, data: { _tag: 'live' }, work: idle },
  socialProfiles: { access: { _tag: 'not_applicable', reason: 'not_supported' }, data: none, work: { _tag: 'paused', by: 'owner' } },
}

function lifecycle(sites: unknown[]) {
  return {
    data: { userId: 'u_01', partnerId: 'p_01', currentTeamId: null, account: { status: 'ready', grantedScopes: [], missingScopes: [], nextAction: 'none' }, sites },
    meta,
  }
}
const send = (dataStates: unknown) => producer.safeParse(lifecycle([{ ...site, dataStates }]))
const read = (dataStates: unknown) => client.parse(lifecycle([{ ...site, dataStates }])).data.sites[0]?.dataStates

describe('site data states a host sends', () => {
  it('sends one entry for each data set', () => {
    expect(Object.keys(allDataSets).sort()).toEqual([...SITE_DATA_SETS].sort())
    expect(send(allDataSets).success).toBe(true)
  })

  it('may send no field, or only the data sets it knows', () => {
    expect(producer.safeParse(lifecycle([site])).success).toBe(true)
    expect(send({}).success).toBe(true)
    expect(send({ bing: allDataSets.bing }).success).toBe(true)
  })

  it.each([
    ['held data of unknown age', { access: linked, data: { ...held, freshUntil: null }, work: idle }],
    ['an answer of nothing with no stored time', { access: linked, data: { ...empty, askedAt: null, freshUntil: null }, work: idle }],
    ['a Site that must be linked again', { access: { _tag: 'broken', fault: 'relink_required' }, data: held, work: idle }],
  ])('sends %s, and a client reads it unchanged', (_, entry) => {
    expect(send({ bing: entry }).success).toBe(true)
    expect(read({ bing: entry })).toEqual({ bing: entry })
  })

  it('must still send a null time, never leave it out', () => {
    const { askedAt: _askedAt, ...noAskedAt } = empty
    const { freshUntil: _freshUntil, ...noFreshUntil } = held
    expect(send({ bing: { access: linked, data: noAskedAt, work: idle } }).success).toBe(false)
    expect(send({ bing: { access: linked, data: noFreshUntil, work: idle } }).success).toBe(false)
  })

  it.each([
    ['an unknown data set', { crawl: allDataSets.bing }],
    ['a computed view', { bing: { ...allDataSets.bing, view: 'ready' } }],
    ['a dependency only a consumer can know', { bing: { ...allDataSets.bing, access: { _tag: 'broken', fault: 'reauth_required', via: 'searchConsole' } } }],
    ['a gap only a consumer can know', { searchConsole: { access: { _tag: 'unlinked', gap: 'not_registered' }, data: none, work: idle } }],
    ['a pause only a consumer can know', { bing: { access: linked, data: none, work: { _tag: 'paused', by: 'no_plan' } } }],
    ['a tag it does not declare', { bing: { access: { _tag: 'suspended' }, data: none, work: idle } }],
    ['the client fallback tag', { bing: { access: { _tag: 'unknown' }, data: none, work: idle } }],
    ['a time in place of a calendar day', { searchConsole: { access: linked, data: { ...held, lastRowAt: at }, work: idle } }],
    ['a number in place of a time', { indexNow: { access: linked, data: none, work: { ...moving, since: 1_766_620_800_000 } } }],
  ])('refuses to send %s', (_, dataStates) => {
    expect(send(dataStates).success).toBe(false)
  })
})

describe('site data states a client reads', () => {
  it('reads what the host sent', () => {
    expect(read(allDataSets)).toEqual(allDataSets)
  })

  it('reads an older host that sends no field as absent', () => {
    expect(client.parse(lifecycle([site])).data.sites[0]).not.toHaveProperty('dataStates')
  })

  it.each([
    ['access', { _tag: 'suspended', until: at }],
    ['data', { _tag: 'sampled', share: 0.1 }],
    ['work', { _tag: 'throttled' }],
    ['work', { ...moving, step: 'verifying' }],
    ['work', { _tag: 'failed', cause: 'network' }],
  ])('reads a new %s value as unknown and keeps the other regions', (region, value) => {
    const entry = { access: linked, data: held, work: idle, [region]: value }
    expect(read({ searchConsole: entry })?.searchConsole).toEqual({ ...entry, [region]: { _tag: 'unknown' } })
  })

  it('gives the same answer when a proxy parses the lifecycle first', () => {
    const once = read({ searchConsole: { access: { _tag: 'suspended' }, data: held, work: idle } })
    expect(read(once)).toEqual(once)
  })

  it('keeps a reason, gap, fault, or pause it does not know', () => {
    const newer = {
      searchConsole: { access: { _tag: 'broken', fault: 'region_blocked' }, data: none, work: { _tag: 'paused', by: 'maintenance' } },
      bing: { access: { _tag: 'unlinked', gap: 'terms_not_accepted' }, data: none, work: idle },
      socialProfiles: { access: { _tag: 'not_applicable', reason: 'private_profile' }, data: none, work: idle },
    }
    expect(read(newer)).toEqual(newer)
  })

  it('accepts a new data set, and new keys at every level', () => {
    const newer = {
      discover: { anything: true },
      searchConsole: { access: { ...linked, since: at }, data: { ...held, covers: { ...held.covers, days: 486 }, rows: 9 }, work: { ...moving, percent: 40 }, updatedAt: at },
    }
    expect(read(newer)).toEqual(newer)
  })

  it.each([
    ['a known tag without its field', { access: linked, data: { _tag: 'empty' }, work: idle }],
    ['a known field with a wrong type', { access: linked, data: { ...held, complete: 'yes' }, work: idle }],
    ['a region that is missing', { access: linked, data: held }],
  ])('still refuses %s', (_, searchConsole) => {
    expect(client.safeParse(lifecycle([{ ...site, dataStates: { searchConsole } }])).success).toBe(false)
  })
})

describe('site data state vocabulary', () => {
  it.each([
    ['not_applicable', SITE_DATA_NOT_APPLICABLE_REASONS, (reason: string) => ({ access: { _tag: 'not_applicable', reason }, data: none, work: idle })],
    ['unlinked', SITE_DATA_LINK_GAPS, (gap: string) => ({ access: { _tag: 'unlinked', gap }, data: none, work: idle })],
    ['broken', SITE_DATA_ACCESS_FAULTS, (fault: string) => ({ access: { _tag: 'broken', fault }, data: none, work: idle })],
    ['paused', SITE_DATA_PAUSES, (by: string) => ({ access: linked, data: none, work: { _tag: 'paused', by } })],
    ['moving', SITE_DATA_WORK_STEPS, (step: string) => ({ access: linked, data: none, work: { ...moving, step } })],
    ['failed', SITE_DATA_FAILURES, (cause: string) => ({ access: linked, data: none, work: { _tag: 'failed', cause } })],
  ] as const)('lets a host send every documented %s value', (_, values, entry) => {
    for (const value of values)
      expect(send({ bing: entry(value) }).success, value).toBe(true)
  })
})
