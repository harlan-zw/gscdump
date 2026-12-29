import type { GscdumpV1Error } from '@gscdump/sdk/v1'
import type { ArgsDef, CommandDef } from 'citty'
import type { OperationInput, Paging } from '../api-inputs'
import type { Operation } from '../api-operations'
import type { HostedAuthentication } from '../auth-state'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { createGscdumpV1Client, isGscdumpV1Error } from '@gscdump/sdk/v1'
import { defineCommand } from 'citty'
import { bodyShapes, operationInputs, pagingOf, unreadBodyKeys } from '../api-inputs'
import { CALLABLE, changes, consentMessage, effectOf, isCallable, isFile, needsYes, OPERATIONS, pathOf, spendOf } from '../api-operations'
import { getHostedAccount, hostedCredential } from '../auth-state'
import { apiCommandMeta } from '../command-meta'
import { resolveCliEnvironment } from '../environment'
import { describeCliError, jsonErrorOf } from '../error-handler'
import { hostedRequestContext } from '../hosted-context'
import { HOSTED_ARGS, resolveHostedAuthentication, resolveHostedSite } from '../hosted-site'
import { jsonText } from '../render/layout'
import { commandLineError, stopError } from '../stop'
import { applyOutputMode, OUTPUT_ARGS } from '../utils'

/** The OpenAPI document of the surface that the ID starts with, such as `partner`. */
const openApiUrl = ({ id }: Operation): string => `https://gscdump.com/openapi/${id.split('.')[0]}.v1.json`

const LOCAL_ALTERNATIVE = 'use `gscdump query`, `gscdump analyze`, or `gscdump report`'
/**
 * How long one request waits for its answer. gscdump.com settles every
 * operation that the CLI can call within 150 seconds, but one:
 * `partner.sites.analytics.coverage.get` can take 10 minutes. Node ends a
 * request without an answer after 5 minutes, so a longer limit has no effect.
 */
const ANSWER_LIMIT_MS = 5 * 60_000
const NO_ANSWER = 'gscdump.com gave no answer in 5 minutes.'
/** A second change can do it twice. */
const UNSURE = 'The change can have happened. Check the result before you send it again.'

/** How long Ctrl-C waits for somebody to read that. */
const WARNING_LIMIT_MS = 500

/** `--all` stops here. The error names the option that reads on. */
const PAGE_CAP = 50

/** The SDK stopped these calls before it sent them. */
const NOT_SENT: ReadonlySet<string> = new Set(['credential_resolution', 'request_validation'])
/** The API did not refuse these calls in a way that the contract knows, so nobody can say how they ended. */
const NO_VERDICT: ReadonlySet<string> = new Set(['aborted', 'network_error', 'protocol_error', 'response_validation'])

/** Whether an error says for sure that nothing happened: the call never left, or the API refused it. */
function nothingHappened({ code, status }: GscdumpV1Error): boolean {
  return NOT_SENT.has(code) || (!NO_VERDICT.has(code) && status !== undefined && status >= 400 && status < 500)
}

const PARTNER_ONLY = 'needs a partner key, and the CLI signs in as a user. Partners can call it with @gscdump/sdk'

const needsSite = ({ path }: Operation): boolean => path.includes('{siteId}')
const needsUser = ({ path }: Operation): boolean => path.includes('{userId}')

function listOperations(json: boolean): void {
  const partners = OPERATIONS.filter(operation => !isCallable(operation)).length
  const files = OPERATIONS.filter(operation => isCallable(operation) && isFile(operation)).map(({ id }) => id)
  if (json) {
    console.log(jsonText({
      operations: CALLABLE.map(operation => ({
        id: operation.id,
        method: operation.method,
        path: pathOf(operation),
        summary: operation.docs.summary,
        effect: effectOf(operation),
        requiresYes: needsYes(operation),
        requiresSite: needsSite(operation),
        scopes: operation.auth.scopes,
      })),
      partnerOnly: partners,
      files,
    }, 2))
    return
  }
  console.log([
    `${CALLABLE.length} operations of the hosted API. Prefer a named command, when there is one.`,
    ...CALLABLE.map(operation => `${operation.id}  ${effectOf(operation)}  ${operation.docs.summary}`),
    '',
    'Inputs and scopes: gscdump api <operation> --schema',
    'Call one: gscdump api <operation> --site <site>',
    `${partners} more operations need a partner key.`,
    `For a file (${files.join(', ')}), run \`gscdump dump\`.`,
  ].join('\n'))
}

function whatOf({ description, options, minimum, maximum, default: fallback }: OperationInput): string {
  const limits = minimum !== undefined && maximum !== undefined
    ? `${minimum} to ${maximum}`
    : minimum !== undefined ? `${minimum} or more` : maximum !== undefined ? `at most ${maximum}` : ''
  const facts = [options?.join('|'), limits, fallback === undefined ? '' : `default ${JSON.stringify(fallback)}`].filter(Boolean).join(', ')
  return [facts, description].filter(Boolean).join('  ')
}

function answerFields(operation: Operation): string[] {
  const { data } = (operation.docs.examples.response ?? {}) as { data?: object }
  return data && !Array.isArray(data) ? Object.keys(data) : []
}

function inputLine(name: string, input: OperationInput): string {
  return `${name}  ${input.type}  ${input.required ? 'required' : 'optional'}  ${whatOf(input)}`.trimEnd()
}

function describeOperation(operation: Operation, json: boolean): void {
  const inputs = operationInputs(operation)
  const shapes = bodyShapes(operation)
  const { body } = (operation.docs.examples.request ?? {}) as { body?: unknown }
  if (json) {
    console.log(jsonText({
      id: operation.id,
      method: operation.method,
      path: pathOf(operation),
      summary: operation.docs.summary,
      description: operation.docs.description,
      effect: effectOf(operation),
      requiresYes: needsYes(operation),
      spends: operation.spends ?? null,
      requiresSite: needsSite(operation),
      partnerOnly: !isCallable(operation),
      scopes: operation.auth.scopes,
      inputs: inputs.map(({ flag, ...input }) => ({ ...input, flag: `--${flag}` })),
      bodyShapes: shapes.map(shape => shape.map(({ flag: _flag, location: _location, ...field }) => field)),
      exampleBody: body ?? null,
      answerFields: answerFields(operation),
      openapi: openApiUrl(operation),
    }, 2))
    return
  }
  console.log([
    `${operation.id}  ${operation.method} ${pathOf(operation)}`,
    operation.docs.description,
    '',
    ...(isCallable(operation) ? [] : [`This operation ${PARTNER_ONLY}.`]),
    `Scopes: ${operation.auth.scopes.join(', ')}`,
    `Effect: ${effectOf(operation)}`,
    `Needs --yes: ${needsYes(operation) ? 'yes' : 'no'}`,
    `Needs --site: ${needsSite(operation) ? 'yes' : 'no'}`,
    '',
    ...inputs.map(input => inputLine(`--${input.flag}`, input)),
    ...(shapes.length ? ['--body  json  required, in one of these forms:', ...shapes.flatMap((shape, index) => shape.map(input => inputLine(`${index + 1}. ${input.name}`, input)))] : []),
    ...(inputs.length || shapes.length ? [] : ['Inputs: none']),
    ...(body === undefined ? [] : ['', `Example: --body '${JSON.stringify(body)}'`]),
    '',
    `Answer: data has ${answerFields(operation).join(', ') || 'the result'}. The schemas are at ${openApiUrl(operation)}`,
  ].join('\n'))
}

function parseJson(text: string, name: string): unknown {
  try {
    return JSON.parse(text)
  }
  catch (cause) {
    throw Object.assign(commandLineError(`${name} must be JSON.`), { cause })
  }
}

/** One typed option as the value that the contract takes. */
function parseInput({ type, options }: OperationInput, raw: unknown, name: string): unknown {
  if (type === 'boolean')
    return raw === true || raw === 'true'
  const text = String(raw)
  const oneOf = (value: string): string => {
    if (options && !options.includes(value))
      throw commandLineError(`${name} must be one of: ${options.join(', ')}.`)
    return value
  }
  switch (type) {
    case 'list': {
      const entries = text.split(',').map(entry => entry.trim()).filter(Boolean)
      // An empty variable in a script must not read as "no filter".
      if (entries.length === 0)
        throw commandLineError(`${name} cannot be empty.`)
      return entries.map(oneOf)
    }
    case 'integer':
    case 'number': {
      const value = Number(text)
      if (!text.trim() || !Number.isFinite(value) || (type === 'integer' && !Number.isSafeInteger(value)))
        throw commandLineError(`${name} must be ${type === 'integer' ? 'an integer' : 'a number'}.`)
      return value
    }
    case 'json':
      return parseJson(text, name)
    case 'string':
      return oneOf(text)
  }
}

interface OperationRequest {
  params?: Record<string, unknown>
  query?: Record<string, unknown>
  headers?: Record<string, unknown>
  body?: unknown
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin)
    chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks).toString('utf8')
}

/** The body of `--body` or stdin, or null when the options give it. */
async function readBody(operation: Operation, args: Record<string, unknown>, typed: readonly OperationInput[]): Promise<{ value: unknown } | null> {
  if (args.body === undefined && args.stdin !== true)
    return null
  if (typed.some(({ location }) => location === 'body') || (args.body !== undefined && args.stdin === true))
    throw commandLineError('Pass the body once: as options, as --body, or on stdin with --stdin.')
  if (args.stdin === true && process.stdin.isTTY)
    throw commandLineError('Pipe the JSON body to stdin when you use --stdin.')
  const value = parseJson(args.stdin === true ? await readStdin() : String(args.body), args.stdin === true ? 'The body on stdin' : '--body')
  const unread = unreadBodyKeys(operation, value)
  if (unread.length)
    throw commandLineError(`${operation.id} does not read ${unread.join(', ')}. Run \`gscdump api ${operation.id} --schema\` for its inputs.`)
  return { value }
}

/** The first thing that the contract refuses, in the words of the command line. Nothing was sent yet. */
function refuseInvalid(operation: Operation, request: OperationRequest, inputs: readonly OperationInput[], wholeBody: boolean): void {
  for (const location of ['query', 'headers', 'body'] as const) {
    const issue = operation.request[location]?.safeParse(request[location] ?? {}).error?.issues[0]
    if (!issue)
      continue
    const [field] = issue.path
    const input = inputs.find(entry => entry.location === location && entry.name === field)
    const where = location === 'body' && (wholeBody || !input) ? `--body${issue.path.length ? ` ${issue.path.join('.')}` : ''}` : input ? `--${input.flag}` : issue.path.join('.')
    throw commandLineError(`${where}: ${issue.message}. Run \`gscdump api ${operation.id} --schema\` for its inputs.`)
  }
}

/** The request that the options make. An option that nobody typed stays out, so the API default applies. */
async function readRequest(operation: Operation, args: Record<string, unknown>): Promise<OperationRequest> {
  const inputs = operationInputs(operation)
  const typed = inputs.filter(({ flag }) => args[flag] !== undefined)
  const body = await readBody(operation, args, typed)
  const missing = inputs.find(({ location, flag, required }) => required && args[flag] === undefined && !(body && location === 'body'))
  if (missing)
    throw commandLineError(`--${missing.flag} is required. Run \`gscdump api ${operation.id} --schema\` for its inputs.`)
  const request: OperationRequest = {}
  for (const input of typed)
    request[input.location] = { ...request[input.location] as object | undefined, [input.name]: parseInput(input, args[input.flag], `--${input.flag}`) }
  if (body)
    request.body = body.value
  else if (operation.request.body)
    request.body ??= {}
  refuseInvalid(operation, request, inputs, body !== null)
  return request
}

interface Page {
  data?: {
    pagination?: { offset?: number, limit?: number, hasMore?: boolean }
    page?: { nextCursor?: string | null }
  }
}

/** The query of the next page. Null when the answer does not say that more rows follow. */
function nextPage(paging: Paging, { data }: Page): { offset: number } | { cursor: string } | null {
  if (paging === 'cursor')
    return data?.page?.nextCursor ? { cursor: data.page.nextCursor } : null
  const { offset = 0, limit = 0, hasMore } = data?.pagination ?? {}
  return hasMore === true && limit > 0 ? { offset: offset + limit } : null
}

interface RawCaller {
  /** The answer as the server sent it. The contract still checks it. */
  call: (request: OperationRequest) => Promise<unknown>
  /** Whether a request got no answer, or an answer that is no refusal. The SDK sends some changes again after that. */
  lostOne: () => boolean
  /** Whether the last request reached the time limit. */
  gaveUp: () => boolean
}

/** The limit of the CLI, or the one that Node has for the same wait. */
function isTimeout(error: unknown): boolean {
  const { name, cause } = error as { name?: string, cause?: { code?: unknown } }
  return name === 'TimeoutError' || cause?.code === 'UND_ERR_HEADERS_TIMEOUT' || cause?.code === 'UND_ERR_BODY_TIMEOUT'
}

function rawCaller(operation: Operation, authentication: HostedAuthentication): RawCaller {
  let raw = ''
  let lost = 0
  let timedOut = false
  const client = createGscdumpV1Client({
    apiRoot: authentication.apiRoot,
    credential: hostedCredential(authentication),
    requestContext: hostedRequestContext(resolveCliEnvironment().values),
    fetch: async (input, init) => {
      // A credential goes to the host that it belongs to, and never to one that this host names.
      lost++
      const response = await fetch(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(ANSWER_LIMIT_MS) })
        .then(async (answer) => {
          raw = await answer.clone().text()
          return answer
        })
        .catch((error: unknown) => {
          if (!isTimeout(error))
            throw error
          timedOut = true
          // The SDK sends a lost request again, and three waits help nobody. It leaves an aborted one alone.
          throw new DOMException(NO_ANSWER, 'AbortError')
        })
      if (response.status >= 400 && response.status < 500)
        lost--
      return response
    },
  })
  return {
    call: async (request) => {
      // The operation and its request come from the contract at run time, so no static type names them.
      await client.execute(operation.id as never, request as never)
      return JSON.parse(raw)
    },
    lostOne: () => lost > 0,
    gaveUp: () => timedOut,
  }
}

/**
 * Ctrl-C ends the CLI, and says nothing about a change that is on its way. The
 * process still ends by the signal, so a shell sees the same exit code.
 * Windows has no signals, so nothing changes there.
 */
async function warnOnInterrupt<T>(unsure: () => boolean, run: () => Promise<T>): Promise<T> {
  if (process.platform === 'win32')
    return run()
  function release(): void {
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
  }
  function stop(signal: NodeJS.Signals): void {
    // A second Ctrl-C ends the process at once.
    release()
    const end = (): void => void process.kill(process.pid, signal)
    if (!unsure()) {
      end()
      return
    }
    // The signal ends the process before a full pipe takes the warning, and a pipe without a reader never does.
    setTimeout(end, WARNING_LIMIT_MS)
    process.stderr.write(`${UNSURE}\n`, end)
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  return run().finally(release)
}

/** The API's own code and request ID, beside the error that every command prints. */
function printApiError(error: GscdumpV1Error, indent: number | undefined): void {
  const { code, status, requestId, retryable, details } = error
  console.log(jsonText({ error: { ...jsonErrorOf(describeCliError(error)), api: { code, status: status ?? null, requestId: requestId ?? null, retryable, details } } }, indent))
}

async function callOperation(operation: Operation, args: Record<string, unknown>): Promise<void> {
  if (!isCallable(operation))
    throw commandLineError(`\`${operation.id}\` ${PARTNER_ONLY}.`)
  if (isFile(operation))
    throw commandLineError(`\`${operation.id}\` answers with a file, not JSON. Run \`gscdump dump --site <site>\` to download it.`)
  const request = await readRequest(operation, args)
  const spend = spendOf(operation)
  if (args.all === true && spend)
    throw commandLineError(`--all is not possible: each page can use up ${spend}, and --yes covers one call.`)
  if (needsYes(operation) && args.yes !== true)
    throw commandLineError(consentMessage(operation))

  const command = { name: `api ${operation.id}`, localAlternative: LOCAL_ALTERNATIVE }
  const resolved = needsSite(operation) ? await resolveHostedSite(args, command) : null
  const authentication = resolved?.authentication ?? await resolveHostedAuthentication(args, command)
  const params = {
    ...request.params,
    ...(resolved ? { siteId: resolved.site.siteId } : {}),
    ...(needsUser(operation) ? { userId: (await getHostedAccount(authentication)).user.publicId } : {}),
  }
  const { call, lostOne, gaveUp } = rawCaller(operation, authentication)
  const paging = args.all === true ? pagingOf(operation) : null
  const indent = paging ? undefined : 2
  let position: object = {}
  for (let pages = 1; ; pages++) {
    const answer = await warnOnInterrupt(() => changes(operation) && lostOne(), () => call({
      ...(operation.request.params ? { params } : {}),
      ...(operation.request.query ? { query: { ...request.query, ...position } } : {}),
      ...(request.headers ? { headers: request.headers } : {}),
      ...(operation.request.body ? { body: request.body } : {}),
    })).catch((error: unknown) => {
      if (isGscdumpV1Error(error)) {
        if (gaveUp())
          error.message = NO_ANSWER
        if (changes(operation) && (lostOne() || !nothingHappened(error)))
          Object.assign(error, { callHint: UNSURE })
        printApiError(error, indent)
      }
      throw error
    })
    console.log(jsonText(answer, indent))
    const next = paging && nextPage(paging, answer as Page)
    if (!next)
      return
    if (pages >= PAGE_CAP) {
      const [[name, value]] = Object.entries(next) as [[string, unknown]]
      throw stopError({ code: 'USAGE', message: `--all stopped after ${PAGE_CAP} pages, and more rows follow. Run the command again with --${name} ${value}.`, nextCommand: null })
    }
    position = next
  }
}

/** The options that every operation has. An input with one of these names would be lost, so a test forbids it. */
export const API_ARGS = {
  yes: { type: 'boolean', alias: 'y', default: false, description: 'Allow a call that changes data or can use something up' },
  schema: { type: 'boolean', default: false, description: 'Print the inputs, the scopes, and what a call can use up. Calls nothing' },
  body: { type: 'string', valueHint: 'json', description: 'The whole request body as JSON, in place of its options' },
  stdin: { type: 'boolean', default: false, description: 'Read the JSON body from stdin' },
  all: { type: 'boolean', default: false, description: 'Read every page, while the answer says that more rows follow. Each page is one line of JSON' },
} as const satisfies ArgsDef

function argumentOf(input: OperationInput): ArgsDef[string] {
  const description = whatOf(input) || (input.type === 'list' ? 'One or more values, with commas between them' : input.type)
  return input.type === 'boolean' ? { type: 'boolean', description } : { type: 'string', description }
}

function argsOf(operation: Operation): ArgsDef {
  const { yes, schema, body, stdin, all } = API_ARGS
  const { site, ...hosted } = HOSTED_ARGS
  return {
    ...(needsSite(operation) ? { site } : {}),
    ...Object.fromEntries(operationInputs(operation).map(input => [input.flag, argumentOf(input)])),
    ...(operation.request.body ? { body, stdin } : {}),
    ...(pagingOf(operation) ? { all } : {}),
    ...(needsYes(operation) ? { yes } : {}),
    schema,
    ...hosted,
    ...OUTPUT_ARGS,
  }
}

export function operationCommand(operation: Operation): CommandDef<any> {
  return defineCommand({
    meta: { name: operation.id, description: operation.docs.summary },
    // Reading 100 schemas takes time, so only the selected operation reads its own.
    args: () => argsOf(operation),
    async run({ args }) {
      // The shell refused words after `--`. These came before it.
      const [extra] = (args._ as string[] | undefined) ?? []
      if (extra !== undefined)
        throw commandLineError(`Unexpected argument: ${extra}. Every input of an operation is an option.`)
      if (args.schema) {
        describeOperation(operation, applyOutputMode({ json: args.json, quiet: args.quiet }).json)
        return
      }
      applyOutputMode({ json: true })
      await callOperation(operation, args)
    },
  })
}

export const apiCommand = defineCommand({
  meta: apiCommandMeta,
  args: OUTPUT_ARGS,
  subCommands: Object.fromEntries(OPERATIONS.map(operation => [operation.id, operationCommand(operation)])),
  run({ args }) {
    listOperations(applyOutputMode(args).json)
  },
})
