import type { GscdumpV1ClientErrorCode } from '@gscdump/sdk/v1'
import type { StopDetails } from './stop'
import { z } from 'zod'
import { quotedText } from './render/layout'

/**
 * gscdump.com ends a CLI session 90 days after the browser login. It refuses an
 * expired session with HTTP 401 and `details.reason: 'session_expired'`: in the
 * h3 body of `/api/cli/*` (`data.details`) and in the v1 error envelope
 * (`error.details`). The reason is the contract. The message is not.
 */
const sessionExpiredDetailsSchema = z.object({ reason: z.literal('session_expired') })
const sessionExpiredBodySchema = z.union([
  z.object({ data: z.object({ details: sessionExpiredDetailsSchema }) }),
  z.object({ error: z.object({ details: sessionExpiredDetailsSchema }) }),
])

export const HOSTED_SESSION_EXPIRED: StopDetails = {
  code: 'HOSTED_CREDENTIALS_REJECTED',
  message: 'Your gscdump.com session expired. Run `gscdump auth login --mode hosted`.',
  nextCommand: 'gscdump auth login --mode hosted',
}

export const HOSTED_SESSION_REJECTED_MESSAGE = 'gscdump.com rejected the CLI session. Run `gscdump auth login --mode hosted` again.'
export const HOSTED_KEY_REJECTED_MESSAGE = 'gscdump.com rejected the API key. Run `gscdump auth login --mode hosted --api-key KEY` with a valid key.'

export const HOSTED_V1_SESSION_REJECTED: StopDetails = {
  code: 'HOSTED_CREDENTIALS_REJECTED',
  message: HOSTED_SESSION_REJECTED_MESSAGE,
  nextCommand: 'gscdump auth login --mode hosted',
}

export const HOSTED_V1_KEY_REJECTED: StopDetails = {
  code: 'HOSTED_CREDENTIALS_REJECTED',
  message: HOSTED_KEY_REJECTED_MESSAGE,
  nextCommand: null,
}

/** The 401 body of a `/api/cli/*` route or a v1 operation says the CLI session expired. */
export function isSessionExpiredBody(body: unknown): boolean {
  return sessionExpiredBodySchema.safeParse(body).success
}

/**
 * A `GscdumpV1Error` for an expired CLI session. Matched by name, not
 * `instanceof`, so the error handler does not load the SDK on every run.
 */
export function isSessionExpiredError(error: unknown): boolean {
  if (!(error instanceof Error) || error.name !== 'GscdumpV1Error')
    return false
  const { status, details } = error as { status?: unknown, details?: unknown }
  return status === 401 && sessionExpiredDetailsSchema.safeParse(details).success
}

/**
 * Classify a non-expired `GscdumpV1Error` so Hosted v1 failures (such as a
 * revoked CLI session on `fleet`) never fall through to Google's error
 * classifier or print Local Google credential sources.
 */
export function hostedV1UnauthorizedStop(error: unknown): StopDetails | null {
  if (!(error instanceof Error) || error.name !== 'GscdumpV1Error')
    return null
  const { status, code } = error as { status?: unknown, code?: unknown }
  if (status !== 401 || code !== 'unauthorized')
    return null
  if (/\bcli session\b/i.test(error.message))
    return HOSTED_V1_SESSION_REJECTED
  if (/\b(?:api key|bearer credential)\b/i.test(error.message))
    return HOSTED_V1_KEY_REJECTED
  return {
    code: 'HOSTED_CREDENTIALS_REJECTED',
    message: error.message,
    nextCommand: null,
  }
}

/** What each code that the SDK gives itself says about the call. `unknown`: nobody can say how it ended. */
const SDK_OUTCOMES = {
  aborted: 'unknown',
  credential_resolution: 'not-sent',
  network_error: 'unknown',
  protocol_error: 'unknown',
  request_validation: 'not-sent',
  response_validation: 'unknown',
  upstream_unavailable: 'unknown',
} as const satisfies Record<GscdumpV1ClientErrorCode, 'not-sent' | 'unknown'>

/** Null for a code of gscdump.com, which came with its own message. */
export function sdkOutcomeOf(code: unknown): 'not-sent' | 'unknown' | null {
  return typeof code === 'string' && Object.hasOwn(SDK_OUTCOMES, code) ? SDK_OUTCOMES[code as GscdumpV1ClientErrorCode] : null
}

/** Whether the message of an error is the text of gscdump.com, and not of the CLI or its SDK. */
export function isServerText(error: Error): boolean {
  return isHostedV1Error(error) && sdkOutcomeOf((error as { code?: unknown }).code) === null
}

/** Why a hosted call failed, for a sentence of the CLI. The words of gscdump.com stay in quotes. */
export function failureText(error: unknown): string {
  if (!(error instanceof Error))
    return String(error)
  return isServerText(error) ? `gscdump.com says ${quotedText(error.message)}` : error.message
}

export function isHostedV1Error(error: unknown): error is Error {
  return error instanceof Error && error.name === 'GscdumpV1Error'
}
