import type { AgentRequestContext } from '@gscdump/contracts'
import type {
  GscdumpV1Operation as ContractGscdumpV1Operation,
  GscdumpV1OperationId as ContractGscdumpV1OperationId,
  GscdumpV1ErrorEnvelope,
  GscdumpV1Protocol,
  HttpV1OperationDefinition,
  HttpV1Registry,
} from '@gscdump/contracts/v1/http'
import type { z, ZodTypeAny } from 'zod'
import { GSCDUMP_V1_SDK_METHODS } from '@gscdump/contracts/v1/paths'
import { canonicalJson } from '../canonical-json'

type MaybePromise<T> = T | Promise<T>
type ValueOf<T> = T[keyof T]

export type GscdumpV1Operation = ContractGscdumpV1Operation
export type GscdumpV1OperationId = ContractGscdumpV1OperationId

type OperationById<TId extends GscdumpV1OperationId> = Extract<GscdumpV1Operation, { id: TId }>
type SchemaInput<TSchema> = TSchema extends ZodTypeAny ? z.input<TSchema> : never
type SchemaOutput<TSchema> = TSchema extends ZodTypeAny ? z.output<TSchema> : never
type RequiredLocation<TKey extends string, TSchema> = TSchema extends ZodTypeAny
  ? { [K in TKey]: SchemaInput<TSchema> }
  : { [K in TKey]?: never }
type OptionalLocation<TKey extends string, TSchema> = TSchema extends ZodTypeAny
  ? { [K in TKey]?: SchemaInput<TSchema> }
  : { [K in TKey]?: never }

export type GscdumpV1OperationInput<TId extends GscdumpV1OperationId>
  = RequiredLocation<'params', OperationById<TId>['request']['params']>
    & RequiredLocation<'query', OperationById<TId>['request']['query']>
    & OptionalLocation<'headers', OperationById<TId>['request']['headers']>
    & RequiredLocation<'body', OperationById<TId>['request']['body']>

type OperationResponseSchema<TId extends GscdumpV1OperationId>
  = ValueOf<OperationById<TId>['responses']> extends infer TResponse
    ? TResponse extends { client: infer TClient extends ZodTypeAny }
      ? TClient
      : never
    : never

export type GscdumpV1OperationResponse<TId extends GscdumpV1OperationId>
  = SchemaOutput<OperationResponseSchema<TId>>

export type GscdumpV1CredentialResolver = string | (() => MaybePromise<string>)
export type GscdumpV1HeadersResolver = HeadersInit | (() => MaybePromise<HeadersInit>)

export interface GscdumpV1RetryOptions {
  /** Total attempts, including the initial request. Defaults to 3 and is capped at 5. */
  maxAttempts?: number
  /** Deterministic exponential-backoff base. Defaults to 250 ms. */
  baseDelayMs?: number
  /**
   * Backoff ceiling. Defaults to 2 seconds. Retry-After can exceed this ceiling, up to 60 seconds.
   * The client does not wait for a longer one: it throws the error at once.
   */
  maxDelayMs?: number
}

export interface CreateGscdumpV1ClientOptions {
  /**
   * Root replacing the contract's `/api` segment. Direct calls default to
   * `https://gscdump.com/api`; a same-origin proxy can use `/api/_gscdump`.
   */
  apiRoot?: string
  credential: GscdumpV1CredentialResolver
  fetch?: typeof fetch
  headers?: GscdumpV1HeadersResolver
  /** Declared correlation only. The server derives ownership from the credential. */
  requestContext?: AgentRequestContext
  retry?: GscdumpV1RetryOptions
  /** Share concurrent identical queries within this client. Defaults to true. */
  dedupe?: boolean
}

export interface GscdumpV1ExecuteOptions {
  signal?: AbortSignal
  requestId?: string
  idempotencyKey?: string
}

/**
 * The codes that the SDK gives an error itself. Every other code came from the API.
 *
 * `upstream_unavailable` is a 408, a 429, or a 5xx without a v1 error, such as a
 * gateway page. The API did not write it, so it says nothing about the contract.
 */
export type GscdumpV1ClientErrorCode
  = | 'aborted'
    | 'credential_resolution'
    | 'network_error'
    | 'protocol_error'
    | 'request_validation'
    | 'response_validation'
    | 'upstream_unavailable'

export type GscdumpV1SdkErrorCode = GscdumpV1ErrorEnvelope['error']['code'] | GscdumpV1ClientErrorCode

export interface GscdumpV1ErrorOptions {
  code: GscdumpV1SdkErrorCode
  message: string
  status?: number
  requestId?: string
  retryable: boolean
  details: Record<string, unknown>
  cause?: unknown
}

/** One stable, tagged failure shape for validation, transport, and API errors. */
export class GscdumpV1Error extends Error {
  readonly tag = 'GscdumpV1Error' as const
  readonly code: GscdumpV1SdkErrorCode
  readonly status?: number
  readonly requestId?: string
  readonly retryable: boolean
  readonly details: Record<string, unknown>
  override readonly cause?: unknown

  constructor(options: GscdumpV1ErrorOptions) {
    super(options.message)
    this.name = 'GscdumpV1Error'
    this.code = options.code
    this.status = options.status
    this.requestId = options.requestId
    this.retryable = options.retryable
    this.details = options.details
    this.cause = options.cause
  }
}

export function isGscdumpV1Error(error: unknown): error is GscdumpV1Error {
  return error instanceof GscdumpV1Error
}

type GscdumpV1ClientMethods = typeof GSCDUMP_V1_SDK_METHODS

type GscdumpV1OperationMethod<TId extends GscdumpV1OperationId>
  = Record<never, never> extends GscdumpV1OperationInput<TId>
    ? (
        input?: GscdumpV1OperationInput<TId>,
        options?: GscdumpV1ExecuteOptions,
      ) => Promise<GscdumpV1OperationResponse<TId>>
    : (
        input: GscdumpV1OperationInput<TId>,
        options?: GscdumpV1ExecuteOptions,
      ) => Promise<GscdumpV1OperationResponse<TId>>

export type GscdumpV1Client = {
  // `NoInfer` keeps TId inference on the operation id alone — inferring it by
  // reverse-mapping the input against the full operation union trips TS2590
  // once the registry grows past ~30 operations.
  execute: <TId extends GscdumpV1OperationId>(
    operation: TId,
    input: NoInfer<GscdumpV1OperationInput<TId>>,
    options?: GscdumpV1ExecuteOptions,
  ) => Promise<GscdumpV1OperationResponse<TId>>
} & {
  [TMethod in keyof GscdumpV1ClientMethods]: GscdumpV1OperationMethod<GscdumpV1ClientMethods[TMethod]>
}

interface ResolvedRetryOptions {
  maxAttempts: number
  baseDelayMs: number
  maxDelayMs: number
}

interface PreparedRequest {
  body: unknown
  headers: Record<string, unknown>
  path: string
  query: unknown
}

const DEFAULT_API_ROOT = 'https://gscdump.com/api'
const MAX_RETRY_AFTER_MS = 60_000

function validationDetails(cause: unknown): Record<string, unknown> {
  if (typeof cause === 'object' && cause !== null && 'issues' in cause)
    return { issues: (cause as { issues: unknown }).issues }
  return {}
}

function requestValidationError(operationId: string, location: string, cause: unknown): GscdumpV1Error {
  return new GscdumpV1Error({
    code: 'request_validation',
    message: `${operationId}: invalid request ${location}`,
    retryable: false,
    details: { location, ...validationDetails(cause) },
    cause,
  })
}

function responseValidationError(
  operationId: string,
  status: number,
  requestId: string | undefined,
  cause: unknown,
): GscdumpV1Error {
  return new GscdumpV1Error({
    code: 'response_validation',
    message: `${operationId}: response ${status} did not match the v1 contract`,
    status,
    requestId,
    retryable: false,
    details: validationDetails(cause),
    cause,
  })
}

/** Statuses that say "not now". Without a v1 error, the edge or a crash wrote the answer. */
function isUnavailableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}

function clampInteger(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined)
    return fallback
  if (!Number.isFinite(value))
    throw new TypeError('Retry configuration values must be finite numbers.')
  return Math.min(max, Math.max(min, Math.trunc(value)))
}

function resolveRetryOptions(options: GscdumpV1RetryOptions | undefined): ResolvedRetryOptions {
  const baseDelayMs = clampInteger(options?.baseDelayMs, 250, 0, 60_000)
  const maxDelayMs = clampInteger(options?.maxDelayMs, 2_000, baseDelayMs, 300_000)
  return {
    maxAttempts: clampInteger(options?.maxAttempts, 3, 1, 5),
    baseDelayMs,
    maxDelayMs,
  }
}

function appendQueryValue(search: URLSearchParams, key: string, value: unknown): void {
  if (value === undefined)
    return
  if (Array.isArray(value)) {
    for (const item of value)
      appendQueryValue(search, key, item)
    return
  }
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    search.append(key, value === null ? 'null' : String(value))
    return
  }
  search.append(key, JSON.stringify(value))
}

function appendQuery(url: string, query: unknown): string {
  if (query === undefined || query === null)
    return url
  if (typeof query !== 'object' || Array.isArray(query))
    throw new TypeError('A query schema must produce an object.')
  const search = new URLSearchParams()
  for (const key of Object.keys(query as Record<string, unknown>).sort())
    appendQueryValue(search, key, (query as Record<string, unknown>)[key])
  const serialized = search.toString()
  return serialized ? `${url}?${serialized}` : url
}

function assertAbsentLocation(operationId: string, location: string, value: unknown): void {
  if (value !== undefined) {
    throw requestValidationError(
      operationId,
      location,
      new TypeError(`${location} is not accepted by this operation.`),
    )
  }
}

function parseLocation(
  operation: HttpV1OperationDefinition,
  location: 'body' | 'headers' | 'query',
  value: unknown,
): unknown {
  const schema = operation.request[location]
  if (schema === null) {
    assertAbsentLocation(operation.id, location, value)
    return undefined
  }
  try {
    return schema.parse(location === 'headers' && value === undefined ? {} : value)
  }
  catch (cause) {
    throw requestValidationError(operation.id, location, cause)
  }
}

function prepareRequest(
  buildOperationPath: (params?: unknown) => string,
  operation: HttpV1OperationDefinition,
  input: Record<string, unknown>,
  options: GscdumpV1ExecuteOptions,
): PreparedRequest {
  let path: string
  if (operation.request.params === null) {
    assertAbsentLocation(operation.id, 'params', input.params)
    path = buildOperationPath()
  }
  else {
    try {
      path = buildOperationPath(input.params)
    }
    catch (cause) {
      throw requestValidationError(operation.id, 'params', cause)
    }
  }

  const inputHeaders = input.headers as Record<string, unknown> | undefined
  const headerRequestId = inputHeaders?.['x-request-id']
  if (options.requestId && headerRequestId && options.requestId !== headerRequestId) {
    throw requestValidationError(
      operation.id,
      'headers',
      new TypeError('requestId conflicts with headers.x-request-id.'),
    )
  }
  const requestHeaders = options.requestId
    ? { ...(inputHeaders ?? {}), 'x-request-id': options.requestId }
    : input.headers

  return {
    path,
    query: parseLocation(operation, 'query', input.query),
    headers: parseLocation(operation, 'headers', requestHeaders) as Record<string, unknown>,
    body: parseLocation(operation, 'body', input.body),
  }
}

async function resolveCredential(resolver: GscdumpV1CredentialResolver): Promise<string> {
  let credential: unknown
  try {
    credential = typeof resolver === 'function' ? await resolver() : resolver
  }
  catch (cause) {
    throw new GscdumpV1Error({
      code: 'credential_resolution',
      message: 'Could not resolve the v1 Bearer credential.',
      retryable: false,
      details: {},
      cause,
    })
  }
  if (typeof credential !== 'string' || !credential.trim()) {
    throw new GscdumpV1Error({
      code: 'credential_resolution',
      message: 'The v1 Bearer credential cannot be empty.',
      retryable: false,
      details: {},
    })
  }
  return credential
}

async function resolveBaseHeaders(resolver: GscdumpV1HeadersResolver | undefined): Promise<HeadersInit | undefined> {
  return typeof resolver === 'function' ? await resolver() : resolver
}

async function buildRequestHeaders(
  options: CreateGscdumpV1ClientOptions,
  operation: HttpV1OperationDefinition,
  prepared: PreparedRequest,
  executeOptions: GscdumpV1ExecuteOptions,
): Promise<Headers> {
  try {
    // Header and credential resolvers are independent and may each perform I/O
    // (session lookup, token refresh, secrets fetch). Start both together so
    // request setup costs the slower resolver rather than their combined time.
    const [baseHeaders, credential] = await Promise.all([
      resolveBaseHeaders(options.headers),
      resolveCredential(options.credential),
    ])
    const headers = new Headers(baseHeaders)
    // Load validation with the existing deferred contract registry. Client construction stays lightweight.
    const { parseRequestContext, requestContextHeaders } = await getRuntime()
    const requestContext = parseRequestContext(options.requestContext ?? {})
    for (const key of Object.keys(requestContextHeaders) as Array<keyof AgentRequestContext>) {
      if (requestContext[key] !== undefined)
        headers.set(requestContextHeaders[key], requestContext[key])
    }
    for (const [key, value] of Object.entries(prepared.headers)) {
      if (value !== undefined)
        headers.set(key, String(value))
    }
    headers.delete('x-api-key')
    const responseMediaTypes = Object.values(operation.responses).flatMap(response => response.mediaType ?? [])
    headers.set('accept', [...responseMediaTypes, 'application/json'].join(', '))
    headers.set('authorization', `Bearer ${credential}`)
    if (executeOptions.idempotencyKey)
      headers.set('idempotency-key', executeOptions.idempotencyKey)
    if (prepared.body !== undefined)
      headers.set('content-type', 'application/json')
    return headers
  }
  catch (cause) {
    if (cause instanceof GscdumpV1Error)
      throw cause
    throw requestValidationError(operation.id, 'headers', cause)
  }
}

function isAbortError(error: unknown, signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true
    || (typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError')
}

function abortedRequestError(
  operation: HttpV1OperationDefinition,
  executeOptions: GscdumpV1ExecuteOptions,
  cause: unknown = executeOptions.signal?.reason,
): GscdumpV1Error {
  return new GscdumpV1Error({
    code: 'aborted',
    message: `${operation.id}: request aborted`,
    requestId: executeOptions.requestId,
    retryable: false,
    details: {},
    cause,
  })
}

async function waitForRetry(
  ms: number,
  operation: HttpV1OperationDefinition,
  executeOptions: GscdumpV1ExecuteOptions,
): Promise<void> {
  try {
    await sleep(ms, executeOptions.signal)
  }
  catch (cause) {
    if (isAbortError(cause, executeOptions.signal))
      throw abortedRequestError(operation, executeOptions, cause)
    throw cause
  }
}

function awaitWithAbort<T>(
  promise: Promise<T>,
  operation: HttpV1OperationDefinition,
  executeOptions: GscdumpV1ExecuteOptions,
): Promise<T> {
  const signal = executeOptions.signal
  if (!signal)
    return promise
  if (signal.aborted)
    return Promise.reject(abortedRequestError(operation, executeOptions))

  return new Promise<T>((resolve, reject) => {
    function onAbort(): void {
      reject(abortedRequestError(operation, executeOptions))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (cause) => {
        signal.removeEventListener('abort', onAbort)
        reject(cause)
      },
    )
  })
}

/** Milliseconds, or 0 when the header is absent or unreadable. */
function parseRetryAfter(value: string | null, now: number): number {
  if (value === null)
    return 0
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0)
    return Math.ceil(seconds * 1_000)
  const date = Date.parse(value)
  return Number.isNaN(date) ? 0 : Math.max(0, date - now)
}

/** How long to wait for the next attempt, or null when the server asks for more than the client may wait. */
function retryDelay(
  attempt: number,
  retryAfterMs: number,
  options: ResolvedRetryOptions,
): number | null {
  if (retryAfterMs > Math.max(MAX_RETRY_AFTER_MS, options.maxDelayMs))
    return null
  const exponential = Math.min(options.maxDelayMs, options.baseDelayMs * 2 ** Math.max(0, attempt - 1))
  return Math.max(exponential, retryAfterMs)
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  if (signal?.aborted)
    return Promise.reject(signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'))
  return new Promise((resolve, reject) => {
    const handle = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    function onAbort(): void {
      clearTimeout(handle)
      reject(signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function requestIdFrom(response: Response): string | undefined {
  return response.headers.get('x-request-id') ?? undefined
}

interface GscdumpV1Runtime {
  isUnknownOperationError: (error: unknown) => boolean
  registry: HttpV1Registry<GscdumpV1Protocol>
  protocol: GscdumpV1Protocol
  parseRequestContext: (input: unknown) => AgentRequestContext
  requestContextHeaders: Record<keyof AgentRequestContext, string>
  compileBingTotalsFacets: (raw?: string) => unknown
}

let runtimePromise: Promise<GscdumpV1Runtime> | undefined

function getRuntime(): Promise<GscdumpV1Runtime> {
  return runtimePromise ??= import('@gscdump/contracts/v1/http').then(({
    createGscdumpV1Protocol,
    createHttpV1Registry,
    isUnknownHttpV1OperationError,
    agentRequestContextSchema,
    AGENT_REQUEST_HEADERS,
    compileBingTotalsFacets,
  }) => {
    const protocol = createGscdumpV1Protocol()
    return {
      isUnknownOperationError: isUnknownHttpV1OperationError,
      protocol,
      registry: createHttpV1Registry(protocol),
      parseRequestContext: input => agentRequestContextSchema.parse(input),
      requestContextHeaders: AGENT_REQUEST_HEADERS,
      compileBingTotalsFacets,
    }
  })
}

/** Create one framework-neutral client whose behavior is driven by the v1 registry. */
export function createGscdumpV1Client(options: CreateGscdumpV1ClientOptions): GscdumpV1Client {
  const retryOptions = resolveRetryOptions(options.retry)
  const apiRoot = options.apiRoot ?? DEFAULT_API_ROOT
  const fetchImpl = options.fetch ?? globalThis.fetch
  const inflight = new Map<string, Promise<unknown>>()

  if (typeof fetchImpl !== 'function')
    throw new TypeError('createGscdumpV1Client requires a fetch implementation in this runtime.')

  // Typed facade over an untyped body: the body only needs the operation
  // descriptor, and keeping the 30+-operation input/response unions out of its
  // expressions avoids TS2590 (union too complex), which grows with every
  // promoted operation. The cast is the only place the generic signature and
  // the erased implementation meet.
  const execute = (executeUntyped as unknown) as GscdumpV1Client['execute']

  async function executeUntyped(
    operationId: GscdumpV1OperationId,
    input: unknown,
    executeOptions: GscdumpV1ExecuteOptions = {},
  ): Promise<unknown> {
    const { isUnknownOperationError, protocol, registry, compileBingTotalsFacets } = await getRuntime()
    const entry = (() => {
      try {
        return registry.operation(operationId)
      }
      catch (cause) {
        if (isUnknownOperationError(cause))
          return null
        throw cause
      }
    })()
    if (!entry) {
      throw new GscdumpV1Error({
        code: 'request_validation',
        message: `Unknown gscdump v1 operation: ${operationId}`,
        retryable: false,
        details: { operationId },
      })
    }
    const { operation } = entry
    if (typeof input !== 'object' || input === null || Array.isArray(input))
      throw requestValidationError(operation.id, 'input', new TypeError('input must be an object.'))
    // The generic client shell erases params; the registry parses them before serialization.
    const buildRegisteredPath = registry.path as unknown as (
      id: GscdumpV1OperationId,
      params?: unknown,
      options?: { apiRoot?: string },
    ) => string
    const prepared = prepareRequest(
      params => buildRegisteredPath(operationId, params, { apiRoot }),
      operation,
      input as Record<string, unknown>,
      executeOptions,
    )
    if (operationId === 'partner.sites.bing.data.totals.get' && prepared.query && typeof prepared.query === 'object' && 'facets' in prepared.query && typeof prepared.query.facets === 'string') {
      try {
        compileBingTotalsFacets(prepared.query.facets)
      }
      catch (cause) {
        throw requestValidationError(operation.id, 'query', cause)
      }
    }
    let url: string
    try {
      url = appendQuery(prepared.path, prepared.query)
    }
    catch (cause) {
      throw requestValidationError(operation.id, 'query', cause)
    }
    const canRetry = operation.semantics.retry === 'idempotent'
    if (executeOptions.signal?.aborted)
      throw abortedRequestError(operation, executeOptions)
    const firstHeaders = await awaitWithAbort(
      buildRequestHeaders(options, operation, prepared, executeOptions),
      operation,
      executeOptions,
    )
    if (executeOptions.signal?.aborted)
      throw abortedRequestError(operation, executeOptions)

    const streamed = Object.values((operation as HttpV1OperationDefinition).responses).some(response => response.mediaType !== undefined)
    // Resolve auth before sharing. A rotating credential or request header must
    // never reuse another principal's read. Abortable calls keep their own fetch.
    const dedupeKey = !streamed && options.dedupe !== false && !executeOptions.signal
      && operation.semantics.kind === 'query'
      ? canonicalJson([operation.id, url, prepared.body, [...firstHeaders.entries()].sort(([a], [b]) => a.localeCompare(b))])
      : null
    if (dedupeKey) {
      const pending = inflight.get(dedupeKey)
      if (pending)
        return pending
    }

    const pending = performRequest()
    if (dedupeKey) {
      inflight.set(dedupeKey, pending)
      const remove = (): void => {
        if (inflight.get(dedupeKey) === pending)
          inflight.delete(dedupeKey)
      }
      void pending.then(remove, remove)
    }
    return pending

    /** Waits until the next attempt, or throws the error when there is none. */
    async function waitOrThrow(error: GscdumpV1Error, attempt: number, retryAfterMs = 0): Promise<void> {
      const delay = canRetry && error.retryable && attempt < retryOptions.maxAttempts
        ? retryDelay(attempt, retryAfterMs, retryOptions)
        : null
      if (delay === null)
        throw error
      await waitForRetry(delay, operation, executeOptions)
    }

    async function performRequest(): Promise<unknown> {
      // `waitOrThrow` ends the loop at the last attempt.
      for (let attempt = 1; ; attempt++) {
        if (executeOptions.signal?.aborted) {
          throw abortedRequestError(operation, executeOptions)
        }

        // Shared retries keep the authentication context used by their key and joiners.
        // Independent requests can resolve fresh credentials on each attempt.
        const headers = attempt === 1 || dedupeKey !== null
          ? firstHeaders
          : await awaitWithAbort(
              buildRequestHeaders(options, operation, prepared, executeOptions),
              operation,
              executeOptions,
            )
        if (executeOptions.signal?.aborted)
          throw abortedRequestError(operation, executeOptions)

        const connectionLost = (cause: unknown): GscdumpV1Error => isAbortError(cause, executeOptions.signal)
          ? abortedRequestError(operation, executeOptions, cause)
          : new GscdumpV1Error({
              code: 'network_error',
              message: `${operation.id}: network request failed`,
              requestId: executeOptions.requestId,
              retryable: canRetry,
              details: { attempts: attempt },
              cause,
            })

        let response: Response
        try {
          response = await fetchImpl(url, {
            method: operation.method,
            headers,
            body: prepared.body === undefined ? undefined : JSON.stringify(prepared.body),
            signal: executeOptions.signal,
          })
        }
        catch (cause) {
          await waitOrThrow(connectionLost(cause), attempt)
          continue
        }

        const requestId = requestIdFrom(response) ?? executeOptions.requestId
        const responseContract = (operation.responses as HttpV1OperationDefinition['responses'])[response.status]
        if (responseContract?.mediaType) {
          try {
            return responseContract.client.parse(response)
          }
          catch (cause) {
            if (response.body)
              await Promise.allSettled([response.body.cancel()])
            throw responseValidationError(operation.id, response.status, requestId, cause)
          }
        }
        let text: string
        try {
          text = await response.text()
        }
        catch (cause) {
          await waitOrThrow(connectionLost(cause), attempt)
          continue
        }
        if (executeOptions.signal?.aborted)
          throw abortedRequestError(operation, executeOptions)

        const retryAfterMs = parseRetryAfter(response.headers.get('retry-after'), Date.now())
        const unreadable = (cause: unknown): GscdumpV1Error => isUnavailableStatus(response.status)
          ? new GscdumpV1Error({
              code: 'upstream_unavailable',
              message: `${operation.id}: the API is not available now (status ${response.status})`,
              status: response.status,
              requestId,
              retryable: canRetry,
              details: { attempts: attempt, ...(retryAfterMs > 0 && { retryAfterMs }) },
              cause,
            })
          : responseValidationError(operation.id, response.status, requestId, cause)

        let payload: unknown
        try {
          payload = text ? JSON.parse(text) : null
        }
        catch (cause) {
          await waitOrThrow(unreadable(cause), attempt, retryAfterMs)
          continue
        }

        if (responseContract) {
          try {
            return responseContract.client.parse(payload)
          }
          catch (cause) {
            throw responseValidationError(operation.id, response.status, requestId, cause)
          }
        }

        if (response.ok) {
          throw new GscdumpV1Error({
            code: 'protocol_error',
            message: `${operation.id}: undeclared success status ${response.status}`,
            status: response.status,
            requestId,
            retryable: false,
            details: { status: response.status },
          })
        }

        let envelope: GscdumpV1ErrorEnvelope
        try {
          envelope = protocol.schemas.errorEnvelope.client.parse(payload)
        }
        catch (cause) {
          await waitOrThrow(unreadable(cause), attempt, retryAfterMs)
          continue
        }
        if (!(operation.errors as readonly string[]).includes(envelope.error.code)) {
          throw new GscdumpV1Error({
            code: 'protocol_error',
            message: `${operation.id}: undeclared error code ${envelope.error.code}`,
            status: response.status,
            requestId: envelope.error.requestId,
            retryable: false,
            details: { code: envelope.error.code },
          })
        }

        await waitOrThrow(new GscdumpV1Error({
          code: envelope.error.code,
          message: envelope.error.message,
          status: response.status,
          requestId: envelope.error.requestId,
          retryable: envelope.error.retryable,
          details: envelope.error.details ?? {},
        }), attempt, retryAfterMs)
      }
    }
  }

  // The type of the client says what each method takes. Here the ID is only a
  // name, because the union of all inputs is too large for the compiler.
  const run: (operation: string, input: unknown, executeOptions?: GscdumpV1ExecuteOptions) => Promise<unknown> = execute as never
  const methods = Object.entries(GSCDUMP_V1_SDK_METHODS)
    .map(([name, id]) => [name, (input: unknown = {}, executeOptions?: GscdumpV1ExecuteOptions) => run(id, input, executeOptions)])
  return { ...Object.fromEntries(methods), execute } as GscdumpV1Client
}
