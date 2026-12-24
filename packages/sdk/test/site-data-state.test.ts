import type { AccountStatus, AnalyticsNextAction, AnalyticsStatus, LifecycleErrorCode, LifecycleProgress, SiteDataStatesClient, SiteHoldReason } from '@gscdump/contracts'
import type { SiteDataAccess, SiteDataContent, SiteDataNotice, SiteDataRegions, SiteDataStatesInput, SiteDataView, SiteDataWork } from '../src/lifecycle'
import { answerOf, readSiteDataStates, resolveSiteDataStates, viewOf } from '../src/lifecycle'

const DAY = 86_400_000
const now = Date.parse('2026-12-25T12:00:00.000Z')
const day = (date: string) => Date.parse(date)

const linked: SiteDataAccess = { _tag: 'linked' }
const none: SiteDataContent = { _tag: 'none' }
const idle: SiteDataWork = { _tag: 'idle' }
const moving: SiteDataWork = { _tag: 'moving', step: 'running', since: now - DAY / 2, waitMs: DAY }
const empty: SiteDataContent = { _tag: 'empty', askedAt: now - DAY, freshUntil: now + DAY, complete: true }
const held: SiteDataContent = { _tag: 'held', covers: { from: day('2025-08-25'), to: day('2026-12-23') }, lastRowAt: day('2026-12-22'), freshUntil: now + DAY, complete: true }

function view(regions: Partial<SiteDataRegions>, readAt = now): SiteDataView {
  return viewOf({ regions: { access: linked, data: none, work: idle, ...regions }, readAt }, now)
}
function notices(regions: Partial<SiteDataRegions>, readAt = now): readonly SiteDataNotice[] {
  const seen = view(regions, readAt)
  return seen._tag === 'ready' || seen._tag === 'no_data' ? seen.notices : []
}

describe('viewOf', () => {
  it.each<[string, SiteDataAccess, SiteDataNotice]>([
    ['a lost grant', { _tag: 'broken', fault: 'reauth_required' }, 'broken'],
    ['a removed link', { _tag: 'unlinked', gap: 'not_linked' }, 'disconnected'],
    ['a data set that no longer applies', { _tag: 'not_applicable', reason: 'not_supported' }, 'ended'],
  ])('keeps held data on screen beside %s', (_, access, notice) => {
    expect(view({ access, data: held })).toMatchObject({ _tag: 'ready', data: 'held' })
    expect(notices({ access, data: held })).toEqual([notice])
  })

  it('lists the most important notice first', () => {
    const data: SiteDataContent = { ...held, complete: false, freshUntil: now - DAY, lastRowAt: day('2026-01-01') }
    expect(notices({ access: { _tag: 'broken', fault: 'reauth_required' }, data, work: { _tag: 'paused', by: 'idle' } }))
      .toEqual(['broken', 'paused', 'stale', 'partial', 'quiet'])
    expect(notices({ data, work: { _tag: 'failed', cause: 'provider' } })).toEqual(['refresh_failed', 'stale', 'partial', 'quiet'])
    expect(notices({ data, work: moving })).toEqual(['stale', 'partial', 'quiet', 'refreshing'])
  })

  it('reads old rows with none for 28 days as quiet, not as no data', () => {
    const lastRow = (lastRowAt: number | null) => notices({ data: { ...held, lastRowAt } })
    expect(lastRow(day('2026-11-25'))).toEqual(['quiet'])
    expect(lastRow(day('2026-11-26'))).toEqual([])
  })

  it('does not call data quiet when a date is not known', () => {
    expect(notices({ data: { ...held, lastRowAt: null } })).toEqual([])
    expect(notices({ data: { ...held, covers: null, lastRowAt: day('2020-01-01') } })).toEqual([])
  })

  it('never reads "nothing held, nothing moving" as on its way', () => {
    expect(view({})).toEqual({ _tag: 'sync_failed', region: 'work', cause: 'not_started', since: null })
    expect(view({ data: { ...empty, complete: false } })).toMatchObject({ _tag: 'sync_failed', cause: 'not_started' })
  })

  it('waits only for work that moves, and the wait ends', () => {
    expect(view({ work: moving })).toEqual({ _tag: 'pending', step: 'running', since: now - DAY / 2 })
    expect(view({ work: { ...moving, since: now - 2 * DAY } })).toEqual({ _tag: 'sync_failed', region: 'work', cause: 'overdue', since: now - 2 * DAY })
  })

  it('does not call work overdue when the last read was before the deadline', () => {
    const work: SiteDataWork = { ...moving, since: now - 2 * DAY }
    expect(view({ work }, now - 1.5 * DAY)._tag).toBe('pending')
    expect(notices({ data: held, work }, now - 1.5 * DAY)).toEqual(['refreshing'])
    expect(notices({ data: held, work })).toEqual(['refresh_failed'])
  })

  it('needs a complete answer of nothing for no data', () => {
    expect(view({ data: empty })).toEqual({ _tag: 'no_data', askedAt: now - DAY, notices: [], work: idle })
    expect(view({ data: { ...empty, complete: false }, work: moving })._tag).toBe('pending')
    expect(notices({ data: { ...empty, freshUntil: now - DAY } })).toEqual(['stale'])
  })

  it('never calls data stale when its age is not known', () => {
    expect(notices({ data: { ...held, freshUntil: null } })).toEqual([])
    expect(notices({ data: { ...empty, freshUntil: null } })).toEqual([])
    expect(answerOf(view({ data: { ...held, freshUntil: null } }), 0, { from: day('2026-12-01'), to: day('2026-12-25') }, false)).toBe('none_in_period')
  })

  it('does not invent a time for an answer of nothing', () => {
    expect(view({ data: { ...empty, askedAt: null } })).toEqual({ _tag: 'no_data', askedAt: null, notices: [], work: idle })
  })

  it('has nothing to wait for when each read asks the provider', () => {
    expect(view({ data: { _tag: 'live' } })).toMatchObject({ _tag: 'ready', data: 'live', covers: null, notices: [] })
    expect(view({ data: { _tag: 'live' }, access: { _tag: 'broken', fault: 'scope_missing' } })).toMatchObject({ _tag: 'sync_failed', region: 'access', cause: 'scope_missing' })
  })

  it('names the cause when nothing is held', () => {
    expect(view({ access: { _tag: 'not_applicable', reason: 'not_enabled' } })).toEqual({ _tag: 'not_applicable', reason: 'not_enabled' })
    expect(view({ access: { _tag: 'unlinked', gap: 'no_key' } })).toEqual({ _tag: 'unconnected', gap: 'no_key' })
    expect(view({ work: { _tag: 'paused', by: 'size_limit' } })).toEqual({ _tag: 'paused', by: 'size_limit' })
    expect(view({ work: { _tag: 'failed', cause: 'quota' } })).toEqual({ _tag: 'sync_failed', region: 'work', cause: 'quota', since: null })
  })

  it('carries the data set whose access is missing', () => {
    expect(view({ access: { _tag: 'unlinked', gap: 'not_linked', via: 'searchConsole' } })).toEqual({ _tag: 'unconnected', gap: 'not_linked', via: 'searchConsole' })
    expect(view({ access: { _tag: 'broken', fault: 'reauth_required', via: 'searchConsole' } })).toMatchObject({ _tag: 'sync_failed', via: 'searchConsole' })
  })

  it.each([
    ['access', { access: { _tag: 'suspended' } as never }],
    ['data', { data: { _tag: 'sampled' } as never }],
    ['work', { work: { _tag: 'throttled' } as never }],
    ['parsed', { access: { _tag: 'unknown' } as const }],
  ])('reads an unknown %s tag from a newer server as unknown', (_, regions) => {
    expect(view(regions)).toEqual({ _tag: 'unknown', why: 'newer_server' })
  })

  it('keeps held data when only another region is newer', () => {
    expect(view({ data: held, access: { _tag: 'unknown' } })).toMatchObject({ _tag: 'ready', notices: [] })
  })
})

describe('viewOf for every combination', () => {
  const accesses: SiteDataAccess[] = [linked, { _tag: 'unlinked', gap: 'x' }, { _tag: 'broken', fault: 'x' }, { _tag: 'not_applicable', reason: 'x' }]
  const contents: SiteDataContent[] = [none, { _tag: 'live' }, ...[true, false].flatMap(complete => [now + DAY, now - DAY].flatMap((freshUntil): SiteDataContent[] => [{ ...empty, complete, freshUntil }, { ...held, complete, freshUntil }]))]
  const works: SiteDataWork[] = [idle, moving, { _tag: 'paused', by: 'x' }, { _tag: 'failed', cause: 'ours' }]
  const all = accesses.flatMap(access => contents.flatMap(data => works.map(work => ({ access, data, work }))))

  it('shows held data always, and never claims data that is not held', () => {
    for (const regions of all) {
      const { _tag } = view(regions)
      if (regions.data._tag === 'held')
        expect(_tag, JSON.stringify(regions)).toBe('ready')
      if (regions.data._tag === 'none')
        expect(['ready', 'no_data'], JSON.stringify(regions)).not.toContain(_tag)
    }
  })

  it('stops every wait', () => {
    const later = now + 400 * DAY
    for (const regions of all)
      expect(viewOf({ regions, readAt: later }, later)._tag, JSON.stringify(regions)).not.toBe('pending')
  })
})

describe('answerOf', () => {
  const lastWeek = { from: day('2026-12-17'), to: day('2026-12-23') }
  const preview = view({ data: { ...held, covers: lastWeek, complete: false }, work: moving })

  it('does not read zero rows as an answer for days the record lacks', () => {
    expect(answerOf(preview, 0, { from: day('2026-07-09'), to: day('2026-12-23') }, false)).toBe('not_covered')
    expect(answerOf(preview, 0, { from: day('2027-01-01'), to: day('2027-01-07') }, false)).toBe('not_covered')
  })

  it('tells a filter that matched nothing from a period with no rows', () => {
    expect(answerOf(preview, 0, lastWeek, true)).toBe('none_match')
    expect(answerOf(preview, 0, lastWeek, false)).toBe('none_in_period')
    expect(answerOf(preview, 4, lastWeek, true)).toBe('rows')
  })

  it('accepts the normal provider delay at the end of a period, and not a stale record', () => {
    const toToday = { from: day('2026-12-01'), to: day('2026-12-25') }
    expect(answerOf(view({ data: held }), 0, toToday, false)).toBe('none_in_period')
    expect(answerOf(view({ data: { ...held, freshUntil: now - DAY } }), 0, toToday, false)).toBe('not_covered')
  })

  it('answers only what the view can prove', () => {
    expect(answerOf(view({ data: empty }), 0, lastWeek, false)).toBe('none_in_period')
    expect(answerOf(view({ data: { _tag: 'live' } }), 0, lastWeek, false)).toBe('none_in_period')
    expect(answerOf(view({ data: { ...held, covers: null, complete: false } }), 0, lastWeek, false)).toBe('not_covered')
    expect(answerOf(view({ work: moving }), 0, lastWeek, false)).toBe('no_answer')
    expect(answerOf({ _tag: 'unknown', why: 'read_failed' }, 0, null, false)).toBe('no_answer')
  })
})

interface LifecycleSiteInput {
  account?: AccountStatus
  status?: AnalyticsStatus
  progress?: Partial<LifecycleProgress>
  range?: [oldest: string, newest: string] | null
  nextAction?: AnalyticsNextAction
  hold?: SiteHoldReason | null
  error?: LifecycleErrorCode
  updatedAt?: string
  sitemaps?: Partial<SiteDataStatesInput['site']['sitemaps']>
  indexing?: Partial<SiteDataStatesInput['site']['indexing']>
  dataStates?: SiteDataStatesClient
}

const counts = (progress: Partial<LifecycleProgress> = {}) => ({ completed: 0, failed: 0, total: 0, percent: 0, ...progress })
const history: [string, string] = ['2025-08-25', '2026-12-23']

function lifecycle(input: LifecycleSiteInput): SiteDataStatesInput {
  return {
    account: { status: input.account ?? 'ready' },
    site: {
      analytics: {
        status: input.status ?? 'ready',
        progress: counts(input.progress),
        queryable: true,
        sourceMode: 'r2',
        syncedRange: { oldest: input.range?.[0] ?? null, newest: input.range?.[1] ?? null },
        nextAction: input.nextAction ?? 'none',
      },
      sitemaps: { status: 'ready', discoveredCount: 3, nextAction: 'none', ...input.sitemaps },
      indexing: { status: 'ready', eligible: true, reason: null, progress: counts(), nextAction: 'none', ...input.indexing },
      hold: input.hold ?? null,
      latestError: input.error ? { code: input.error } : null,
      updatedAt: input.updatedAt ?? '2026-12-25T06:00:00.000Z',
      ...(input.dataStates && { dataStates: input.dataStates }),
    },
    readAt: now,
  }
}

function searchConsole(input: LifecycleSiteInput): SiteDataView {
  return viewOf(resolveSiteDataStates(lifecycle(input)).searchConsole!, now)
}
function regionsOf(input: LifecycleSiteInput): SiteDataRegions {
  return resolveSiteDataStates(lifecycle(input)).searchConsole!.regions
}

describe('resolveSiteDataStates without dataStates: Search Console', () => {
  it('trap: ready means covered days, not rows', () => {
    const { data } = regionsOf({ status: 'ready', range: history, progress: { completed: 9, total: 9 } })
    expect(data).toMatchObject({ _tag: 'held', lastRowAt: null, complete: true })
    expect(searchConsole({ status: 'ready', range: history })).toMatchObject({ _tag: 'ready', notices: [] })
  })

  it('trap: ready after the 7 day preview is not the whole history', () => {
    const preview: [string, string] = ['2026-12-17', '2026-12-23']
    expect(searchConsole({ status: 'ready', range: preview, progress: { completed: 3, total: 5 } })).toMatchObject({ _tag: 'ready', notices: ['partial', 'refreshing'] })
    expect(searchConsole({ status: 'ready', range: preview, progress: { completed: 3, total: 3 } })).toMatchObject({ _tag: 'ready', notices: ['partial'] })
  })

  it.each<[AccountStatus, string]>([
    ['reauth_required', 'reauth_required'],
    ['refresh_missing', 'reauth_required'],
    ['scope_missing', 'scope_missing'],
  ])('trap: account %s keeps the record and names the account fault', (account, fault) => {
    const input: LifecycleSiteInput = { account, status: 'failed', nextAction: 'retry_sync' }
    const stored = account === 'refresh_missing' ? 'ready' : 'failed'
    expect(regionsOf({ ...input, status: stored, range: history })).toMatchObject({ access: { _tag: 'broken', fault }, data: { _tag: 'held' }, work: { _tag: 'idle' } })
    expect(searchConsole({ ...input, status: stored, range: history })).toMatchObject({ _tag: 'ready', notices: expect.arrayContaining(['broken']) })
    expect(searchConsole(input)).toEqual({ _tag: 'sync_failed', region: 'access', cause: fault })
  })

  it('trap: a hold on a Site with days reads paused, not running', () => {
    const input: LifecycleSiteInput = { status: 'queryable_partial', hold: 'size_limit', progress: { completed: 9, total: 9 } }
    expect(regionsOf({ ...input, range: history }).work).toEqual({ _tag: 'paused', by: 'size_limit' })
    expect(searchConsole({ ...input, range: history })).toMatchObject({ _tag: 'ready', notices: expect.arrayContaining(['paused']) })
    expect(searchConsole({ status: 'queued', hold: 'size_unknown' })).toEqual({ _tag: 'paused', by: 'size_unknown' })
    expect(searchConsole({ status: 'queryable_live', hold: 'sitemap_limit', progress: { completed: 2, total: 2 } })).toEqual({ _tag: 'paused', by: 'sitemap_limit' })
  })

  it('reads a Site that is still being measured as waiting, not paused', () => {
    expect(searchConsole({ status: 'queued', hold: 'size_pending' })).toMatchObject({ _tag: 'pending', step: 'queued' })
  })

  it('trap: a Sync error on a Site with days reads failed, not running', () => {
    const input: LifecycleSiteInput = { status: 'queryable_partial', nextAction: 'retry_sync', range: history, progress: { completed: 9, total: 9 } }
    expect(regionsOf(input).work).toEqual({ _tag: 'failed', cause: 'ours' })
    expect(searchConsole(input)).toMatchObject({ _tag: 'ready', notices: ['refresh_failed'] })
  })

  it('trap: an old latestError on a healthy Site changes nothing', () => {
    const healthy: LifecycleSiteInput = { status: 'ready', range: history, progress: { completed: 9, failed: 1, total: 10 } }
    expect(searchConsole({ ...healthy, error: 'sync_failed' })).toEqual(searchConsole(healthy))
    expect(searchConsole({ ...healthy, error: 'sync_failed' })).toMatchObject({ _tag: 'ready', notices: [] })
  })

  it.each<[LifecycleErrorCode, string]>([
    ['permission_lost', 'permission_lost'],
    ['gsc_property_unverified', 'property_unverified'],
  ])('reads the access code %s, which the host works out on each read', (error, fault) => {
    expect(searchConsole({ status: 'failed', nextAction: 'retry_sync', error })).toEqual({ _tag: 'sync_failed', region: 'access', cause: fault })
    expect(searchConsole({ status: 'queryable_partial', nextAction: 'retry_sync', error, range: history })).toMatchObject({ _tag: 'ready', notices: ['broken'] })
  })

  it('trap: failed jobs with no covered day read failed, not running', () => {
    expect(searchConsole({ status: 'syncing', nextAction: 'wait_for_sync', progress: { completed: 1, failed: 1, total: 2 } })).toMatchObject({ _tag: 'sync_failed', region: 'work', cause: 'ours' })
    expect(searchConsole({ status: 'syncing', nextAction: 'wait_for_sync', progress: { completed: 1, failed: 1, total: 3 } })).toMatchObject({ _tag: 'pending', step: 'running' })
  })

  it('trap: the daily Sync refreshes a Site, and never sends it back to waiting', () => {
    expect(searchConsole({ status: 'ready', range: history, progress: { completed: 9, total: 11 } })).toMatchObject({ _tag: 'ready', notices: ['refreshing'] })
    expect(searchConsole({ status: 'queryable_partial', range: ['2026-06-01', '2026-12-23'], progress: { completed: 9, failed: 1, total: 11 } })).toMatchObject({ _tag: 'ready', notices: ['partial', 'refreshing'] })
  })

  it('trap: a Site whose Syncs stopped reads stale, although the host still says ready', () => {
    expect(searchConsole({ status: 'ready', range: ['2025-08-25', '2026-12-10'] })).toMatchObject({ _tag: 'ready', notices: ['stale'] })
    expect(searchConsole({ status: 'ready', range: ['2025-08-25', '2026-12-20'] })).toMatchObject({ _tag: 'ready', notices: [] })
  })

  it('reads a failed history month as partial', () => {
    expect(searchConsole({ status: 'queryable_partial', range: history, progress: { completed: 9, failed: 1, total: 10 } })).toMatchObject({ _tag: 'ready', notices: ['partial'] })
  })

  it('reads finished jobs with no covered day as an answer of nothing', () => {
    expect(searchConsole({ status: 'queryable_live', progress: { completed: 4, total: 4 } })).toMatchObject({ _tag: 'no_data', askedAt: null, notices: [] })
  })

  it('waits for a new Site, and stops when nothing moves for a day', () => {
    expect(searchConsole({ status: 'queryable_live' })).toMatchObject({ _tag: 'pending', step: 'queued' })
    expect(searchConsole({ status: 'preparing', range: history, progress: { completed: 3, failed: 1, total: 4 } })).toMatchObject({ _tag: 'pending', step: 'preparing' })
    expect(searchConsole({ status: 'queued', updatedAt: '2026-12-23T00:00:00.000Z' })).toMatchObject({ _tag: 'sync_failed', cause: 'overdue' })
  })

  it('reads an account that never connected as setup, not as a fault', () => {
    expect(searchConsole({ account: 'disconnected', status: 'queued' })).toEqual({ _tag: 'unconnected', gap: 'account_not_connected' })
    expect(searchConsole({ status: 'not_registered' })).toEqual({ _tag: 'unconnected', gap: 'not_linked' })
  })
})

describe('resolveSiteDataStates without dataStates: the other data sets', () => {
  const other = (key: 'indexing' | 'sitemaps' | 'generativeAi', input: LifecycleSiteInput) => viewOf(resolveSiteDataStates(lifecycle(input))[key]!, now)

  it('says nothing about data sets the older fields do not cover', () => {
    expect(Object.keys(resolveSiteDataStates(lifecycle({}))).sort()).toEqual(['generativeAi', 'indexing', 'searchConsole', 'sitemaps'])
  })

  it('does not hold generative AI back while Search Console waits or is on hold', () => {
    expect(other('generativeAi', { status: 'queued', hold: 'size_limit' })).toMatchObject({ _tag: 'ready', data: 'live', notices: [] })
    expect(other('generativeAi', { account: 'reauth_required', status: 'failed' })).toMatchObject({ _tag: 'sync_failed', cause: 'reauth_required' })
  })

  it('claims no age the older fields do not carry', () => {
    const { indexing, sitemaps } = resolveSiteDataStates(lifecycle({ indexing: { status: 'no_urls' } }))
    expect(indexing!.regions.data).toEqual({ _tag: 'empty', askedAt: null, freshUntil: null, complete: true })
    expect(sitemaps!.regions.data).toMatchObject({ _tag: 'held', freshUntil: null })
  })

  it('trap: ready Sitemaps with no URL are an answer of nothing', () => {
    expect(other('sitemaps', { sitemaps: { status: 'ready', discoveredCount: 0 } })._tag).toBe('no_data')
    expect(other('sitemaps', { sitemaps: { status: 'none_found', discoveredCount: 0 } })._tag).toBe('no_data')
    expect(other('sitemaps', { sitemaps: { status: 'ready', discoveredCount: 2 } })).toMatchObject({ _tag: 'ready', notices: [] })
  })

  it('keeps Sitemaps that were read before the latest check failed', () => {
    expect(other('sitemaps', { sitemaps: { status: 'failed', discoveredCount: 0 } })).toMatchObject({ _tag: 'sync_failed', cause: 'site' })
    expect(other('sitemaps', { sitemaps: { status: 'failed', discoveredCount: 2 } })).toMatchObject({ _tag: 'ready', notices: ['refresh_failed', 'partial'] })
    expect(other('sitemaps', { sitemaps: { status: 'unknown', discoveredCount: 0 } })).toMatchObject({ _tag: 'pending', step: 'queued' })
  })

  it.each<[string, Partial<SiteDataStatesInput['site']['indexing']>, Partial<Record<string, unknown>>]>([
    ['URL Inspection that is off', { status: 'not_requested', reason: 'inspection_off' }, { _tag: 'unconnected', gap: 'inspection_off' }],
    ['checks nobody started', { status: 'not_requested' }, { _tag: 'sync_failed', cause: 'not_started' }],
    ['a missing scope', { status: 'missing_scope' }, { _tag: 'sync_failed', region: 'access', cause: 'scope_missing' }],
    ['a permission level that is too low', { status: 'insufficient_permission' }, { _tag: 'sync_failed', region: 'access', cause: 'insufficient_permission' }],
    ['a wait for Sitemaps', { status: 'waiting_for_sitemaps' }, { _tag: 'pending', step: 'queued' }],
    ['the first checks', { status: 'checking', progress: counts({ total: 4 }) }, { _tag: 'pending', step: 'running' }],
    ['checks with some answers', { status: 'checking', progress: counts({ completed: 1, total: 4 }) }, { _tag: 'ready', notices: ['partial', 'refreshing'] }],
    ['a spent allowance', { status: 'budget_exhausted' }, { _tag: 'sync_failed', cause: 'quota' }],
    ['a spent allowance after some answers', { status: 'budget_exhausted', progress: counts({ completed: 1, total: 4 }) }, { _tag: 'ready', notices: ['refresh_failed', 'partial'] }],
    ['a Site with no URL to inspect', { status: 'no_urls' }, { _tag: 'no_data' }],
    ['finished checks', { status: 'ready' }, { _tag: 'ready', notices: [] }],
  ])('reads %s', (_, indexing, expected) => {
    expect(other('indexing', { indexing })).toMatchObject(expected)
  })
})

describe('resolveSiteDataStates with dataStates', () => {
  const sent: SiteDataStatesClient = {
    searchConsole: {
      access: { _tag: 'linked' },
      data: { _tag: 'held', covers: { from: '2025-08-25', to: '2026-12-23' }, lastRowAt: '2026-10-01', freshUntil: '2027-01-02T00:00:00.000Z', complete: true },
      work: { _tag: 'idle' },
    },
    indexNow: {
      access: { _tag: 'broken', fault: 'key_rejected' },
      data: { _tag: 'empty', askedAt: '2026-12-24T00:00:00.000Z', freshUntil: '2026-12-26T00:00:00.000Z', complete: true },
      work: { _tag: 'moving', step: 'queued', since: '2026-12-25T00:00:00.000Z', waitMs: DAY },
    },
  }

  it('prefers what the host sends over the older fields', () => {
    expect(searchConsole({ account: 'reauth_required', status: 'failed', dataStates: sent })).toEqual({
      _tag: 'ready',
      data: 'held',
      covers: { from: day('2025-08-25'), to: day('2026-12-23') },
      lastRowAt: day('2026-10-01'),
      notices: ['quiet'],
      access: linked,
      work: idle,
    })
  })

  it('reads the older fields for each entry the host does not send', () => {
    const states = resolveSiteDataStates(lifecycle({ status: 'ready', range: history, dataStates: sent }))
    expect(Object.keys(states).sort()).toEqual(['generativeAi', 'indexNow', 'indexing', 'searchConsole', 'sitemaps'])
    expect(states.sitemaps).toEqual(resolveSiteDataStates(lifecycle({})).sitemaps)
  })

  it('turns wire times into milliseconds', () => {
    expect(resolveSiteDataStates(lifecycle({ dataStates: sent })).indexNow).toEqual({
      readAt: now,
      regions: {
        access: { _tag: 'broken', fault: 'key_rejected' },
        data: { _tag: 'empty', askedAt: day('2026-12-24'), freshUntil: day('2026-12-26'), complete: true },
        work: { _tag: 'moving', step: 'queued', since: day('2026-12-25'), waitMs: DAY },
      },
    })
  })

  it('keeps a wire time that is not known as not known', () => {
    const { bing } = resolveSiteDataStates(lifecycle({
      dataStates: {
        bing: { access: { _tag: 'broken', fault: 'relink_required' }, data: { _tag: 'empty', askedAt: null, freshUntil: null, complete: true }, work: { _tag: 'idle' } },
      },
    }))
    expect(bing!.regions).toEqual({
      access: { _tag: 'broken', fault: 'relink_required' },
      data: { _tag: 'empty', askedAt: null, freshUntil: null, complete: true },
      work: idle,
    })
  })

  it('reads held data of unknown age from the wire as ready, with no notice', () => {
    const { indexNow } = resolveSiteDataStates(lifecycle({
      dataStates: { indexNow: { access: { _tag: 'linked' }, data: { _tag: 'held', covers: null, lastRowAt: null, freshUntil: null, complete: true }, work: { _tag: 'idle' } } },
    }))
    expect(viewOf(indexNow!, now + 400 * DAY)).toMatchObject({ _tag: 'ready', notices: [] })
  })

  it('does not guess from the older fields when a newer host sends a tag it does not know', () => {
    expect(searchConsole({ status: 'ready', range: history, dataStates: { searchConsole: { access: { _tag: 'unknown' }, data: { _tag: 'none' }, work: { _tag: 'idle' } } } })).toEqual({ _tag: 'unknown', why: 'newer_server' })
  })

  it('ignores a data set it does not know', () => {
    expect(resolveSiteDataStates(lifecycle({ dataStates: { discover: { anything: true } } }))).not.toHaveProperty('discover')
  })

  it('reads the field alone for a reader without a lifecycle Site, and guesses nothing for the rest', () => {
    const states = readSiteDataStates({ ...sent, discover: { anything: true } }, now)
    expect(Object.keys(states).sort()).toEqual(['indexNow', 'searchConsole'])
    const { searchConsole: withSite, indexNow } = resolveSiteDataStates(lifecycle({ dataStates: sent }))
    expect(states).toEqual({ searchConsole: withSite, indexNow })
    expect(readSiteDataStates({}, now)).toEqual({})
  })
})
