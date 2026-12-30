import type {
  CanonicalWebhookEnvelope,
  PartnerWebhookHeaders,
  UnknownWebhookEnvelope,
  WebhookEnvelope,
} from '@gscdump/contracts'
import type { Result } from 'gscdump/result'
import { canonicalWebhookEventTypeSchema, partnerWebhookEnvelopeSchema, WEBHOOK_CONTRACT_VERSION_HEADER, WEBHOOK_DELIVERY_HEADER, WEBHOOK_EVENT_HEADER, WEBHOOK_SIGNATURE_HEADER, WEBHOOK_TIMESTAMP_HEADER, webhookEnvelopeBaseSchema } from '@gscdump/contracts'
import { err, ok, unwrapResult } from 'gscdump/result'
import { PartnerApiError, partnerErrorToException } from './errors'

export {
  CANONICAL_WEBHOOK_EVENTS,
  VALID_WEBHOOK_EVENTS,
  WEBHOOK_CONTRACT_VERSION,
  WEBHOOK_CONTRACT_VERSION_HEADER,
  WEBHOOK_DELIVERY_HEADER,
  WEBHOOK_EVENT_HEADER,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TIMESTAMP_HEADER,
} from '@gscdump/contracts'

const encoder = new TextEncoder()

function toPayloadString(payload: string | object): string {
  return typeof payload === 'string' ? payload : JSON.stringify(payload)
}

function bytesToHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes))
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('')
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^[\da-f]+$/i.test(hex) || hex.length % 2 !== 0)
    return null
  const bytes = new Uint8Array(hex.length / 2)
  for (let i = 0; i < bytes.length; i++)
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return bytes
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length)
    return false
  let diff = 0
  for (let i = 0; i < a.length; i++)
    diff |= a[i]! ^ b[i]!
  return diff === 0
}

function signatureHex(signature: string): string | null {
  const trimmed = signature.trim()
  return trimmed.startsWith('sha256=') ? trimmed.slice('sha256='.length) : null
}

function assertSecret(secret: string | undefined): void {
  // An unset environment variable must not become an empty key that anybody can sign with.
  if (!secret?.trim())
    throw new TypeError('The webhook secret is empty')
}

async function hmacSha256(payload: string, secret: string): Promise<ArrayBuffer> {
  assertSecret(secret)
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return crypto.subtle.sign('HMAC', key, encoder.encode(payload))
}

export async function signWebhookPayload(payload: string | object, secret: string): Promise<string> {
  const payloadString = toPayloadString(payload)
  return `sha256=${bytesToHex(await hmacSha256(payloadString, secret))}`
}

export async function verifyWebhookSignature(payload: string | object, signature: string | null | undefined, secret: string): Promise<boolean> {
  assertSecret(secret)
  if (!signature)
    return false
  const hex = signatureHex(signature)
  if (!hex)
    return false
  const received = hexToBytes(hex)
  if (!received)
    return false
  const expected = new Uint8Array(await hmacSha256(toPayloadString(payload), secret))
  return constantTimeEqual(expected, received)
}

declare const verified: unique symbol

/** An envelope whose signature matched. Only {@link parseWebhookPayload} returns one. */
export type VerifiedWebhook<TEnvelope> = TEnvelope & { readonly [verified]: true }

/**
 * A verified delivery. `UnknownEvent` is an event that gscdump.com added after
 * this version of the SDK. Record its `deliveryId` and answer 2xx: a failure
 * makes gscdump.com send it again, and then drop it.
 */
export type WebhookPayload<TEnvelope extends WebhookEnvelope = CanonicalWebhookEnvelope>
  = | { _tag: 'KnownEvent', envelope: VerifiedWebhook<TEnvelope> }
    | { _tag: 'UnknownEvent', envelope: VerifiedWebhook<UnknownWebhookEnvelope> }

export interface ParseWebhookPayloadOptions {
  /** The signing secret of this endpoint. An empty one throws. */
  secret: string
  signature?: string | null
  headers?: PartnerWebhookHeaders | Headers
}

/**
 * Errors-as-values core for {@link parseWebhookPayload}: a failed HMAC signature
 * check is a caller-actionable `auth` (401) failure at the webhook boundary, so
 * it is returned as a modelled `PartnerApiError` rather than only thrown. A
 * malformed envelope (schema parse) is a defect and keeps propagating.
 */
async function parseWebhookPayloadResult<TEnvelope extends WebhookEnvelope>(
  payload: string | object,
  options: ParseWebhookPayloadOptions,
): Promise<Result<WebhookPayload<TEnvelope>, PartnerApiError>> {
  // JavaScript can call this without options.
  assertSecret(options?.secret)
  const payloadString = toPayloadString(payload)
  const signature = options.signature ?? readWebhookHeaders(options.headers).signature

  if (!await verifyWebhookSignature(payloadString, signature, options.secret)) {
    return err(new PartnerApiError({
      kind: 'auth',
      statusCode: 401,
      message: 'Invalid webhook signature',
    }))
  }

  const body: unknown = JSON.parse(payloadString)
  const envelope = webhookEnvelopeBaseSchema.parse(body)
  return ok(canonicalWebhookEventTypeSchema.safeParse(envelope.event).success
    ? { _tag: 'KnownEvent', envelope: partnerWebhookEnvelopeSchema.parse(body) as unknown as VerifiedWebhook<TEnvelope> }
    : { _tag: 'UnknownEvent', envelope: envelope as VerifiedWebhook<UnknownWebhookEnvelope> })
}

/**
 * Verify and parse a webhook delivery. Without a type argument a known envelope
 * is discriminated on `event`, so narrowing on `'user.allowance.notice'` gives a
 * typed, validated `data`. With a type argument it is `WebhookEnvelope<TData>`,
 * and only the typed events have validated `data`.
 */
export async function parseWebhookPayload(payload: string | object, options: ParseWebhookPayloadOptions): Promise<WebhookPayload>
export async function parseWebhookPayload<TData extends Record<string, unknown>>(payload: string | object, options: ParseWebhookPayloadOptions): Promise<WebhookPayload<WebhookEnvelope<TData>>>
export async function parseWebhookPayload<TData extends Record<string, unknown>>(
  payload: string | object,
  options: ParseWebhookPayloadOptions,
): Promise<WebhookPayload<WebhookEnvelope<TData>>> {
  return unwrapResult(await parseWebhookPayloadResult<WebhookEnvelope<TData>>(payload, options), partnerErrorToException)
}

export function readWebhookHeaders(headers: Headers | PartnerWebhookHeaders | null | undefined): Required<PartnerWebhookHeaders> {
  if (!headers) {
    return {
      event: null,
      delivery: null,
      contractVersion: null,
      timestamp: null,
      signature: null,
    }
  }

  if (headers instanceof Headers) {
    return {
      event: headers.get(WEBHOOK_EVENT_HEADER),
      delivery: headers.get(WEBHOOK_DELIVERY_HEADER),
      contractVersion: headers.get(WEBHOOK_CONTRACT_VERSION_HEADER),
      timestamp: headers.get(WEBHOOK_TIMESTAMP_HEADER),
      signature: headers.get(WEBHOOK_SIGNATURE_HEADER),
    }
  }

  return {
    event: headers.event ?? null,
    delivery: headers.delivery ?? null,
    contractVersion: headers.contractVersion ?? null,
    timestamp: headers.timestamp ?? null,
    signature: headers.signature ?? null,
  }
}
