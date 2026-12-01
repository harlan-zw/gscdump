// Index changes: URLs Google newly indexed or dropped from its index, read from
// URL Inspection transitions.
//
// Each transition is one URL whose `indexStatus` differs between two
// inspections. `PASS` means the URL is on Google. Crossing it in either
// direction is an index change; a move between two other verdicts is not. A
// null verdict on either side is a URL entering or leaving the inspected set,
// not a change Google made, so it never counts.
//
// A change counts on the UTC day of the inspection that found it
// (`changedBefore`). The change happened on or before that day.

import type { IndexingTransitionRow } from './regression-lead'

export const INDEX_CHANGES_WINDOW_DAYS = 28

const DAY_MS = 86_400_000
const INDEXED_VERDICT = 'PASS'

/** The UTC days a read covers, both ends inclusive. */
export interface IndexChangesWindow {
  readonly windowDays: number
  /** `YYYY-MM-DD` */
  readonly from: string
  /** `YYYY-MM-DD` */
  readonly through: string
}

/** The transition fields the index change rules read. */
export type IndexChangeTransition = Pick<IndexingTransitionRow, 'url' | 'field' | 'fromValue' | 'toValue' | 'changedBefore'>

/** One URL that crossed the indexed verdict. */
export interface IndexChange {
  readonly url: string
  /** UTC day of the inspection that found the change. */
  readonly day: string
  readonly direction: 'dropped' | 'indexed'
  /** The verdict the inspection found. */
  readonly verdict: string
}

/** Index changes of one Site on one UTC day. */
export interface IndexChangeDay {
  readonly day: string
  readonly dropped: number
  readonly indexed: number
}

/** Index changes of one Site on one UTC day, keyed for a Portfolio. */
export interface SiteIndexChangeDay extends IndexChangeDay {
  readonly siteId: string
}

/** One Site's index changes across a window. */
export interface SiteIndexChanges {
  readonly windowDays: number
  readonly through: string
  readonly dropped: number
  readonly indexed: number
  /** Only days with a change, oldest first. */
  readonly days: readonly IndexChangeDay[]
  /** The newest changes first, capped. */
  readonly recent: readonly IndexChange[]
  /** True when the read stopped before the end of the window, so the counts are a floor. */
  readonly truncated: boolean
}

function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/** `windowDays` UTC days ending on the UTC day of `now`. */
export function indexChangesWindow(now: Date, windowDays: number = INDEX_CHANGES_WINDOW_DAYS): IndexChangesWindow {
  const through = utcDay(now.getTime())
  const from = utcDay(Date.parse(`${through}T00:00:00Z`) - (windowDays - 1) * DAY_MS)
  return { windowDays, from, through }
}

/** The index change a transition records inside the window, or null. */
export function classifyIndexChange(transition: IndexChangeTransition, window: IndexChangesWindow): IndexChange | null {
  if (transition.field !== 'indexStatus' || transition.fromValue === null || transition.toValue === null)
    return null
  const wasIndexed = transition.fromValue === INDEXED_VERDICT
  const isIndexed = transition.toValue === INDEXED_VERDICT
  if (wasIndexed === isIndexed)
    return null
  const day = transition.changedBefore.slice(0, 10)
  if (day < window.from || day > window.through)
    return null
  return { url: transition.url, day, direction: isIndexed ? 'indexed' : 'dropped', verdict: transition.toValue }
}

/** Index changes per Site and UTC day, sorted by day, then Site. Only days with a change. */
export function foldIndexChanges(
  reads: ReadonlyArray<{ readonly siteId: string, readonly transitions: readonly IndexChangeTransition[] }>,
  window: IndexChangesWindow,
): SiteIndexChangeDay[] {
  const rows = new Map<string, SiteIndexChangeDay>()
  for (const read of reads) {
    for (const transition of read.transitions) {
      const change = classifyIndexChange(transition, window)
      if (!change)
        continue
      const key = `${change.day}\0${read.siteId}`
      const row = rows.get(key) ?? { siteId: read.siteId, day: change.day, dropped: 0, indexed: 0 }
      rows.set(key, change.direction === 'indexed' ? { ...row, indexed: row.indexed + 1 } : { ...row, dropped: row.dropped + 1 })
    }
  }
  return [...rows.keys()].sort().map(key => rows.get(key)!)
}

/** One Site's index changes. The read reports `truncated`; the summary never guesses it. */
export function summarizeSiteIndexChanges(
  transitions: readonly IndexChangeTransition[],
  window: IndexChangesWindow,
  options: { readonly truncated: boolean, readonly recentLimit?: number },
): SiteIndexChanges {
  const changes = transitions.flatMap((transition) => {
    const change = classifyIndexChange(transition, window)
    return change ? [{ change, at: transition.changedBefore }] : []
  })
  const days = foldIndexChanges([{ siteId: '', transitions }], window).map(({ day, dropped, indexed }) => ({ day, dropped, indexed }))
  const recent = changes
    .toSorted((a, b) => b.at.localeCompare(a.at))
    .slice(0, options.recentLimit ?? 10)
    .map(entry => entry.change)
  return {
    windowDays: window.windowDays,
    through: window.through,
    dropped: days.reduce((sum, day) => sum + day.dropped, 0),
    indexed: days.reduce((sum, day) => sum + day.indexed, 0),
    days,
    recent,
    truncated: options.truncated,
  }
}
