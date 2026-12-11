import { lookup } from 'node:dns/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP } from 'node:net'
import { Readable } from 'node:stream'

const blocked = new BlockList()
for (const [address, prefix] of [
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
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) blocked.addSubnet(address, prefix, 'ipv4')
for (const [address, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const)
  blocked.addSubnet(address, prefix, 'ipv6')
const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')

function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4)
    return !blocked.check(address, 'ipv4')
  return isIP(address) === 6 && globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6')
}

/** Resolve once, then pin the connection. A second DNS lookup could rebind to a private address. */
export function createPublicFetch(transport?: typeof globalThis.fetch): (url: string, init?: RequestInit) => Promise<Response> {
  return async (url, init) => {
    const target = new URL(url)
    if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password)
      throw new Error('Discovery requires an HTTP(S) URL without credentials.')
    const hostname = target.hostname.replace(/^\[|\]$/g, '')
    const addresses = isIP(hostname)
      ? [{ address: hostname, family: isIP(hostname) }]
      : await lookup(hostname, { all: true })
    if (addresses.length === 0 || addresses.some(({ address }) => !isPublicAddress(address)))
      throw new Error('Discovery requires a public network destination.')
    if (transport)
      return transport(url, { ...init, redirect: 'manual' })

    const pinned = addresses[0]!
    return new Promise<Response>((resolve, reject) => {
      const request = (target.protocol === 'https:' ? httpsRequest : httpRequest)(target, {
        method: 'GET',
        agent: false,
        family: pinned.family,
        signal: init?.signal ?? AbortSignal.timeout(10_000),
        // Keep the URL hostname for Host and TLS verification. Only the socket address changes.
        lookup: (_hostname, _options, callback) => callback(null, pinned.address, pinned.family),
      }, (incoming) => {
        const headers = new Headers()
        for (const [key, value] of Object.entries(incoming.headers)) {
          if (value !== undefined)
            headers.set(key, Array.isArray(value) ? value.join(', ') : value)
        }
        const status = incoming.statusCode ?? 500
        if ([204, 205, 304].includes(status)) {
          incoming.resume()
          resolve(new Response(null, { status, headers }))
        }
        else {
          resolve(new Response(Readable.toWeb(incoming) as ReadableStream<Uint8Array>, { status, headers }))
        }
      })
      request.on('error', reject)
      request.end()
    })
  }
}
