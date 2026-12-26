import type { AnswerDataStateClient, RecordReadRefusal } from '@gscdump/contracts'
import type { GscdumpV1Client } from '@gscdump/sdk/v1'
import type { BuilderState, Filter } from 'gscdump/query'

/** The public v1 rows operation accepts at most this many rows per request. */
const PAGE_SIZE = 25_000

interface WireFilter {
  _filters: unknown[]
  _nestedGroups?: WireFilter[]
  _groupType?: 'and' | 'or'
}

/** A fact about a hosted Site, and the step that changes it. The step names who can take it, because that is often another person. */
export interface SiteNote {
  message: string
  nextStep: string | null
  /** Days can still arrive without a person, so trying again later can help. */
  mayArrive?: true
}

/** The days that Sync covers for a hosted Site, both ends included. The record can lag them. */
export interface SyncedDays {
  oldest: string
  newest: string
}

/** The note as one line. */
export function siteNoteLine({ message, nextStep }: SiteNote): string {
  return nextStep ? `${message} ${nextStep}` : message
}

/** The builder carries a type-only `_constraints` key. The v1 contract rejects unknown keys, so keep the wire fields only. */
function toWireFilter(filter: Filter<any>): WireFilter {
  const source = filter as unknown as WireFilter
  return {
    _filters: source._filters,
    ...(source._nestedGroups ? { _nestedGroups: source._nestedGroups.map(group => toWireFilter(group as unknown as Filter<any>)) } : {}),
    ...(source._groupType ? { _groupType: source._groupType } : {}),
  }
}

/**
 * Read rows from the hosted record through the public v1 `analytics.rows.query`
 * operation. An explicit live request reads Google. Pages with `startRow` up to `state.rowLimit`.
 * When the record cannot serve the read, the host refuses it with a typed 409
 * that `describeCliError` renders, so a refusal never prints as an empty result.
 * `dataState` is what the host says about the numbers. Every page says the same.
 */
export async function queryHostedRows(client: GscdumpV1Client, siteId: string, state: BuilderState, source?: 'live'): Promise<{ rows: Record<string, unknown>[], dataState?: AnswerDataStateClient }> {
  const limit = state.rowLimit ?? PAGE_SIZE
  const rows: Record<string, unknown>[] = []
  let dataState: AnswerDataStateClient | undefined
  while (rows.length < limit) {
    const rowLimit = Math.min(PAGE_SIZE, limit - rows.length)
    const body = {
      ...state,
      ...(source ? { source } : {}),
      ...(state.filter ? { filter: toWireFilter(state.filter) } : {}),
      ...(state.prefilter ? { prefilter: toWireFilter(state.prefilter) } : {}),
      rowLimit,
      ...(rows.length > 0 ? { startRow: (state.startRow ?? 0) + rows.length } : {}),
    }
    const { data: { rows: page }, meta } = await client.queryAnalyticsRows({ params: { siteId }, body: body as never })
    rows.push(...page)
    dataState ??= meta.dataState
    if (page.length < rowLimit)
      break
  }
  return { rows, ...(dataState ? { dataState } : {}) }
}

/**
 * The sentences gscdump.com sends for a refused read when it names no cause.
 * It explains every other refusal itself. Its own words then stand alone, so an
 * older CLI never adds a second, different reason to those of a newer host.
 */
const NAMES_NO_CAUSE = [
  /^This Site has no synced data yet(?: for the requested window)?\.(?: Try again when Sync finishes\.| First synced days usually land within 10 minutes of adding a Site\.)?$/,
  /^The record for this Site is not readable yet\. Try again in a few minutes\.$/,
  /^The record for this Site does not hold [\d-]+(?: to [\d-]+)?\.$/,
  /^Your record does not hold Search Console data for these dates yet\. Try again after the next sync\.$/,
]

function namesCause(hostMessage: string): boolean {
  return !NAMES_NO_CAUSE.some(sentence => sentence.test(hostMessage))
}

/** What the CLI knows about a refused read besides the refusal. */
export interface RefusalContext {
  /** The sentence gscdump.com sent with the refusal. */
  hostMessage: string
  /** What gscdump.com said about the Site with the account. */
  note: SiteNote | null
}

const PICK_DATES = 'dates in that range with --start and --end.'

/**
 * The CLI line for a hosted read the Site's record cannot serve, and the next
 * step. Pure.
 */
export function describeRecordReadRefusal(refusal: RecordReadRefusal, { hostMessage, note }: RefusalContext): { message: string, hint: string } {
  const running = refusal.syncStatus === 'syncing' || refusal.syncStatus === 'pending'
  const explained = namesCause(hostMessage)
  if (refusal.reason === 'record_not_ready') {
    if (explained)
      return { message: hostMessage, hint: '' }
    const hint = note
      ? siteNoteLine(note)
      : refusal.syncStatus === 'synced' && refusal.lastSyncAt !== undefined
        ? `Sync finished at ${utcMinute(refusal.lastSyncAt)}. gscdump prepares the record for reads after Sync. Try again in a few minutes.`
        : running
          ? 'Sync is still running. Run `gscdump sites` to see its progress, then try again when it finishes.'
          : 'Try again in a few minutes. Run `gscdump sites` to see the Sync state.'
    return { message: 'The Site\'s record is not readable yet.', hint }
  }
  const { oldestDateSynced: oldest, newestDateSynced: newest } = refusal
  const synced = oldest !== undefined && newest !== undefined ? { oldest, newest } : null
  // What Sync reports can be ahead of the record, so the hint never says the record holds these days.
  const lagging = synced !== null && refusal.missingStart >= synced.oldest && refusal.missingEnd <= synced.newest
  if (explained)
    return { message: hostMessage, hint: synced && !lagging ? `${coversLine(synced)} Pick ${PICK_DATES}` : '' }
  const days = refusal.missingStart === refusal.missingEnd ? refusal.missingStart : `${refusal.missingStart} to ${refusal.missingEnd}`
  return {
    message: `The Site's record does not hold ${days}.`,
    hint: lagging
      ? 'Sync covers these days, but the record does not hold them yet. Pick an earlier end date with --end, or try again later.'
      : missingDaysHint(synced, note) ?? (running
        ? `${synced ? `${coversLine(synced)} ` : ''}Sync is still running. Try again when it finishes.`
        : synced ? `${coversLine(synced)} Pick ${PICK_DATES}` : 'Run `gscdump sites` to see the Sync state.'),
  }
}

/**
 * The CLI line for any other hosted error: the sentence of gscdump.com. One of
 * them names no cause: the reads behind `gscdump analyze` refuse dates and say to
 * wait for the next Sync, also when none will come and for days before the
 * record starts. Lost access explains that one, and no other conflict.
 */
export function describeHostedError({ hostMessage, note }: RefusalContext, synced: SyncedDays | null): { message: string, hint: string } {
  if (namesCause(hostMessage))
    return { message: hostMessage, hint: '' }
  const hint = missingDaysHint(synced, note)
    ?? (synced && `${coversLine(synced)} Pick ${PICK_DATES} If your dates are already in that range, try again later.`)
  return hint ? { message: 'The hosted record does not hold all of these dates.', hint } : { message: hostMessage, hint: '' }
}

/** `note` comes before a Sync status: the status can still read `syncing` after Google access ended. */
function missingDaysHint(synced: SyncedDays | null, note: SiteNote | null): string | null {
  if (!note)
    return null
  if (!synced)
    return siteNoteLine(note)
  return `${coversLine(synced)} ${siteNoteLine(note)} ${note.nextStep ? 'Until then, pick' : note.mayArrive ? 'Try again later, or pick' : 'Pick'} ${PICK_DATES}`
}

export function coversLine({ oldest, newest }: SyncedDays): string {
  return `Sync covers ${oldest} to ${newest}.`
}

function utcMinute(unixSeconds: number): string {
  return `${new Date(unixSeconds * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`
}
