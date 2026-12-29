import { z } from 'zod'
import { GSC_SEARCH_TYPES } from './search-types'

export const OPEN_TARGETS_MAX = 20
export const OPEN_ITEMS_MAX = 100
export const OPEN_TARGET_MAX_CHARS = 2_048
export const OPEN_MAX_DAYS = 486

export const OPEN_LISTS = [
  'clicks',
  'daily',
  'pages',
  'queries',
  'indexing',
  'sitemaps',
  'bing',
  'tables',
] as const

export type OpenList = typeof OPEN_LISTS[number]

export type OpenTarget
  = | { _tag: 'Sites' }
    | { _tag: 'Site', site: string, host: string | null }
    | { _tag: 'List', site: string, host: string | null, list: OpenList, filters: Readonly<Record<string, string>> }
    | { _tag: 'Page', site: string, host: string, url: string, path: string }

export type OpenTargetParseResult
  = | { _tag: 'Ok', value: OpenTarget }
    | { _tag: 'Err', error: string }

const HOST_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/
// Hosted IDs, then the IDs of a Local Store: `encodeSiteId` in `gscdump/tenant`
// writes `d_example.com` for a Domain property and `h_example.com` for a URL prefix.
const SITE_ID_RE = /^(?:s_[\w-]+|(?:[dh]|sc-creator-profile)_[\w.-]+)$/
const MS_PER_DAY = 86_400_000
const HTTP_SCHEME_RE = /^https?:\/\//i
const ANY_SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i

/** Normalize a hostname for Site matching: trim, lowercase, drop trailing dot. */
export function siteHost(value: string): string {
  return value.trim().toLowerCase().replace(/\.$/, '')
}

export function isOpenList(value: string): value is OpenList {
  return (OPEN_LISTS as readonly string[]).includes(value)
}

function err(error: string): OpenTargetParseResult {
  return { _tag: 'Err', error }
}

function parseSiteToken(token: string): { site: string, host: string | null } | null {
  const trimmed = token.trim()
  if (SITE_ID_RE.test(trimmed))
    return { site: trimmed, host: null }
  const host = siteHost(trimmed)
  if (HOST_RE.test(host))
    return { site: host, host }
  return null
}

/**
 * Parse one `open` target:
 * - `sites`
 * - `<host>` / `sc-domain:<host>` / `<siteId>` (Hosted `s_...`, Local `d_...` or `h_...`)
 * - `<site>:<list>[,key=value...]`
 * - `https://<host>/<path>` (full Page URL; commas stay part of the URL)
 */
export function parseOpenTarget(raw: string): OpenTargetParseResult {
  const value = raw.trim()
  if (!value)
    return err('Target cannot be empty. Use sites, a Site host, host:list, or a full Page URL.')
  if (value.length > OPEN_TARGET_MAX_CHARS)
    return err(`Target exceeds ${OPEN_TARGET_MAX_CHARS} characters.`)
  if (value === 'sites')
    return { _tag: 'Ok', value: { _tag: 'Sites' } }

  if (HTTP_SCHEME_RE.test(value)) {
    if (!URL.canParse(value))
      return err(`${JSON.stringify(value)} is not a valid URL.`)
    const url = new URL(value)
    const host = siteHost(url.hostname)
    if (!HOST_RE.test(host))
      return err(`${JSON.stringify(value)} does not contain a valid Site host.`)
    return {
      _tag: 'Ok',
      value: {
        _tag: 'Page',
        site: host,
        host,
        url: url.href,
        path: `${url.pathname}${url.search}`,
      },
    }
  }

  if (ANY_SCHEME_RE.test(value))
    return err(`${JSON.stringify(value)} uses an unsupported scheme. Use http:// or https:// for Page URLs.`)

  let body = value
  let scDomain = false
  if (body.toLowerCase().startsWith('sc-domain:')) {
    scDomain = true
    body = body.slice('sc-domain:'.length)
  }

  const colon = body.indexOf(':')
  const sitePart = colon < 0 ? body : body.slice(0, colon)
  const parsedSite = parseSiteToken(sitePart)
  if (!parsedSite || (scDomain && parsedSite.host === null)) {
    return err(`${JSON.stringify(value)} is not a valid target. Use sites, a host (example.com), host:list, or a full Page URL.`)
  }
  const site = scDomain ? `sc-domain:${parsedSite.host}` : parsedSite.site

  if (colon < 0)
    return { _tag: 'Ok', value: { _tag: 'Site', site, host: parsedSite.host } }

  const spec = body.slice(colon + 1)
  if (!spec)
    return err(`Missing list after ":" in ${JSON.stringify(value)}. Lists: ${OPEN_LISTS.join(', ')}.`)

  const [listPart = '', ...pairs] = spec.split(',')
  if (!isOpenList(listPart))
    return err(`Unknown list ${JSON.stringify(listPart)}. Lists: ${OPEN_LISTS.join(', ')}.`)

  const filters: Record<string, string> = {}
  for (const pair of pairs) {
    const equals = pair.indexOf('=')
    if (equals < 1)
      return err(`${JSON.stringify(pair)} is not a filter. Write key=value.`)
    const key = pair.slice(0, equals).trim()
    const filterValue = pair.slice(equals + 1).trim()
    if (!key || !filterValue)
      return err(`${JSON.stringify(pair)} is not a valid filter. Both key and value are required.`)
    filters[key] = filterValue
  }

  return {
    _tag: 'Ok',
    value: {
      _tag: 'List',
      site,
      host: parsedSite.host,
      list: listPart,
      filters,
    },
  }
}

export const openListSchema = z.enum(OPEN_LISTS)

export const openTargetInputSchema = z.string().trim().min(1).max(OPEN_TARGET_MAX_CHARS)

export const openTargetsRequestSchema = z.strictObject({
  targets: z.array(openTargetInputSchema).min(1).max(OPEN_ITEMS_MAX),
  at: openTargetInputSchema.optional(),
  days: z.number().int().min(1).max(OPEN_MAX_DAYS).optional(),
  startDate: z.iso.date().optional(),
  endDate: z.iso.date().optional(),
  searchType: z.enum(GSC_SEARCH_TYPES).optional(),
}).superRefine((value, ctx) => {
  if (!value.at && value.targets.length > OPEN_TARGETS_MAX) {
    ctx.addIssue({
      code: 'custom',
      path: ['targets'],
      message: `One call takes up to ${OPEN_TARGETS_MAX} targets.`,
    })
  }
  if (Boolean(value.startDate) !== Boolean(value.endDate)) {
    ctx.addIssue({
      code: 'custom',
      path: ['startDate'],
      message: 'Provide both startDate and endDate together.',
    })
  }
  if (value.startDate && value.endDate && value.startDate > value.endDate) {
    ctx.addIssue({
      code: 'custom',
      path: ['endDate'],
      message: 'endDate must be on or after startDate.',
    })
  }
  if (value.startDate && value.endDate && (Date.parse(value.endDate) - Date.parse(value.startDate)) / MS_PER_DAY + 1 > OPEN_MAX_DAYS) {
    ctx.addIssue({
      code: 'custom',
      path: ['startDate'],
      message: `startDate to endDate can span at most ${OPEN_MAX_DAYS} days.`,
    })
  }
})

export type OpenTargetsRequestInput = z.input<typeof openTargetsRequestSchema>
