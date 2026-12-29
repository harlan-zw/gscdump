import type { OpenAdapter, OpenedTarget, OpenSiteEntry } from '@gscdump/sdk/open'
import { createHostedOpenAdapter, hostOfSiteUrl, inclusiveDayCount, OPEN_ITEMS_MAX, OPEN_MAX_DAYS, OPEN_TARGETS_MAX, openTargets } from '@gscdump/sdk/open'
import { createGscdumpV1Client } from '@gscdump/sdk/v1'
import { defineCommand } from 'citty'
import { getHostedAccount, hostedCredential, parseAuthentication, resolveAuthentication } from '../auth-state'
import { openCommandMeta } from '../command-meta'
import { createCommandContext } from '../context'
import { resolveCliEnvironment } from '../environment'
import { hostedRequestContext } from '../hosted-context'
import { createLocalOpenAdapter } from '../open-local'
import { commandLineError } from '../stop'
import { ALL_SEARCH_TYPES, applyOutputMode, OUTPUT_ARGS, parseIntegerOption, parseSearchType } from '../utils'

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value))
    return false
  const [year, month, day] = value.split('-').map(Number)
  const utc = new Date(Date.UTC(year!, month! - 1, day!))
  return utc.getUTCFullYear() === year && utc.getUTCMonth() === month! - 1 && utc.getUTCDate() === day
}

async function resolveOpenAdapter(args: Record<string, unknown>): Promise<{ adapter: OpenAdapter, mode: 'hosted' | 'local' }> {
  const environment = resolveCliEnvironment().values
  const authentication = args['api-key']
    ? parseAuthentication({ _tag: 'Hosted', apiKey: args['api-key'], apiRoot: String(args['api-root'] || environment.GSCDUMP_API_ROOT || 'https://gscdump.com/api') })
    : await resolveAuthentication()

  if (authentication._tag === 'Hosted') {
    if (args['api-root'] && String(args['api-root']).replace(/\/+$/, '') !== authentication.apiRoot)
      throw new Error('The API root changed. Pass --api-key for the new API root.')
    const client = createGscdumpV1Client({
      apiRoot: authentication.apiRoot,
      credential: hostedCredential(authentication),
      requestContext: hostedRequestContext(environment),
    })
    const adapter = createHostedOpenAdapter({
      client,
      listSites: async () => {
        const account = await getHostedAccount(authentication)
        return account.sites.map((site): OpenSiteEntry => ({
          siteId: site.siteId,
          siteUrl: site.siteUrl,
          host: hostOfSiteUrl(site.siteUrl),
          syncStatus: site.syncStatus ?? null,
          oldestDateSynced: site.oldestDateSynced ?? null,
          newestDateSynced: site.newestDateSynced ?? null,
          hold: site.hold ?? null,
          holdMessage: site.holdMessage ?? null,
          dataStates: site.dataStates,
        }))
      },
    })
    return { adapter, mode: 'hosted' }
  }

  const ctx = await createCommandContext({ needsStore: true })
  return { adapter: createLocalOpenAdapter({ store: ctx.store! }), mode: 'local' }
}

export interface RunOpenCommandOptions {
  adapter: OpenAdapter
  targets: readonly string[]
  at?: string
  days?: number
  startDate?: string
  endDate?: string
  searchType?: import('@gscdump/contracts').GscSearchType
  json?: boolean
  surface?: 'cli' | 'mcp'
}

export async function runOpenWithAdapter(opts: RunOpenCommandOptions): Promise<{ opened: OpenedTarget[], exitCode: number, output: string }> {
  const opened = await openTargets(opts.adapter, {
    targets: opts.targets,
    at: opts.at,
    days: opts.days,
    startDate: opts.startDate,
    endDate: opts.endDate,
    searchType: opts.searchType,
    surface: opts.surface ?? 'cli',
  })
  const anyOpened = opened.some(entry => entry._tag === 'Opened')
  const exitCode = anyOpened ? 0 : 1
  const output = opts.json
    ? JSON.stringify({
        mode: opts.adapter.mode,
        targets: opened,
      }, null, 2)
    : opened.map(entry => entry.text).join('\n\n')
  return { opened, exitCode, output }
}

export const openCommand = defineCommand({
  meta: openCommandMeta,
  args: {
    'targets': {
      type: 'positional',
      required: false,
      description: '1 to 20 targets (sites, example.com, example.com:clicks|daily|pages|queries|indexing|sitemaps|bing|tables, or https://example.com/path)',
    },
    'days': {
      type: 'string',
      description: `Default window length in days (1 to ${OPEN_MAX_DAYS}, default: 28)`,
    },
    'start': {
      type: 'string',
      description: 'Start date (YYYY-MM-DD, paired with --end)',
    },
    'end': {
      type: 'string',
      description: 'End date (YYYY-MM-DD, paired with --start)',
    },
    'type': {
      type: 'string',
      description: `Search type. One of: ${ALL_SEARCH_TYPES.join(',')} (default: web)`,
    },
    'at': {
      type: 'string',
      description: 'List target to look up exact URLs/paths in (for example example.com:indexing)',
    },
    'api-root': {
      type: 'string',
      description: 'Hosted API root; defaults to the saved Hosted mode or https://gscdump.com/api',
    },
    'api-key': {
      type: 'string',
      description: 'Hosted API key; defaults to GSCDUMP_API_KEY',
    },
    ...OUTPUT_ARGS,
  },
  async run({ args }) {
    const { json } = applyOutputMode(args)
    const positionals = ((args._ as string[] | undefined) ?? []).map(String).filter(Boolean)
    const targets = positionals.length > 0
      ? positionals
      : (typeof args.targets === 'string' && args.targets.trim() ? [args.targets.trim()] : [])
    const at = args.at ? String(args.at).trim() : undefined
    const max = at ? OPEN_ITEMS_MAX : OPEN_TARGETS_MAX

    if (targets.length === 0)
      throw commandLineError('Pass at least one target, for example `gscdump open sites`, `gscdump open example.com`, or `gscdump open example.com:pages`.')
    if (targets.length > max)
      throw commandLineError(`One call takes up to ${max} ${at ? 'items' : 'targets'}. Received ${targets.length}.`)

    const days = parseIntegerOption(args.days, '--days')
    if (days !== undefined && (days < 1 || days > OPEN_MAX_DAYS))
      throw commandLineError(`--days must be between 1 and ${OPEN_MAX_DAYS}.`)

    const startDate = args.start ? String(args.start).trim() : undefined
    const endDate = args.end ? String(args.end).trim() : undefined
    if (Boolean(startDate) !== Boolean(endDate))
      throw commandLineError('Provide both --start and --end together.')
    if (startDate && !isValidIsoDate(startDate))
      throw commandLineError('Invalid --start date. Use a valid YYYY-MM-DD calendar date.')
    if (endDate && !isValidIsoDate(endDate))
      throw commandLineError('Invalid --end date. Use a valid YYYY-MM-DD calendar date.')
    if (startDate && endDate && startDate > endDate)
      throw commandLineError('--end must be on or after --start.')
    if (startDate && endDate && inclusiveDayCount(startDate, endDate) > OPEN_MAX_DAYS)
      throw commandLineError(`--start to --end can span at most ${OPEN_MAX_DAYS} days.`)

    const searchType = parseSearchType(args.type, '--type') ?? 'web'
    const { adapter } = await resolveOpenAdapter(args as Record<string, unknown>)

    const result = await runOpenWithAdapter({
      adapter,
      targets,
      at,
      days,
      startDate,
      endDate,
      searchType,
      json,
      surface: 'cli',
    })
    console.log(result.output)
    if (result.exitCode !== 0)
      throw new Error('No requested target could be opened.')
  },
})
