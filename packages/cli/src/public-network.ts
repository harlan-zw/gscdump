import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'

/** Resolves a host name to every address the system would connect to. */
export type HostLookup = (hostname: string) => Promise<string[]>

export type PublicTargetDecision
  = | { _tag: 'allow' }
    | { _tag: 'deny', reason: string }

export const systemHostLookup: HostLookup = async hostname =>
  (await lookup(hostname, { all: true, verbatim: true })).map(entry => entry.address)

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
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const)
  NON_PUBLIC.addSubnet(network, prefix, 'ipv6')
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
  return !NON_PUBLIC.check(address, family === 4 ? 'ipv4' : 'ipv6')
}

/**
 * Allow an HTTP(S) URL only when its host is on the public network. A host
 * name passes only when every address it resolves to is public.
 *
 * This check runs before each request. The request resolves the name again,
 * so a DNS answer that changes between the two lookups is not covered.
 */
export async function authorizePublicHttpTarget(url: string, resolveHost: HostLookup = systemHostLookup): Promise<PublicTargetDecision> {
  let parsed: URL
  try {
    parsed = new URL(url)
  }
  catch {
    return { _tag: 'deny', reason: 'invalid URL' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
    return { _tag: 'deny', reason: 'only HTTP(S) sitemap targets are supported' }

  // WHATWG URL parsing already turns `127.1`, `0x7f.0.0.1`, and `2130706433` into dotted IPv4.
  const host = parsed.hostname.replace(/^\[(.*)\]$/, '$1').toLowerCase()
  const notPublic = (detail: string): PublicTargetDecision =>
    ({ _tag: 'deny', reason: `${host} is not on the public network (${detail})` })
  if (host === 'localhost' || host.endsWith('.localhost'))
    return notPublic('loopback name')
  if (isIP(host) !== 0)
    return isPublicAddress(host) ? { _tag: 'allow' } : notPublic(host)

  let addresses: string[]
  try {
    addresses = await resolveHost(host)
  }
  catch (error) {
    return { _tag: 'deny', reason: `${host} did not resolve: ${error instanceof Error ? error.message : String(error)}` }
  }
  if (addresses.length === 0)
    return { _tag: 'deny', reason: `${host} did not resolve to any address` }
  const blocked = addresses.filter(address => !isPublicAddress(address))
  return blocked.length === 0 ? { _tag: 'allow' } : notPublic(`resolves to ${blocked.join(', ')}`)
}
