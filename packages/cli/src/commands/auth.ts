import type { AccessMode, HostedAccount, HostedAuthentication, KeyIssuer } from '../auth-state'
import type { TokenInfo } from '../token-info'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as waitForPoll } from 'node:timers/promises'
import { isCancel, select } from '@clack/prompts'
import { defineCommand } from 'citty'
import open from 'open'
import { ACCESS_NOT_SET_UP, clearTokens, formatAuthProvenance, getAuth, isStaleServiceAccountPointer, loadServiceAccount, loadTokens, resolveBYOK, resolveServiceAccount, saveTokens } from '../auth'
import { missingRequiredScopes } from '../auth-scopes'
import { clearAuthentication, formatHostedSync, getHostedAccount, hostedAccountWarnings, loadAuthentication, noSitesNextStep, parseAuthentication, parseAuthMode, resolveAuthentication, revokeHostedSession, saveAuthentication, siteManagerOf } from '../auth-state'
import { clearBingCredentials, getBingClient, inspectBingCredentials } from '../bing-auth'
import { authCommandMeta } from '../command-meta'
import { loadConfig, saveConfig } from '../config'
import { resolveCliEnvironment } from '../environment'
import { describeCliError } from '../error-handler'
import { loginWithHostedSession } from '../hosted-auth'
import { cleanText } from '../render/layout'
import { useCliRuntime } from '../runtime'
import { hostedSiteLine, hostedSiteStateJson } from '../site-state'
import { accessTokenFailure, currentAccessToken, fetchTokenInfo, gotNoAnswer } from '../token-info'
import { applyOutputMode, logger, OUTPUT_ARGS, VERSION } from '../utils'
import { runSmokeTest } from './init'
import { adoptCurrentConfigAsProfile, profileNameFromEmail, resolveActiveProfile } from './profile'

const MODE_ARG = { type: 'string' as const, description: 'Access mode: local or hosted' }

function applyAuthMode(args: Record<string, unknown>): void {
  const mode = parseAuthMode(args.mode)
  if (mode)
    useCliRuntime().authModeOverride = mode
}

async function requireLocalAuth(args: Record<string, unknown>): Promise<void> {
  applyAuthMode(args)
  if ((await resolveAuthentication())._tag === 'Hosted')
    throw new Error('Google scopes and token refresh apply to Local mode only. Hosted mode uses a gscdump.com CLI session.')
}

const HOSTED_MODE_NOTE = 'Hosted mode reads your gscdump.com record. Commands that call Google need Local mode.'

/** The one step after a Hosted login. Without a Site, the CLI has nothing to read. */
function loginNextStep(state: HostedAuthentication, siteCount: number, issuer: KeyIssuer | undefined): string {
  return siteCount > 0
    ? 'Next: run `gscdump sites` to see each Site and its sync state.'
    : noSitesNextStep(siteManagerOf(state, issuer))
}

/** What Hosted mode can run. Every other Google command needs Local mode. */
export const HOSTED_COMMANDS = [
  'sites',
  'sites available',
  'sites connect',
  'sites coverage',
  'fleet',
  'annotations',
  'query',
  'sql',
  'analyze',
  'report',
  'sitemaps current',
  'sitemaps history',
  'sitemaps membership',
  'sitemaps lastmod',
  'sitemaps export',
  'sitemaps visibility',
  'indexing urls',
  'indexing inspect',
  'indexing summary',
  'indexing watch',
  'indexing canonical-mismatches',
  'indexing diagnostics',
  'indexing transitions',
  'indexing indexnow',
  'bing login',
  'bing sites',
  'bing status',
  'bing dump',
  'bing query',
  'bing totals',
  'bing sitemaps submit',
  'bing inspect',
  'bing verify',
] as const

function cliSessionUserAgent(): string {
  return `gscdump-cli/${VERSION} (${os.platform()} ${os.arch()})`.slice(0, 120)
}

/** True when a human can answer interactive prompts. Pipes, CI, and agents cannot. */
export function isInteractiveTty(runtime = useCliRuntime()): boolean {
  return process.stdin.isTTY === true && process.stdout.isTTY === true && !runtime.environment.CI
}

export async function promptAccessMode(): Promise<AccessMode> {
  const answer = await select({
    message: 'Choose an access mode',
    options: [
      { value: 'hosted' as const, label: 'Hosted (gscdump.com)', hint: 'Free during beta; no Google Cloud setup needed' },
      { value: 'local' as const, label: 'Local (your own Google credentials)', hint: 'Service account or Desktop OAuth client' },
    ],
  })
  if (isCancel(answer))
    // eslint-disable-next-line no-restricted-syntax -- the user cancelled the prompt, so there is nothing to report
    process.exit(1)
  return answer
}

async function findReusableHostedSession(normalizedApiRoot: string): Promise<{ state: HostedAuthentication, account: HostedAccount } | null> {
  const existing = await loadAuthentication().catch(() => null)
  if (existing?._tag !== 'Hosted' || existing.apiRoot.replace(/\/+$/, '') !== normalizedApiRoot)
    return null
  try {
    return { state: existing, account: await getHostedAccount(existing) }
  }
  catch (error: unknown) {
    if (!refusesHostedCredentials(error))
      throw error
    return null
  }
}

export async function loginHosted(args: Record<string, unknown>): Promise<{ siteCount: number, email: string }> {
  const runtime = useCliRuntime()
  const env = runtime.environment
  const json = Boolean(args.json)
  const force = Boolean(args.force)
  const apiKey = String(args['api-key'] ?? env.GSCDUMP_API_KEY ?? '')
  const apiRoot = String(args['api-root'] ?? env.GSCDUMP_API_ROOT ?? 'https://gscdump.com/api')
  const normalizedApiRoot = apiRoot.replace(/\/+$/, '')
  const existing = !apiKey && !force ? await findReusableHostedSession(normalizedApiRoot) : null
  const reused = existing !== null
  let state: HostedAuthentication
  let account: HostedAccount
  if (existing) {
    state = existing.state
    account = existing.account
  }
  else {
    if (!apiKey) {
      if (normalizedApiRoot !== 'https://gscdump.com/api')
        throw new Error('Browser login uses gscdump.com. Supply --api-key for a custom API root.')
      const sessionId = await loginWithHostedSession({
        request: fetch,
        now: Date.now,
        wait: waitForPoll,
        userAgent: cliSessionUserAgent(),
        authorize: async (url, expiresInSeconds) => {
          const prompt = `Open this URL to link the CLI to gscdump.com:\n${url}\nApprove within ${Math.round(expiresInSeconds / 60)} minutes. Waiting for browser approval...`
          if (json)
            console.error(prompt)
          else
            logger.info(prompt)
          if (args.browser !== false)
            await open(url).catch((error: Error) => logger.warn(`Browser could not open: ${error.message}. Open the URL above.`))
        },
      })
      const parsed = parseAuthentication({ _tag: 'Hosted', apiRoot, sessionId })
      if (parsed._tag !== 'Hosted')
        throw new Error('Hosted login did not return a CLI session.')
      state = parsed
    }
    else {
      const parsed = parseAuthentication({
        _tag: 'Hosted',
        apiKey,
        apiRoot,
      })
      if (parsed._tag !== 'Hosted')
        throw new Error('Hosted login needs a gscdump user API key.')
      state = parsed
    }
    account = await getHostedAccount(state)
    await saveAuthentication(state)
  }
  const manager = siteManagerOf(state, account.issuer)
  const nextStep = loginNextStep(state, account.sites.length, account.issuer)
  const warnings = hostedAccountWarnings(account, manager)
  if (json) {
    console.log(JSON.stringify({
      authenticated: true,
      ...(reused ? { reused: true } : {}),
      mode: 'hosted',
      account: account.user.email,
      apiRoot: state.apiRoot,
      ...(account.hostedAccess !== undefined ? { hostedAccess: account.hostedAccess } : {}),
      ...(account.accountStatus ? { accountStatus: account.accountStatus } : {}),
      sites: account.sites.map(site => ({
        siteId: site.siteId,
        siteUrl: site.siteUrl,
        ...(site.hold ? { hold: site.hold, holdMessage: site.holdMessage ?? null } : {}),
      })),
      ...(warnings.length > 0 ? { warnings } : {}),
      nextStep,
    }, null, 2))
  }
  else {
    const email = cleanText(account.user.email)
    if (reused) {
      const replaceHint = 'apiKey' in state ? 'Pass --api-key to replace it.' : 'Pass --force to re-authenticate.'
      logger.success(`Already signed in as ${email} (Hosted mode). ${replaceHint}`)
    }
    else {
      logger.success(`Hosted mode saved for ${email}`)
    }
    for (const warning of warnings)
      logger.warn(warning)
    logger.info(HOSTED_MODE_NOTE)
    logger.info(nextStep)
    if (account.sites.length === 0 && manager._tag === 'gscdump')
      logger.info('Or connect a Site from the terminal: `gscdump sites available` then `gscdump sites connect <property>`.')
  }
  return { siteCount: account.sites.length, email: account.user.email }
}

/**
 * Resolve the effective live access token (BYOK takes precedence over saved
 * tokens) and pull tokeninfo + parsed scopes + the missing-scopes diff.
 * Returns null token when nothing is configured.
 */
async function resolveLiveAuthState(): Promise<{
  serviceAccount: Awaited<ReturnType<typeof resolveServiceAccount>> | Error
  byok: ReturnType<typeof resolveBYOK>
  tokens: Awaited<ReturnType<typeof loadTokens>>
  liveToken: string | null
  /** Set only when Google confirmed the token. */
  tokenInfo: TokenInfo | null
  /** False when Google refused the credentials, or when none exist. Null when Google did not answer. */
  authenticated: boolean | null
  /** Why the credentials are not confirmed, or null. */
  failure: string | null
  scopes: string[]
  missing: string[]
}> {
  const tokens = await loadTokens()
  // Match command credential precedence, including its stale-pointer fallback.
  const serviceAccount = await resolveServiceAccount().catch((error: unknown) => isStaleServiceAccountPointer(error) ? null : error instanceof Error ? error : new Error(String(error)))
  const byok = serviceAccount ? null : resolveBYOK()
  // Refresh saved credentials first: an expired saved token would fail
  // tokeninfo even though the credentials still work.
  const source = serviceAccount ?? byok ?? (tokens ? await getAuth({ interactive: false }).catch((error: unknown) => error instanceof Error ? error : new Error(String(error))) : null)
  const current = source === null
    ? null
    : source instanceof Error
      ? accessTokenFailure(source)
      : await currentAccessToken(source)
  const liveToken = current?.kind === 'token' ? current.token : null
  const checked = current?.kind === 'token' ? await fetchTokenInfo(current.token) : current
  const tokenInfo = checked?.kind === 'valid' ? checked.info : null
  const authenticated = checked?.kind === 'unreachable' ? null : tokenInfo !== null
  const failure = checked && checked.kind !== 'valid' ? checked.detail : null
  const scopes = tokenInfo?.scope ? tokenInfo.scope.split(/\s+/).filter(Boolean) : []
  const missing = missingRequiredScopes(scopes)
  // A refresh above may have saved new tokens; report those.
  const savedTokens = tokens && !byok ? await loadTokens() : tokens

  return { serviceAccount, byok, tokens: savedTokens, liveToken, tokenInfo, authenticated, failure, scopes, missing }
}

/** gscdump.com answered, and it refuses the credentials. Any other failure says nothing about them. */
function refusesHostedCredentials(error: unknown): boolean {
  const { statusCode } = error as { statusCode?: unknown }
  return statusCode === 401 || statusCode === 403
}

/** Is the local Bing client signed in? Null when Bing did not answer. */
async function checkBing(): Promise<boolean | null> {
  return getBingClient()
    .then(client => client.getUserSites({ signal: AbortSignal.timeout(10_000) }))
    .then(
      result => result.ok || (result.error._tag === 'ProviderUnavailable' || result.error._tag === 'Throttled' ? null : false),
      (error: unknown) => gotNoAnswer(error) ? null : false,
    )
}

async function runStatus(args: Record<string, unknown>): Promise<void> {
  const { json } = applyOutputMode(args)
  applyAuthMode(args)
  const authentication = await resolveAuthentication()
  if (authentication._tag === 'Hosted') {
    // A hosted failure is a status result, not a command crash: report it
    // like the local branch reports a failed provider verification.
    const account = await getHostedAccount(authentication).then(
      value => ({ _tag: 'Ok' as const, value }),
      (error: unknown) => ({ _tag: 'Err' as const, refused: refusesHostedCredentials(error), detail: describeCliError(error).message }),
    )
    if (account._tag === 'Err') {
      if (json) {
        // Null means that nobody checked the credentials. Signing in again then changes nothing.
        console.log(JSON.stringify({ authenticated: account.refused ? false : null, mode: 'hosted', apiRoot: authentication.apiRoot, error: account.detail }, null, 2))
      }
      else {
        logger.warn(`Hosted status check failed: ${account.detail}`)
        logger.info(`API: ${authentication.apiRoot}`)
        logger.info(!account.refused
          ? 'gscdump.com did not check your credentials. Check your connection, then run `gscdump auth status` again.'
          : 'sessionId' in authentication
            ? 'Run `gscdump auth login --mode hosted` again.'
            : 'Fix the API key, then run `gscdump auth status` again.')
      }
      return
    }
    const sites = account.value.sites
    const siteManager = siteManagerOf(authentication, account.value.issuer)
    const warnings = hostedAccountWarnings(account.value, siteManager)
    if (json) {
      console.log(JSON.stringify({
        authenticated: true,
        mode: 'hosted',
        account: account.value.user.email,
        apiRoot: authentication.apiRoot,
        ...(account.value.hostedAccess !== undefined ? { hostedAccess: account.value.hostedAccess } : {}),
        ...(account.value.accountStatus ? { accountStatus: account.value.accountStatus } : {}),
        sites: sites.map(site => ({ siteId: site.siteId, siteUrl: site.siteUrl })),
        hostedSync: sites.map(site => ({
          siteUrl: site.siteUrl,
          syncStatus: site.syncStatus ?? null,
          syncProgress: site.syncProgress ?? null,
          oldestDateSynced: site.oldestDateSynced ?? null,
          newestDateSynced: site.newestDateSynced ?? null,
          ...(site.hold ? { hold: site.hold, holdMessage: site.holdMessage ?? null } : {}),
          ...hostedSiteStateJson(site, siteManager),
        })),
        ...(warnings.length > 0 ? { warnings } : {}),
        commands: HOSTED_COMMANDS,
      }, null, 2))
    }
    else {
      logger.success(`Hosted mode: ${account.value.user.email}`)
      for (const warning of warnings)
        logger.warn(warning)
      console.log(`  API: ${authentication.apiRoot}`)
      console.log(`  Sites: ${sites.length}`)
      for (const site of sites) {
        console.log(`    ${site.siteUrl}  ${formatHostedSync(site)}`)
        const line = hostedSiteLine(site, siteManager)
        if (line)
          console.log(`      ${line}`)
      }
      if (sites.length === 0)
        console.log(`  ${noSitesNextStep(siteManager)}`)
      console.log(`  ${HOSTED_MODE_NOTE}`)
      console.log(`  Hosted commands: ${HOSTED_COMMANDS.join(', ')}`)
    }
    return
  }
  const { serviceAccount, byok, tokens, tokenInfo, authenticated: googleAuthenticated, failure, scopes, missing } = await resolveLiveAuthState()
  const bingCredentials = await inspectBingCredentials()
  // A failed Bing token refresh or verification is a status result, not a
  // command crash: it surfaces as bing.authenticated plus a warning below.
  const bingConfigured = bingCredentials._tag !== 'Missing'
  const bing = {
    configured: bingConfigured,
    authenticated: bingConfigured ? await checkBing() : false,
    source: bingCredentials._tag === 'Missing' ? null : bingCredentials._tag,
  }
  const byokKind = byok
    ? typeof byok === 'string' ? 'access-token' : 'refresh-token'
    : null

  if (json) {
    console.log(JSON.stringify({
      // Null only when a provider did not answer and no other one confirmed its credentials.
      authenticated: googleAuthenticated || bing.authenticated || (googleAuthenticated === null || bing.authenticated === null ? null : false),
      mode: 'local',
      googleAuthenticated,
      googleError: failure,
      bing,
      source: serviceAccount ? 'service-account' : byok ? 'env' : tokens ? 'saved-tokens' : null,
      envCredential: byokKind,
      scopes,
      tokenAccount: tokenInfo?.email ?? null,
      tokens: tokens
        ? {
            hasAccessToken: !!tokens.access_token,
            hasRefreshToken: !!tokens.refresh_token,
            expiry: tokens.expiry_date ? new Date(tokens.expiry_date).toISOString() : null,
            expired: tokens.expiry_date ? tokens.expiry_date < Date.now() : null,
          }
        : null,
    }, null, 2))
    return
  }

  if (bing.authenticated)
    logger.success(`Bing authenticated locally (${bing.source})`)
  else if (bing.authenticated === null)
    logger.warn('Bing did not answer, so its credentials are not checked. Try again later.')
  else if (bing.configured)
    logger.warn('Bing credentials failed verification. Run `gscdump bing login` again.')

  const reportScopes = (): void => {
    if (scopes.length === 0)
      return
    console.log(`  Scopes:`)
    for (const s of scopes)
      console.log(`    \x1B[90m└─\x1B[0m ${s}`)
    if (missing.length > 0) {
      console.log(`  \x1B[33mMissing scopes:\x1B[0m`)
      for (const s of missing)
        console.log(`    \x1B[90m└─\x1B[0m ${s}`)
      console.log(`  \x1B[90mRun \`gscdump auth login --force\` to re-consent.\x1B[0m`)
    }
  }

  const unchecked = googleAuthenticated === null
    ? `Google did not check your credentials: ${failure}. Check your connection, then run \`gscdump auth status\` again.`
    : null

  if (serviceAccount) {
    if (googleAuthenticated)
      logger.success('Authenticated (service account)')
    else if (unchecked)
      logger.warn(unchecked)
    else
      logger.warn(`Service-account credentials failed verification: ${failure}`)
    if (tokenInfo?.email)
      console.log(`  Account:       ${tokenInfo.email}`)
    reportScopes()
    return
  }

  if (byok) {
    if (googleAuthenticated)
      logger.success(`Authenticated with environment credentials (${byokKind})`)
    else if (unchecked)
      logger.warn(unchecked)
    else
      logger.warn(`Environment credentials (${byokKind}) failed verification: ${failure}`)
    if (tokenInfo?.email)
      console.log(`  Account:       ${tokenInfo.email}`)
    reportScopes()
    return
  }

  if (!tokens) {
    if (bing.authenticated) {
      logger.info('Google credentials are missing. Run `gscdump auth login --mode local` to connect Google.')
      return
    }
    logger.warn(ACCESS_NOT_SET_UP)
    return
  }

  const hasAccess = !!tokens.access_token
  const hasRefresh = !!tokens.refresh_token
  const expiry = tokens.expiry_date ? new Date(tokens.expiry_date) : null
  const isExpired = expiry && expiry < new Date()

  if (googleAuthenticated)
    logger.success('Authenticated (saved tokens)')
  else if (unchecked)
    logger.warn(unchecked)
  else
    logger.warn(`Saved credentials failed verification: ${failure}. Run \`gscdump auth login\` to sign in again.`)
  console.log()
  console.log(`  Access token:  ${hasAccess ? '\x1B[32mpresent\x1B[0m' : '\x1B[31mmissing\x1B[0m'}`)
  console.log(`  Refresh token: ${hasRefresh ? '\x1B[32mpresent\x1B[0m' : '\x1B[31mmissing\x1B[0m'}`)
  if (expiry) {
    const status = isExpired ? '\x1B[33mexpired\x1B[0m' : '\x1B[32mvalid\x1B[0m'
    console.log(`  Expires:       ${expiry.toISOString()} (${status})`)
  }
  if (tokenInfo?.email)
    console.log(`  Account:       ${tokenInfo.email}`)
  reportScopes()
}

const statusCommand = defineCommand({
  meta: authCommandMeta.status,
  args: {
    ...OUTPUT_ARGS,
    mode: MODE_ARG,
  },
  async run({ args }) {
    await runStatus(args as Record<string, unknown>)
  },
})

const refreshCommand = defineCommand({
  meta: {
    name: 'refresh',
    description: 'Force-refresh saved OAuth tokens (no-op for environment credentials)',
  },
  args: {
    ...OUTPUT_ARGS,
    mode: MODE_ARG,
  },
  async run({ args }) {
    applyOutputMode(args)
    await requireLocalAuth(args)
    if (resolveBYOK()) {
      logger.info('Environment credentials found. The SDK refreshes them for each call.')
      return
    }
    const tokens = await loadTokens()
    if (!tokens?.refresh_token)
      throw new Error('No saved refresh token. Run `gscdump auth login`.')
    // Force expiry so authenticate() runs the refresh path.
    await saveTokens({ ...tokens, expiry_date: 1 })
    const client = await getAuth({ interactive: false }).catch((e: Error) => {
      throw new Error(`Refresh failed: ${e.message}`, { cause: e })
    })
    const refreshed = client.credentials
    if (refreshed?.access_token)
      logger.success('Token refreshed')
    else
      logger.warn('Refresh completed but no new access token returned')
  },
})

const loginCommand = defineCommand({
  meta: authCommandMeta.login,
  args: {
    ...OUTPUT_ARGS,
    'mode': MODE_ARG,
    'api-key': { type: 'string', description: 'gscdump user API key for Hosted mode; defaults to GSCDUMP_API_KEY' },
    'api-root': { type: 'string', description: 'Hosted API root; defaults to GSCDUMP_API_ROOT or https://gscdump.com/api' },
    'force': { type: 'boolean', alias: 'f', default: false, description: 'Re-authenticate even if saved credentials are still valid' },
    'browser': { type: 'boolean', default: true, description: 'Open the authorization URL automatically. Pass --no-browser to open it yourself.' },
    'service-account': { type: 'string', description: 'Path to a service-account JSON key (skips OAuth)' },
  },
  async run({ args }) {
    applyOutputMode(args)
    const runtime = useCliRuntime()
    const requestedMode = parseAuthMode(args.mode) ?? runtime.authModeOverride ?? parseAuthMode(runtime.environment.GSCDUMP_AUTH_MODE)
    if (requestedMode === 'hosted' || (!requestedMode && (args['api-key'] || (await resolveAuthentication())._tag === 'Hosted'))) {
      await loginHosted(args)
      return
    }
    const byok = resolveBYOK()
    const cliEnv = resolveCliEnvironment()
    if (!requestedMode && !args['service-account'] && !args.force && !args.json && !byok && !cliEnv.clientId && !cliEnv.clientSecret && !cliEnv.serviceAccountPath && isInteractiveTty(runtime)) {
      const existingConfig = await loadConfig()
      const existingTokens = await loadTokens()
      if (!existingConfig.clientId && !existingConfig.clientSecret && !existingConfig.serviceAccountPath && !existingTokens) {
        const chosen = await promptAccessMode()
        if (chosen === 'hosted') {
          await loginHosted(args)
          return
        }
      }
    }
    if (byok && !args.force) {
      await saveAuthentication({ _tag: 'Local' })
      logger.info('Google credentials found in the environment. No login is needed. Pass --force to log in again.')
      return
    }
    // Service-account "login" is just persisting which file to use; tokens
    // are minted on-demand by the JWT client.
    if (args['service-account']) {
      const saPath = path.resolve(String(args['service-account']))
      const jwt = await loadServiceAccount(saPath).catch((e: Error) => {
        throw new Error(`Service-account load failed: ${e.message}`, { cause: e })
      })
      // Smoke-test the credentials by minting a token.
      await jwt.authorize().catch((e: Error) => {
        throw new Error(`Service-account auth failed: ${e.message}`, { cause: e })
      })
      const config = await loadConfig()
      config.serviceAccountPath = saPath
      await saveConfig(config)
      await saveAuthentication({ _tag: 'Local' })
      logger.success(`Service-account verified: ${(jwt as any).email ?? 'OK'}`)
      logger.info(`Saved path to config: ${saPath}`)
      return
    }
    const oauth = await getAuth({ interactive: true, noBrowser: args.browser === false, force: Boolean(args.force) }).catch((e: Error) => {
      throw new Error(`Login failed: ${e.message}`, { cause: e })
    })
    logger.success('Logged in')

    // Smoke-test: catch project-level misconfig (API not enabled, missing
    // scopes) here rather than letting the user discover it on first query.
    await runSmokeTest(oauth)
    await saveAuthentication({ _tag: 'Local' })

    // Auto-adopt: if no profile was active, derive one from the Google account
    // email so subsequent runs are scoped per-account without manual setup.
    if (!resolveActiveProfile()) {
      const tokens = await loadTokens()
      const verified = tokens?.access_token ? await fetchTokenInfo(tokens.access_token) : null
      if (verified?.kind === 'valid' && verified.info.email) {
        const name = profileNameFromEmail(verified.info.email)
        const dir = await adoptCurrentConfigAsProfile(name).catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error)
          logger.warn(`Login succeeded, but the config could not be moved into profile "${name}": ${message}`)
          return null
        })
        if (dir)
          logger.success(`Saved as profile "${name}" (active)`)
      }
    }

    // After login, show the full provenance breakdown — surfaces the common
    // footgun where stale BYOK environment variables shadow the
    // tokens we just saved.
    if (resolveBYOK()) {
      console.log()
      console.log(await formatAuthProvenance())
    }
  },
})

const logoutCommand = defineCommand({
  meta: authCommandMeta.logout,
  args: {
    ...OUTPUT_ARGS,
  },
  async run({ args }) {
    applyOutputMode(args)
    // Revocation is best-effort: an offline host, a 5xx, an already-revoked
    // session, or unreadable saved state must never leave local credentials
    // on disk. Local state is cleared unconditionally below.
    await resolveAuthentication()
      .then(authentication => authentication._tag === 'Hosted' ? revokeHostedSession(authentication) : undefined)
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        logger.warn(`Hosted session revocation failed (${message}). Saved credentials are still cleared.`)
      })
    await clearTokens()
    await clearBingCredentials()
    await clearAuthentication()
    const config = await loadConfig()
    if (config.serviceAccountPath) {
      delete config.serviceAccountPath
      await saveConfig(config)
      logger.info('Cleared saved service-account path')
    }
  },
})

const scopesCommand = defineCommand({
  meta: {
    name: 'scopes',
    description: 'Print granted OAuth scopes (one per line); exits 1 if any required scope is missing',
  },
  args: {
    ...OUTPUT_ARGS,
    mode: MODE_ARG,
  },
  async run({ args }) {
    const { json } = applyOutputMode(args)
    await requireLocalAuth(args)
    const { liveToken, scopes, missing } = await resolveLiveAuthState()

    if (!liveToken) {
      if (json) {
        console.log(JSON.stringify({ scopes: [], missing: null }, null, 2))
      }
      else {
        logger.error('Not authenticated')
      }
      // eslint-disable-next-line no-restricted-syntax -- the result above is printed; exit 1 marks it failed
      process.exit(1)
    }

    if (json) {
      console.log(JSON.stringify({ scopes, missing }, null, 2))
    }
    else {
      for (const s of scopes)
        console.log(s)
    }
    if (missing.length > 0)
      // eslint-disable-next-line no-restricted-syntax -- the scopes are printed; exit 1 marks missing scopes
      process.exit(1)
  },
})

export const authCommand = defineCommand({
  meta: authCommandMeta.auth,
  args: {
    ...OUTPUT_ARGS,
    mode: MODE_ARG,
  },
  subCommands: {
    status: statusCommand,
    login: loginCommand,
    logout: logoutCommand,
    refresh: refreshCommand,
    scopes: scopesCommand,
  },
  // No subcommand: show status (the most common intent).
  async run({ args }) {
    await runStatus(args as Record<string, unknown>)
  },
})

export { loginCommand, logoutCommand, statusCommand }
