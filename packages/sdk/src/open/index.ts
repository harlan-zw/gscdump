import type { GscSearchType } from '@gscdump/contracts'
import type { GscdumpV1Client } from '../v1/http'
import type { OpenAdapter, OpenedTarget, OpenRequest, OpenSiteEntry } from './types'
import { OPEN_ITEMS_MAX, OPEN_MAX_DAYS, OPEN_TARGETS_MAX, parseOpenTarget } from '@gscdump/contracts'
import { createHostedOpenAdapter } from './hosted'
import { formatDataStates, lines, visibleLine } from './text'
import { inclusiveDayCount, matchOpenSite, OpenFailure } from './types'
import { mapParallel, renderList, renderPage, renderSite, renderSites } from './views'

export { createHostedOpenAdapter } from './hosted'
export type { HostedOpenAdapterOptions } from './hosted'
export { change as changeText, count, ctrText, day, formatDataStates, lines, pathOf, percent, quoted, rawPathOf, table } from './text'
export {
  fromAnswerDataState,
  hostOfSiteUrl,
  inclusiveDayCount,
  matchOpenSite,
  noticesFromSiteDataStates,
  OpenFailure,
  resolveOpenWindow,
} from './types'
export type {
  OpenAdapter,
  OpenAnalyticsQuery,
  OpenAnalyticsResult,
  OpenBingData,
  OpenBingDataset,
  OpenBingQuery,
  OpenBingRow,
  OpenDailyRow,
  OpenDataStateNotice,
  OpenDimensionRow,
  OpenedTarget,
  OpenedTargetMeta,
  OpenFleetResult,
  OpenFleetSiteRow,
  OpenIndexingCapture,
  OpenIndexingData,
  OpenIndexingQuery,
  OpenIndexingUrlRow,
  OpenPageInspection,
  OpenRequest,
  OpenSearchMetrics,
  OpenSiteEntry,
  OpenSitemapRow,
  OpenSitemapsData,
  OpenSortKey,
  OpenSqlTableInfo,
  OpenTablesData,
  OpenTablesQuery,
  OpenWindow,
} from './types'
export { OPEN_ITEMS_MAX, OPEN_LISTS, OPEN_MAX_DAYS, OPEN_TARGETS_MAX, parseOpenTarget, siteHost } from '@gscdump/contracts'
export type { OpenList, OpenTarget, OpenTargetParseResult } from '@gscdump/contracts'

const DEFAULT_TEXT_BYTE_BUDGET = 90_000
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

const encoder = new TextEncoder()

function isOpenAdapter(source: OpenAdapter | GscdumpV1Client): source is OpenAdapter {
  return 'readAnalytics' in source && typeof source.readAnalytics === 'function'
}

function wireBytes(text: string): number {
  return encoder.encode(JSON.stringify(text)).byteLength
}

function clipToBytes(text: string, maxBytes: number): string {
  if (wireBytes(text) <= maxBytes)
    return text
  let lo = 0
  let hi = text.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    const slice = text.slice(0, mid).replace(/[\uD800-\uDBFF]$/, '')
    if (wireBytes(slice) <= maxBytes)
      lo = mid
    else
      hi = mid - 1
  }
  return text.slice(0, lo).replace(/[\uD800-\uDBFF]$/, '')
}

function makeOmittedTargetsFooter(omitted: readonly string[]): string {
  return `Not shown because the reply reached its byte budget: ${omitted.map(t => JSON.stringify(t.slice(0, 160))).join(', ')}. Open them in another call or add limit=<rows>.`
}

function trimEntryToBudget(entry: OpenedTarget, maxBytes: number, extraFooter?: string): string {
  const rows = entry.text.split('\n')
  const targetLabel = JSON.stringify(entry.target.slice(0, 160))
  const makeFooter = (omittedLines: number): string => {
    const lineNote = `Not shown because the reply reached its byte budget: ${omittedLines} lines omitted from ${targetLabel}. Open fewer items or add limit=<rows>.`
    return extraFooter ? `${lineNote}\n\n${extraFooter}` : lineNote
  }

  const kept: string[] = []
  for (let i = 0; i < rows.length; i++) {
    const candidate = [...kept, rows[i]!]
    const remaining = rows.length - candidate.length
    const suffix = remaining > 0 ? makeFooter(remaining) : extraFooter
    const separator = remaining > 0 ? '\n' : '\n\n'
    const text = suffix ? `${candidate.join('\n')}${separator}${suffix}` : candidate.join('\n')
    if (wireBytes(text) <= maxBytes)
      kept.push(rows[i]!)
    else
      break
  }
  if (kept.length === 0)
    return clipToBytes(makeFooter(rows.length), maxBytes)
  const omittedLines = rows.length - kept.length
  const body = kept.join('\n')
  if (omittedLines > 0)
    return clipToBytes(`${body}\n${makeFooter(omittedLines)}`, maxBytes)
  return extraFooter ? clipToBytes(`${body}\n\n${extraFooter}`, maxBytes) : body
}

/**
 * Join opened target texts up to `maxBytes`, naming any targets or rows omitted
 * so no requested target disappears silently.
 */
export function fittedOpenText(opened: readonly OpenedTarget[], maxBytes = DEFAULT_TEXT_BYTE_BUDGET): string {
  if (opened.length === 0)
    return ''
  const full = opened.map(entry => entry.text).join('\n\n')
  if (wireBytes(full) <= maxBytes)
    return full

  const shown: OpenedTarget[] = []
  const omitted: string[] = []
  for (let i = 0; i < opened.length; i++) {
    const entry = opened[i]!
    // Keep room for a footer that names every other target.
    const others = [...omitted, ...opened.slice(i + 1).map(item => item.target)]
    const footer = others.length > 0 ? makeOmittedTargetsFooter(others) : undefined
    const candidateParts = [...shown.map(item => item.text), entry.text, ...(footer ? [footer] : [])]
    if (wireBytes(candidateParts.join('\n\n')) <= maxBytes)
      shown.push(entry)
    else
      omitted.push(entry.target)
  }

  if (shown.length === 0) {
    const first = opened[0]!
    const rest = opened.slice(1).map(item => item.target)
    const extraFooter = rest.length > 0 ? makeOmittedTargetsFooter(rest) : undefined
    return trimEntryToBudget(first, maxBytes, extraFooter)
  }

  const parts = shown.map(item => item.text)
  if (omitted.length > 0)
    parts.push(makeOmittedTargetsFooter(omitted))
  return clipToBytes(parts.join('\n\n'), maxBytes)
}

function validateRequestBounds(request: OpenRequest): string | null {
  const { targets, at, days, startDate, endDate } = request
  const max = at === undefined ? OPEN_TARGETS_MAX : OPEN_ITEMS_MAX
  if (targets.length === 0)
    return 'Name at least one target, such as sites, example.com, example.com:pages, or https://example.com/path.'
  if (targets.length > max)
    return `One call takes up to ${max} ${at === undefined ? 'targets' : 'items'}.`
  if (days !== undefined && (!Number.isInteger(days) || days < 1 || days > OPEN_MAX_DAYS))
    return `days must be an integer between 1 and ${OPEN_MAX_DAYS}.`
  if (Boolean(startDate) !== Boolean(endDate))
    return 'Provide both startDate and endDate together.'
  if (startDate && !ISO_DATE_RE.test(startDate))
    return 'startDate must be YYYY-MM-DD.'
  if (endDate && !ISO_DATE_RE.test(endDate))
    return 'endDate must be YYYY-MM-DD.'
  if (startDate && endDate && startDate > endDate)
    return 'endDate must be on or after startDate.'
  if (startDate && endDate && inclusiveDayCount(startDate, endDate) > OPEN_MAX_DAYS)
    return `Date range cannot exceed ${OPEN_MAX_DAYS} days.`
  return null
}

/**
 * Read stored Search Console, Indexing Evidence, Sitemap, Bing, and SQL table
 * data for up to 20 targets in one call as compact factual plain text.
 *
 * Accepts either an {@link OpenAdapter} (Hosted or Local Store) or a
 * {@link GscdumpV1Client} directly (wrapped via {@link createHostedOpenAdapter}).
 */
export async function openTargets(
  source: OpenAdapter | GscdumpV1Client,
  request: OpenRequest,
): Promise<OpenedTarget[]> {
  const adapter = isOpenAdapter(source) ? source : createHostedOpenAdapter({ client: source, now: request.now })
  const failed = (target: string, message: string, code = 'invalid_target', retryable = false): OpenedTarget => ({
    _tag: 'Failed',
    target,
    text: `${visibleLine(target)}: ${visibleLine(message)}`,
    error: { code, message, retryable },
  })

  const validationError = validateRequestBounds(request)
  if (validationError)
    return [failed(request.at ?? 'open', validationError, 'invalid_request')]

  const now = request.now ?? Date.now()
  const surface = request.surface ?? 'cli'
  const defaultSearchType: GscSearchType = request.searchType ?? 'web'
  const asked = request.at === undefined ? request.targets : [request.at]

  let sitesPromise: Promise<readonly OpenSiteEntry[]> | undefined
  const loadSites = (): Promise<readonly OpenSiteEntry[]> => sitesPromise ??= adapter.listSites({ signal: request.signal })

  return mapParallel(asked, async (raw): Promise<OpenedTarget> => {
    const parsed = parseOpenTarget(raw)
    if (parsed._tag === 'Err')
      return failed(raw, parsed.error, 'invalid_target')

    const target = parsed.value
    if (request.at !== undefined && target._tag !== 'List')
      return failed(raw, '--at requires a list target such as example.com:indexing.', 'invalid_target')

    const dataStates: import('./types').OpenDataStateNotice[] = []
    try {
      if (target._tag === 'Sites') {
        const sites = await loadSites()
        const rendered = await renderSites(adapter, sites, {
          days: request.days,
          startDate: request.startDate,
          endDate: request.endDate,
          searchType: defaultSearchType,
          now,
          signal: request.signal,
        })
        return {
          _tag: 'Opened',
          target: raw,
          text: rendered.text,
          meta: { kind: 'Sites', window: rendered.window, dataStates: rendered.dataStates },
        }
      }

      const sites = await loadSites()
      const site = matchOpenSite(sites, target, adapter.mode)
      const ctx = {
        adapter,
        site,
        targetHost: target.host,
        filters: target._tag === 'List' ? target.filters : {},
        items: request.at === undefined ? [] : request.targets,
        defaultDays: request.days,
        defaultStartDate: request.startDate,
        defaultEndDate: request.endDate,
        defaultSearchType,
        surface,
        now,
        signal: request.signal,
        dataStates,
      }

      const rendered = target._tag === 'Site'
        ? await renderSite(ctx)
        : target._tag === 'Page'
          ? await renderPage(ctx, target.url, target.path)
          : await renderList(ctx, target.list)

      return {
        _tag: 'Opened',
        target: raw,
        text: rendered.text,
        meta: {
          kind: target._tag,
          ...(target._tag === 'List' ? { list: target.list } : {}),
          siteId: site.siteId,
          siteUrl: site.siteUrl,
          ...('window' in rendered && rendered.window ? { window: rendered.window } : {}),
          ...(dataStates.length > 0 ? { dataStates } : {}),
        },
      }
    }
    catch (error) {
      if (error instanceof OpenFailure) {
        const stateText = formatDataStates(dataStates)
        return {
          _tag: 'Failed',
          target: raw,
          text: lines(`${visibleLine(raw)}: ${visibleLine(error.message)}`, ...stateText),
          error: { code: error.code, message: error.message, retryable: error.retryable },
        }
      }
      throw error
    }
  })
}

export { openTargets as open }
