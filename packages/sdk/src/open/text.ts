import type { OpenDataStateNotice } from './types'

// Everything that `open` prints reaches an agent as plain text, so an external
// search query, page URL, or error string could carry control characters or
// newlines to forge rows or instructions. All external text passes through
// `quoted` or `pathOf`.

const MAX_QUOTED_CHARS = 90
const MAX_PATH_CHARS = 160

// Strip ASCII C0/C1 controls, DEL, bidi overrides/isolates, and invisible format characters.
// eslint-disable-next-line no-control-regex
const CONTROL_AND_FORMAT_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g
const WHITESPACE_RUN_RE = /\s+/g

export function visibleText(value: string): string {
  return value.replace(CONTROL_AND_FORMAT_RE, '')
}

export function visibleLine(value: string): string {
  return visibleText(value.replace(WHITESPACE_RUN_RE, ' ')).trim()
}

function shorten(value: string, max: number): string {
  if (value.length <= max)
    return value
  // Avoid cutting inside a UTF-16 surrogate pair.
  const cut = value.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')
  return `${visibleText(cut).trimEnd()}…`
}

/** External text: single line, no control/bidi characters, always JSON-quoted. */
export function quoted(value: string | null | undefined, max = MAX_QUOTED_CHARS): string {
  if (value === null || value === undefined)
    return 'none'
  return JSON.stringify(shorten(visibleLine(value), max))
}

/** Untruncated pathname + search of a URL for exact filtering and lookup matching. */
export function rawPathOf(url: string): string {
  const base = 'https://site.invalid'
  if (!URL.canParse(url, base))
    return url.trim()
  const { pathname, search } = new URL(url, base)
  return pathname + search
}

/** Display path of a URL, percent-encoded and bounded so it stays one compact table token. */
export function pathOf(url: string): string {
  const base = 'https://site.invalid'
  if (!URL.canParse(url, base))
    return quoted(url)
  const { pathname, search } = new URL(url, base)
  return shorten(pathname + search, MAX_PATH_CHARS)
}

export function count(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value))
    return 'unknown'
  if (Number.isInteger(value) || Math.abs(value) >= 100)
    return String(Math.round(value))
  return String(Number(value.toFixed(Math.abs(value) < 1 ? 2 : 1)))
}

/** CTR as a percentage string, e.g. `4.2%`. Null/undefined/NaN prints `unknown`. */
export function ctrText(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value))
    return 'unknown'
  const pct = value * 100
  if (pct === 0)
    return '0%'
  return `${Number(pct.toFixed(pct < 1 ? 2 : 1))}%`
}

/** Before, then after. Arrow keeps direction unambiguous for readers. */
export function change(before: number | null | undefined, after: number | null | undefined): string {
  if (before === undefined)
    return count(after)
  return `${count(before)}→${count(after)}`
}

export function percent(before: number, after: number): string {
  if (before === 0)
    return after === 0 ? 'no change' : 'from zero'
  const delta = Math.round((after / before - 1) * 100)
  return `${delta > 0 ? '+' : ''}${delta}%`
}

export function day(value: string | null | undefined): string {
  return value ? value.slice(0, 10) : 'never'
}

export function table(columns: readonly string[], rows: ReadonlyArray<readonly string[]>): string {
  return [columns, ...rows].map(row => row.join('  ')).join('\n')
}

export function lines(...parts: Array<string | null | undefined | false>): string {
  return parts.filter(Boolean).join('\n')
}

/** Compact epistemic summary lines for Site data states (empty, partial, stale, paused, broken, etc.). */
export function formatDataStates(states: readonly OpenDataStateNotice[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const state of states) {
    const notices = state.notices?.filter(Boolean) ?? []
    if (state.view === 'ready' && notices.length === 0 && !state.message)
      continue
    const tags = [state.view, ...notices].join(',')
    const covers = state.covers ? `covers ${state.covers.from}..${state.covers.to}` : null
    const lastRow = state.lastRowDate ? `lastRow ${state.lastRowDate}` : null
    const fix = state.fix ? `fix(${state.fix.who ?? 'owner'}): ${visibleLine(state.fix.action)}${state.fix.url ? ` ${state.fix.url}` : ''}` : null
    const parts = [
      `state(${state.id}): ${tags}`,
      covers,
      lastRow,
      state.message ? visibleLine(state.message) : null,
      fix,
    ].filter(Boolean)
    const line = parts.join('  ')
    if (!seen.has(line)) {
      seen.add(line)
      out.push(line)
    }
  }
  return out
}
