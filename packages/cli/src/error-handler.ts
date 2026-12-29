import type { AnalysisError } from '@gscdump/analysis/errors'
import type { RecordReadRefusal } from '@gscdump/contracts'
import type { EngineError } from '@gscdump/engine/errors'
import type { GscError } from 'gscdump/errors'
import type { QueryError } from 'gscdump/query'
import type { JsonError, StopDetails } from './stop'
import { isAnalysisError } from '@gscdump/analysis/errors'
import { parseRecordReadRefusal } from '@gscdump/contracts'
import { isEngineError } from '@gscdump/engine/errors'
import { classifyError } from 'gscdump/errors'
import { isQueryError } from 'gscdump/query'
import { isUsageError } from './command-registry'
import { describeHostedError, describeRecordReadRefusal } from './hosted-query'
import { HOSTED_SESSION_EXPIRED, hostedV1UnauthorizedStop, isHostedV1Error, isServerText, isSessionExpiredError } from './hosted-session'
import { quotaStopOf } from './quota-ledger'
import { cleanText, quotedText } from './render/layout'
import { useCliRuntime } from './runtime'
import { isUserStop, stopDetailsOf } from './stop'

const QUOTA_MESSAGE_RE = /quota|rate\s*limit/i
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1B\[[0-9;]*m/g

/** Next step for a classified Google API failure, or '' when the message says enough. */
function suggestionForGscError(error: GscError): string {
  switch (error.kind) {
    case 'auth-expired':
      return 'Run `gscdump auth login` to sign in again.'
    case 'permission-denied':
      return 'Check that this Google account is a full user or owner of the Site. Run `gscdump sites` to see your Sites.'
    case 'rate-limited': {
      const retryIn = error.retryAfter ? `${error.retryAfter}s` : 'a few minutes'
      if (!QUOTA_MESSAGE_RE.test(error.message))
        return `Google rate limited the request. Try again in ${retryIn}.`
      return error.message.includes('Indexing API')
        ? 'The Indexing API quota is used up (about 200 per day). Try again tomorrow.'
        : `A Google quota or rate limit was reached. Try again in ${retryIn}.`
    }
    case 'not-found':
    case 'validation':
    case 'storage':
    case 'transport':
      return ''
  }
}

/**
 * The errors-as-values refactor in `gscdump`/`@gscdump/engine`/`@gscdump/analysis`
 * stashes the typed union on the thrown `Error` under a per-package key
 * (`.queryError` / `.engineError` / `.analysisError`) when a `*Result` core is
 * collapsed back to a throw. The CLI is the end consumer: it reads those typed
 * `kind`s here to print an actionable next step instead of string-matching a
 * message. We accept either the bare value (a `Result.error` handed up directly)
 * or the wrapped `Error` carrying it.
 */
function extractQueryError(error: unknown): QueryError | null {
  if (isQueryError(error))
    return error
  const tagged = (error as { queryError?: unknown } | null)?.queryError
  return isQueryError(tagged) ? tagged : null
}

function extractEngineError(error: unknown): EngineError | null {
  if (isEngineError(error))
    return error
  const tagged = (error as { engineError?: unknown } | null)?.engineError
  return isEngineError(tagged) ? tagged : null
}

function extractAnalysisError(error: unknown): AnalysisError | null {
  if (isAnalysisError(error))
    return error
  const tagged = (error as { analysisError?: unknown } | null)?.analysisError
  // A required step that failed often wraps an EngineError as its `cause`;
  // surface that hint too, so a degraded report points at the real fix.
  return isAnalysisError(tagged) ? tagged : null
}

/**
 * Next-step hint for a modelled upstream failure, keyed off its discriminant.
 * Returns '' when the generic formatter already says enough. Centralised here so
 * every error the shell reports benefits without per-command branching.
 */
function suggestionForTypedError(error: unknown): string {
  const query = extractQueryError(error)
  if (query) {
    switch (query.kind) {
      case 'unresolvable-dataset':
        return 'This breakdown spans separate stored tables. Re-run with --live to compute it from the GSC API.'
      case 'unsupported-capability':
        return `The local engine lacks the "${query.capability}" capability for ${query.context}. Re-run with --live.`
      case 'missing-date-range':
        return 'Add a date range, e.g. --start YYYY-MM-DD --end YYYY-MM-DD.'
      case 'invalid-row-limit':
      case 'invalid-start-row':
      case 'invalid-data-state':
      case 'invalid-aggregation-type':
      case 'invalid-builder-state':
        return ''
    }
  }

  const analysis = extractAnalysisError(error)
  if (analysis) {
    switch (analysis.kind) {
      case 'missing-report-param':
        return `Report "${analysis.report}" needs ${flagForParam(analysis.param)}.`
      case 'missing-comparison-window':
        return `Report "${analysis.report}" is a comparison report; pass --vs prev-period (or --vs yoy).`
      case 'missing-brand-terms':
        return 'Pass --brand-terms or --brand-pattern to segment branded vs non-branded queries.'
      case 'unknown-report':
        return `Unknown report. Available: ${analysis.available.join(', ')}.`
      case 'unknown-analyzer':
        return 'Run `gscdump report list` to see available reports/analyzers.'
      case 'required-step-failed':
        // The underlying engine failure (if any) carries the real fix.
        return suggestionForTypedError(analysis.cause)
    }
  }

  const engine = extractEngineError(error)
  if (engine) {
    switch (engine.kind) {
      case 'attached-table-missing':
        return `Local store is missing table(s): ${engine.missing.join(', ')}. Run \`gscdump sync\` first, or pass --live.`
      case 'analyzer-not-found':
      case 'analyzer-capability-missing':
        return 'This analysis is not available for the chosen source. Re-run with --live.'
      case 'invalid-year-month':
      case 'invalid-snapshot-filename':
      case 'invalid-schema-identifier':
        return 'The local store appears corrupt. Re-run `gscdump sync` to rebuild it.'
      default:
        return ''
    }
  }

  return ''
}

/**
 * Thrown by `resolveAnalysisSource`'s `runAnalysis` closure when the
 * dispatcher reports `AnalyzerCapabilityError`. Carries `mode` so the
 * top-level handler can render the right "next step" hint.
 */
export class LocalStoreUnsupportedError extends Error {
  readonly tool: string
  readonly mode: 'live' | 'local'
  constructor(tool: string, mode: 'live' | 'local') {
    super(mode === 'live'
      ? `The live API cannot run analysis "${tool}". Run gscdump sync, then retry without --live.`
      : `Local data cannot run analysis "${tool}".`)
    this.name = 'LocalStoreUnsupportedError'
    this.tool = tool
    this.mode = mode
  }
}

/**
 * Heuristic: does this error look like a credentials problem? The shell then
 * prints where each credential came from, because stale environment tokens
 * shadowing fresh saved tokens are the usual cause.
 */
export function isAuthError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase()
  if (!msg)
    return false
  return /\b(?:401|unauthorized|invalid_grant|invalid_token|insufficient.*scope|invalid_client|token has been expired|token has been revoked)\b/.test(msg)
    || msg.includes('oauth2.googleapis.com/token')
}

/** CLI flag for an analysis parameter name, e.g. `prevStartDate` → `--prev-start`. */
export function flagForParam(param: string): string {
  const known: Record<string, string> = {
    prevStartDate: '--prev-start',
    prevEndDate: '--prev-end',
    startDate: '--start',
    endDate: '--end',
  }
  return known[param] ?? `--${param.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`
}

const PARAM_NAME_RE = /\b(prevStartDate|prevEndDate|brandTerms)\b/g

// Built-in error types that signal a defect in gscdump, not a user mistake.
const DEFECT_ERRORS = new Set(['TypeError', 'ReferenceError', 'RangeError', 'SyntaxError', 'EvalError', 'URIError'])

/**
 * A hosted read the Site's record cannot serve. Matched by name, not
 * `instanceof`, so the error handler does not load the SDK on every run.
 */
function recordReadRefusalOf(error: unknown): RecordReadRefusal | null {
  if (!(error instanceof Error) || error.name !== 'GscdumpV1Error')
    return null
  return parseRecordReadRefusal((error as { details?: unknown }).details)
}

/** A command that writes JSON prints {@link jsonErrorOf} the report on stdout as `{ error }`. */
export type CliErrorReport
  = | { kind: 'usage', message: string }
  /** A routing stop, a spent quota, or a stop the user chose: printed as a plain line. */
    | { kind: 'stop', message: string, stop?: StopDetails }
    /** `serverText`: the message is a sentence of gscdump.com, so the terminal shows it in quotes. */
    | { kind: 'expected', message: string, hint: string, showAuthSources: boolean, stop?: StopDetails, serverText?: boolean }
    | { kind: 'defect', message: string, stack: string }

function recordReadStop(refusal: RecordReadRefusal, text: { message: string, hint: string }): StopDetails {
  return {
    code: refusal.reason === 'record_not_ready' ? 'RECORD_NOT_READY' : 'RANGE_NOT_SYNCED',
    message: text.hint ? `${text.message} ${text.hint}` : text.message,
    nextCommand: null,
  }
}

/**
 * Sort a thrown value into what the shell prints. Expected failures get one
 * line and an optional next step. Only defects carry a stack.
 */
export function describeCliError(error: unknown): CliErrorReport {
  if (isUsageError(error))
    return { kind: 'usage', message: error.message }
  const stop = stopDetailsOf(error)
  // `routeStop` is set by `routeStopError` in ./route. Read it here without
  // importing the router, which loads the auth module.
  if (error instanceof Error && (error as { routeStop?: unknown }).routeStop !== undefined)
    return { kind: 'stop', message: error.message, ...(stop ? { stop } : {}) }
  if (error instanceof Error && quotaStopOf(error))
    return { kind: 'stop', message: error.message, stop: { code: 'QUOTA_USED_UP', message: error.message, nextCommand: null } }
  if (isUserStop(error) && stop)
    return { kind: 'stop', message: stop.message, stop }
  if (error instanceof Error && stop)
    return { kind: 'expected', message: error.message, hint: '', showAuthSources: false, stop }
  if (error instanceof TypeError && error.message === 'fetch failed') {
    const cause = (error as { cause?: unknown }).cause
    const reason = cause instanceof Error ? cause.message : 'no response'
    return { kind: 'expected', message: `Network request failed: ${reason}`, hint: 'Check your connection, then try again.', showAuthSources: false }
  }
  if (error instanceof Error && DEFECT_ERRORS.has(error.constructor.name))
    return { kind: 'defect', message: `${error.name}: ${error.message}`, stack: error.stack ?? '' }

  if (error instanceof LocalStoreUnsupportedError) {
    return {
      kind: 'expected',
      message: error.message,
      hint: error.mode === 'local' ? 'Pass --live to run against the GSC API.' : '',
      showAuthSources: false,
    }
  }
  // A v1 call refused the CLI session or API key. Without this, the Google
  // sign-in hint and Local credential sources print under a Hosted failure.
  if (isSessionExpiredError(error))
    return { kind: 'expected', message: HOSTED_SESSION_EXPIRED.message, hint: '', showAuthSources: false, stop: HOSTED_SESSION_EXPIRED }
  const unauthorizedV1 = hostedV1UnauthorizedStop(error)
  if (unauthorizedV1)
    return { kind: 'expected', message: unauthorizedV1.message, hint: '', showAuthSources: false, stop: unauthorizedV1, serverText: unauthorizedV1.message === (error as Error).message }
  const { note = null, synced = null } = useCliRuntime().hostedSite ?? {}
  const refusal = recordReadRefusalOf(error)
  if (refusal) {
    const text = describeRecordReadRefusal(refusal, { hostMessage: (error as Error).message, note })
    return { kind: 'expected', ...text, showAuthSources: false, stop: recordReadStop(refusal, text), serverText: text.message === (error as Error).message }
  }
  if (isHostedV1Error(error)) {
    const text = describeHostedError({ hostMessage: error.message, note }, synced)
    // A command can add what a failed call means for the user, such as a change with an unknown end.
    const hint = [text.hint, (error as { callHint?: string }).callHint].filter(Boolean).join(' ')
    return { kind: 'expected', message: text.message, hint, showAuthSources: false, serverText: isServerText(error) && text.message === error.message }
  }
  if (error instanceof Error && (error as { hostedRequestError?: unknown }).hostedRequestError === true)
    return { kind: 'expected', message: error.message, hint: '', showAuthSources: false }
  const classified = classifyError(error)
  const message = classified.message.replace(PARAM_NAME_RE, name => flagForParam(name))
  const typedHint = suggestionForTypedError(error)
  return {
    kind: 'expected',
    message,
    hint: typedHint || suggestionForGscError(classified),
    showAuthSources: classified.kind === 'auth-expired' || classified.kind === 'permission-denied' || isAuthError(error),
  }
}

/**
 * The `{ error }` a command that writes JSON prints on stdout. A stop prints its
 * own details. Every other failure gets `USAGE`, `FAILED`, or `UNEXPECTED`.
 */
export function jsonErrorOf(report: CliErrorReport): JsonError {
  switch (report.kind) {
    case 'usage':
      return { code: 'USAGE', message: report.message, nextCommand: null }
    case 'stop':
      return report.stop ?? { code: 'FAILED', message: report.message, nextCommand: null }
    case 'expected':
      return report.stop ?? { code: 'FAILED', message: report.hint ? `${report.message} ${report.hint}` : report.message, nextCommand: null }
    case 'defect':
      return { code: 'UNEXPECTED', message: report.message, nextCommand: null }
  }
}

export interface ReportCliErrorOptions {
  color: boolean
  /** The command writes JSON to stdout, so a failure prints `{ error }` there too. */
  json?: boolean
  /** Rendered usage of the selected command, shown above a usage error. */
  usage?: () => Promise<string>
  /** Where the credentials came from, shown under an auth failure. */
  authSources?: () => Promise<string>
  write?: (text: string) => void
  writeStdout?: (text: string) => void
}

/** A message of the CLI can have lines of its own. Nothing else in it moves the cursor or changes a color. */
function cleanMessage(text: string): string {
  return text.split('\n').map(cleanText).join('\n')
}

/**
 * Print a thrown value to stderr in its final form. The shell calls this once.
 * Under JSON output, every failure also prints `{ error: { code, message, nextCommand } }` on stdout.
 */
export async function reportCliError(error: unknown, options: ReportCliErrorOptions): Promise<void> {
  const report = describeCliError(error)
  if (options.json)
    (options.writeStdout ?? ((value: string) => console.log(value)))(JSON.stringify({ error: jsonErrorOf(report) }, null, 2))
  const red = (text: string): string => options.color ? `\x1B[31m${text}\x1B[0m` : text
  const lines: string[] = []
  switch (report.kind) {
    case 'usage':
      if (options.usage)
        lines.push(await options.usage(), '')
      lines.push(red(cleanMessage(report.message)))
      break
    case 'stop':
      lines.push(cleanMessage(report.message))
      break
    case 'expected':
      lines.push(red(`Error: ${report.serverText ? `gscdump.com says: ${quotedText(report.message)}` : cleanMessage(report.message)}`))
      if (report.hint)
        lines.push(cleanMessage(report.hint))
      if (report.showAuthSources && options.authSources)
        lines.push('', await options.authSources())
      break
    case 'defect':
      lines.push(red(`Unexpected error. Report it at https://github.com/harlan-zw/gscdump/issues`), report.stack || report.message)
      break
  }
  const text = lines.join('\n')
  const write = options.write ?? ((value: string) => console.error(value))
  write(options.color ? text : text.replace(ANSI_RE, ''))
}
