// Site data state: one rule that turns what gscdump knows about a data set into
// what a person sees. Pure and framework-free: pass the time, get a view.
// The wire shape and its vocabulary live in `@gscdump/contracts`.

import type { PartnerLifecycleAccount, PartnerLifecycleSite, SiteDataSet, SiteDataStateClient, SiteDataStatesClient, SiteHoldReason } from '@gscdump/contracts'

/** A region that a newer gscdump sent and this version does not know. */
export interface SiteDataUnknown {
  _tag: 'unknown'
}

/**
 * Can anyone ask the provider about this Site?
 *
 * `via` names the data set whose access is missing, when that is another one.
 * gscdump never sends it. A consumer that knows its own dependencies adds it.
 */
export type SiteDataAccess<TVia extends string = string>
  = | { _tag: 'not_applicable', reason: string }
    | { _tag: 'unlinked', gap: string, via?: TVia }
    | { _tag: 'linked' }
    /** A person must repair this access. A provider error is `work: failed`. */
    | { _tag: 'broken', fault: string, via?: TVia }
    | SiteDataUnknown

/** Days as the UTC start of the first and last day. Both ends are included. */
export interface SiteDataPeriod {
  from: number
  to: number
}

/** What do we hold? */
export type SiteDataContent
  = | { _tag: 'none' }
    /** Each read asks the provider, so there is nothing to wait for. */
    | { _tag: 'live' }
    /**
     * The provider answered, and it has nothing. `complete` means the whole
     * history was asked. A null time is not known, so nothing is claimed from it.
     */
    | { _tag: 'empty', askedAt: number | null, freshUntil: number | null, complete: boolean }
    /** We hold rows. A null `covers`, `lastRowAt`, or `freshUntil` is not known, so nothing is claimed from it. */
    | { _tag: 'held', covers: SiteDataPeriod | null, lastRowAt: number | null, freshUntil: number | null, complete: boolean }
    | SiteDataUnknown

/** Who has to act before work succeeds. */
export type SiteDataFailure = 'provider' | 'quota' | 'ours' | 'site'

/** Is anything on its way? */
export type SiteDataWork
  = | { _tag: 'idle' }
    /** `since` is a stored time of progress, never the time of the read. */
    | { _tag: 'moving', step: 'queued' | 'running' | 'preparing', since: number, waitMs: number }
    | { _tag: 'paused', by: string }
    | { _tag: 'failed', cause: SiteDataFailure }
    | SiteDataUnknown

export interface SiteDataRegions<TVia extends string = string> {
  access: SiteDataAccess<TVia>
  data: SiteDataContent
  work: SiteDataWork
}

/** The regions, and when they were read. Take `readAt` before the read starts, or from the cache entry. */
export interface SiteDataFacts<TVia extends string = string> {
  regions: SiteDataRegions<TVia>
  readAt: number
}

/** What to say beside an answer. */
export type SiteDataNotice = 'broken' | 'disconnected' | 'paused' | 'ended' | 'refresh_failed' | 'stale' | 'partial' | 'quiet' | 'refreshing'

/**
 * What a person sees for one data set.
 *
 * `viewOf` returns `unknown` only for `newer_server`. A caller uses `read_failed`
 * when its own read failed, and `not_read` when nobody looked.
 */
export type SiteDataView<TVia extends string = string>
  = | { _tag: 'unknown', why: 'read_failed' | 'not_read' | 'newer_server' }
    | { _tag: 'not_applicable', reason: string }
    | { _tag: 'unconnected', gap: string, via?: TVia }
    | { _tag: 'sync_failed', region: 'access', cause: string, via?: TVia }
    | { _tag: 'sync_failed', region: 'work', cause: SiteDataFailure | 'overdue' | 'not_started', since: number | null }
    | { _tag: 'paused', by: string }
    | { _tag: 'pending', step: 'queued' | 'running' | 'preparing', since: number }
    /** A null `askedAt` means nobody stored when the provider answered. */
    | { _tag: 'no_data', askedAt: number | null, notices: readonly SiteDataNotice[], work: SiteDataWork }
    | {
      _tag: 'ready'
      data: 'held' | 'live'
      covers: SiteDataPeriod | null
      lastRowAt: number | null
      /** Most important first. A report shows the first one. */
      notices: readonly SiteDataNotice[]
      /** The regions beside the data. A notice has its cause here. */
      access: SiteDataAccess<TVia>
      work: SiteDataWork
    }

const DAY_MS = 86_400_000
const QUIET_AFTER_MS = 28 * DAY_MS

/** Most important first. Keyed by notice, so a new one needs a place here to compile. */
const NOTICE_ORDER = Object.keys({
  broken: true,
  disconnected: true,
  paused: true,
  ended: true,
  refresh_failed: true,
  stale: true,
  partial: true,
  quiet: true,
  refreshing: true,
} satisfies Record<SiteDataNotice, true>) as SiteDataNotice[]

const KNOWN_TAGS: { [Region in keyof SiteDataRegions]: readonly string[] } = {
  access: ['not_applicable', 'unlinked', 'linked', 'broken'],
  data: ['none', 'live', 'empty', 'held'],
  work: ['idle', 'moving', 'paused', 'failed'],
}

function knowsEveryRegion(regions: SiteDataRegions): boolean {
  return KNOWN_TAGS.access.includes(regions.access._tag)
    && KNOWN_TAGS.data.includes(regions.data._tag)
    && KNOWN_TAGS.work.includes(regions.work._tag)
}

/**
 * The one view of a data set.
 *
 * - Data we hold is always `ready`. Trouble beside it is a notice.
 * - Nothing held and nothing moving is `sync_failed`, never "on its way".
 * - `no_data` needs a complete answer of nothing.
 * - Data of unknown age is never stale.
 * - Work is overdue only when a read after its deadline still found it moving.
 *   A read from before the deadline proves nothing, so an outage never turns a
 *   wait into a failure.
 * - A region this version does not know is `unknown`, never `linked` or empty.
 */
export function viewOf<TVia extends string = string>(facts: SiteDataFacts<TVia>, now: number): SiteDataView<TVia> {
  const { access, data, work } = facts.regions
  const overdue = work._tag === 'moving' && facts.readAt > work.since + work.waitMs
  const moving = work._tag === 'moving' && !overdue

  const found = new Set<SiteDataNotice>()
  if (work._tag === 'paused')
    found.add('paused')
  if (work._tag === 'failed' || overdue)
    found.add('refresh_failed')
  if ((data._tag === 'held' || data._tag === 'empty') && data.freshUntil !== null && now > data.freshUntil)
    found.add('stale')
  const notices = (): SiteDataNotice[] => NOTICE_ORDER.filter(notice => found.has(notice))

  if (data._tag === 'held') {
    if (access._tag === 'broken')
      found.add('broken')
    if (access._tag === 'unlinked')
      found.add('disconnected')
    if (access._tag === 'not_applicable')
      found.add('ended')
    if (!data.complete)
      found.add('partial')
    if (data.covers && data.lastRowAt !== null && data.covers.to - data.lastRowAt >= QUIET_AFTER_MS)
      found.add('quiet')
    if (moving)
      found.add('refreshing')
    return { _tag: 'ready', data: 'held', covers: data.covers, lastRowAt: data.lastRowAt, notices: notices(), access, work }
  }

  if (!knowsEveryRegion(facts.regions))
    return { _tag: 'unknown', why: 'newer_server' }
  if (access._tag === 'not_applicable')
    return { _tag: 'not_applicable', reason: access.reason }
  if (access._tag === 'unlinked')
    return { _tag: 'unconnected', gap: access.gap, ...(access.via && { via: access.via }) }
  if (access._tag === 'broken')
    return { _tag: 'sync_failed', region: 'access', cause: access.fault, ...(access.via && { via: access.via }) }
  if (data._tag === 'live')
    return { _tag: 'ready', data: 'live', covers: null, lastRowAt: null, notices: notices(), access, work }

  if (data._tag === 'empty' && data.complete) {
    if (moving)
      found.add('refreshing')
    return { _tag: 'no_data', askedAt: data.askedAt, notices: notices(), work }
  }
  if (work._tag === 'paused')
    return { _tag: 'paused', by: work.by }
  if (work._tag === 'moving') {
    return overdue
      ? { _tag: 'sync_failed', region: 'work', cause: 'overdue', since: work.since }
      : { _tag: 'pending', step: work.step, since: work.since }
  }
  return { _tag: 'sync_failed', region: 'work', cause: work._tag === 'failed' ? work.cause : 'not_started', since: null }
}

/**
 * What the row count of one reply means.
 *
 * - `rows`: there are rows.
 * - `none_match`: the period is covered, and the filter matched nothing.
 * - `none_in_period`: the period is covered, and it has no rows.
 * - `not_covered`: the period starts outside the days we hold, so zero rows proves nothing.
 * - `no_answer`: nothing can be read yet. Read the view.
 */
export type SiteDataAnswer = 'rows' | 'none_match' | 'none_in_period' | 'not_covered' | 'no_answer'

/**
 * What zero rows means. `ready` alone cannot say: a read may ask for 168 days
 * while the record holds 7.
 *
 * The provider's normal delay puts the end of a period past the newest day, so
 * a missing end counts only when the data is also stale.
 */
export function answerOf(view: SiteDataView, rows: number, period: SiteDataPeriod | null, filtered: boolean): SiteDataAnswer {
  if (rows > 0)
    return 'rows'
  if (view._tag === 'no_data')
    return 'none_in_period'
  if (view._tag !== 'ready')
    return 'no_answer'
  if (period && view.data === 'held') {
    const covered = view.covers
      ? period.from >= view.covers.from
      && period.from <= view.covers.to
      && (period.to <= view.covers.to || !view.notices.includes('stale'))
      : !view.notices.includes('partial')
    if (!covered)
      return 'not_covered'
  }
  return filtered ? 'none_match' : 'none_in_period'
}

/** A lifecycle Site as `resolveSiteDataStates` reads it. A Site from the v1 lifecycle fits as it is. */
export interface SiteDataStatesInput {
  account: Pick<PartnerLifecycleAccount, 'status'>
  site: Pick<PartnerLifecycleSite, 'analytics' | 'sitemaps' | 'indexing' | 'updatedAt'> & {
    hold?: SiteHoldReason | null
    latestError?: { code: string } | null
    dataStates?: SiteDataStatesClient
  }
  /** When the lifecycle was read. Take it before the request, or from the cache entry. */
  readAt: number
}

/** The facts for each data set. An absent key means gscdump says nothing about it. */
export type SiteDataStatesFacts = Partial<Record<SiteDataSet, SiteDataFacts>>

/**
 * The state of every data set on one lifecycle Site.
 *
 * Each entry gscdump sends as `dataStates` is used as it is. For an entry it
 * does not send, the older lifecycle fields give the best honest answer. They
 * say nothing about Bing, IndexNow, or social profiles, so those stay absent.
 * They cannot tell a Site with rows from one without, so a covered range reads
 * as `held` with `lastRowAt: null`, and never as quiet.
 *
 * A Google access fault appears on every data set that reads Google. Show it
 * once, on `searchConsole`.
 */
export function resolveSiteDataStates(input: SiteDataStatesInput): SiteDataStatesFacts {
  const { readAt } = input
  const states: SiteDataStatesFacts = {}
  for (const [dataSet, regions] of Object.entries(deriveRegions(input)))
    states[dataSet as SiteDataSet] = { regions, readAt }
  return { ...states, ...readSiteDataStates(input.site.dataStates ?? {}, readAt) }
}

/**
 * The facts in a `dataStates` field alone, for a reader that has no lifecycle
 * Site, such as the CLI. A data set that gscdump did not send stays absent, and
 * a tag that this version does not know becomes `unknown`.
 */
export function readSiteDataStates(dataStates: SiteDataStatesClient, readAt: number): SiteDataStatesFacts {
  const states: SiteDataStatesFacts = {}
  for (const [dataSet, sent] of Object.entries(dataStates)) {
    if (isSiteDataSet(dataSet) && sent)
      states[dataSet] = { regions: regionsFromWire(sent as SiteDataStateClient), readAt }
  }
  return states
}

const DATA_SETS: Record<SiteDataSet, true> = {
  searchConsole: true,
  indexing: true,
  sitemaps: true,
  bing: true,
  indexNow: true,
  generativeAi: true,
  socialProfiles: true,
}

function isSiteDataSet(key: string): key is SiteDataSet {
  return Object.hasOwn(DATA_SETS, key)
}

/** Wire dates to epoch milliseconds. A calendar day becomes its UTC start. */
function regionsFromWire({ access, data, work }: SiteDataStateClient): SiteDataRegions {
  return { access: accessFromWire(access), data: contentFromWire(data), work: workFromWire(work) }
}

function timeFromWire(time: string | null): number | null {
  return time === null ? null : Date.parse(time)
}

function accessFromWire(access: SiteDataStateClient['access']): SiteDataAccess {
  switch (access._tag) {
    case 'not_applicable':
      return { _tag: 'not_applicable', reason: access.reason }
    case 'unlinked':
      return { _tag: 'unlinked', gap: access.gap }
    case 'linked':
      return { _tag: 'linked' }
    case 'broken':
      return { _tag: 'broken', fault: access.fault }
    default:
      return { _tag: 'unknown' }
  }
}

function contentFromWire(data: SiteDataStateClient['data']): SiteDataContent {
  switch (data._tag) {
    case 'none':
      return { _tag: 'none' }
    case 'live':
      return { _tag: 'live' }
    case 'empty':
      return { _tag: 'empty', askedAt: timeFromWire(data.askedAt), freshUntil: timeFromWire(data.freshUntil), complete: data.complete }
    case 'held':
      return {
        _tag: 'held',
        covers: data.covers && { from: Date.parse(data.covers.from), to: Date.parse(data.covers.to) },
        lastRowAt: timeFromWire(data.lastRowAt),
        freshUntil: timeFromWire(data.freshUntil),
        complete: data.complete,
      }
    default:
      return { _tag: 'unknown' }
  }
}

function workFromWire(work: SiteDataStateClient['work']): SiteDataWork {
  switch (work._tag) {
    case 'idle':
      return { _tag: 'idle' }
    case 'moving':
      return { _tag: 'moving', step: work.step, since: Date.parse(work.since), waitMs: work.waitMs }
    case 'paused':
      return { _tag: 'paused', by: work.by }
    case 'failed':
      return { _tag: 'failed', cause: work.cause }
    default:
      return { _tag: 'unknown' }
  }
}

// ---------------------------------------------------------------------------
// The older lifecycle fields. They were built to show progress, not state, so
// each rule below names the reading it must avoid.
// ---------------------------------------------------------------------------

/** The days a finished Backfill covers. Google keeps 16 months. */
const FULL_BACKFILL_DAYS = 486
/** The first Sync covers one week, and gscdump reports `ready` before the history follows. */
const PREVIEW_DAYS = 7
/** Counted from the newest covered day. Google is 2 to 3 days late, so this is a week without a Sync. */
const SEARCH_CONSOLE_FRESH_MS = 10 * DAY_MS

const LINKED: SiteDataAccess = { _tag: 'linked' }
const IDLE: SiteDataWork = { _tag: 'idle' }
const NONE: SiteDataContent = { _tag: 'none' }
// The older fields carry no capture time for these, and `updatedAt` moves for any change to the Site.
const HELD_WITHOUT_DAYS = { _tag: 'held', covers: null, lastRowAt: null, freshUntil: null } as const
const ANSWERED_NOTHING: SiteDataContent = { _tag: 'empty', askedAt: null, freshUntil: null, complete: true }

function deriveRegions({ account, site }: SiteDataStatesInput): Partial<Record<SiteDataSet, SiteDataRegions>> {
  const access = googleAccess(account.status, site)
  const updatedAt = Date.parse(site.updatedAt)
  return {
    searchConsole: searchConsoleRegions(account.status, site, access, updatedAt),
    indexing: indexingRegions(site.indexing, access, updatedAt),
    sitemaps: sitemapRegions(site.sitemaps, access, updatedAt),
    // Every read asks Google. It waits for no Backfill, and a hold does not stop it.
    generativeAi: { access, data: { _tag: 'live' }, work: IDLE },
  }
}

/**
 * The account first. A lost grant marks every Site `failed`, so the Site fields
 * alone name the wrong cause and the wrong repair.
 *
 * `latestError` keeps the message of an old failure on a healthy Site. Only its
 * two access codes are read, because the host works those out on each read.
 */
function googleAccess(account: PartnerLifecycleAccount['status'], site: SiteDataStatesInput['site']): SiteDataAccess {
  switch (account) {
    case 'disconnected':
      return { _tag: 'unlinked', gap: 'account_not_connected' }
    case 'reauth_required':
    case 'refresh_missing':
      return { _tag: 'broken', fault: 'reauth_required' }
    case 'scope_missing':
      return { _tag: 'broken', fault: 'scope_missing' }
    default:
  }
  if (site.analytics.status === 'not_registered')
    return { _tag: 'unlinked', gap: 'not_linked' }
  if (site.latestError?.code === 'permission_lost')
    return { _tag: 'broken', fault: 'permission_lost' }
  if (site.latestError?.code === 'gsc_property_unverified')
    return { _tag: 'broken', fault: 'property_unverified' }
  return LINKED
}

function searchConsoleRegions(
  account: PartnerLifecycleAccount['status'],
  { analytics, hold }: SiteDataStatesInput['site'],
  access: SiteDataAccess,
  updatedAt: number,
): SiteDataRegions {
  const { status, progress, syncedRange, nextAction } = analytics
  // A job is completed or failed, never both. `completed < total` alone counts a failed job as open.
  const open = progress.completed + progress.failed < progress.total

  // `failed` hides the record of an account that lost its grant. The range still proves it is held.
  const statusHidesRecord = account === 'reauth_required' || account === 'scope_missing'
  const readable = status === 'ready' || status === 'queryable_partial' || statusHidesRecord
  const covers = readable && syncedRange.oldest && syncedRange.newest
    ? { from: Date.parse(syncedRange.oldest), to: Date.parse(syncedRange.newest) }
    : null

  const data = ((): SiteDataContent => {
    if (covers) {
      const days = Math.round((covers.to - covers.from) / DAY_MS) + 1
      const fullRange = days >= FULL_BACKFILL_DAYS
      return {
        _tag: 'held',
        covers,
        // The range is the days a Sync covered, with or without rows. `ready` never means rows exist,
        // and these fields cannot tell. The record is read as held so that its report still shows.
        lastRowAt: null,
        freshUntil: covers.to + SEARCH_CONSOLE_FRESH_MS,
        // Open jobs on a short range are the history that follows the preview. On a full range they
        // are the daily Sync.
        complete: status === 'ready'
          ? fullRange || (!open && days > PREVIEW_DAYS)
          : fullRange && progress.failed === 0,
      }
    }
    // Every job finished, none failed, and the host has no days to cover.
    if (status === 'queryable_live' && !hold && progress.total > 0 && !open && progress.failed === 0)
      return ANSWERED_NOTHING
    return NONE
  })()

  const work = ((): SiteDataWork => {
    // The fault says why nothing arrives. A failed Sync is only its effect.
    if (access._tag !== 'linked')
      return IDLE
    // A hold can land on a Site that has days. Its status then reads as if a Sync still ran.
    if (hold && hold !== 'size_pending')
      return { _tag: 'paused', by: hold }
    const running: SiteDataWork = {
      _tag: 'moving',
      step: status === 'preparing' && !open ? 'preparing' : open || status === 'syncing' ? 'running' : 'queued',
      since: updatedAt,
      // The Site changes once a day after its Backfill, so a daily Sync starts about a day after `updatedAt`.
      waitMs: data._tag === 'none' ? DAY_MS : 2 * DAY_MS,
    }
    if (open)
      return running
    // `retry_sync` is the Sync error itself. `queryable_partial` alone does not show it.
    if (status === 'failed' || nextAction === 'retry_sync')
      return { _tag: 'failed', cause: 'ours' }
    if (data._tag !== 'none')
      return IDLE
    // Every first Sync job ended, one failed, and no day is covered. The host still says `syncing`.
    return progress.failed > 0 && !syncedRange.newest ? { _tag: 'failed', cause: 'ours' } : running
  })()

  return { access, data, work }
}

function indexingRegions({ status, reason, progress }: PartnerLifecycleSite['indexing'], google: SiteDataAccess, updatedAt: number): SiteDataRegions {
  const inspected = progress.completed > 0
  const data: SiteDataContent = status === 'no_urls'
    ? ANSWERED_NOTHING
    : inspected || status === 'ready'
      ? { ...HELD_WITHOUT_DAYS, complete: status === 'ready' }
      : NONE
  if (google._tag !== 'linked')
    return { access: google, data, work: IDLE }

  const moving = (step: 'queued' | 'running' | 'preparing'): SiteDataWork => ({ _tag: 'moving', step, since: updatedAt, waitMs: 7 * DAY_MS })
  switch (status) {
    case 'missing_scope':
      return { access: { _tag: 'broken', fault: 'scope_missing' }, data, work: IDLE }
    case 'insufficient_permission':
      return { access: { _tag: 'broken', fault: 'insufficient_permission' }, data, work: IDLE }
    case 'not_requested':
      return { access: reason === 'inspection_off' ? { _tag: 'unlinked', gap: 'inspection_off' } : LINKED, data, work: IDLE }
    case 'waiting_for_sitemaps':
      return { access: LINKED, data, work: moving('queued') }
    case 'discovering':
      return { access: LINKED, data, work: moving('preparing') }
    case 'checking':
      return { access: LINKED, data, work: moving('running') }
    case 'budget_exhausted':
      return { access: LINKED, data, work: { _tag: 'failed', cause: 'quota' } }
    case 'failed':
      return { access: LINKED, data, work: { _tag: 'failed', cause: 'ours' } }
    case 'ready':
    case 'no_urls':
      return { access: LINKED, data, work: IDLE }
  }
}

function sitemapRegions({ status, discoveredCount }: PartnerLifecycleSite['sitemaps'], access: SiteDataAccess, updatedAt: number): SiteDataRegions {
  // `ready` with no URL is an answer of nothing, not a Sitemap to show.
  const data: SiteDataContent = discoveredCount > 0
    ? { ...HELD_WITHOUT_DAYS, complete: status === 'ready' || status === 'auto_submitted' }
    : status === 'ready' || status === 'none_found'
      ? ANSWERED_NOTHING
      : NONE
  if (access._tag !== 'linked')
    return { access, data, work: IDLE }

  const moving = (step: 'queued' | 'running'): SiteDataWork => ({ _tag: 'moving', step, since: updatedAt, waitMs: 3 * DAY_MS })
  switch (status) {
    // gscdump reports `failed` when no Sitemap gave a URL and at least one could not be read.
    case 'failed':
      return { access, data, work: { _tag: 'failed', cause: 'site' } }
    case 'discovering':
    case 'syncing':
      return { access, data, work: moving('running') }
    case 'unknown':
      return { access, data, work: moving('queued') }
    case 'auto_submitted':
      return { access, data, work: data._tag === 'none' ? moving('queued') : IDLE }
    case 'ready':
    case 'none_found':
      return { access, data, work: IDLE }
  }
}
