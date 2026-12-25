import type { SiteDataAnswer, SiteDataView } from '@gscdump/sdk/lifecycle'
import type { HostedSite, SiteManager } from './auth-state'
import type { SiteNote } from './hosted-query'
import { answerOf, readSiteDataStates, viewOf } from '@gscdump/sdk/lifecycle'
import { reconnectGooglePlace } from './auth-state'
import { siteNoteLine } from './hosted-query'

// Why a hosted Site has the Search Console data it has. gscdump.com sends the
// facts with the account. An older one sends none, and the commands then print
// what they printed before.

/** Null when gscdump.com did not say. A state from a newer gscdump.com is null too. */
export function searchConsoleView(site: HostedSite, now = Date.now()): SiteDataView | null {
  const facts = site.dataStates && readSiteDataStates(site.dataStates, now).searchConsole
  const view = facts ? viewOf(facts, now) : null
  return view?._tag === 'unknown' ? null : view
}

const day = (time: number): string => new Date(time).toISOString().slice(0, 10)

/** The missing or ended access in a view, also when saved data still shows beside it. */
function accessCode(view: SiteDataView): string | null {
  switch (view._tag) {
    case 'unconnected':
      return view.gap
    case 'sync_failed':
      return view.region === 'access' ? view.cause : null
    case 'ready':
      return view.access._tag === 'broken' ? view.access.fault : view.access._tag === 'unlinked' ? view.access.gap : null
    default:
      return null
  }
}

function accessNote(code: string, manager: SiteManager): SiteNote | null {
  const google = reconnectGooglePlace(manager)
  switch (code) {
    case 'account_not_connected':
      return { message: 'No Google account is connected for this Site.', nextStep: `The Site owner must connect Google ${google}.` }
    case 'reauth_required':
      return { message: 'Google access expired for this Site.', nextStep: `The Site owner must reconnect Google ${google}.` }
    case 'scope_missing':
      return { message: 'The Google connection of this Site does not include Search Console.', nextStep: `The Site owner must reconnect Google ${google} and keep the Search Console box ticked.` }
    case 'permission_lost':
      return { message: 'The connected Google account lost access to this Search Console property.', nextStep: 'The Site owner must restore access in Search Console.' }
    case 'property_unverified':
      return { message: 'The connected Google account is not verified for this Search Console property.', nextStep: 'The Site owner must verify the property again in Search Console.' }
    default:
      return null
  }
}

function dataMessage(view: SiteDataView): string | null {
  switch (view._tag) {
    case 'no_data':
      return 'Backfill is complete, and Search Console reports no rows for this Site.'
    case 'paused':
      return 'Syncing is paused before the first synced day.'
    case 'sync_failed':
      return view.region === 'work' && view.cause === 'overdue' && view.since !== null
        ? `The first Sync has made no progress since ${day(view.since)}. No synced day is readable.`
        : 'The first Sync stopped. No synced day is readable.'
    case 'ready':
      switch (view.notices[0]) {
        case 'paused':
          return 'Syncing is paused. The synced days stay readable.'
        case 'refresh_failed':
          return 'The latest Sync failed. The synced days stay readable.'
        case 'stale':
          return view.covers && `No new day has synced since ${day(view.covers.to)}.`
        case 'partial':
          return view.notices.includes('refreshing') ? 'Backfill is still adding earlier days.' : 'Some earlier days have not synced.'
        case 'quiet':
          return view.lastRowAt === null ? null : `Search Console reports no rows after ${day(view.lastRowAt)}.`
        default:
          return null
      }
    // The sync status and its progress already say that the first days are on their way.
    default:
      return null
  }
}

/** What to tell the reader about the Site. Null when its data is current and complete, and while the first days are on their way. */
export function siteNote(view: SiteDataView, manager: SiteManager): SiteNote | null {
  const code = accessCode(view)
  if (code !== null) {
    const note = accessNote(code, manager)
    return note && view._tag === 'ready' ? { ...note, message: `${note.message} No new data arrives, and the saved data stays readable.` } : note
  }
  const message = dataMessage(view)
  if (!message)
    return null
  // Waiting does not end a pause. Anything else beside held days can change by itself.
  return view._tag === 'ready' && view.notices[0] !== 'paused' ? { message, nextStep: null, mayArrive: true } : { message, nextStep: null }
}

/** Why a hosted read is refused. A Site without traffic explains an empty answer, and never a missing day. */
export function refusalNote(view: SiteDataView, manager: SiteManager): SiteNote | null {
  return view._tag === 'no_data' || (view._tag === 'ready' && view.notices[0] === 'quiet') ? null : siteNote(view, manager)
}

/** Why the record of a Site can lack days. gscdump.com words its own holds, and those words win. */
export function hostedSiteNote(site: HostedSite, manager: SiteManager): SiteNote | null {
  if (site.hold && site.holdMessage)
    return { message: site.holdMessage, nextStep: null }
  const view = searchConsoleView(site)
  return view && refusalNote(view, manager)
}

/** The state for JSON output. Every optional key is absent when it says nothing. */
export function siteStateJson(view: SiteDataView, manager: SiteManager): Record<string, unknown> {
  const note = siteNote(view, manager)
  const notices = view._tag === 'ready' || view._tag === 'no_data' ? view.notices : []
  const reason = accessCode(view) ?? (view._tag === 'sync_failed' ? view.cause : view._tag === 'paused' ? view.by : view._tag === 'pending' ? view.step : null)
  return {
    view: view._tag,
    ...(reason ? { reason } : {}),
    ...(notices.length > 0 ? { notices } : {}),
    ...(view._tag === 'ready' && view.lastRowAt !== null ? { lastRowDate: day(view.lastRowAt) } : {}),
    ...(note ? { message: note.message, ...(note.nextStep ? { nextStep: note.nextStep } : {}) } : {}),
  }
}

const NOT_ZERO = 'Do not report zero clicks.'
const NO_SYNCED_DAY = 'No synced day of this Site holds a row yet.'
const DAYS_MISSING = 'The hosted record does not hold all of these days.'

/** An empty answer of JSON output, as `meta.noRows`. `why` is the machine-readable part. */
export interface NoRows {
  why: SiteDataAnswer
  message: string
}

const LEFT_OUT = {
  filters: 'These days are synced, and no row matches the filters.',
  analysis: 'These days are synced, and this analysis found nothing in them.',
}

/**
 * Why a hosted read has no rows. An empty result looks the same for each of these.
 * `leftOut` is what can drop a row that the days hold. Null when nothing can.
 */
export function noRowsNote(view: SiteDataView, period: { start: string, end: string }, leftOut: keyof typeof LEFT_OUT | null, manager: SiteManager): NoRows {
  const why = answerOf(view, 0, { from: Date.parse(period.start), to: Date.parse(period.end) }, leftOut !== null)
  const note = siteNote(view, manager)
  const reason = note && siteNoteLine(note)
  switch (why) {
    case 'none_match':
      return { why, message: LEFT_OUT[leftOut!] }
    case 'not_covered':
      return { why, message: [DAYS_MISSING, reason, NOT_ZERO].filter(Boolean).join(' ') }
    case 'none_in_period':
      return { why, message: view._tag === 'no_data' ? reason! : 'These days are synced, and this query has no rows for them.' }
    default:
      return { why, message: `${reason ?? NO_SYNCED_DAY} ${NOT_ZERO}` }
  }
}

/** Why a Site has no readable day, or fewer than expected. Null when its record is current and complete. */
export function recordLine(view: SiteDataView, manager: SiteManager): string | null {
  const note = siteNote(view, manager)
  return note ? siteNoteLine(note) : view._tag === 'ready' ? null : NO_SYNCED_DAY
}

/** A result without one value above zero. `COUNT(*)` over an empty record answers it, and so does a Site without traffic. */
function isBlank(rows: readonly Record<string, unknown>[]): boolean {
  return rows.every(row => Object.values(row).every(value => value === null || (value !== '' && Number(value) === 0)))
}

/** gscdump.com already gives a reason, or the fact in `line`. A second reason beside it can only confuse. */
export function explainsItself(texts: readonly string[], line: string | null): boolean {
  return texts.some(text => text.includes(NOT_ZERO) || (line !== null && text.includes(line)))
}

/** The parts of a hosted SQL answer that decide whether it explains itself. */
export interface SqlAnswer {
  rows: readonly Record<string, unknown>[]
  /** The tables the statement reads. */
  tables: readonly string[]
  /** The days asked for with --start and --end. Null reads the whole record. */
  period: { start: string, end: string } | null
  /** What gscdump.com already says about this answer. */
  warnings: readonly string[]
}

/**
 * What the state of the Site adds to a SQL answer. SQL over an empty record
 * answers zero rows or a zero total, which reads as a Site without traffic.
 * Null when the answer stands on its own, or when gscdump.com explains it.
 */
export function sqlStateWarning(view: SiteDataView, manager: SiteManager, { rows, tables, period, warnings }: SqlAnswer): string | null {
  // The state is about Search Console rows. Bing and generative AI tables have their own.
  if (!tables.some(table => !table.startsWith('bing_') && !table.startsWith('generative_ai_')))
    return null
  const line = recordLine(view, manager)
  if (explainsItself(warnings, line))
    return null
  if (view._tag === 'no_data')
    return line
  if (view._tag !== 'ready')
    return `${line} ${NOT_ZERO}`
  const from = period && Date.parse(period.start)
  const to = period && Date.parse(period.end)
  if (from !== null && to !== null && view.covers && from >= view.covers.from && to <= view.covers.to)
    return null
  const blank = isBlank(rows)
  // Search Console itself says that a quiet Site has no rows, so its zero is a zero.
  if (line)
    return blank && view.notices[0] !== 'quiet' ? `${line} ${NOT_ZERO}` : line
  if (!blank)
    return null
  if (from !== null && to !== null)
    return answerOf(view, 0, { from, to }, false) === 'not_covered' ? `${DAYS_MISSING} ${NOT_ZERO}` : null
  return view.covers && `The hosted record covers ${day(view.covers.from)} to ${day(view.covers.to)}. Any other day is unknown, not zero.`
}

/** The line under a Site in a list. Null for a held Site, because its hold line says more. */
export function hostedSiteLine(site: HostedSite, manager: SiteManager): string | null {
  const view = site.hold ? null : searchConsoleView(site)
  const note = view && siteNote(view, manager)
  return note ? siteNoteLine(note) : null
}

/** The `searchConsole` key of a Site in JSON output. Empty when gscdump.com did not say. */
export function hostedSiteStateJson(site: HostedSite, manager: SiteManager): { searchConsole?: Record<string, unknown> } {
  const view = searchConsoleView(site)
  return view ? { searchConsole: siteStateJson(view, manager) } : {}
}
