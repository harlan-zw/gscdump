import type { Manifest, ManifestEntry, PartitionSpec, Schema } from 'icebird/src/types.js'
import type { IcebergConnection } from './catalog'
import type { CatalogCache } from './catalog-cache'
import type { Resolver } from './icebird-resolver'
import type { PartitionValueMatch } from './partition-prune'
import type { IcebergPartitionField } from './schema'
import { ByteWriter } from 'hyparquet-writer'
import { restCatalogLoadTable, restCatalogUpdateTable } from 'icebird/src/catalog/rest.js'
import { icebergManifests } from 'icebird/src/manifest.js'
import { uuid4 } from 'icebird/src/utils.js'
import { writeExistingDataManifest } from 'icebird/src/write/manifest.js'
import { buildPartitionSummaries, buildSnapshotUpdate, loadPriorManifests } from 'icebird/src/write/snapshot.js'
import { newSnapshotId } from 'icebird/src/write/stage.js'
import { invalidateSnapshotRef } from './catalog'
import { buildManifestPartitionFilter } from './partition-prune'

const MAX_MANIFEST_BYTES = 4 * 1024 * 1024
const MAX_INPUT_BYTES = 8 * 1024 * 1024
const MAX_ENTRIES = 10_000
const INT32_MIN = -2_147_483_648
const INT32_MAX = 2_147_483_647

// Match `manifest-merge.ts`: refuse non-null extension fields instead of
// silently stripping them when rewriting a mixed manifest.
const PRESERVED_DATA_FIELDS = new Set([
  'content',
  'file_path',
  'file_format',
  'partition',
  'record_count',
  'file_size_in_bytes',
  'column_sizes',
  'value_counts',
  'null_value_counts',
  'nan_value_counts',
  'lower_bounds',
  'upper_bounds',
  'split_offsets',
  'sort_order_id',
])

export interface DeleteIcebergPartitionOptions {
  /** Lower the four-MiB encoded manifest limit. */
  maxManifestBytes?: number
  /** Lower the eight-MiB input/output limit for one batch. Untouched manifests stay in the head. */
  maxInputBytes?: number
  /** Lower the ten-thousand scanned-entry limit. */
  maxEntries?: number
  /** Invalidate this reader cache after a successful commit. */
  cache?: CatalogCache
  /** Recheck external authority immediately before the catalog CAS. Exceptions propagate. */
  confirmAuthority?: () => Promise<boolean>
}

export type DeleteIcebergPartitionResult
  = | {
    _tag: 'Deleted'
    snapshotId: string
    removedFiles: number
    removedRows: bigint
    rewrittenManifests: number
    droppedManifests: number
    /** True when additional candidate manifests exceeded `maxInputBytes` and need another pass. */
    moreRemaining: boolean
  }
  | { _tag: 'Unchanged' }
  | { _tag: 'TableAbsent' }
  | { _tag: 'Conflict' }
  | {
    _tag: 'Err'
    reason: 'unsupported-format' | 'unsupported-deletes' | 'invalid-partition-field' | 'invalid-inventory' | 'metadata-limit' | 'authority-changed'
  }

function isValidMatch(match: PartitionValueMatch): boolean {
  if (!match.field)
    return false
  if (match.encoding === 'int32')
    return typeof match.value === 'number' && Number.isInteger(match.value) && match.value >= INT32_MIN && match.value <= INT32_MAX
  if (match.encoding === 'string')
    return typeof match.value === 'string' && match.value.length > 0
  return false
}

function isHttpStatus(error: unknown, statuses: readonly number[]): boolean {
  return typeof error === 'object' && error !== null && 'status' in error && typeof error.status === 'number' && statuses.includes(error.status)
}

function resolveIdentityPartitionField(
  spec: PartitionSpec,
  schemas: readonly Schema[],
  currentSchema: Schema,
  match: PartitionValueMatch,
): { fieldName: string, specFields: IcebergPartitionField[] } | null {
  const fieldsById = new Map<number, Schema['fields'][number]>()
  for (const s of schemas) {
    for (const f of s.fields)
      fieldsById.set(f.id, f)
  }
  for (const f of currentSchema.fields)
    fieldsById.set(f.id, f)

  const specFields: IcebergPartitionField[] = []
  let matchedFieldName: string | null = null

  for (const pf of spec.fields) {
    const sourceId = pf['source-id']
    if (sourceId == null)
      return null
    const sourceField = fieldsById.get(sourceId)
    if (!sourceField)
      return null
    const transform = pf.transform === 'month' ? 'month' : 'identity'
    specFields.push({ sourceColumn: sourceField.name, transform, name: pf.name })
    if (pf.transform === 'identity' && (pf.name === match.field || sourceField.name === match.field)) {
      const expectedType = match.encoding === 'int32' ? 'int' : 'string'
      if (sourceField.type !== expectedType)
        return null
      matchedFieldName = pf.name
    }
  }

  if (!matchedFieldName)
    return null
  return { fieldName: matchedFieldName, specFields }
}

function entryMatchesPartition(
  entry: ManifestEntry,
  fieldName: string,
  match: PartitionValueMatch,
): boolean {
  const partition = entry.data_file.partition as Record<string, unknown> | undefined
  if (!partition || !(fieldName in partition))
    return false
  const value = partition[fieldName]
  if (match.encoding === 'int32')
    return (typeof value === 'number' && value === match.value) || (typeof value === 'bigint' && value === BigInt(match.value))
  return value === match.value
}

/**
 * Remove every data file matching an `identity`-partition value from the
 * table's current snapshot without rewriting Parquet files or emitting delete
 * manifests (keeping compatibility with {@link mergeIcebergManifests}).
 *
 * Manifests whose partition-summary bounds prove they cannot contain `match`
 * are carried forward untouched without reading them. Mixed manifests are
 * rewritten with only the surviving entries. Historical snapshots remain intact
 * so Cloudflare snapshot expiration reclaims unreferenced Parquet files safely.
 */
export async function deleteIcebergPartitionValue(
  conn: IcebergConnection,
  table: string,
  match: PartitionValueMatch,
  options: DeleteIcebergPartitionOptions = {},
): Promise<DeleteIcebergPartitionResult> {
  const limit = (value: number | undefined, ceiling: number): number => {
    if (value !== undefined && (!Number.isSafeInteger(value) || value <= 0 || value > ceiling))
      throw new RangeError(`Maintenance limit must be between 1 and ${ceiling}`)
    return value ?? ceiling
  }
  const maxManifestBytes = limit(options.maxManifestBytes, MAX_MANIFEST_BYTES)
  const maxInputBytes = limit(options.maxInputBytes, MAX_INPUT_BYTES)
  const maxEntries = limit(options.maxEntries, MAX_ENTRIES)
  if (!conn.resolver.writer)
    throw new Error('Partition deletion requires a metadata writer')
  if (!isValidMatch(match))
    return { _tag: 'Err', reason: 'invalid-partition-field' }

  const loaded = await restCatalogLoadTable(conn.catalog, { namespace: conn.namespace, table }).then(
    value => ({ _tag: 'Ok' as const, value }),
    (error: unknown) => {
      if (isHttpStatus(error, [404]))
        return { _tag: 'TableAbsent' as const }
      throw error
    },
  )
  if (loaded._tag === 'TableAbsent')
    return { _tag: 'TableAbsent' }

  const { metadata } = loaded.value
  if (metadata['format-version'] !== 2)
    return { _tag: 'Err', reason: 'unsupported-format' }
  if (metadata['current-snapshot-id'] == null || metadata['current-snapshot-id'] < 0)
    return { _tag: 'Unchanged' }

  const schema = metadata.schemas.find(s => s['schema-id'] === metadata['current-schema-id'])
  if (!schema)
    return { _tag: 'Err', reason: 'invalid-inventory' }

  const overflow = new Error('Metadata delete byte limit exceeded')
  let inputBytes = 0
  const resolver: Resolver = {
    ...conn.resolver,
    reader: async (path) => {
      const file = await conn.resolver.reader(path)
      if (!Number.isSafeInteger(file.byteLength) || file.byteLength < 0 || file.byteLength > MAX_MANIFEST_BYTES || inputBytes + file.byteLength > maxInputBytes)
        throw overflow
      inputBytes += file.byteLength
      return {
        byteLength: file.byteLength,
        slice: async (start, end) => {
          const bytes = await file.slice(start, end)
          if (bytes.byteLength !== (end ?? file.byteLength) - start)
            throw new Error('Metadata object length changed while reading')
          return bytes
        },
      }
    },
  }

  const lists = new Map()
  const prior = await loadPriorManifests(metadata, resolver).catch((error: unknown) => {
    if (error === overflow)
      return null
    throw error
  })
  if (!prior)
    return { _tag: 'Err', reason: 'metadata-limit' }
  if (prior.some(manifest => manifest.content !== 0 || manifest.deleted_files_count > 0))
    return { _tag: 'Err', reason: 'unsupported-deletes' }
  if (prior.length === 0)
    return { _tag: 'Unchanged' }

  const specInfoById = new Map<number, { fieldName: string, filter: ReturnType<typeof buildManifestPartitionFilter> }>()
  for (const spec of metadata['partition-specs']) {
    const resolved = resolveIdentityPartitionField(spec, metadata.schemas, schema, match)
    if (resolved)
      specInfoById.set(spec['spec-id'], { fieldName: resolved.fieldName, filter: buildManifestPartitionFilter(resolved.specFields, [match]) })
  }

  const seenPaths = new Set<string>()
  const candidateManifests: Manifest[] = []
  for (const manifest of prior) {
    const bytes = Number(manifest.manifest_length)
    if (!Number.isSafeInteger(bytes) || bytes <= 0 || seenPaths.has(manifest.manifest_path))
      return { _tag: 'Err', reason: 'invalid-inventory' }
    seenPaths.add(manifest.manifest_path)

    const specId = manifest.partition_spec_id ?? 0
    const specInfo = specInfoById.get(specId)
    if (!specInfo)
      return { _tag: 'Err', reason: 'invalid-partition-field' }

    if (specInfo.filter(manifest.partitions))
      candidateManifests.push(manifest)
  }

  if (candidateManifests.length === 0)
    return { _tag: 'Unchanged' }

  const selected = new Set<string>()
  let reservedBytes = inputBytes
  for (const manifest of candidateManifests) {
    const bytes = Number(manifest.manifest_length)
    if (bytes > MAX_MANIFEST_BYTES || reservedBytes + bytes > maxInputBytes)
      continue
    selected.add(manifest.manifest_path)
    reservedBytes += bytes
  }
  if (selected.size === 0)
    return { _tag: 'Err', reason: 'metadata-limit' }

  const snapshot = metadata.snapshots?.find(s => BigInt(s['snapshot-id']) === BigInt(metadata['current-snapshot-id']!))
  if (snapshot?.['manifest-list'])
    lists.set(snapshot['manifest-list'], Promise.resolve(prior))

  const inventory = await icebergManifests({
    metadata,
    resolver,
    manifestCache: { lists, entries: new Map() },
    partitionFilter: (_partitions, _specId, manifest) => selected.has(manifest.manifest_path),
  }).catch((error: unknown) => {
    if (error === overflow)
      return null
    throw error
  })
  if (!inventory)
    return { _tag: 'Err', reason: 'metadata-limit' }

  const skipPriorManifestPaths = new Set<string>()
  const retainedBySpec = new Map<number, ManifestEntry[]>()
  const seenFilePaths = new Set<string>()
  let scannedEntries = 0
  let removedFiles = 0
  let removedRows = 0n

  for (const manifest of inventory) {
    const kept: ManifestEntry[] = []
    let manifestRemovedFiles = 0
    let manifestRemovedRows = 0n

    for (const entry of manifest.entries) {
      if (entry.status === 2 || entry.data_file.content !== 0)
        return { _tag: 'Err', reason: 'unsupported-deletes' }
      if (Object.entries(entry.data_file).some(([field, value]) => value != null && !PRESERVED_DATA_FIELDS.has(field)))
        return { _tag: 'Err', reason: 'invalid-inventory' }
      const specId = entry.partition_spec_id
      if (entry.snapshot_id == null || entry.sequence_number == null || entry.file_sequence_number == null || specId == null
        || seenFilePaths.has(entry.data_file.file_path) || !metadata['partition-specs'].some(spec => spec['spec-id'] === specId)) {
        return { _tag: 'Err', reason: 'invalid-inventory' }
      }
      seenFilePaths.add(entry.data_file.file_path)
      scannedEntries++
      if (scannedEntries > maxEntries)
        return { _tag: 'Err', reason: 'metadata-limit' }

      const specInfo = specInfoById.get(specId)
      if (!specInfo)
        return { _tag: 'Err', reason: 'invalid-partition-field' }

      if (entryMatchesPartition(entry, specInfo.fieldName, match)) {
        manifestRemovedFiles++
        manifestRemovedRows += BigInt(entry.data_file.record_count)
      }
      else {
        kept.push(entry)
      }
    }

    if (manifestRemovedFiles > 0) {
      skipPriorManifestPaths.add(manifest.url)
      removedFiles += manifestRemovedFiles
      removedRows += manifestRemovedRows
      for (const entry of kept) {
        const specId = entry.partition_spec_id!
        const group = retainedBySpec.get(specId) ?? []
        group.push(entry)
        retainedBySpec.set(specId, group)
      }
    }
  }

  const moreRemaining = selected.size < candidateManifests.length
  if (removedFiles === 0)
    return moreRemaining ? { _tag: 'Err', reason: 'metadata-limit' } : { _tag: 'Unchanged' }

  const planned: { bytes: Uint8Array<ArrayBuffer>, entries: ManifestEntry[], specId: number }[] = []
  let outputBytes = 0
  function boundedWriter(): ByteWriter {
    const writer = new ByteWriter(Math.min(1024, maxManifestBytes))
    const ensure = writer.ensure.bind(writer)
    writer.ensure = (size) => {
      if (writer.offset + size > maxManifestBytes)
        throw overflow
      ensure(size)
    }
    return writer
  }

  async function encode(entries: ManifestEntry[], specId: number): Promise<boolean> {
    const writer = boundedWriter()
    const spec = metadata['partition-specs'].find(s => s['spec-id'] === specId)!
    const encoded = await Promise.resolve().then(() => writeExistingDataManifest({
      writer,
      schema: schema!,
      partitionSpec: spec,
      entries,
      formatVersion: 2,
    })).then(() => true, (error: unknown) => {
      if (error === overflow)
        return false
      throw error
    })
    if (!encoded) {
      if (entries.length < 2)
        return false
      const middle = Math.floor(entries.length / 2)
      return await encode(entries.slice(0, middle), specId) && await encode(entries.slice(middle), specId)
    }
    if (outputBytes + writer.offset > maxInputBytes)
      return false
    outputBytes += writer.offset
    planned.push({ bytes: new Uint8Array(writer.getBuffer()), entries, specId })
    return true
  }

  for (const [specId, entries] of retainedBySpec) {
    if (!await encode(entries, specId))
      return { _tag: 'Err', reason: 'metadata-limit' }
  }

  const snapshotId = newSnapshotId(metadata)
  const sequenceNumber = BigInt(metadata['last-sequence-number']) + 1n
  const manifestUuid = uuid4()
  const manifests: Manifest[] = []

  for (const [index, plan] of planned.entries()) {
    const path = `${metadata.location}/metadata/${manifestUuid}-delete-${index}.avro`
    const writer = conn.resolver.writer(path)
    writer.appendBytes(plan.bytes)
    await writer.finish()
    const spec = metadata['partition-specs'].find(s => s['spec-id'] === plan.specId)!
    manifests.push({
      manifest_path: path,
      manifest_length: BigInt(plan.bytes.byteLength),
      partition_spec_id: plan.specId,
      content: 0,
      sequence_number: sequenceNumber,
      min_sequence_number: plan.entries.reduce((min, entry) => entry.sequence_number! < min ? entry.sequence_number! : min, sequenceNumber),
      added_snapshot_id: snapshotId,
      added_files_count: 0,
      existing_files_count: plan.entries.length,
      deleted_files_count: 0,
      added_rows_count: 0n,
      existing_rows_count: plan.entries.reduce((sum, entry) => sum + BigInt(entry.data_file.record_count), 0n),
      deleted_rows_count: 0n,
      partitions: buildPartitionSummaries(plan.entries.map(entry => entry.data_file.partition), schema, spec),
    })
  }

  const listWriter = boundedWriter()
  const staged = await buildSnapshotUpdate({
    tableUrl: metadata.location,
    metadata,
    resolver: { ...resolver, writer: () => listWriter },
    snapshotId,
    sequenceNumber,
    manifestUuid,
    timestampMs: Date.now(),
    formatVersion: 2,
    priorManifests: prior,
    skipPriorManifestPaths,
    newManifests: manifests,
    summary: {
      'operation': 'delete',
      'deleted-data-files': String(removedFiles),
      'deleted-records': String(removedRows),
    },
    writtenFiles: manifests.map(manifest => manifest.manifest_path),
  }).catch((error: unknown) => {
    if (error === overflow)
      return null
    throw error
  })
  if (!staged || outputBytes + listWriter.offset > maxInputBytes)
    return { _tag: 'Err', reason: 'metadata-limit' }

  const persistedList = conn.resolver.writer(staged.snapshot['manifest-list']!)
  persistedList.appendBytes(listWriter.getBytes())
  await persistedList.finish()

  if (options.confirmAuthority && !await options.confirmAuthority())
    return { _tag: 'Err', reason: 'authority-changed' }

  const committed = await restCatalogUpdateTable(conn.catalog, {
    namespace: conn.namespace,
    table,
    requirements: staged.requirements,
    updates: staged.updates,
  }).then(() => true, (error: unknown) => {
    if (isHttpStatus(error, [409, 412]))
      return false
    throw error
  })
  if (!committed)
    return { _tag: 'Conflict' }

  if (options.cache)
    await invalidateSnapshotRef(options.cache, conn.namespace, table, conn.cacheScope)

  return {
    _tag: 'Deleted',
    snapshotId: String(snapshotId),
    removedFiles,
    removedRows,
    rewrittenManifests: manifests.length,
    droppedManifests: skipPriorManifestPaths.size,
    moreRemaining,
  }
}
