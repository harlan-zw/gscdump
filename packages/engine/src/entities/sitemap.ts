import type {
  CreateSitemapReadStoreOptions,
  DateRange,
  SitemapMembershipEvent,
  SitemapReadStore,
  SitemapSiteGenerationManifest,
} from './sitemap-shared'
import { decodeParquetToRows } from '../adapters/hyparquet'
import { readOptional } from '../adapters/read-optional'
import {
  sitemapSiteGenerationManifestKey,
  sitemapSiteManifestKey,
  sitemapSiteManifestsPrefix,
} from '../entity-keys'
import { createSitemapGenerationReadMethods } from './sitemap-generation'

const SITEMAP_LOAD_CONCURRENCY = 8

type FetchOutcome<T>
  = | { _tag: 'ok', value: T }
    | { _tag: 'err', error: unknown }

function settleFetch<T>(promise: Promise<T>): Promise<FetchOutcome<T>> {
  return promise.then(
    value => ({ _tag: 'ok' as const, value }),
    error => ({ _tag: 'err' as const, error }),
  )
}

function createConcurrencyLimiter(limit: number): <T>(fn: () => Promise<T>) => Promise<T> {
  let active = 0
  const queue: Array<() => void> = []

  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (active >= limit)
      await new Promise<void>(resolve => queue.push(resolve))
    active++
    try {
      return await fn()
    }
    finally {
      active--
      queue.shift()?.()
    }
  }
}

function manifestListPrefixes(basePrefix: string, fromStartMs: number, maxObservedAt: number): string[] {
  if (!Number.isFinite(fromStartMs) || fromStartMs <= 0 || maxObservedAt < fromStartMs)
    return [basePrefix]
  const min = Math.floor(fromStartMs)
  const max = Math.floor(maxObservedAt)
  for (let trailingDigits = 8; trailingDigits <= 12; trailingDigits++) {
    const step = 10 ** trailingDigits
    const firstBucket = Math.floor(min / step)
    const lastBucket = Math.floor(max / step)
    if (lastBucket - firstBucket + 1 <= 2) {
      const prefixWidth = 13 - trailingDigits
      const prefixes: string[] = []
      for (let bucket = firstBucket; bucket <= lastBucket; bucket++)
        prefixes.push(`${basePrefix}${String(bucket).padStart(prefixWidth, '0')}`)
      return prefixes
    }
  }
  return [basePrefix]
}

function parseManifestObservedAt(key: string, prefix: string): number | null {
  if (!key.startsWith(prefix))
    return null
  const match = /^(\d+)__[^/]+\.json$/.exec(key.slice(prefix.length))
  if (!match)
    return null
  const value = Number(match[1])
  return Number.isSafeInteger(value) ? value : null
}

function dateInRange(date: string, range: DateRange | undefined): boolean {
  return (!range?.from || date >= range.from) && (!range?.to || date <= range.to)
}

function rowToMembershipEvent(row: Record<string, unknown>): SitemapMembershipEvent | undefined {
  const op = String(row.op)
  if (op !== 'added' && op !== 'removed' && op !== 'updated')
    return undefined
  return {
    feedpath: String(row.feedpath),
    feedpathHash: String(row.feedpath_hash),
    urlHash: String(row.url_hash),
    op,
    loc: String(row.loc),
    lastmod: row.lastmod == null ? undefined : String(row.lastmod),
    previousLastmod: row.previous_lastmod == null ? undefined : String(row.previous_lastmod),
    generationId: String(row.generation_id),
    observedAt: Number(row.observed_at),
    sequence: Number(row.sequence),
    projectsState: Boolean(row.projects_state),
  }
}

export function createSitemapReadStore(opts: CreateSitemapReadStoreOptions): SitemapReadStore {
  const ds = opts.dataSource
  const generationReads = createSitemapGenerationReadMethods(opts)

  async function readManifest(key: string): Promise<SitemapSiteGenerationManifest | undefined> {
    const bytes = await readOptional(ds, key)
    return bytes === undefined
      ? undefined
      : JSON.parse(new TextDecoder().decode(bytes)) as SitemapSiteGenerationManifest
  }

  async function loadEventFile(key: string): Promise<SitemapMembershipEvent[]> {
    const bytes = await readOptional(ds, key)
    if (!bytes)
      throw new Error(`published sitemap event missing: ${key}`)
    const rows = await decodeParquetToRows(bytes)
    rows.sort((left, right) =>
      Number(left.sequence) - Number(right.sequence)
      || String(left.url_hash).localeCompare(String(right.url_hash)),
    )
    const events: SitemapMembershipEvent[] = []
    for (const row of rows) {
      const event = rowToMembershipEvent(row)
      if (event)
        events.push(event)
    }
    return events
  }

  return {
    ...generationReads,
    async* loadEvents(ctx, dateRange) {
      const current = await readManifest(sitemapSiteManifestKey(ctx))
      if (!current)
        return

      const currentDate = new Date(current.observedAt).toISOString().slice(0, 10)
      if (dateRange?.from && currentDate < dateRange.from)
        return

      // Wave-prefetch candidate generation manifests in bounded concurrent
      // batches while still walking and verifying the exact previousManifestKey
      // ancestry chain.
      const limitManifestRead = createConcurrencyLimiter(SITEMAP_LOAD_CONCURRENCY)
      const manifestCache = new Map<string, Promise<FetchOutcome<SitemapSiteGenerationManifest | undefined>>>()
      let candidateKeys: string[] = []
      let candidateIndexByKey = new Map<string, number>()

      if (current.previousManifestKey) {
        const prefix = `${sitemapSiteManifestsPrefix(ctx)}/`
        const currentKey = sitemapSiteGenerationManifestKey(ctx, {
          id: current.generationId,
          observedAt: current.observedAt,
        })
        const fromStartMs = dateRange?.from ? Date.parse(`${dateRange.from}T00:00:00.000Z`) : Number.NaN
        const prefixes = manifestListPrefixes(prefix, fromStartMs, current.observedAt)
        try {
          const pages = await Promise.all(prefixes.map(itemPrefix => ds.list(itemPrefix)))
          const uniqueKeys = new Set<string>()
          const candidates: Array<{ key: string, ts: number }> = []
          for (const page of pages) {
            for (const key of page) {
              if (key === currentKey || uniqueKeys.has(key))
                continue
              uniqueKeys.add(key)
              const ts = parseManifestObservedAt(key, prefix)
              if (ts === null || ts > current.observedAt)
                continue
              if (Number.isFinite(fromStartMs) && ts < fromStartMs)
                continue
              candidates.push({ key, ts })
            }
          }
          candidates.sort((left, right) => right.ts - left.ts || right.key.localeCompare(left.key))
          candidateKeys = candidates.map(entry => entry.key)
          candidateIndexByKey = new Map(candidateKeys.map((key, index) => [key, index]))
        }
        catch {
          // Listing is an optimization only; fall back to direct linked reads.
        }
      }

      const scheduleManifestRead = (key: string): Promise<FetchOutcome<SitemapSiteGenerationManifest | undefined>> => {
        const existing = manifestCache.get(key)
        if (existing)
          return existing
        const pending = settleFetch(limitManifestRead(() => readManifest(key)))
        manifestCache.set(key, pending)
        return pending
      }

      const prefetchManifestWave = (startIndex: number): void => {
        const end = Math.min(candidateKeys.length, startIndex + SITEMAP_LOAD_CONCURRENCY)
        for (let index = startIndex; index < end; index++)
          scheduleManifestRead(candidateKeys[index]!)
      }

      async function getManifest(key: string): Promise<SitemapSiteGenerationManifest | undefined> {
        let pending = manifestCache.get(key)
        if (!pending) {
          const candidateIndex = candidateIndexByKey.get(key)
          if (candidateIndex !== undefined) {
            prefetchManifestWave(candidateIndex)
            pending = manifestCache.get(key)!
          }
          else {
            pending = scheduleManifestRead(key)
          }
        }
        const outcome = await pending
        if (outcome._tag === 'err')
          throw outcome.error
        return outcome.value
      }

      if (candidateKeys.length > 0)
        prefetchManifestWave(0)

      const ancestry: SitemapSiteGenerationManifest[] = []
      const seen = new Set<string>()
      let cursor: SitemapSiteGenerationManifest | undefined = current
      while (cursor) {
        const observedDate = new Date(cursor.observedAt).toISOString().slice(0, 10)
        if (dateRange?.from && observedDate < dateRange.from)
          break
        ancestry.push(cursor)
        if (!cursor.previousManifestKey)
          break
        if (seen.has(cursor.previousManifestKey))
          throw new Error('sitemap generation manifest ancestry cycle')
        seen.add(cursor.previousManifestKey)
        const previous = await getManifest(cursor.previousManifestKey)
        if (!previous || previous.generationId !== cursor.previousGenerationId)
          throw new Error('sitemap generation manifest ancestry is incomplete')
        cursor = previous
      }

      const eventKeys: string[] = []
      for (const manifest of ancestry.reverse()) {
        const observedDate = new Date(manifest.observedAt).toISOString().slice(0, 10)
        if (!dateInRange(observedDate, dateRange))
          continue
        for (const key of manifest.eventKeys)
          eventKeys.push(key)
      }

      const inFlight: Promise<FetchOutcome<SitemapMembershipEvent[]>>[] = []
      let nextEventIndex = 0
      const fillEventWindow = (): void => {
        while (inFlight.length < SITEMAP_LOAD_CONCURRENCY && nextEventIndex < eventKeys.length)
          inFlight.push(settleFetch(loadEventFile(eventKeys[nextEventIndex++]!)))
      }

      fillEventWindow()
      while (inFlight.length > 0) {
        const outcome = await inFlight.shift()!
        if (outcome._tag === 'err')
          throw outcome.error
        for (const event of outcome.value)
          yield event
        fillEventWindow()
      }
    },
  }
}
