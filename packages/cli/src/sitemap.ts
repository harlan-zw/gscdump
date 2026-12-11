import type { SitemapReadResult, SitemapWalkOptions } from 'sitemapd'
import type { AddressPolicy, HostLookup, PublicFetch } from './public-network'
import { createSitemapReader, parseRobotsSitemaps } from 'sitemapd'
import { createFetchDocumentLoader } from 'sitemapd/fetch'
import { checkPublicHttpUrl, createPublicFetch, isPublicAddress, systemHostLookup } from './public-network'

const COMMON_PATHS = [
  '/sitemap.xml',
  '/sitemap_index.xml',
  '/sitemap-index.xml',
  '/sitemaps.xml',
] as const

export interface LoadedSitemapUrls {
  urls: string[]
  /** The same URLs with the `lastmod` each feed declares. */
  entries: Array<{ loc: string, lastmod?: string }>
  complete: boolean
  documentsRead: number
}

export type LoadSitemapUrlsResult
  = | { _tag: 'ok', value: LoadedSitemapUrls }
    | { _tag: 'error', message: string }

export type DiscoverLiveSitemapResult
  = | { _tag: 'found', url: string, source: 'common_path' | 'robots' }
    | { _tag: 'not_found' }
    | { _tag: 'incomplete', failures: string[] }

/**
 * How live sitemap reads reach the network. The default fetch checks every
 * connection address against `isAllowedAddress`. Tests replace the parts.
 */
export interface LiveSitemapNetwork {
  fetch: PublicFetch
  resolveHost: HostLookup
  isAllowedAddress: AddressPolicy
}

let defaultPublicFetch: PublicFetch | undefined

function liveNetwork(network: Partial<LiveSitemapNetwork>): LiveSitemapNetwork {
  const resolveHost = network.resolveHost ?? systemHostLookup
  const isAllowedAddress = network.isAllowedAddress ?? isPublicAddress
  // One default fetch, so repeated reads share its connection pool.
  const fetch = network.fetch
    ?? (network.resolveHost || network.isAllowedAddress
      ? createPublicFetch({ resolveHost, isAllowedAddress })
      : defaultPublicFetch ??= createPublicFetch())
  return { resolveHost, isAllowedAddress, fetch }
}

/** Every request, each redirect and index child included, goes through the network policy. */
function createLiveReader(network: LiveSitemapNetwork): ReturnType<typeof createSitemapReader> {
  return createSitemapReader({
    loadDocument: createFetchDocumentLoader({ fetch: network.fetch }),
    authorizeTarget: ({ url }) => checkPublicHttpUrl(url, network.isAllowedAddress),
  })
}

function readFailure(result: Exclude<SitemapReadResult, { _tag: 'ok' }>): string {
  if (result._tag === 'not_found')
    return `${result.url}: HTTP ${result.status}`
  return `${result.url}: ${result.code ?? result.reason}: ${result.detail}`
}

export async function loadSitemapUrls(
  url: string,
  options: SitemapWalkOptions = {},
  network: Partial<LiveSitemapNetwork> = {},
): Promise<LoadSitemapUrlsResult> {
  const result = await createLiveReader(liveNetwork(network)).walk(url, options)
  if (result.documentsRead === 0) {
    return {
      _tag: 'error',
      message: result.failures[0]
        ? readFailure(result.failures[0].result)
        : 'No sitemap document was found',
    }
  }
  return {
    _tag: 'ok',
    value: {
      urls: result.entries.map(entry => entry.loc),
      entries: result.entries.map(entry => entry.lastmod === undefined
        ? { loc: entry.loc }
        : { loc: entry.loc, lastmod: entry.lastmod }),
      complete: result._tag === 'complete',
      documentsRead: result.documentsRead,
    },
  }
}

export async function discoverLiveSitemap(
  input: string,
  network: Partial<LiveSitemapNetwork> = {},
): Promise<DiscoverLiveSitemapResult> {
  const live = liveNetwork(network)
  let origin: string
  try {
    origin = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`).origin
  }
  catch {
    return { _tag: 'incomplete', failures: [`${input}: invalid site URL`] }
  }
  const originAccess = checkPublicHttpUrl(origin, live.isAllowedAddress)
  if (originAccess._tag === 'deny')
    return { _tag: 'incomplete', failures: [`${origin}: unauthorized: ${originAccess.reason}`] }
  const reader = createLiveReader(live)
  const failures: string[] = []
  for (const path of COMMON_PATHS) {
    const result = await reader.read(`${origin}${path}`)
    if (result._tag === 'ok')
      return { _tag: 'found', url: result.url, source: 'common_path' }
    if (result._tag !== 'not_found' && !(result._tag === 'failure' && result.reason === 'document'))
      failures.push(readFailure(result))
  }

  const robotsUrl = `${origin}/robots.txt`
  const robots = await live.fetch(robotsUrl, { redirect: 'manual' })
    .then(async (response) => {
      if (response.ok)
        return new Response(response.body).text()
      await response.body?.cancel()
      return ''
    })
    .catch((error: unknown) => {
      failures.push(`${robotsUrl}: ${error instanceof Error ? error.message : String(error)}`)
      return ''
    })
  for (const reference of parseRobotsSitemaps(robots, robotsUrl)) {
    const result = await reader.read(reference.loc)
    if (result._tag === 'ok')
      return { _tag: 'found', url: result.url, source: 'robots' }
    if (result._tag !== 'not_found')
      failures.push(readFailure(result))
  }
  return failures.length > 0 ? { _tag: 'incomplete', failures } : { _tag: 'not_found' }
}
