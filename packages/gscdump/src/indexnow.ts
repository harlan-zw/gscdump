import type { Result } from './core/result'
import { err, ok } from './core/result'

export interface IndexNowInput { host: string, key: string, keyLocation: string }
export type IndexNowDelivery
  = | { _tag: 'accepted', httpStatus: 200, reason: null, retryAfterMs: null }
    | { _tag: 'pending', httpStatus: 202, reason: 'key-validation-pending', retryAfterMs: null }
    | { _tag: 'rejected', httpStatus: 400 | 403 | 422, reason: string, retryAfterMs: null }
    | { _tag: 'retrying', httpStatus: number, reason: string, retryAfterMs: number | null }
    | { _tag: 'failed', httpStatus: number, reason: string, retryAfterMs: null }
export interface IndexNowInvalidRequest { _tag: 'InvalidRequest', reason: string }
export interface IndexNowVerificationDiagnostic {
  readonly httpStatus: number | null
  readonly redirectTo: string | null
  readonly contentType: string | null
}
export type IndexNowVerification
  = | { _tag: 'verified' }
    | { _tag: 'verification-required', reason: string, diagnostic?: IndexNowVerificationDiagnostic }

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

function parseUrl(value: string): URL | null {
  return URL.canParse(value) ? new URL(value) : null
}
function parseInput(input: IndexNowInput): Result<URL, IndexNowInvalidRequest> {
  const location = parseUrl(input.keyLocation)
  if (!/^[a-z0-9-]{8,128}$/i.test(input.key))
    return err({ _tag: 'InvalidRequest', reason: 'invalid-key' })
  if (!location || location.protocol !== 'https:' || location.host !== input.host || location.username || location.password || location.hash || location.search || location.port)
    return err({ _tag: 'InvalidRequest', reason: 'invalid-key-location' })
  return ok(location)
}
function normalizeContentType(header: string | null): string | null {
  if (!header)
    return null
  const mediaType = header.split(';')[0]?.trim().toLowerCase()
  return mediaType || null
}
function isHtmlContentType(contentType: string | null): boolean {
  return Boolean(contentType && /^(?:text\/html|application\/xhtml\+xml)$/.test(contentType))
}
function looksLikeHtml(text: string): boolean {
  return /^\s*(?:<!doctype\s+html|<html\b|<head\b|<body\b)/i.test(text)
}
function classifyRedirectReason(host: string, redirectTo: string | null): string {
  const target = redirectTo ? parseUrl(redirectTo) : null
  if (!target)
    return 'key-file-redirected'
  const lowerHost = host.toLowerCase()
  const lowerTarget = target.host.toLowerCase()
  if (!lowerHost.startsWith('www.') && lowerTarget === `www.${lowerHost}`)
    return 'key-file-redirected-www'
  if (lowerHost.startsWith('www.') && lowerTarget === lowerHost.slice(4))
    return 'key-file-redirected-apex'
  return 'key-file-redirected'
}

export interface IndexNowClient {
  verify: (input: IndexNowInput) => Promise<Result<IndexNowVerification, IndexNowInvalidRequest>>
  submit: (input: IndexNowInput & { urls: string[] }) => Promise<Result<IndexNowDelivery, IndexNowInvalidRequest>>
}

export interface IndexNowOptions {
  fetch?: typeof globalThis.fetch
  clock?: () => Date
  timeoutMs?: number
  /**
   * The participating engine endpoint that receives submissions. Every participating engine shares
   * a submission with the others. In November 2026, Bing's endpoints answered Cloudflare Workers
   * egress with HTTP 429, and `https://yandex.com/indexnow` accepted it.
   * @default 'https://api.indexnow.org/indexnow'
   */
  endpoint?: string
}

export function indexNow(options: IndexNowOptions = {}): IndexNowClient {
  const fetch = options.fetch ?? globalThis.fetch
  const endpoint = options.endpoint ?? 'https://api.indexnow.org/indexnow'
  const timeoutMs = options.timeoutMs ?? 10_000
  const clock = options.clock ?? (() => new Date())
  return {
    async verify(input: IndexNowInput): Promise<Result<IndexNowVerification, IndexNowInvalidRequest>> {
      const parsed = parseInput(input)
      if (!parsed.ok)
        return parsed
      // Workers supports manual redirects. The status check rejects redirects without following them.
      const response = await fetch(input.keyLocation, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) })
      const contentType = normalizeContentType(response.headers.get('content-type'))
      if (REDIRECT_STATUSES.has(response.status)) {
        const locationHeader = response.headers.get('location')
        const redirectTo = locationHeader ? URL.parse(locationHeader, input.keyLocation)?.href ?? null : null
        return ok({
          _tag: 'verification-required',
          reason: classifyRedirectReason(input.host, redirectTo),
          diagnostic: { httpStatus: response.status, redirectTo, contentType },
        })
      }
      if (response.status !== 200) {
        const reason = response.status === 404 || response.status === 410
          ? 'key-file-not-found'
          : response.status === 401 || response.status === 403
            ? 'key-file-blocked'
            : response.status >= 500 && response.status <= 599
              ? 'key-file-server-error'
              : 'key-file-unavailable'
        return ok({
          _tag: 'verification-required',
          reason,
          diagnostic: { httpStatus: response.status, redirectTo: null, contentType },
        })
      }
      const diagnostic: IndexNowVerificationDiagnostic = { httpStatus: 200, redirectTo: null, contentType }
      if (isHtmlContentType(contentType)) {
        await response.body?.cancel()
        return ok({ _tag: 'verification-required', reason: 'key-file-html', diagnostic })
      }
      const reader = response.body?.getReader()
      if (!reader)
        return ok({ _tag: 'verification-required', reason: 'key-file-empty', diagnostic })
      const chunks: Uint8Array[] = []
      let length = 0
      for (;;) {
        const next = await reader.read()
        if (next.done)
          break
        length += next.value.length
        if (length > 1024) {
          await reader.cancel()
          const prefix = new TextDecoder().decode(chunks[0] ?? next.value.subarray(0, 256))
          return ok({
            _tag: 'verification-required',
            reason: looksLikeHtml(prefix) ? 'key-file-html' : 'key-file-too-large',
            diagnostic,
          })
        }
        chunks.push(next.value)
      }
      const bytes = new Uint8Array(length)
      let offset = 0
      for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.length
      }
      const text = new TextDecoder().decode(bytes).trim()
      if (!text)
        return ok({ _tag: 'verification-required', reason: 'key-file-empty', diagnostic })
      if (looksLikeHtml(text))
        return ok({ _tag: 'verification-required', reason: 'key-file-html', diagnostic })
      return ok(text === input.key ? { _tag: 'verified' } : { _tag: 'verification-required', reason: 'key-file-mismatch', diagnostic })
    },
    async submit(input: IndexNowInput & { urls: string[] }): Promise<Result<IndexNowDelivery, IndexNowInvalidRequest>> {
      const parsed = parseInput(input)
      if (!parsed.ok)
        return parsed
      if (!input.urls.length || input.urls.length > 10_000)
        return err({ _tag: 'InvalidRequest', reason: 'invalid-url-count' })
      const directory = parsed.value.pathname.slice(0, parsed.value.pathname.lastIndexOf('/') + 1)
      for (const value of input.urls) {
        const url = parseUrl(value)
        if (!url || !['https:', 'http:'].includes(url.protocol) || url.host !== input.host || url.username || url.password || url.port || url.hash || !url.pathname.startsWith(directory))
          return err({ _tag: 'InvalidRequest', reason: 'url-outside-key-scope' })
      }
      const response = await fetch(endpoint, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ host: input.host, key: input.key, keyLocation: input.keyLocation, urlList: input.urls }),
      })
      if (response.status === 200)
        return ok({ _tag: 'accepted', httpStatus: 200, reason: null, retryAfterMs: null })
      if (response.status === 202)
        return ok({ _tag: 'pending', httpStatus: 202, reason: 'key-validation-pending', retryAfterMs: null })
      if (response.status === 400 || response.status === 403 || response.status === 422)
        return ok({ _tag: 'rejected', httpStatus: response.status, reason: response.status === 403 ? 'invalid-key' : 'invalid-request', retryAfterMs: null })
      if (response.status === 429 || response.status >= 500) {
        const retry = response.headers.get('retry-after')
        const seconds = retry === null ? Number.NaN : Number(retry)
        const delay = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : retry === null ? Number.NaN : Date.parse(retry) - clock().getTime()
        return ok({ _tag: 'retrying', httpStatus: response.status, reason: response.status === 429 ? 'rate-limited' : 'service-unavailable', retryAfterMs: Number.isFinite(delay) ? Math.max(0, delay) : null })
      }
      return ok({ _tag: 'failed', httpStatus: response.status, reason: 'unexpected-response', retryAfterMs: null })
    },
  }
}
