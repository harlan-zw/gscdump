import type { LookupAddress, LookupOptions } from 'node:dns'
import type { ClientRequest, IncomingMessage } from 'node:http'
import type { LookupFunction } from 'node:net'
import { Buffer } from 'node:buffer'
import { lookup as lookupHost } from 'node:dns/promises'
import { Agent as HttpAgent, request as httpRequest } from 'node:http'
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https'
import { BlockList, isIP } from 'node:net'
import process from 'node:process'
import { pipeline, Readable, Transform } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate, createInflateRaw } from 'node:zlib'

/** Resolves a host name to every address the system would connect to. */
export type HostLookup = (hostname: string) => Promise<string[]>

export type PublicTargetDecision
  = | { _tag: 'allow' }
    | { _tag: 'deny', reason: string }

export const systemHostLookup: HostLookup = async hostname =>
  (await lookupHost(hostname, { all: true, verbatim: true })).map(entry => entry.address)

// Special-purpose ranges from the IANA IPv4 and IPv6 registries. Loopback,
// private, shared (CGNAT), link-local (cloud metadata), documentation,
// multicast, and reserved space are never valid destinations.
const NON_PUBLIC = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  // Azure WireServer and its instance metadata host.
  ['168.63.129.16', 32],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  NON_PUBLIC.addSubnet(network, prefix, 'ipv4')
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const)
  NON_PUBLIC.addSubnet(network, prefix, 'ipv6')
// Only global unicast IPv6 (2000::/3) can be public. Everything outside it is
// unspecified, loopback, translated, unique local, link-local, or multicast.
const GLOBAL_UNICAST_IPV6 = new BlockList()
GLOBAL_UNICAST_IPV6.addSubnet('2000::', 3, 'ipv6')
// `::ffff:0:0/96` is not listed: BlockList matches every IPv4 address against
// it. `mappedIpv4` checks the embedded IPv4 address instead.

/** IPv4-mapped IPv6 (`::ffff:a.b.c.d`) carries an IPv4 destination. */
function mappedIpv4(address: string): string | undefined {
  const match = /^::ffff:(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/i.exec(address)
  if (!match)
    return undefined
  if (match[1])
    return match[1]
  const high = Number.parseInt(match[2]!, 16)
  const low = Number.parseInt(match[3]!, 16)
  return [high >> 8, high & 255, low >> 8, low & 255].join('.')
}

export function isPublicAddress(address: string): boolean {
  const mapped = mappedIpv4(address)
  if (mapped)
    return isPublicAddress(mapped)
  const family = isIP(address)
  if (family === 0)
    return false
  if (family === 6 && !GLOBAL_UNICAST_IPV6.check(address, 'ipv6'))
    return false
  return !NON_PUBLIC.check(address, family === 4 ? 'ipv4' : 'ipv6')
}

/** Decides whether the CLI may connect to one resolved address. */
export type AddressPolicy = (address: string) => boolean

/** Remove user names and passwords from URLs in a message. */
export function redactCredentials(text: string): string {
  return text.replace(/\b(https?:\/\/)[^\s/?#@]*@/gi, '$1')
}

export class PublicNetworkError extends Error {
  override name = 'PublicNetworkError'
}

/**
 * Check what is knowable from the URL alone: the protocol, loopback names, and
 * IP literals. A socket to an IP literal skips DNS lookup, so this check is the
 * only one for literals. Host names are checked at connect time.
 */
export function checkPublicHttpUrl(url: string, isAllowedAddress: AddressPolicy = isPublicAddress): PublicTargetDecision {
  let parsed: URL
  try {
    parsed = new URL(url)
  }
  catch {
    return { _tag: 'deny', reason: 'invalid URL' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
    return { _tag: 'deny', reason: 'only HTTP(S) sitemap targets are supported' }
  if (parsed.username || parsed.password)
    return { _tag: 'deny', reason: 'URLs with a user name or password are not supported' }

  // WHATWG URL parsing already turns `127.1`, `0x7f.0.0.1`, and `2130706433` into dotted IPv4.
  const host = parsed.hostname.replace(/^\[(.*)\]$/, '$1').toLowerCase()
  if (host === 'localhost' || host.endsWith('.localhost'))
    return { _tag: 'deny', reason: `${host} is not on the public network (loopback name)` }
  if (isIP(host) !== 0 && !isAllowedAddress(host))
    return { _tag: 'deny', reason: `${host} is not on the public network` }
  return { _tag: 'allow' }
}

type LookupCallback = (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void

/**
 * A `net` lookup that resolves the host and refuses it when any address is
 * not allowed. The socket dials only an address this function returned, so
 * the checked address is the dialed address.
 */
export function createPublicLookup(resolveHost: HostLookup, isAllowedAddress: AddressPolicy): LookupFunction {
  const decide = (hostname: string, options: LookupOptions, addresses: string[]): Parameters<LookupCallback> => {
    const blocked = addresses.filter(address => !isAllowedAddress(address))
    if (blocked.length > 0)
      return [new PublicNetworkError(`${hostname} is not on the public network (resolves to ${blocked.join(', ')})`), []]
    const family = typeof options.family === 'number' ? options.family : options.family === 'IPv6' ? 6 : options.family === 'IPv4' ? 4 : 0
    const usable = addresses.filter(address => family === 0 || isIP(address) === family)
    if (usable.length === 0)
      return [Object.assign(new Error(`${hostname} did not resolve to a usable address`), { code: 'ENOTFOUND' }), []]
    return options.all
      ? [null, usable.map(address => ({ address, family: isIP(address) }))]
      : [null, usable[0]!, isIP(usable[0]!)]
  }
  const asError = (error: unknown): Error => error instanceof Error ? error : new Error(String(error))
  return ((hostname: string, options: LookupOptions, callback: LookupCallback) => {
    // The callback runs outside the promise chain, as with `dns.lookup`.
    resolveHost(hostname)
      .then(addresses => decide(hostname, options, addresses), (error: unknown) => [asError(error), []] as Parameters<LookupCallback>)
      .catch((error: unknown) => [asError(error), []] as Parameters<LookupCallback>)
      .then(args => process.nextTick(() => callback(...args)))
  }) as LookupFunction
}

/** The response fields the sitemap reader and robots.txt probe use. */
export interface PublicFetchResponse {
  ok: boolean
  status: number
  statusText: string
  headers: Pick<Headers, 'get'>
  body: ReadableStream<Uint8Array> | null
}

export type PublicFetch = (input: string, init?: { method?: string, headers?: HeadersInit, signal?: AbortSignal | null, redirect?: RequestRedirect }) => Promise<PublicFetchResponse>

/**
 * HTTP `deflate` is zlib-wrapped, but some servers send raw deflate. Pick the
 * decoder from the first two bytes: a zlib header has compression method 8
 * and a 16-bit value divisible by 31.
 */
function createDeflateDecoder(): Transform {
  let inner: Transform | undefined
  let head = Buffer.alloc(0)
  const start = (self: Transform, chunk: Buffer): Transform => {
    const zlib = chunk.length >= 2 && (chunk[0]! & 0x0F) === 8 && ((chunk[0]! << 8) | chunk[1]!) % 31 === 0
    const decoder = zlib ? createInflate() : createInflateRaw()
    decoder.on('data', (data: Buffer) => self.push(data))
    decoder.on('error', error => self.destroy(error))
    return decoder
  }
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      if (!inner) {
        head = Buffer.concat([head, chunk])
        if (head.length < 2)
          return callback()
        inner = start(this, head)
        chunk = head
      }
      inner.write(chunk, () => callback())
    },
    flush(callback) {
      inner ??= start(this, head)
      inner.once('end', () => callback())
      if (!inner.writableEnded && head.length < 2 && head.length > 0)
        inner.write(head)
      inner.end()
    },
  })
}

const DECODERS: Record<string, () => Transform> = {
  'gzip': createGunzip,
  'x-gzip': createGunzip,
  'deflate': createDeflateDecoder,
  'br': createBrotliDecompress,
}

/**
 * Undo each content coding, last applied first. An unknown coding throws, so
 * the reader never parses bytes it cannot decode. `pipeline` passes a
 * response error on to the decoders, so the reader sees it.
 */
function decodeBody(response: IncomingMessage): Readable {
  const codings = String(response.headers['content-encoding'] ?? '')
    .split(',')
    .map(coding => coding.trim().toLowerCase())
    .filter(coding => coding !== '' && coding !== 'identity')
  const decoders = codings.reverse().map((coding) => {
    const create = DECODERS[coding]
    if (!create)
      throw new Error(`Unsupported content encoding: ${coding}`)
    return create()
  })
  return decoders.length === 0 ? response : pipeline([response, ...decoders], () => {}) as unknown as Readable
}

/** Idle time on a connection before the request fails, in milliseconds. */
export const PUBLIC_FETCH_IDLE_TIMEOUT_MS = 30_000

/** Time for one request from DNS lookup to the last body byte, in milliseconds. */
export const PUBLIC_FETCH_DEADLINE_MS = 120_000

const DEFAULT_HEADERS = {
  'accept': '*/*',
  'accept-encoding': 'gzip, deflate, br',
  'user-agent': 'gscdump (+https://gscdump.com)',
}

function timeoutError(url: string, ms: number): Error {
  const error = new Error(`${url} did not finish within ${ms}ms`)
  error.name = 'TimeoutError'
  return error
}

/**
 * GET over `node:http` with a public-network policy on every connection. It
 * never follows redirects: the caller sends each hop back through this check.
 * Every failure rejects the promise or errors the body stream; none throws.
 */
export function createPublicFetch(options: { resolveHost?: HostLookup, isAllowedAddress?: AddressPolicy, idleTimeoutMs?: number, deadlineMs?: number } = {}): PublicFetch {
  const isAllowedAddress = options.isAllowedAddress ?? isPublicAddress
  const idleTimeoutMs = options.idleTimeoutMs ?? PUBLIC_FETCH_IDLE_TIMEOUT_MS
  const deadlineMs = options.deadlineMs ?? PUBLIC_FETCH_DEADLINE_MS
  const lookup = createPublicLookup(options.resolveHost ?? systemHostLookup, isAllowedAddress)
  // Own agents, so a pooled socket was always opened through this lookup.
  const agents = { http: new HttpAgent({ keepAlive: true, lookup }), https: new HttpsAgent({ keepAlive: true, lookup }) }
  return (input, init = {}) => new Promise((resolve, reject) => {
    const target = checkPublicHttpUrl(input, isAllowedAddress)
    if (target._tag === 'deny') {
      reject(new PublicNetworkError(target.reason))
      return
    }
    const url = new URL(input)
    const secure = url.protocol === 'https:'
    let received: IncomingMessage | undefined
    let sent: ClientRequest | undefined
    // After headers arrive, fail the body stream itself so the reader sees
    // the `TimeoutError`. sitemapd maps that name to its `timeout` code.
    const fail = (error: Error): void => {
      if (received)
        received.destroy(error)
      else
        sent?.destroy(error)
    }
    // One deadline covers DNS, connect, headers, and body. The socket idle
    // timer starts only after connect, so it cannot cover DNS on its own.
    const deadline = setTimeout(() => fail(timeoutError(input, deadlineMs)), deadlineMs)
    deadline.unref()
    const request = (secure ? httpsRequest : httpRequest)(url, {
      method: init.method ?? 'GET',
      headers: { ...DEFAULT_HEADERS, ...Object.fromEntries(new Headers(init.headers)) },
      agent: secure ? agents.https : agents.http,
      lookup,
      ...(init.signal ? { signal: init.signal } : {}),
    }, (response) => {
      received = response
      response.once('close', () => clearTimeout(deadline))
      try {
        const headers = new Headers()
        for (const [name, value] of Object.entries(response.headers)) {
          for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value])
            headers.append(name, item)
        }
        const status = response.statusCode ?? 0
        resolve({
          ok: status >= 200 && status < 300,
          status,
          statusText: response.statusMessage ?? '',
          headers,
          // Only a success body is read. Redirect and error bodies pass through undecoded.
          body: Readable.toWeb(status >= 200 && status < 300 ? decodeBody(response) : response) as unknown as ReadableStream<Uint8Array>,
        })
      }
      catch (error) {
        response.destroy()
        reject(error)
      }
    })
    sent = request
    request.setTimeout(idleTimeoutMs, () => fail(timeoutError(input, idleTimeoutMs)))
    // A 101 detaches the socket from the request and emits no response.
    request.once('upgrade', (response, socket) => {
      socket.destroy()
      reject(new Error(`${input} answered ${response.statusCode} ${response.statusMessage ?? ''}`.trim()))
    })
    // Any close before a response settles the promise. After a response, `reject` does nothing.
    request.once('close', () => {
      if (!received)
        clearTimeout(deadline)
      reject(new Error(`${input} closed before a response`))
    })
    request.on('error', reject)
    request.end()
  })
}
