import type { TenantCtx } from '@gscdump/engine/contracts'
import type { IndexingMetadataRecord, InspectionRecord, InspectionStore } from '@gscdump/engine/entities'
import type { EmbeddingProviderKind } from '../embeddings-provider'
import type { TableName } from '../local-store'
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import process from 'node:process'
import { normalizeQuery, NORMALIZER_VERSION } from '@gscdump/analysis/query-dimension'
import {
  buildQueryEmbeddingRecords,
  createIndexingMetadataStore,
  createInspectionStore,
  createQueryEmbeddingsStore,
} from '@gscdump/engine/entities'
import { defineCommand } from 'citty'
import { entitiesCommandMeta } from '../command-meta'
import { createCommandContext } from '../context'
import { createEmbeddingProvider, DEFAULT_EMBEDDING_MODELS } from '../embeddings-provider'
import { formatSiteIdCollision, recordStoreSite } from '../store-sites'
import { applyOutputMode, logger, OUTPUT_ARGS, parseIntegerOption, progressBar, runWithConcurrency } from '../utils'

const INDEXING_NOT_FOUND_RE = /\b404\b|NOT_FOUND/i

// The redesigned InspectionStore is append-only history shards bucketed by the
// `inspectedAt` month (no JSON index / point-lookup API). `entities show`
// reconstructs a point lookup by scanning recent month shards newest-first; the
// first month holding the URL has its latest inspection, since a record's
// bucket is its own inspection month.
const INSPECTION_HISTORY_LOOKBACK_MONTHS = 24

async function findLatestInspection(
  inspector: InspectionStore,
  ctx: TenantCtx,
  url: string,
): Promise<InspectionRecord | undefined> {
  const now = new Date()
  const buckets: string[] = []
  for (let i = 0; i < INSPECTION_HISTORY_LOOKBACK_MONTHS; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))
    buckets.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`)
  }
  // Records with a malformed `inspectedAt` land in the `unknown` bucket; check
  // it last so a real dated record always wins.
  buckets.push('unknown')
  for (const yearMonth of buckets) {
    const shard = await inspector.loadHistory(ctx, yearMonth)
    const matches = shard?.records.filter(r => r.url === url) ?? []
    if (matches.length > 0)
      return matches.reduce((a, b) => (a.inspectedAt >= b.inspectedAt ? a : b))
  }
  return undefined
}

async function readUrlList(opts: { file?: string }): Promise<string[]> {
  if (opts.file) {
    const text = await readFile(opts.file, 'utf8')
    return text.split('\n').map(l => l.trim()).filter(Boolean)
  }
  // Read URLs from stdin (one per line) so this composes with `gscdump query`,
  // `cat sitemap.txt`, etc.
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf8').split('\n').map(l => l.trim()).filter(Boolean)
}

const showSubCommand = defineCommand({
  meta: {
    name: 'show',
    description: 'Read the latest saved URL inspection from the Store',
  },
  args: {
    ...OUTPUT_ARGS,
    site: { type: 'string', alias: 's', description: 'Site, for example example.com; defaults to config.defaultSite or a prompt' },
    url: { type: 'positional', required: true, description: 'URL to look up' },
  },
  async run({ args }) {
    const { json } = applyOutputMode(args)
    const ctx = await createCommandContext({ needsStore: true })
    const store = ctx.store!
    const siteUrl = await ctx.resolveSite(args.site ? String(args.site) : undefined, { scope: 'store' })
    const inspector = createInspectionStore({ dataSource: store.dataSource })
    const record = await findLatestInspection(
      inspector,
      { userId: store.userId, siteId: store.siteIdFor(siteUrl) },
      String(args.url),
    )
    if (!record)
      throw new Error(`No inspection record for ${args.url}`)
    if (json) {
      console.log(JSON.stringify(record, null, 2))
      return
    }
    console.log()
    console.log(`  \x1B[1m${record.url}\x1B[0m`)
    console.log(`  Inspected:    ${record.inspectedAt}`)
    if (record.indexStatus)
      console.log(`  Index:        ${record.indexStatus}`)
    if (record.lastCrawlTime)
      console.log(`  Last crawl:   ${record.lastCrawlTime}`)
    if (record.googleCanonical)
      console.log(`  Canonical:    ${record.googleCanonical}`)
    if (record.coverageState)
      console.log(`  Coverage:     ${record.coverageState}`)
    if (record.richResultsVerdict)
      console.log(`  Rich results: ${record.richResultsVerdict}`)
    console.log()
  },
})

const indexingSnapshotSubCommand = defineCommand({
  meta: {
    name: 'snapshot',
    description: 'Save the latest Google Indexing API update and removal notification times for each URL to the Store',
  },
  args: {
    site: {
      type: 'string',
      alias: 's',
      description: 'Site, for example example.com; defaults to config.defaultSite or a prompt',
    },
    file: {
      type: 'string',
      alias: 'f',
      description: 'Path to a file with one URL per line. If omitted, reads from stdin.',
    },
    concurrency: {
      type: 'string',
      alias: 'c',
      default: '4',
      description: 'Concurrent in-flight getMetadata calls (default: 4)',
    },
    ...OUTPUT_ARGS,
  },
  async run({ args }) {
    const { quiet } = applyOutputMode(args)
    const concurrency = parseIntegerOption(args.concurrency, '--concurrency') ?? 4
    const ctx = await createCommandContext({ needsAuth: true, needsStore: true })
    const client = ctx.client!
    const store = ctx.store!
    const siteUrl = await ctx.resolveSite(args.site ? String(args.site) : undefined)

    const urls = await readUrlList({ file: args.file ? String(args.file) : undefined })
    if (urls.length === 0) {
      logger.warn('No URLs to fetch metadata for.')
      return
    }

    // Claim the siteId before spending quota, so the write below cannot
    // land beside another Site's data unlabelled.
    const claim = await recordStoreSite(store.dataDir, siteUrl, { userId: store.userId })
    if (!claim.ok)
      throw new Error(formatSiteIdCollision(claim.error))

    const records: IndexingMetadataRecord[] = []
    const failures: Array<{ url: string, error: string }> = []
    let completed = 0

    await runWithConcurrency(urls, concurrency, async (url) => {
      const result = await client.indexing.getMetadata(url).catch((err: Error) => err)
      if (result instanceof Error) {
        // 404 from the API just means "no notification on record" — treat
        // as a recorded absence, not a failure.
        if (INDEXING_NOT_FOUND_RE.test(result.message)) {
          records.push({ url, capturedAt: new Date().toISOString() })
        }
        else {
          failures.push({ url, error: result.message })
        }
      }
      else {
        records.push({
          url,
          capturedAt: new Date().toISOString(),
          latestUpdateAt: result.latestUpdate?.notifyTime ?? undefined,
          latestRemoveAt: result.latestRemove?.notifyTime ?? undefined,
          raw: result,
        })
      }
      completed++
      if (!quiet)
        process.stdout.write(`\r${progressBar(completed, urls.length, url.slice(0, 60))}`)
    })

    if (!quiet)
      process.stdout.write('\n')

    const indexing = createIndexingMetadataStore({ dataSource: store.dataSource })
    await indexing.writeBatch(
      { userId: store.userId, siteId: store.siteIdFor(siteUrl) },
      records,
    )

    if (!quiet) {
      logger.success(`Captured metadata for ${records.length}/${urls.length} URL(s)`)
      if (failures.length > 0) {
        logger.warn(`${failures.length} failed:`)
        for (const f of failures.slice(0, 5))
          console.log(`  ${f.url}: ${f.error}`)
        if (failures.length > 5)
          console.log(`  ... and ${failures.length - 5} more`)
      }
    }

    if (failures.length > 0)
      throw new Error(`${failures.length} of ${urls.length} URL(s) failed. First: ${failures[0]!.url}: ${failures[0]!.error}`)
  },
})

const indexingSubCommand = defineCommand({
  meta: {
    name: 'indexing',
    description: 'Save Google Indexing API notification times for URLs',
  },
  subCommands: {
    snapshot: indexingSnapshotSubCommand,
  },
})

const embeddingsBuildSubCommand = defineCommand({
  meta: {
    name: 'build',
    description: 'Build or incrementally update the opt-in query_embeddings Parquet sidecar using Ollama or Workers AI',
  },
  args: {
    ...OUTPUT_ARGS,
    'site': { type: 'string', alias: 's', description: 'Site, for example example.com; defaults to config.defaultSite or a prompt' },
    'provider': { type: 'string', default: 'ollama', description: 'Embedding provider: ollama (default) or workers-ai' },
    'model': { type: 'string', description: `Embedding model (defaults: ollama=${DEFAULT_EMBEDDING_MODELS.ollama}, workers-ai=${DEFAULT_EMBEDDING_MODELS['workers-ai']})` },
    'ollama-url': { type: 'string', description: 'Ollama base URL (default: OLLAMA_HOST or http://127.0.0.1:11434)' },
    'account-id': { type: 'string', description: 'Cloudflare account ID for workers-ai (default: CLOUDFLARE_ACCOUNT_ID)' },
    'api-token': { type: 'string', description: 'Cloudflare API token for workers-ai (default: CLOUDFLARE_API_TOKEN)' },
    'min-impressions': { type: 'string', default: '10', description: 'Minimum total impressions for a query to be embedded (default: 10)' },
    'batch-size': { type: 'string', description: 'Canonical queries per embedding API request' },
    'force': { type: 'boolean', default: false, description: 'Re-embed every canonical query instead of incremental update' },
  },
  async run({ args }) {
    const { json, quiet } = applyOutputMode(args)
    const providerRaw = String(args.provider ?? 'ollama')
    if (providerRaw !== 'ollama' && providerRaw !== 'workers-ai')
      throw new Error(`Invalid --provider "${providerRaw}". Use ollama or workers-ai.`)
    const providerKind: EmbeddingProviderKind = providerRaw
    const minImpressions = parseIntegerOption(args['min-impressions'], '--min-impressions', 0) ?? 10
    const batchSize = parseIntegerOption(args['batch-size'], '--batch-size', 1)

    const provider = createEmbeddingProvider({
      provider: providerKind,
      model: args.model ? String(args.model) : undefined,
      ollamaUrl: args['ollama-url'] ? String(args['ollama-url']) : process.env.OLLAMA_HOST,
      cloudflareAccountId: args['account-id'] ? String(args['account-id']) : process.env.CLOUDFLARE_ACCOUNT_ID,
      cloudflareApiToken: args['api-token'] ? String(args['api-token']) : process.env.CLOUDFLARE_API_TOKEN,
      batchSize,
    })

    const ctx = await createCommandContext({ needsStore: true })
    const store = ctx.store!
    const siteUrl = await ctx.resolveSite(args.site ? String(args.site) : undefined, { scope: 'store' })
    const siteId = store.siteIdFor(siteUrl)
    const tenantCtx: TenantCtx = { userId: store.userId, siteId }

    const entries = await store.engine.listLive({ userId: store.userId, siteId, table: 'queries' as TableName, searchType: 'web' })
    if (entries.length === 0)
      throw new Error(`No local queries data for ${siteUrl}. Run: gscdump sync --site ${siteUrl}`)

    const { rows } = await store.engine.runSQL({
      ctx: tenantCtx,
      table: 'queries' as TableName,
      searchType: 'web',
      fileSets: { FILES: { table: 'queries' as TableName, partitions: entries.map(e => e.partition) } },
      sql: `
        SELECT query, SUM(impressions) AS impressions
        FROM read_parquet({{FILES}}, union_by_name = true)
        WHERE query IS NOT NULL AND query <> ''
        GROUP BY query
        HAVING SUM(impressions) >= ?
      `,
      params: [minImpressions],
    })

    // Key embeddings by canonical query, but embed the highest-impression raw
    // phrasing for each canonical group so transformer models keep natural word
    // order instead of receiving alphabetically sorted bag-of-words tokens.
    const representativeByCanonical = new Map<string, { text: string, impressions: number }>()
    for (const r of rows) {
      const raw = String(r.query).trim()
      if (!raw)
        continue
      const canonical = normalizeQuery(raw) || raw
      const impressions = Number(r.impressions) || 0
      const existing = representativeByCanonical.get(canonical)
      if (
        !existing
        || impressions > existing.impressions
        || (impressions === existing.impressions && raw < existing.text)
      ) {
        representativeByCanonical.set(canonical, { text: raw, impressions })
      }
    }

    const embeddingsStore = createQueryEmbeddingsStore({ dataSource: store.dataSource })
    const existingMeta = await embeddingsStore.loadMeta(tenantCtx)
    const canReuse = !args.force
      && existingMeta !== null
      && existingMeta.model === provider.model
      && existingMeta.normalizerVersion === NORMALIZER_VERSION
    const existingCanonicals = new Set<string>()
    if (canReuse) {
      for (const rec of await embeddingsStore.loadRecords(tenantCtx))
        existingCanonicals.add(rec.query_canonical)
    }

    const missing = [...representativeByCanonical.keys()].filter(c => !existingCanonicals.has(c)).sort()
    const embeddedEntries: Array<{ queryCanonical: string, vector: number[] }> = []

    for (let i = 0; i < missing.length; i += provider.batchSize) {
      const batch = missing.slice(i, i + provider.batchSize)
      const batchTexts = batch.map(c => representativeByCanonical.get(c)!.text)
      const vectors = await provider.embedBatch(batchTexts)
      for (let j = 0; j < batch.length; j++)
        embeddedEntries.push({ queryCanonical: batch[j]!, vector: vectors[j]! })
      if (!quiet && !json)
        process.stdout.write(`\r${progressBar(Math.min(i + batch.length, missing.length), missing.length, provider.model)}`)
    }
    if (!quiet && !json && missing.length > 0)
      process.stdout.write('\n')

    const newRecords = buildQueryEmbeddingRecords(embeddedEntries, {
      model: provider.model,
      normalizerVersion: NORMALIZER_VERSION,
    })

    if (canReuse && newRecords.length > 0 && existingMeta!.dims > 0 && newRecords[0]!.dims !== existingMeta!.dims) {
      throw new Error(
        `Model "${provider.model}" returned ${newRecords[0]!.dims}d vectors, but existing query_embeddings sidecar stores ${existingMeta!.dims}d. Re-run with --force to rebuild all embeddings.`,
      )
    }

    const builtAt = Date.now()
    let writeResult: { parquetKey: string, rowCount: number, bytes: number, replaced: boolean }
    if (args.force || !canReuse) {
      const res = await embeddingsStore.write(tenantCtx, newRecords, builtAt)
      writeResult = { ...res, replaced: existingMeta !== null }
    }
    else if (newRecords.length > 0) {
      writeResult = await embeddingsStore.mergeWrite(tenantCtx, newRecords, builtAt)
    }
    else {
      writeResult = {
        parquetKey: embeddingsStore.parquetKey(tenantCtx),
        rowCount: existingMeta!.rowCount,
        bytes: 0,
        replaced: false,
      }
    }

    const meta = await embeddingsStore.loadMeta(tenantCtx)
    const summary = {
      siteUrl,
      provider: provider.provider,
      model: provider.model,
      dims: meta?.dims ?? 0,
      quantization: meta?.quantization ?? 'int8-symmetric',
      normalizerVersion: NORMALIZER_VERSION,
      canonicalQueries: representativeByCanonical.size,
      newlyEmbedded: newRecords.length,
      reused: writeResult.replaced ? 0 : representativeByCanonical.size - newRecords.length,
      totalStored: writeResult.rowCount,
      bytes: writeResult.bytes,
      parquetKey: writeResult.parquetKey,
      replaced: writeResult.replaced,
    }

    if (json) {
      console.log(JSON.stringify(summary, null, 2))
      return
    }
    if (!quiet) {
      logger.success(
        `Embeddings ready for [${siteUrl}] (${summary.totalStored} canonical queries, +${summary.newlyEmbedded} embedded, model ${summary.model}, ${summary.dims}d Int8)`,
      )
    }
  },
})

const embeddingsStatusSubCommand = defineCommand({
  meta: {
    name: 'status',
    description: 'Inspect the stored query_embeddings sidecar metadata for a Site',
  },
  args: {
    ...OUTPUT_ARGS,
    site: { type: 'string', alias: 's', description: 'Site, for example example.com; defaults to config.defaultSite or a prompt' },
  },
  async run({ args }) {
    const { json } = applyOutputMode(args)
    const ctx = await createCommandContext({ needsStore: true })
    const store = ctx.store!
    const siteUrl = await ctx.resolveSite(args.site ? String(args.site) : undefined, { scope: 'store' })
    const tenantCtx: TenantCtx = { userId: store.userId, siteId: store.siteIdFor(siteUrl) }
    const embeddingsStore = createQueryEmbeddingsStore({ dataSource: store.dataSource })
    const meta = await embeddingsStore.loadMeta(tenantCtx)

    if (json) {
      console.log(JSON.stringify({ siteUrl, exists: meta !== null, meta }, null, 2))
      return
    }
    if (!meta) {
      logger.info(`No query_embeddings sidecar for ${siteUrl}. Run: gscdump entities embeddings build --site ${siteUrl}`)
      return
    }
    console.log()
    console.log(`  \x1B[1m${siteUrl}\x1B[0m`)
    console.log(`  Model:        ${meta.model}`)
    console.log(`  Dimensions:   ${meta.dims} (${meta.quantization})`)
    console.log(`  Queries:      ${meta.rowCount}`)
    console.log(`  Normalizer:   v${meta.normalizerVersion}`)
    console.log(`  Built at:     ${new Date(meta.builtAt).toISOString()}`)
    console.log()
  },
})

const embeddingsSubCommand = defineCommand({
  meta: {
    name: 'embeddings',
    description: 'Build or inspect opt-in per-canonical query embeddings sidecars',
  },
  subCommands: {
    build: embeddingsBuildSubCommand,
    status: embeddingsStatusSubCommand,
  },
})

export const entitiesCommand = defineCommand({
  meta: entitiesCommandMeta,
  subCommands: {
    show: showSubCommand,
    indexing: indexingSubCommand,
    embeddings: embeddingsSubCommand,
  },
})
