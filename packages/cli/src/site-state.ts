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

/** What to tell the reader about the Site. Null when its data is current and complete. */
export function siteNote(view: SiteDataView, manager: SiteManager): SiteNote | null {
  const code = accessCode(view)
  if (code !== null) {
    const note = accessNote(code, manager)
    return note && view._tag === 'ready' ? { ...note, message: `${note.message} No new data arrives, and the saved data stays readable.` } : note
  }
  const message = dataMessage(view)
  return message ? { message, nextStep: null } : null
}

/** Why a hosted read is refused. A Site without traffic explains an empty answer, and never a missing day. */
export function refusalNote(view: SiteDataView, manager: SiteManager): SiteNote | null {
  return view._tag === 'no_data' || (view._tag === 'ready' && view.notices[0] === 'quiet') ? null : siteNote(view, manager)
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

/** Why a hosted read has no rows. An empty result looks the same for each of these. */
export function noRowsNote(view: SiteDataView, period: { start: string, end: string }, filtered: boolean, manager: SiteManager): { why: SiteDataAnswer, message: string } {
  const why = answerOf(view, 0, { from: Date.parse(period.start), to: Date.parse(period.end) }, filtered)
  switch (why) {
    case 'none_match':
      return { why, message: 'These days are synced, and no row matches the filters.' }
    case 'not_covered':
      return { why, message: 'The hosted record does not hold all of these days. Do not report zero clicks.' }
    case 'none_in_period':
      return { why, message: view._tag === 'no_data' ? siteNoteLine(siteNote(view, manager)!) : 'These days are synced, and this query has no rows for them.' }
    default:
      return { why, message: 'No synced day of this Site holds a row yet. Do not report zero clicks.' }
  }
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
