import type { SiteDataView } from '@gscdump/sdk/lifecycle'
import type { GscdumpV1Client } from '@gscdump/sdk/v1'
import type { HostedSite as AccountSite, HostedAuthentication, SiteManager } from './auth-state'
import type { SiteNote, SyncedDays } from './hosted-query'
import type { StopDetails } from './stop'
import { createGscdumpV1Client } from '@gscdump/sdk/v1'
import { connectSiteStep, getHostedAccount, hostedCredential, parseAuthentication, resolveAuthentication, siteManagerOf } from './auth-state'
import { loadConfig } from './config'
import { resolveCliEnvironment } from './environment'
import { hostedRequestContext } from './hosted-context'
import { siteNoteLine } from './hosted-query'
import { useCliRuntime } from './runtime'
import { hostedSiteNote, recordLine, searchConsoleView } from './site-state'
import { commandLineError, stopError } from './stop'

export const HOSTED_ARGS = {
  'site': { type: 'string' as const, alias: 's', description: 'Site URL or Site ID (e.g., example.com, sc-domain:example.com, https://example.com/, or s_...)' },
  'api-root': { type: 'string' as const, description: 'Hosted API root; defaults to the saved Hosted mode or https://gscdump.com/api' },
  'api-key': { type: 'string' as const, description: 'Hosted API key; defaults to GSCDUMP_API_KEY' },
}

export interface HostedSite {
  siteId: string
  siteUrl: string
}

export type HostedSiteMatch
  = | { kind: 'found', site: HostedSite }
    | { kind: 'missing', target: string | undefined, sites: HostedSite[] }
    | { kind: 'ambiguous', target: string, matches: HostedSite[] }

/** `sc-domain:example.com`, `https://example.com/` and `example.com` share one key. */
function siteKey(value: string): string | undefined {
  const text = value.trim()
  if (text.startsWith('sc-domain:'))
    return text.slice('sc-domain:'.length).toLowerCase().replace(/\.$/, '') || undefined
  const url = URL.parse(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`)
  if (!url || !url.hostname)
    return undefined
  return `${url.hostname.toLowerCase()}${url.pathname.replace(/\/+$/, '')}`
}

/**
 * Match a `--site` value against the hosted account's Sites. A Site ID names
 * one Site. A Site URL can name several: one user can hold a Hosted Site and a
 * partner Site for the same host. Several matches are ambiguous, never a pick.
 */
export function matchHostedSite(sites: readonly HostedSite[], target: string | undefined): HostedSiteMatch {
  if (!target) {
    return sites.length === 1
      ? { kind: 'found', site: sites[0]! }
      : { kind: 'missing', target, sites: [...sites] }
  }
  const byId = sites.find(site => site.siteId === target)
  if (byId)
    return { kind: 'found', site: byId }
  const exact = sites.filter(site => site.siteUrl === target)
  const key = siteKey(target)
  const matches = exact.length > 0
    ? exact
    : key === undefined ? [] : sites.filter(site => siteKey(site.siteUrl) === key)
  if (matches.length === 1)
    return { kind: 'found', site: matches[0]! }
  if (matches.length > 1)
    return { kind: 'ambiguous', target, matches }
  return { kind: 'missing', target, sites: [...sites] }
}

/** The stop for a hosted record with no Sites. It names where this credential's holder connects one. */
export function noSitesStop(manager: SiteManager): StopDetails {
  return { code: 'NO_SITES', message: `Your hosted record has no Sites. ${connectSiteStep(manager)} Then run the command again.`, nextCommand: null }
}

/** The stop for a `--site` value that names no single hosted Site. Pure. */
export function siteMatchStop(match: Exclude<HostedSiteMatch, { kind: 'found' }>, manager: SiteManager): StopDetails {
  const nextCommand = 'gscdump sites --json'
  if (match.kind === 'ambiguous')
    return { code: 'SITE_AMBIGUOUS', message: `Multiple hosted Sites match "${match.target}": ${match.matches.map(site => `${site.siteId} (${site.siteUrl})`).join(', ')}. Pass one Site ID with --site.`, nextCommand }
  if (match.sites.length === 0)
    return noSitesStop(manager)
  const available = `Hosted Sites: ${match.sites.map(site => site.siteUrl).join(', ')}.`
  return match.target
    ? { code: 'SITE_NOT_FOUND', message: `No hosted Site matches "${match.target}". ${available}`, nextCommand }
    : { code: 'SITE_REQUIRED', message: `Pass --site. ${available}`, nextCommand }
}

export async function resolveHostedAuthentication(
  args: Record<string, unknown>,
  command: { name: string, localAlternative: string },
): Promise<HostedAuthentication> {
  const environment = resolveCliEnvironment().values
  const authentication = args['api-key']
    ? parseAuthentication({ _tag: 'Hosted', apiKey: args['api-key'], apiRoot: String(args['api-root'] || environment.GSCDUMP_API_ROOT || 'https://gscdump.com/api') })
    : await resolveAuthentication()
  if (authentication._tag !== 'Hosted') {
    throw stopError({
      code: 'HOSTED_MODE_REQUIRED',
      message: `\`gscdump ${command.name}\` reads the hosted record, so it needs Hosted mode. Run \`gscdump auth login --mode hosted\`, or pass --api-key. In Local mode, ${command.localAlternative}.`,
      nextCommand: 'gscdump auth login --mode hosted',
    })
  }
  if (args['api-root'] && String(args['api-root']).replace(/\/+$/, '') !== authentication.apiRoot)
    throw new Error('The API root changed. Pass --api-key for the new API root.')
  return authentication
}

/**
 * Resolve hosted authentication and a `--site` value to a v1 client and a hosted Site.
 * A local-only user gets one line that names the hosted requirement and `localAlternative`.
 * Every failure is a stop, so a command with JSON output prints it on stdout.
 */
export async function resolveHostedSite(
  args: Record<string, unknown>,
  command: { name: string, localAlternative: string },
): Promise<{
  client: GscdumpV1Client
  site: HostedSite
  authentication: HostedAuthentication
  siteManager: SiteManager
  /** What gscdump.com knows about the Site's Search Console data. Null when it did not say. */
  searchConsole: SiteDataView | null
  /** Why the record can lack days, and the step that changes it. Null when gscdump.com names nothing. */
  note: SiteNote | null
  /** The note as one line. It also says so when no synced day holds a row. */
  recordReason: string | null
  /** The days that Sync covers. Null without a synced day. */
  synced: SyncedDays | null
}> {
  // citty parks undeclared positional tokens in `args._`; without this guard a
  // stale `sitemaps current s_01` invocation silently reads the default Site.
  if ((args._ as string[] | undefined)?.length)
    throw new Error(`\`gscdump ${command.name}\` does not accept a positional Site ID. Pass --site instead.`)
  const authentication = await resolveHostedAuthentication(args, command)
  const environment = resolveCliEnvironment().values
  const target = args.site ? String(args.site) : (await loadConfig()).defaultSite
  const account = await getHostedAccount(authentication)
  const siteManager = siteManagerOf(authentication, account.issuer)
  const match = matchHostedSite(account.sites, target)
  if (match.kind !== 'found')
    throw stopError(siteMatchStop(match, siteManager))
  const { siteId } = match.site
  const accountSite = account.sites.find(site => site.siteId === siteId)!
  const searchConsole = searchConsoleView(accountSite)
  const known = { note: hostedSiteNote(accountSite, siteManager), synced: syncedDays(accountSite) }
  useCliRuntime().hostedSite = known
  return {
    client: createGscdumpV1Client({ apiRoot: authentication.apiRoot, credential: hostedCredential(authentication), requestContext: hostedRequestContext(environment) }),
    site: match.site,
    authentication,
    siteManager,
    searchConsole,
    ...known,
    recordReason: known.note ? siteNoteLine(known.note) : searchConsole && recordLine(searchConsole, siteManager),
  }
}

function syncedDays({ oldestDateSynced: oldest, newestDateSynced: newest }: AccountSite): SyncedDays | null {
  return oldest && newest ? { oldest, newest } : null
}

/**
 * Resolve a hosted Site from either an optional positional `<site>` argument
 * or `--site`. Rejects passing both or extra unexpected positionals.
 */
export function resolveHostedSiteWithTarget(
  args: Record<string, unknown>,
  command: { name: string, localAlternative: string },
  positionalTarget?: string,
): ReturnType<typeof resolveHostedSite> {
  if (positionalTarget && args.site)
    throw commandLineError('Pass either a positional Site or --site, not both.')
  const extra = ((args._ as string[] | undefined) ?? []).slice(positionalTarget ? 1 : 0)
  if (extra.length > 0)
    throw commandLineError(`Unexpected positional argument: ${extra[0]}.`)
  return resolveHostedSite(
    { ...args, ...(positionalTarget ? { site: positionalTarget } : {}), _: [] },
    command,
  )
}
