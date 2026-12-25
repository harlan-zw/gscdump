import type { VerificationMethod } from 'gscdump/sites'
import type { HostedAuthentication, HostedAvailableProperty } from '../auth-state'
import process from 'node:process'
import { confirm, isCancel } from '@clack/prompts'
import { defineCommand } from 'citty'
import { resolveSiteInput } from 'gscdump'
import { getLatestGscDate } from 'gscdump/dates'
import { unwrapResult } from 'gscdump/result'
import { addSite, deleteSite, fetchSitesWithSitemaps, getVerificationToken, getVerifiedSite, listVerifiedSites, siteUrlToVerificationSite, unverifySite, verificationMethodsFor, verifySite } from 'gscdump/sites'
import { connectHostedSite, connectSiteStep, formatHostedSync, getHostedAccount, listHostedAvailableProperties, localModeRequired, parseAuthentication, resolveAuthentication, siteManagerOf } from '../auth-state'
import { sitesCommandMeta } from '../command-meta'
import { createCommandContext, formatSiteResolution } from '../context'
import { resolveCliEnvironment } from '../environment'
import { coversLine } from '../hosted-query'
import { HOSTED_ARGS, resolveHostedSiteWithTarget } from '../hosted-site'
import { hostedSiteLine, hostedSiteStateJson, siteStateJson } from '../site-state'
import { commandLineError, stopError } from '../stop'
import { ALL_SEARCH_TYPES, applyOutputMode, logger, OUTPUT_ARGS, parseSearchType, plural } from '../utils'
import { COMPARISON_FLAGS, DEFAULT_WINDOW, parseWindowFlags, PERIOD_FLAGS, windowFlagErrorToException } from '../window'

const ALL_METHODS: VerificationMethod[] = ['META', 'FILE', 'DNS_TXT', 'DNS_CNAME', 'ANALYTICS', 'TAG_MANAGER']

function pickDefaultMethod(siteUrl: string): VerificationMethod {
  return siteUrl.startsWith('sc-domain:') ? 'DNS_TXT' : 'META'
}

function validateMethod(siteUrl: string, method: string): VerificationMethod {
  const upper = method.toUpperCase() as VerificationMethod
  if (!ALL_METHODS.includes(upper))
    throw commandLineError(`Invalid --method: ${method}. Valid: ${ALL_METHODS.join(', ')}`)
  const site = siteUrlToVerificationSite(siteUrl)
  const allowed = verificationMethodsFor(site)
  if (!allowed.includes(upper))
    throw commandLineError(`Method ${upper} not valid for ${site.type === 'INET_DOMAIN' ? 'domain' : 'URL-prefix'} property "${siteUrl}". Valid: ${allowed.join(', ')}`)
  return upper
}

function printPlacementInstructions(method: VerificationMethod, siteUrl: string, token: string): void {
  console.log()
  console.log(`  \x1B[1mPlacement instructions (${method})\x1B[0m`)
  console.log()
  switch (method) {
    case 'META':
      console.log(`  Add this tag inside the <head> of \x1B[36m${siteUrl}\x1B[0m:`)
      console.log()
      console.log(`    \x1B[2m<meta name="google-site-verification" content="${token}" />\x1B[0m`)
      break
    case 'FILE':
      console.log(`  Upload a file named \x1B[1m${token}\x1B[0m to the site root, accessible at:`)
      console.log()
      console.log(`    \x1B[36m${siteUrl.replace(/\/?$/, '/')}${token}\x1B[0m`)
      break
    case 'DNS_TXT':
      console.log(`  Add a TXT record on \x1B[1m${siteUrl.replace(/^sc-domain:/, '')}\x1B[0m with value:`)
      console.log()
      console.log(`    \x1B[2m${token}\x1B[0m`)
      break
    case 'DNS_CNAME': {
      const [host, target] = token.split(/\s+/, 2)
      console.log(`  Add a CNAME record:`)
      console.log()
      console.log(`    \x1B[2mHost:   ${host}\x1B[0m`)
      console.log(`    \x1B[2mTarget: ${target ?? '(see token)'}\x1B[0m`)
      break
    }
    case 'ANALYTICS':
      console.log(`  Make sure the Google Analytics tracking tag is installed on the site.`)
      console.log(`  Expected tracking ID:`)
      console.log()
      console.log(`    \x1B[2m${token}\x1B[0m`)
      break
    case 'TAG_MANAGER':
      console.log(`  Make sure the Google Tag Manager container snippet is installed on the site.`)
      console.log(`  Expected container ID:`)
      console.log()
      console.log(`    \x1B[2m${token}\x1B[0m`)
      break
  }
  console.log()
  console.log(`  \x1B[90mThen run:\x1B[0m gscdump sites verify ${siteUrl} --method ${method}`)
  console.log()
}

const addCommand = defineCommand({
  meta: {
    name: 'add',
    description: 'Register a property in Search Console (pass --verify to chain token + verify in one call)',
  },
  args: {
    url: { type: 'positional', required: true, description: 'Property URL (https://example.com/ or sc-domain:example.com)' },
    verify: { type: 'boolean', default: false, description: 'After adding, fetch a verification token and trigger Google\'s validation' },
    method: { type: 'string', alias: 'm', description: 'Verification method (used with --verify; default: META for URL-prefix, DNS_TXT for sc-domain:)' },
    ...OUTPUT_ARGS,
  },
  async run({ args }) {
    applyOutputMode(args)
    const auth = await resolveAuthentication()
    if (auth._tag === 'Hosted') {
      throw localModeRequired('sessionId' in auth
        ? 'To connect a Site to gscdump.com in Hosted mode, run `gscdump sites available` and `gscdump sites connect <property>`.'
        : undefined)
    }
    const ctx = await createCommandContext({ needsAuth: true })
    await addSite(ctx.client!, args.url)

    if (!args.verify) {
      if (args.json) {
        console.log(JSON.stringify({ siteUrl: args.url, status: 'added', verified: false }, null, 2))
        return
      }
      logger.success(`Added: ${args.url}`)
      logger.info(`Property is in unverified state. Verify ownership next:`)
      const method = pickDefaultMethod(args.url)
      console.log(`    \x1B[2mgscdump sites verify-token ${args.url} --method ${method}\x1B[0m`)
      return
    }

    // --verify: chain getToken → user-facing placement instructions → triggers verifySite.
    const method = validateMethod(args.url, args.method ?? pickDefaultMethod(args.url))
    const tokenResult = await getVerificationToken(ctx.client!, args.url, method)

    if (args.json) {
      // JSON mode: emit the token, do not run verify (caller can't place it before we trigger).
      console.log(JSON.stringify({
        siteUrl: args.url,
        status: 'added',
        method,
        token: tokenResult.token,
        site: tokenResult.site,
        verified: false,
        next: 'Place the token, then run `gscdump sites verify <url> --method <m>`',
      }, null, 2))
      return
    }

    logger.success(`Added: ${args.url}`)
    printPlacementInstructions(method, args.url, tokenResult.token)

    const ok = await confirm({
      message: 'Token placed? Trigger Google verification now?',
      initialValue: true,
    })
    if (isCancel(ok) || !ok) {
      logger.info('Skipped verification. Run `gscdump sites verify` once the token is live.')
      return
    }

    const resource = await verifySite(ctx.client!, args.url, method)
    logger.success(`Verified: ${args.url}`)
    if (resource.owners?.length) {
      console.log()
      console.log(`  Owners:`)
      for (const o of resource.owners)
        console.log(`    \x1B[90m└─\x1B[0m ${o}`)
    }
  },
})

const deleteCommand = defineCommand({
  meta: {
    name: 'delete',
    description: 'Remove a property from Search Console',
  },
  args: {
    url: { type: 'positional', required: true, description: 'Property URL to remove' },
    yes: { type: 'boolean', alias: 'y', default: false, description: 'Skip confirmation prompt' },
    ...OUTPUT_ARGS,
  },
  async run({ args }) {
    applyOutputMode(args)

    if (!args.yes && !args.json) {
      const ok = await confirm({
        message: `Remove ${args.url} from Search Console? Local synced data is unaffected.`,
        initialValue: false,
      })
      if (isCancel(ok) || !ok) {
        logger.info('Cancelled')
        process.exit(0)
      }
    }

    const ctx = await createCommandContext({ needsAuth: true })
    await deleteSite(ctx.client!, args.url)

    if (args.json) {
      console.log(JSON.stringify({ siteUrl: args.url, status: 'deleted' }, null, 2))
      return
    }
    logger.success(`Removed: ${args.url}`)
  },
})

const verifyTokenCommand = defineCommand({
  meta: {
    name: 'verify-token',
    description: 'Get a verification token to place on the site or in DNS',
  },
  args: {
    url: { type: 'positional', required: true, description: 'Site, for example example.com' },
    method: { type: 'string', alias: 'm', description: 'META, FILE, DNS_TXT, DNS_CNAME, ANALYTICS, TAG_MANAGER (default: META for URL-prefix, DNS_TXT for sc-domain:)' },
    ...OUTPUT_ARGS,
  },
  async run({ args }) {
    applyOutputMode(args)
    const method = validateMethod(args.url, args.method ?? pickDefaultMethod(args.url))
    const ctx = await createCommandContext({ needsAuth: true })
    const result = await getVerificationToken(ctx.client!, args.url, method)

    if (args.json) {
      console.log(JSON.stringify({ siteUrl: args.url, method, token: result.token, site: result.site }, null, 2))
      return
    }
    printPlacementInstructions(method, args.url, result.token)
  },
})

const verifyCommand = defineCommand({
  meta: {
    name: 'verify',
    description: 'Trigger verification — Google fetches/validates the token you placed',
  },
  args: {
    url: { type: 'positional', required: true, description: 'Site, for example example.com' },
    method: { type: 'string', alias: 'm', description: 'Verification method to validate (must match the one used for verify-token)' },
    ...OUTPUT_ARGS,
  },
  async run({ args }) {
    applyOutputMode(args)
    const method = validateMethod(args.url, args.method ?? pickDefaultMethod(args.url))
    const ctx = await createCommandContext({ needsAuth: true })
    const resource = await verifySite(ctx.client!, args.url, method)

    if (args.json) {
      console.log(JSON.stringify({ siteUrl: args.url, method, resource }, null, 2))
      return
    }
    logger.success(`Verified: ${args.url}`)
    if (resource.owners?.length) {
      console.log()
      console.log(`  Owners:`)
      for (const o of resource.owners)
        console.log(`    \x1B[90m└─\x1B[0m ${o}`)
    }
  },
})

const verifyGetCommand = defineCommand({
  meta: {
    name: 'verify-get',
    description: 'Get a single verified WebResource by id',
  },
  args: {
    id: { type: 'positional', required: true, description: 'WebResource id (from `sites verify-list`)' },
    ...OUTPUT_ARGS,
  },
  async run({ args }) {
    applyOutputMode(args)
    const ctx = await createCommandContext({ needsAuth: true })
    const resource = await getVerifiedSite(ctx.client!, args.id)

    if (args.json) {
      console.log(JSON.stringify(resource, null, 2))
      return
    }
    const ident = resource.site?.identifier ?? resource.id ?? '?'
    const type = resource.site?.type === 'INET_DOMAIN' ? 'domain' : 'site'
    console.log()
    console.log(`  \x1B[1m${ident}\x1B[0m \x1B[90m(${type})\x1B[0m`)
    console.log(`  \x1B[90mid:\x1B[0m ${resource.id ?? '?'}`)
    if (resource.owners?.length) {
      console.log(`  Owners:`)
      for (const o of resource.owners)
        console.log(`    \x1B[90m└─\x1B[0m ${o}`)
    }
    console.log()
  },
})

const unverifyCommand = defineCommand({
  meta: {
    name: 'unverify',
    description: 'Drop your verified ownership of a WebResource (remove the placed token first!)',
  },
  args: {
    id: { type: 'positional', required: true, description: 'WebResource id (from `sites verify-list`)' },
    yes: { type: 'boolean', alias: 'y', default: false, description: 'Skip confirmation prompt' },
    ...OUTPUT_ARGS,
  },
  async run({ args }) {
    applyOutputMode(args)

    if (!args.yes && !args.json) {
      const ok = await confirm({
        message: `Unverify WebResource ${args.id}? Remove any placed verification token first or Google may re-verify.`,
        initialValue: false,
      })
      if (isCancel(ok) || !ok) {
        logger.info('Cancelled')
        process.exit(0)
      }
    }

    const ctx = await createCommandContext({ needsAuth: true })
    await unverifySite(ctx.client!, args.id)

    if (args.json) {
      console.log(JSON.stringify({ id: args.id, status: 'unverified' }, null, 2))
      return
    }
    logger.success(`Unverified: ${args.id}`)
  },
})

const verifyListCommand = defineCommand({
  meta: {
    name: 'verify-list',
    description: 'List verified WebResources from the Site Verification API (distinct from Search Console properties)',
  },
  args: {
    ...OUTPUT_ARGS,
  },
  async run({ args }) {
    applyOutputMode(args)
    const ctx = await createCommandContext({ needsAuth: true })
    const resources = await listVerifiedSites(ctx.client!)

    if (args.json) {
      console.log(JSON.stringify(resources, null, 2))
      return
    }
    if (resources.length === 0) {
      logger.warn('No verified WebResources found')
      return
    }
    logger.success(`${plural(resources.length, 'verified WebResource', 'verified WebResources')}:`)
    console.log()
    for (const r of resources) {
      const id = r.id ?? '?'
      const site = r.site
      const ident = site?.identifier ?? id
      const type = site?.type === 'INET_DOMAIN' ? 'domain' : 'site'
      console.log(`  \x1B[1m${ident}\x1B[0m \x1B[90m(${type})\x1B[0m`)
      if (r.owners?.length) {
        for (const o of r.owners)
          console.log(`    \x1B[90m└─\x1B[0m ${o}`)
      }
    }
  },
})

const getCommand = defineCommand({
  meta: {
    name: 'get',
    description: 'Show a single property\'s permissionLevel from the sites list',
  },
  args: {
    url: { type: 'positional', required: true, description: 'Site, for example example.com' },
    ...OUTPUT_ARGS,
  },
  async run({ args }) {
    applyOutputMode(args)
    const ctx = await createCommandContext({ needsAuth: true })
    const all = await ctx.loadSites()
    const resolution = resolveSiteInput(String(args.url), all)
    if (resolution.kind !== 'resolved') {
      if (args.json)
        console.log(JSON.stringify(null))
      logger.error(formatSiteResolution(resolution, 'account'))
      // eslint-disable-next-line no-restricted-syntax -- JSON output already printed null
      process.exit(1)
    }
    const site = all.find(s => s.siteUrl === resolution.siteUrl)!
    if (args.json) {
      console.log(JSON.stringify(site, null, 2))
      return
    }
    const perm = site.permissionLevel === 'siteOwner' ? '\x1B[32m' : '\x1B[90m'
    console.log()
    console.log(`  \x1B[1m${site.siteUrl}\x1B[0m`)
    console.log(`  Permission: ${perm}${site.permissionLevel}\x1B[0m`)
    if (site.platformProperty)
      console.log(`  Platform: ${site.platformProperty.platform}${site.platformProperty.handle ? ` (${site.platformProperty.handle})` : ''}`)
    console.log()
  },
})

const LIST_ARGS = {
  ...OUTPUT_ARGS,
  'with-sitemaps': { type: 'boolean' as const, default: false, description: 'Include sitemaps for each owned site' },
  'owner-only': { type: 'boolean' as const, default: false, description: 'Filter to permissionLevel=siteOwner' },
}

/** Hosted mode lists the Sites in the gscdump.com record. It never calls Google. */
async function runListHostedSites(args: Record<string, unknown>, authentication: HostedAuthentication): Promise<void> {
  if (args['with-sitemaps'] || args['owner-only'])
    throw localModeRequired('--with-sitemaps and --owner-only read Search Console permissions.')
  const { sites, issuer } = await getHostedAccount(authentication)
  const siteManager = siteManagerOf(authentication, issuer)
  if (args.json) {
    console.log(JSON.stringify(sites.map(site => ({
      siteId: site.siteId,
      siteUrl: site.siteUrl,
      hostedSync: {
        syncStatus: site.syncStatus ?? null,
        syncProgress: site.syncProgress ?? null,
        oldestDateSynced: site.oldestDateSynced ?? null,
        newestDateSynced: site.newestDateSynced ?? null,
        ...(site.hold ? { hold: site.hold, holdMessage: site.holdMessage ?? null } : {}),
        ...hostedSiteStateJson(site, siteManager),
      },
    })), null, 2))
    return
  }
  if (sites.length === 0) {
    logger.warn(`Your hosted record has no Sites. ${connectSiteStep(siteManager)}`)
    return
  }
  logger.success(`Found ${plural(sites.length, 'hosted Site', 'hosted Sites')}:`)
  console.log()
  for (const site of sites) {
    console.log(`  ${site.siteUrl} \x1B[90m(${site.siteId})\x1B[0m  hosted sync ${formatHostedSync(site)}`)
    const line = hostedSiteLine(site, siteManager)
    if (line)
      console.log(`    ${line}`)
  }
}

async function runListSites(args: Record<string, unknown>): Promise<void> {
  applyOutputMode(args)
  const authentication = await resolveAuthentication()
  if (authentication._tag === 'Hosted') {
    await runListHostedSites(args, authentication)
    return
  }
  const ctx = await createCommandContext({ needsAuth: true })
  const ownerOnly = Boolean(args['owner-only'])

  if (args['with-sitemaps']) {
    const all = await fetchSitesWithSitemaps(ctx.client!)
    const sites = ownerOnly ? all.filter(s => s.permissionLevel === 'siteOwner') : all
    if (args.json) {
      const enriched = sites.map(s => ({
        ...s,
        sitemapCounts: {
          total: s.sitemaps.length,
          pending: s.sitemaps.filter(sm => sm.isPending).length,
          errored: s.sitemaps.filter(sm => Number(sm.errors) > 0).length,
        },
      }))
      console.log(JSON.stringify(enriched, null, 2))
      return
    }
    if (sites.length === 0) {
      logger.warn(ownerOnly ? 'No owned Sites found' : 'No verified Sites found')
      return
    }
    logger.success(`Found ${ownerOnly ? plural(sites.length, 'owned Site', 'owned Sites') : plural(sites.length, 'verified Site', 'verified Sites')}:`)
    console.log()
    for (const site of sites) {
      const perm = site.permissionLevel === 'siteOwner' ? '\x1B[32m' : '\x1B[90m'
      console.log(`  ${site.siteUrl} ${perm}(${site.permissionLevel})\x1B[0m`)
      for (const sm of site.sitemaps) {
        const pending = sm.isPending ? ' \x1B[33m(pending)\x1B[0m' : ''
        console.log(`    \x1B[90m└─\x1B[0m ${sm.path}${pending}`)
      }
    }
    return
  }

  const all = await ctx.loadSites()
  const sites = ownerOnly ? all.filter(s => s.permissionLevel === 'siteOwner') : all
  if (args.json) {
    console.log(JSON.stringify(sites, null, 2))
    return
  }

  if (sites.length === 0) {
    logger.warn(ownerOnly ? 'No owned Sites found' : 'No verified Sites found')
    return
  }

  logger.success(`Found ${ownerOnly ? plural(sites.length, 'owned Site', 'owned Sites') : plural(sites.length, 'Site', 'Sites')}:`)
  console.log()
  for (const site of sites) {
    const perm = site.permissionLevel === 'siteOwner' ? '\x1B[32m' : '\x1B[90m'
    console.log(`  ${site.siteUrl} ${perm}(${site.permissionLevel})\x1B[0m`)
  }
}

const coverageCommand = defineCommand({
  meta: {
    name: 'coverage',
    description: 'Check recorded hosted analytics coverage for a Site window and optional comparison window (hosted)',
  },
  args: {
    'target': { type: 'positional', required: false, description: 'Site URL or Site ID (or pass --site)' },
    ...HOSTED_ARGS,
    'period': { type: 'string', description: `Window: ${PERIOD_FLAGS.join('|')} (default: 28d)` },
    'start': { type: 'string', description: 'Start date (YYYY-MM-DD)' },
    'end': { type: 'string', description: 'End date (YYYY-MM-DD)' },
    'vs': { type: 'string', description: `Comparison: ${COMPARISON_FLAGS.join('|')} (default: none)` },
    'prev-start': { type: 'string', description: 'Comparison window start date (YYYY-MM-DD)' },
    'prev-end': { type: 'string', description: 'Comparison window end date (YYYY-MM-DD)' },
    'type': { type: 'string', description: `Search type. One of: ${ALL_SEARCH_TYPES.join(',')} (default: web)` },
    ...OUTPUT_ARGS,
  },
  async run({ args }) {
    const { json } = applyOutputMode(args)
    const searchType = parseSearchType(args.type, '--type') ?? 'web'
    if (searchType === 'webMultimodal')
      throw commandLineError('Recorded coverage checks do not support --type webMultimodal.')
    const window = unwrapResult(parseWindowFlags({
      period: args.period ? String(args.period) : undefined,
      vs: args.vs ? String(args.vs) : undefined,
      start: args.start ? String(args.start) : undefined,
      end: args.end ? String(args.end) : undefined,
      prevStart: args['prev-start'] ? String(args['prev-start']) : undefined,
      prevEnd: args['prev-end'] ? String(args['prev-end']) : undefined,
    }, DEFAULT_WINDOW, getLatestGscDate()), windowFlagErrorToException)

    const { client, site, siteManager, searchConsole, recordReason, synced } = await resolveHostedSiteWithTarget(
      args as Record<string, unknown>,
      { name: 'sites coverage', localAlternative: 'run `gscdump store stats --site <site>`' },
      args.target ? String(args.target) : undefined,
    )
    const { data } = await client.getSiteAnalyticsCoverage({
      params: { siteId: site.siteId },
      query: {
        startDate: window.start,
        endDate: window.end,
        ...(window.comparison ? { comparisonStartDate: window.comparison.start, comparisonEndDate: window.comparison.end } : {}),
        searchType,
      },
    })

    if (json) {
      console.log(JSON.stringify({
        siteId: site.siteId,
        siteUrl: site.siteUrl,
        ...data,
        ...(searchConsole ? { searchConsole: siteStateJson(searchConsole, siteManager) } : {}),
      }, null, 2))
      return
    }
    console.log(`${site.siteUrl} (${data.searchType})`)
    console.log(`  Current:    ${data.current.startDate} to ${data.current.endDate} (${data.current.complete ? 'complete' : 'incomplete'})`)
    if (data.comparison)
      console.log(`  Comparison: ${data.comparison.startDate} to ${data.comparison.endDate} (${data.comparison.complete ? 'complete' : 'incomplete'})`)
    if (data.current.complete && data.comparison?.complete !== false)
      return
    if (synced)
      console.log(`  ${coversLine(synced)}`)
    if (recordReason)
      console.log(`  ${recordReason}`)
  },
})

async function resolveHostedOnlyAuth(args: Record<string, unknown>, commandName: string): Promise<HostedAuthentication> {
  const environment = resolveCliEnvironment().values
  const authentication = args['api-key']
    ? parseAuthentication({ _tag: 'Hosted', apiKey: args['api-key'], apiRoot: String(args['api-root'] || environment.GSCDUMP_API_ROOT || 'https://gscdump.com/api') })
    : await resolveAuthentication()
  if (authentication._tag !== 'Hosted') {
    throw stopError({
      code: 'HOSTED_MODE_REQUIRED',
      message: `\`gscdump ${commandName}\` manages Sites on gscdump.com, so it needs Hosted mode. Run \`gscdump auth login --mode hosted\`, or pass --api-key.`,
      nextCommand: 'gscdump auth login --mode hosted',
    })
  }
  if (args['api-root'] && String(args['api-root']).replace(/\/+$/, '') !== authentication.apiRoot)
    throw new Error('The API root changed. Pass --api-key for the new API root.')
  return authentication
}

const availableCommand = defineCommand({
  meta: {
    name: 'available',
    description: 'List Search Console properties available to connect in Hosted mode (hosted)',
  },
  args: {
    'api-root': HOSTED_ARGS['api-root'],
    'api-key': HOSTED_ARGS['api-key'],
    ...OUTPUT_ARGS,
  },
  async run({ args }) {
    const { json } = applyOutputMode(args)
    const authentication = await resolveHostedOnlyAuth(args as Record<string, unknown>, 'sites available')
    const result = await listHostedAvailableProperties(authentication)
    if (json) {
      console.log(JSON.stringify(result, null, 2))
      return
    }
    if (result.properties.length === 0) {
      logger.warn(result.note ?? 'No Search Console properties found for this Google account.')
      return
    }
    logger.success(`${plural(result.properties.length, 'Search Console property', 'Search Console properties')} (${result.sites.used} of ${result.sites.allowance} Hosted Sites used):`)
    console.log()
    for (const prop of result.properties) {
      const state = prop.connected
        ? 'connected'
        : !prop.canConnect
            ? `unverified (${prop.permissionLevel})`
            : prop.estimate
              ? prop.estimate.status
              : 'available'
      console.log(`  ${prop.propertyUrl}  [${prop.propertyType}, ${state}]`)
      if (!prop.connected && prop.canConnect) {
        const hostHint = prop.hostScope === 'domain' ? ` --host ${prop.host}` : ''
        console.log(`    \x1B[90m└─ connect:\x1B[0m gscdump sites connect ${prop.propertyUrl}${hostHint}`)
      }
      if (prop.estimate?.lines.length) {
        for (const line of prop.estimate.lines)
          console.log(`    \x1B[90m└─\x1B[0m ${line}`)
      }
    }
  },
})

function normalizeBareHost(value: string): string | null {
  const normalized = value.trim().toLowerCase().replace(/^\/+|\/+$/g, '').replace(/\.+$/, '')
  if (!normalized || normalized.includes('/'))
    return null
  return URL.parse(`https://${normalized}`)?.hostname === normalized ? normalized : null
}

function isRootProperty(prop: HostedAvailableProperty): boolean {
  if (prop.propertyType !== 'url-prefix')
    return true
  return URL.parse(prop.propertyUrl)?.pathname === '/'
}

const connectCommand = defineCommand({
  meta: {
    name: 'connect',
    description: 'Connect a Search Console property to your hosted gscdump.com record (hosted)',
  },
  args: {
    'property': { type: 'positional', required: true, description: 'Property URL (sc-domain:example.com or https://example.com/) or host (example.com)' },
    'host': { type: 'string', description: 'Exact host to register for a Domain property (defaults to the property host)' },
    'inspect': { type: 'boolean', description: 'Enable or disable automatic URL Inspection (pass --no-inspect to turn off)' },
    'api-root': HOSTED_ARGS['api-root'],
    'api-key': HOSTED_ARGS['api-key'],
    ...OUTPUT_ARGS,
  },
  async run({ args }) {
    const { json } = applyOutputMode(args)
    const authentication = await resolveHostedOnlyAuth(args as Record<string, unknown>, 'sites connect')
    const rawTarget = String(args.property ?? '').trim()
    if (!rawTarget)
      throw commandLineError('Pass a Search Console property URL (sc-domain:example.com or https://example.com/) or host (example.com).')

    let host: string | undefined
    if (args.host !== undefined && String(args.host).trim() !== '') {
      const normalizedFlagHost = normalizeBareHost(String(args.host))
      if (!normalizedFlagHost)
        throw commandLineError(`Invalid --host "${String(args.host)}". Pass a bare hostname such as www.example.com.`)
      host = normalizedFlagHost
    }

    let propertyUrl = rawTarget
    if (/^sc-domain:/i.test(rawTarget)) {
      propertyUrl = `sc-domain:${rawTarget.slice('sc-domain:'.length)}`
    }
    else if (/^https?:\/\//i.test(rawTarget)) {
      if (host)
        throw commandLineError('--host applies only to Domain properties (sc-domain:...), not URL-prefix properties.')
    }
    else {
      // Allow passing a bare host like `example.com`: resolve unambiguously from available properties.
      const normalized = normalizeBareHost(rawTarget)
      if (!normalized)
        throw commandLineError(`Invalid property or host "${rawTarget}". Pass a property URL (sc-domain:example.com or https://example.com/) or a bare host (example.com).`)
      const available = await listHostedAvailableProperties(authentication)
      const matches = available.properties.filter(prop =>
        prop.canConnect
        && isRootProperty(prop)
        && (prop.host.toLowerCase() === normalized
          || (prop.hostScope === 'domain' && normalized.endsWith(`.${prop.host.toLowerCase()}`))),
      )
      if (matches.length === 1) {
        const matched = matches[0]!
        propertyUrl = matched.propertyUrl
        if (matched.hostScope === 'exact') {
          if (host)
            throw commandLineError(`--host applies only to Domain properties, not "${propertyUrl}".`)
        }
        else {
          const matchedHost = matched.host.toLowerCase()
          if (host && host !== matchedHost && !host.endsWith(`.${matchedHost}`))
            throw commandLineError(`--host "${host}" is outside Domain property "${propertyUrl}".`)
          if (!host)
            host = normalized
        }
      }
      else if (matches.length > 1) {
        throw commandLineError(`Multiple Search Console properties match "${rawTarget}": ${matches.map(m => m.propertyUrl).join(', ')}. Pass the exact propertyUrl.`)
      }
      else {
        throw commandLineError(`No connectable Search Console property matches "${rawTarget}". Run \`gscdump sites available\` to list your properties.`)
      }
    }

    const inspectionEnabled = typeof args.inspect === 'boolean' ? args.inspect : undefined
    const result = await connectHostedSite(authentication, {
      propertyUrl,
      ...(host ? { host } : {}),
      ...(inspectionEnabled !== undefined ? { inspectionEnabled } : {}),
    })
    if (json) {
      console.log(JSON.stringify(result, null, 2))
      return
    }
    logger.success(result.message)
    if (result.site.siteId)
      logger.info(`Next: run \`gscdump sites\` to check sync progress for ${result.site.siteId}.`)
  },
})

const listCommand = defineCommand({
  meta: { name: 'list', description: 'List GSC sites (alias of bare `sites`)' },
  args: LIST_ARGS,
  async run({ args }) {
    await runListSites(args as Record<string, unknown>)
  },
})

export const sitesCommand = defineCommand({
  meta: sitesCommandMeta,
  args: LIST_ARGS,
  subCommands: {
    'list': listCommand,
    'available': availableCommand,
    'connect': connectCommand,
    'add': addCommand,
    'delete': deleteCommand,
    'get': getCommand,
    'coverage': coverageCommand,
    'verify-token': verifyTokenCommand,
    'verify': verifyCommand,
    'verify-list': verifyListCommand,
    'verify-get': verifyGetCommand,
    'unverify': unverifyCommand,
  },
  async run({ args }) {
    await runListSites(args as Record<string, unknown>)
  },
})
