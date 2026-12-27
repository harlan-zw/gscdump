import type { TableMetadata } from 'icebird'
import type { IcebergConnection } from '../src/catalog'
import type { CatalogCache } from '../src/catalog-cache'
import { ByteWriter } from 'hyparquet-writer'
import { icebergManifests } from 'icebird'
import { avroMetadata } from 'icebird/src/avro/avro.metadata.js'
import { avroRead } from 'icebird/src/avro/avro.read.js'
import { avroWrite } from 'icebird/src/avro/avro.write.js'
import { stringifyIcebergJson } from 'icebird/src/json.js'
import { applyUpdates, checkRequirements } from 'icebird/src/write/commit.js'
import { writeManifestList } from 'icebird/src/write/manifest-list.js'
import { buildPartitionSummaries, loadPriorManifests } from 'icebird/src/write/snapshot.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bingPagesDataset } from '../src/bing'
import { icebergAppendRetrying } from '../src/catalog'
import { toIcebergDayCount } from '../src/date'
import { deleteIcebergPartitionValue, mergeIcebergManifests } from '../src/maintenance'

afterEach(() => vi.unstubAllGlobals())

function createBingPagesMetadata(): TableMetadata {
  return {
    'format-version': 2,
    'table-uuid': '00000000-0000-4000-8000-000000000042',
    'location': 's3://local/bing/pages',
    'last-sequence-number': 0,
    'last-updated-ms': 1,
    'last-column-id': 8,
    'current-schema-id': 0,
    'schemas': [bingPagesDataset.icebergSchema() as unknown as TableMetadata['schemas'][number]],
    'default-spec-id': 0,
    'partition-specs': [bingPagesDataset.icebergPartitionSpec() as unknown as TableMetadata['partition-specs'][number]],
    'last-partition-id': 1001,
    'default-sort-order-id': 0,
    'sort-orders': [{ 'order-id': 0, 'fields': [] }],
    'properties': { 'write.parquet.compression-codec': 'uncompressed' },
    'snapshots': [],
    'refs': {},
  }
}

async function createPartitionedFixture(options?: { tableMissing?: boolean, metadata?: TableMetadata }) {
  let metadata: TableMetadata = options?.metadata ?? createBingPagesMetadata()
  const objects = new Map<string, ByteWriter>()
  const written: string[] = []
  const read: string[] = []
  let beforeCommit: (() => void) | undefined
  let commits = 0

  vi.stubGlobal('fetch', async (_input: unknown, init?: RequestInit) => {
    if (options?.tableMissing)
      return Response.json({ error: { message: 'NoSuchTableException' } }, { status: 404 })
    if (init?.method === 'POST') {
      beforeCommit?.()
      beforeCommit = undefined
      const body = JSON.parse(String(init.body))
      try {
        checkRequirements(metadata, body.requirements)
      }
      catch {
        return Response.json({ error: { message: 'Conflict' } }, { status: 409 })
      }
      metadata = applyUpdates(metadata, body.updates)
      commits++
    }
    return new Response(stringifyIcebergJson({ 'metadata-location': `memory://${metadata['current-snapshot-id'] ?? 'empty'}`, metadata }), {
      headers: { 'content-type': 'application/json' },
    })
  })

  const conn = {
    catalog: { type: 'rest', url: 'https://catalog.invalid', prefix: '', defaults: {}, overrides: {} },
    namespace: 'bing',
    cacheScope: 'team-1',
    resolver: {
      writer: (key: string) => {
        written.push(key)
        const writer = new ByteWriter()
        objects.set(key, writer)
        return writer
      },
      reader: async (key: string) => {
        read.push(key)
        const buffer = objects.get(key)?.getBuffer()
        if (!buffer)
          throw new Error(`Missing object: ${key}`)
        return { byteLength: buffer.byteLength, slice: async (start: number, end: number) => buffer.slice(start, end) }
      },
    },
  } as unknown as IcebergConnection

  async function appendBingPage(siteId: number, date: string, url: string, appendId: string) {
    await icebergAppendRetrying({
      ...conn,
      table: 'pages',
      records: [{
        site_id: siteId,
        date: toIcebergDayCount(date),
        url,
        clicks: 10n,
        impressions: 100n,
        avg_click_position: 2.5,
        avg_impression_position: 4.1,
        observed_at: '2026-12-14T00:00:00.000Z',
      }],
    }, { appendId })
  }

  return {
    conn,
    objects,
    written,
    read,
    metadata: () => metadata,
    commits: () => commits,
    appendBingPage,
    race: (cb: () => void) => {
      beforeCommit = cb
    },
    mutate: (cb: (m: TableMetadata) => void) => cb(metadata),
  }
}

describe('deleteIcebergPartitionValue', () => {
  it('drops matching site manifests, skips unrelated manifests via bounds, and preserves other sites', async () => {
    const f = await createPartitionedFixture()
    await f.appendBingPage(10, '2026-11-01', '/a', 's10-1')
    await f.appendBingPage(20, '2026-11-01', '/b', 's20-1')
    await f.appendBingPage(10, '2026-12-01', '/c', 's10-2')
    await f.appendBingPage(30, '2026-12-01', '/d', 's30-1')

    const prior = await loadPriorManifests(f.metadata(), f.conn.resolver)
    expect(prior).toHaveLength(4)

    const readsBefore = f.read.length
    const cacheDeletes: string[] = []
    const cache: CatalogCache = {
      storage: {
        getItem: async () => null,
        setItem: async () => {},
        removeItem: async (key: string) => {
          cacheDeletes.push(key)
        },
      } as unknown as CatalogCache['storage'],
    }

    const result = await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 10, encoding: 'int32' }, { cache })
    expect(result).toMatchObject({
      _tag: 'Deleted',
      removedFiles: 2,
      removedRows: 2n,
      rewrittenManifests: 0,
      droppedManifests: 2,
      moreRemaining: false,
    })

    // Unrelated manifests (site_id 20 and 30) were never read because manifest-list bounds excluded site_id=10.
    const deleteReads = f.read.slice(readsBefore)
    expect(deleteReads).toHaveLength(3) // 1 manifest list + 2 matching manifests

    // Remaining entries belong strictly to sites 20 and 30.
    const remaining = await icebergManifests({ metadata: f.metadata(), resolver: f.conn.resolver })
    const remainingSiteIds = remaining.flatMap(m => m.entries.map(e => e.data_file.partition.site_id)).sort()
    expect(remainingSiteIds).toEqual([20, 30])
    expect(cacheDeletes.length).toBeGreaterThan(0)

    // Subsequent delete is a no-op with zero writes or commits.
    const commitsBefore = f.commits()
    const writesBefore = f.written.length
    expect(await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 10, encoding: 'int32' })).toEqual({ _tag: 'Unchanged' })
    expect(f.commits()).toBe(commitsBefore)
    expect(f.written).toHaveLength(writesBefore)
  })

  it('rewrites mixed manifests after compaction and stays compatible with mergeIcebergManifests', async () => {
    const f = await createPartitionedFixture()
    await f.appendBingPage(10, '2026-11-01', '/a', 's10-1')
    await f.appendBingPage(20, '2026-11-01', '/b', 's20-1')
    await f.appendBingPage(30, '2026-12-01', '/c', 's30-1')

    expect((await mergeIcebergManifests(f.conn, 'pages'))._tag).toBe('Merged')
    expect(await loadPriorManifests(f.metadata(), f.conn.resolver)).toHaveLength(1)

    const result = await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 20, encoding: 'int32' })
    expect(result).toMatchObject({
      _tag: 'Deleted',
      removedFiles: 1,
      removedRows: 1n,
      rewrittenManifests: 2,
      droppedManifests: 1,
      moreRemaining: false,
    })

    const after = await icebergManifests({ metadata: f.metadata(), resolver: f.conn.resolver })
    expect(after).toHaveLength(2)
    expect(after.flatMap(m => m.entries.map(e => e.data_file.partition.site_id)).sort()).toEqual([10, 30])

    // Summary totals stay accurate for subsequent appends.
    const headSummary = f.metadata().snapshots!.at(-1)!.summary
    expect(headSummary['total-data-files']).toBe('2')
    expect(headSummary['total-records']).toBe('2')
    expect(headSummary['total-delete-files']).toBe('0')
    expect(Number(headSummary['removed-files-size'])).toBeGreaterThan(0)

    // Rewritten manifests strictly exclude site_id=20 in their bounds, so a follow-up delete reads zero data manifests.
    const readsBeforeFollowUp = f.read.length
    expect(await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 20, encoding: 'int32' })).toEqual({ _tag: 'Unchanged' })
    expect(f.read.slice(readsBeforeFollowUp)).toHaveLength(1) // manifest list only

    // Appending again and merging manifests succeeds without hitting unsupported-deletes.
    await f.appendBingPage(30, '2026-12-02', '/d', 's30-2')
    expect((await mergeIcebergManifests(f.conn, 'pages'))._tag).toBe('Merged')
  })

  it('completes bounded passes across compacted mixed manifests without stalling on spanning bounds', async () => {
    const f = await createPartitionedFixture()
    // Build a compacted mixed manifest containing sites 5, 10, and 20, followed by more manifests for 5, 10, and 20.
    await f.appendBingPage(5, '2026-10-01', '/s5-0', 'b0-5')
    await f.appendBingPage(10, '2026-10-01', '/s10-0', 'b0-10')
    await f.appendBingPage(20, '2026-10-01', '/s20-0', 'b0-20')
    expect((await mergeIcebergManifests(f.conn, 'pages'))._tag).toBe('Merged')

    for (let batch = 1; batch <= 2; batch++) {
      await f.appendBingPage(5, `2026-10-0${batch + 1}`, `/s5-${batch}`, `b${batch}-5`)
      await f.appendBingPage(10, `2026-10-0${batch + 1}`, `/s10-${batch}`, `b${batch}-10`)
      await f.appendBingPage(20, `2026-10-0${batch + 1}`, `/s20-${batch}`, `b${batch}-20`)
    }

    // Pass 1 prioritizes the two exact site_id=10 manifests under maxEntries=3, leaving the compacted mixed manifest.
    const first = await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 10, encoding: 'int32' }, { maxEntries: 3 })
    expect(first).toMatchObject({ _tag: 'Deleted', removedFiles: 2, rewrittenManifests: 0, moreRemaining: true })

    // Pass 2 deletes site_id=10 from the compacted mixed manifest and rewrites disjoint <10 and >10 manifests.
    const second = await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 10, encoding: 'int32' }, { maxEntries: 3 })
    expect(second).toMatchObject({ _tag: 'Deleted', removedFiles: 1, rewrittenManifests: 2, moreRemaining: false })

    expect(await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 10, encoding: 'int32' }, { maxEntries: 3 })).toEqual({ _tag: 'Unchanged' })

    const remaining = await icebergManifests({ metadata: f.metadata(), resolver: f.conn.resolver })
    const siteIds = remaining.flatMap(m => m.entries.map(e => e.data_file.partition.site_id))
    expect(siteIds).not.toContain(10)
    expect(siteIds.filter(id => id === 5)).toHaveLength(3)
    expect(siteIds.filter(id => id === 20)).toHaveLength(3)
  })

  it('splits non-matching spanning manifests instead of stalling bounded passes', async () => {
    const f = await createPartitionedFixture()
    // Build two compacted non-matching spanning manifests: [5, 20] and [4, 21].
    await f.appendBingPage(5, '2026-09-01', '/g5', 'g5')
    await f.appendBingPage(20, '2026-09-01', '/g20', 'g20')
    await f.appendBingPage(4, '2026-09-02', '/g4', 'g4')
    await f.appendBingPage(21, '2026-09-02', '/g21', 'g21')

    const priorA = await loadPriorManifests(f.metadata(), f.conn.resolver)
    const listA = f.metadata().snapshots!.at(-1)!['manifest-list']!
    const budgetTwo = f.objects.get(listA)!.offset + Number(priorA[0]!.manifest_length) + Number(priorA[1]!.manifest_length)
    expect((await mergeIcebergManifests(f.conn, 'pages', { maxInputBytes: budgetTwo }))._tag).toBe('Merged')

    const priorB = await loadPriorManifests(f.metadata(), f.conn.resolver)
    const listB = f.metadata().snapshots!.at(-1)!['manifest-list']!
    const budgetNextTwo = f.objects.get(listB)!.offset + Number(priorB[0]!.manifest_length) + Number(priorB[1]!.manifest_length)
    expect((await mergeIcebergManifests(f.conn, 'pages', { maxInputBytes: budgetNextTwo }))._tag).toBe('Merged')
    expect(await loadPriorManifests(f.metadata(), f.conn.resolver)).toHaveLength(2)

    // With maxEntries=2, pass 1 inspects only the first spanning manifest, splits it into <10 and >10, and advances.
    const splitPass = await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 10, encoding: 'int32' }, { maxEntries: 2 })
    expect(splitPass).toMatchObject({ _tag: 'Deleted', removedFiles: 0, rewrittenManifests: 2, droppedManifests: 1, moreRemaining: true })

    // Pass 2 skips the split manifests, inspects the second spanning manifest, and concludes Unchanged.
    const finishPass = await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 10, encoding: 'int32' }, { maxEntries: 2 })
    expect(finishPass).toEqual({ _tag: 'Unchanged' })
  })

  it('orders string partition bounds and buckets in UTF-8 code-point order', async () => {
    const stringMetadata: TableMetadata = {
      'format-version': 2,
      'table-uuid': '00000000-0000-4000-8000-000000000099',
      'location': 's3://local/string-table',
      'last-sequence-number': 0,
      'last-updated-ms': 1,
      'last-column-id': 2,
      'current-schema-id': 0,
      'schemas': [{
        'type': 'struct',
        'schema-id': 0,
        'fields': [
          { id: 1, name: 'site_id', required: true, type: 'string' },
          { id: 2, name: 'url', required: true, type: 'string' },
        ],
      }],
      'default-spec-id': 0,
      'partition-specs': [{
        'spec-id': 0,
        'fields': [{ 'source-id': 1, 'field-id': 1000, 'name': 'site_id', 'transform': 'identity' }],
      }],
      'last-partition-id': 1000,
      'default-sort-order-id': 0,
      'sort-orders': [{ 'order-id': 0, 'fields': [] }],
      'properties': { 'write.parquet.compression-codec': 'uncompressed' },
      'snapshots': [],
      'refs': {},
    }
    const f = await createPartitionedFixture({ metadata: stringMetadata })
    // In UTF-8 / code-point order: '\uE000' (U+E000) < '\uF000' (U+F000) < '😀' (U+1F600).
    // In UTF-16 code units, '😀' (\uD83D\uDE00) compares smaller than '\uE000'.
    for (const [siteId, id] of [['\uE000', 'u1'], ['\uF000', 'u2'], ['😀', 'u3']] as const) {
      await icebergAppendRetrying({
        ...f.conn,
        table: 'pages',
        records: [{ site_id: siteId, url: `/${id}` }],
      }, { appendId: id })
    }
    expect((await mergeIcebergManifests(f.conn, 'pages'))._tag).toBe('Merged')

    const res = await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: '\uF000', encoding: 'string' })
    expect(res).toMatchObject({ _tag: 'Deleted', removedFiles: 1, rewrittenManifests: 2, moreRemaining: false })

    // Rewritten bounds strictly exclude '\uF000' in UTF-8 order so follow-up reads 0 data manifests.
    const readsBefore = f.read.length
    expect(await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: '\uF000', encoding: 'string' })).toEqual({ _tag: 'Unchanged' })
    expect(f.read.slice(readsBefore)).toHaveLength(1)

    const remaining = await icebergManifests({ metadata: f.metadata(), resolver: f.conn.resolver })
    expect(remaining.flatMap(m => m.entries.map(e => e.data_file.partition.site_id)).sort()).toEqual(['\uE000', '😀'].sort())
  })

  it('produces an empty current snapshot when deleting the last site in the table', async () => {
    const f = await createPartitionedFixture()
    await f.appendBingPage(7, '2026-12-01', '/only', 's7-1')

    const result = await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 7, encoding: 'int32' })
    expect(result).toMatchObject({ _tag: 'Deleted', removedFiles: 1, removedRows: 1n, rewrittenManifests: 0, droppedManifests: 1, moreRemaining: false })
    expect(await loadPriorManifests(f.metadata(), f.conn.resolver)).toEqual([])
    expect(await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 7, encoding: 'int32' })).toEqual({ _tag: 'Unchanged' })
  })

  it('returns TableAbsent on 404 and propagates non-404 errors', async () => {
    const f = await createPartitionedFixture({ tableMissing: true })
    expect(await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 1, encoding: 'int32' })).toEqual({ _tag: 'TableAbsent' })

    vi.stubGlobal('fetch', async () => Response.json({ error: { message: 'boom' } }, { status: 503 }))
    await expect(deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 1, encoding: 'int32' })).rejects.toThrow()
  })

  it('returns Conflict on CAS race and authority-changed when confirmAuthority returns false', async () => {
    const f = await createPartitionedFixture()
    await f.appendBingPage(10, '2026-12-01', '/a', 's10-1')
    await f.appendBingPage(20, '2026-12-01', '/b', 's20-1')

    const denied = await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 10, encoding: 'int32' }, {
      confirmAuthority: async () => false,
    })
    expect(denied).toEqual({ _tag: 'Err', reason: 'authority-changed' })

    f.race(() => {
      f.mutate((m) => {
        m['current-snapshot-id'] = 999999
        m.refs = { ...m.refs, main: { 'type': 'branch', 'snapshot-id': 999999 } }
      })
    })
    const conflict = await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 10, encoding: 'int32' })
    expect(conflict).toEqual({ _tag: 'Conflict' })
  })

  it('rejects unpartitioned tables or encoding mismatches cleanly', async () => {
    const unpartitioned = createBingPagesMetadata()
    unpartitioned['partition-specs'] = [{ 'spec-id': 0, 'fields': [] }]
    const f = await createPartitionedFixture({ metadata: unpartitioned })
    await f.appendBingPage(10, '2026-12-01', '/a', 's10-1')

    expect(await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 10, encoding: 'int32' })).toEqual({
      _tag: 'Err',
      reason: 'invalid-partition-field',
    })

    const f2 = await createPartitionedFixture()
    await f2.appendBingPage(10, '2026-12-01', '/a', 's10-1')
    expect(await deleteIcebergPartitionValue(f2.conn, 'pages', { field: 'site_id', value: '10', encoding: 'string' })).toEqual({
      _tag: 'Err',
      reason: 'invalid-partition-field',
    })
  })

  it('deletes in bounded passes when candidate manifests exceed maxInputBytes', async () => {
    const f = await createPartitionedFixture()
    for (let i = 0; i < 6; i++)
      await f.appendBingPage(10, `2026-11-0${i + 1}`, `/${i}`, `s10-${i}`)
    await f.appendBingPage(20, '2026-12-01', '/keep', 's20-1')

    const prior = await loadPriorManifests(f.metadata(), f.conn.resolver)
    const list = f.metadata().snapshots!.at(-1)!['manifest-list']!
    const budget = f.objects.get(list)!.offset + prior.slice(0, 2).reduce((sum, m) => sum + Number(m.manifest_length), 0)

    const first = await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 10, encoding: 'int32' }, { maxInputBytes: budget })
    expect(first).toMatchObject({ _tag: 'Deleted', removedFiles: 2, moreRemaining: true })

    for (let pass = 0; pass < 6; pass++) {
      const next = await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 10, encoding: 'int32' }, { maxInputBytes: budget })
      if (next._tag === 'Unchanged')
        break
      expect(next._tag).toBe('Deleted')
      if (next._tag === 'Deleted' && !next.moreRemaining)
        break
    }

    const remaining = await icebergManifests({ metadata: f.metadata(), resolver: f.conn.resolver })
    expect(remaining.flatMap(m => m.entries.map(e => e.data_file.partition.site_id))).toEqual([20])
  })

  it('deletes a partition value when compaction left a pure-delete data manifest in the manifest list', async () => {
    const f = await createPartitionedFixture()
    await f.appendBingPage(10, '2026-11-01', '/old-10', 'old-10')
    await f.appendBingPage(20, '2026-11-01', '/old-20', 'old-20')

    // Build a real v2 data manifest containing only DELETED (status=2) entries,
    // matching what R2 Data Catalog managed compaction writes for replaced files.
    const oldManifests = await loadPriorManifests(f.metadata(), f.conn.resolver)
    const oldEntries = (await icebergManifests({ metadata: f.metadata(), resolver: f.conn.resolver })).flatMap(m => m.entries)
    const sampleBytes = f.objects.get(oldManifests[0]!.manifest_path)!.getBuffer()
    const sampleHeader = avroMetadata({ view: new DataView(sampleBytes), offset: 0 })
    const deletedRecords = oldEntries.map(entry => ({
      status: 2,
      snapshot_id: entry.snapshot_id,
      sequence_number: entry.sequence_number,
      file_sequence_number: entry.file_sequence_number,
      data_file: entry.data_file,
    }))
    const tombstonePath = `${f.metadata().location}/metadata/compaction-deletes.avro`
    const tombstoneWriter = f.conn.resolver.writer!(tombstonePath)
    await avroWrite({
      writer: tombstoneWriter,
      schema: sampleHeader.metadata['avro.schema'],
      records: deletedRecords,
      metadata: {
        'format-version': '2',
        'schema-id': '0',
        'content': 'data',
        'schema': JSON.stringify(f.metadata().schemas[0]),
        'partition-spec': JSON.stringify(f.metadata()['partition-specs'][0]!.fields),
        'partition-spec-id': '0',
      },
    })

    // Append compacted live files and replace the current snapshot manifest list
    // with the compacted live manifests plus the pure-delete tombstone manifest.
    await f.appendBingPage(10, '2026-11-02', '/compacted-10', 'compacted-10')
    await f.appendBingPage(20, '2026-11-02', '/compacted-20', 'compacted-20')
    const currentPrior = await loadPriorManifests(f.metadata(), f.conn.resolver)
    const compactedLive = currentPrior.slice(2)
    const snapshot = f.metadata().snapshots!.at(-1)!
    const spec = f.metadata()['partition-specs'][0]!
    const tombstoneManifest = {
      manifest_path: tombstonePath,
      manifest_length: BigInt(tombstoneWriter.offset),
      partition_spec_id: 0,
      content: 0 as const,
      sequence_number: BigInt(snapshot['sequence-number']),
      min_sequence_number: 1n,
      added_snapshot_id: BigInt(snapshot['snapshot-id']),
      added_files_count: 0,
      existing_files_count: 0,
      deleted_files_count: deletedRecords.length,
      added_rows_count: 0n,
      existing_rows_count: 0n,
      deleted_rows_count: BigInt(deletedRecords.length),
      partitions: buildPartitionSummaries(deletedRecords.map(r => r.data_file.partition), f.metadata().schemas[0]!, spec),
    }
    const priorListPath = snapshot['manifest-list']!
    await writeManifestList({
      writer: f.conn.resolver.writer!(priorListPath),
      snapshotId: BigInt(snapshot['snapshot-id']),
      sequenceNumber: BigInt(snapshot['sequence-number']),
      manifests: [...compactedLive, tombstoneManifest],
      formatVersion: 2,
    })

    const readsBefore = f.read.length
    const result = await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 10, encoding: 'int32' })
    expect(result).toMatchObject({
      _tag: 'Deleted',
      removedFiles: 1,
      removedRows: 1n,
      rewrittenManifests: 0,
      droppedManifests: 2,
      moreRemaining: false,
    })

    // The pure-delete tombstone manifest was never read over storage.
    expect(f.read.slice(readsBefore)).not.toContain(tombstonePath)

    // The new head manifest list drops the dead tombstone manifest and retains only site 20.
    const nextManifests = await loadPriorManifests(f.metadata(), f.conn.resolver)
    expect(nextManifests).toHaveLength(1)
    expect(nextManifests[0]!.manifest_path).toBe(compactedLive[1]!.manifest_path)

    const headSummary = f.metadata().snapshots!.at(-1)!.summary
    expect(headSummary['total-data-files']).toBe('1')
    expect(headSummary['total-records']).toBe('1')
    expect(headSummary['deleted-data-files']).toBe('1')
    expect(headSummary['deleted-records']).toBe('1')
    expect(headSummary['total-delete-files']).toBe('0')

    // Deleting a site that only exists in a pure-delete tombstone manifest is a no-op.
    const noLiveFixture = await createPartitionedFixture()
    await noLiveFixture.appendBingPage(10, '2026-11-01', '/gone-10', 'gone-10')
    const nlPrior = await loadPriorManifests(noLiveFixture.metadata(), noLiveFixture.conn.resolver)
    const nlSnap = noLiveFixture.metadata().snapshots!.at(-1)!
    await writeManifestList({
      writer: noLiveFixture.conn.resolver.writer!(nlSnap['manifest-list']!),
      snapshotId: BigInt(nlSnap['snapshot-id']),
      sequenceNumber: BigInt(nlSnap['sequence-number']),
      manifests: [{
        ...nlPrior[0]!,
        added_files_count: 0,
        existing_files_count: 0,
        deleted_files_count: 1,
        added_rows_count: 0n,
        existing_rows_count: 0n,
        deleted_rows_count: 1n,
      }],
      formatVersion: 2,
    })
    const nlReadsBefore = noLiveFixture.read.length
    const nlCommitsBefore = noLiveFixture.commits()
    expect(await deleteIcebergPartitionValue(noLiveFixture.conn, 'pages', { field: 'site_id', value: 10, encoding: 'int32' })).toEqual({ _tag: 'Unchanged' })
    expect(noLiveFixture.read.slice(nlReadsBefore)).toHaveLength(1) // manifest list only
    expect(noLiveFixture.commits()).toBe(nlCommitsBefore)
  })

  it('skips status=2 entries inside mixed data manifests without resurrecting or double-counting them', async () => {
    const f = await createPartitionedFixture()
    await f.appendBingPage(10, '2026-11-01', '/live-10', 'live-10')
    await f.appendBingPage(20, '2026-11-01', '/live-20', 'live-20')
    await f.appendBingPage(10, '2026-11-02', '/dead-10', 'dead-10')
    await f.appendBingPage(30, '2026-11-02', '/dead-30', 'dead-30')
    expect((await mergeIcebergManifests(f.conn, 'pages'))._tag).toBe('Merged')

    const prior = await loadPriorManifests(f.metadata(), f.conn.resolver)
    expect(prior).toHaveLength(1)
    const manifestPath = prior[0]!.manifest_path
    const bytes = f.objects.get(manifestPath)!.getBuffer()
    const reader = { view: new DataView(bytes), offset: 0 }
    const decoded = avroMetadata(reader)
    const records = avroRead({ reader, ...decoded })
    const site20Before = records.find(r => r.data_file.partition.site_id === 20)!

    // Mark the second site_id=10 entry and the site_id=30 entry as DELETED (status=2).
    const mixedRecords = records.map((record, index) => (index >= 2 ? { ...record, status: 2 } : record))
    const writer = f.conn.resolver.writer!(manifestPath)
    await avroWrite({ writer, schema: decoded.metadata['avro.schema'], records: mixedRecords, metadata: {
      'format-version': '2',
      'schema-id': '0',
      'content': 'data',
      'schema': JSON.stringify(f.metadata().schemas[0]),
      'partition-spec': JSON.stringify(f.metadata()['partition-specs'][0]!.fields),
      'partition-spec-id': '0',
    } })
    prior[0]!.manifest_length = BigInt(writer.offset)
    prior[0]!.added_files_count = 0
    prior[0]!.existing_files_count = 2
    prior[0]!.deleted_files_count = 2
    prior[0]!.added_rows_count = 0n
    prior[0]!.existing_rows_count = 2n
    prior[0]!.deleted_rows_count = 2n

    const snapshot = f.metadata().snapshots!.at(-1)!
    await writeManifestList({
      writer: f.conn.resolver.writer!(snapshot['manifest-list']!),
      snapshotId: BigInt(snapshot['snapshot-id']),
      sequenceNumber: BigInt(snapshot['sequence-number']),
      manifests: prior,
      formatVersion: 2,
    })

    const result = await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 10, encoding: 'int32' })
    expect(result).toMatchObject({
      _tag: 'Deleted',
      removedFiles: 1,
      removedRows: 1n,
      rewrittenManifests: 1,
      droppedManifests: 1,
      moreRemaining: false,
    })

    // Only the live site_id=20 entry survives with its original sequence/snapshot provenance.
    const after = await icebergManifests({ metadata: f.metadata(), resolver: f.conn.resolver })
    expect(after).toHaveLength(1)
    expect(after[0]!.entries).toHaveLength(1)
    expect(after[0]!.entries[0]!.data_file.partition.site_id).toBe(20)
    expect(after[0]!.entries[0]!.snapshot_id).toBe(site20Before.snapshot_id)
    expect(after[0]!.entries[0]!.sequence_number).toBe(site20Before.sequence_number)
    expect(after[0]!.entries[0]!.file_sequence_number).toBe(site20Before.file_sequence_number)
  })

  it('tightens bounds on a non-matching mixed manifest with deleted entries instead of stalling bounded passes', async () => {
    const f = await createPartitionedFixture()
    // Build two merged spanning manifests in one fixture: [5, 20] and [8, 10, 12].
    await f.appendBingPage(5, '2026-10-01', '/m1-5', 'm1-5')
    await f.appendBingPage(20, '2026-10-01', '/m1-20', 'm1-20')
    expect((await mergeIcebergManifests(f.conn, 'pages'))._tag).toBe('Merged')
    const m1Manifest = (await loadPriorManifests(f.metadata(), f.conn.resolver))[0]!

    await f.appendBingPage(8, '2026-10-02', '/m2-8', 'm2-8')
    await f.appendBingPage(10, '2026-10-02', '/m2-10', 'm2-10')
    await f.appendBingPage(12, '2026-10-02', '/m2-12', 'm2-12')
    const beforeM2Merge = await loadPriorManifests(f.metadata(), f.conn.resolver)
    const listBeforeM2Merge = f.metadata().snapshots!.at(-1)!['manifest-list']!
    // Reorder so m2's 3 manifests come first, then merge only those 3 via maxInputBytes.
    const m2Only = beforeM2Merge.slice(1)
    const snapBeforeMerge = f.metadata().snapshots!.at(-1)!
    await writeManifestList({
      writer: f.conn.resolver.writer!(listBeforeM2Merge),
      snapshotId: BigInt(snapBeforeMerge['snapshot-id']),
      sequenceNumber: BigInt(snapBeforeMerge['sequence-number']),
      manifests: [...m2Only, m1Manifest],
      formatVersion: 2,
    })
    const m2Budget = f.objects.get(listBeforeM2Merge)!.offset + m2Only.reduce((sum, m) => sum + Number(m.manifest_length), 0)
    expect((await mergeIcebergManifests(f.conn, 'pages', { maxInputBytes: m2Budget }))._tag).toBe('Merged')

    const twoManifests = await loadPriorManifests(f.metadata(), f.conn.resolver)
    expect(twoManifests).toHaveLength(2)
    const m1 = twoManifests.find(m => m.manifest_path === m1Manifest.manifest_path)!
    const m2 = twoManifests.find(m => m.manifest_path !== m1Manifest.manifest_path)!

    // Rewrite m1 so site_id=20 is DELETED (status=2), leaving live site_id=5 with spanning bounds [5, 20].
    const m1Bytes = f.objects.get(m1.manifest_path)!.getBuffer()
    const m1Reader = { view: new DataView(m1Bytes), offset: 0 }
    const m1Decoded = avroMetadata(m1Reader)
    const m1Records = avroRead({ reader: m1Reader, ...m1Decoded })
    const m1Mixed = m1Records.map(r => (r.data_file.partition.site_id === 20 ? { ...r, status: 2 } : r))
    const m1Writer = f.conn.resolver.writer!(m1.manifest_path)
    await avroWrite({ writer: m1Writer, schema: m1Decoded.metadata['avro.schema'], records: m1Mixed, metadata: {
      'format-version': '2',
      'schema-id': '0',
      'content': 'data',
      'schema': JSON.stringify(f.metadata().schemas[0]),
      'partition-spec': JSON.stringify(f.metadata()['partition-specs'][0]!.fields),
      'partition-spec-id': '0',
    } })
    const m1Updated = {
      ...m1,
      manifest_length: BigInt(m1Writer.offset),
      existing_files_count: 1,
      deleted_files_count: 1,
      existing_rows_count: 1n,
      deleted_rows_count: 1n,
    }
    const snap = f.metadata().snapshots!.at(-1)!
    await writeManifestList({
      writer: f.conn.resolver.writer!(snap['manifest-list']!),
      snapshotId: BigInt(snap['snapshot-id']),
      sequenceNumber: BigInt(snap['sequence-number']),
      manifests: [m1Updated, m2],
      formatVersion: 2,
    })

    // With maxEntries=3, pass 1 selects only m1 (1 live entry) because m1 + m2 = 4 > 3.
    // Rewriting m1 drops its status=2 entry so its bounds tighten to [5, 5], allowing pass 2 to reach m2.
    const pass1 = await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 10, encoding: 'int32' }, { maxEntries: 3 })
    expect(pass1).toMatchObject({ _tag: 'Deleted', removedFiles: 0, rewrittenManifests: 1, droppedManifests: 1, moreRemaining: true })

    const pass2 = await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 10, encoding: 'int32' }, { maxEntries: 3 })
    expect(pass2).toMatchObject({ _tag: 'Deleted', removedFiles: 1, removedRows: 1n, moreRemaining: false })

    const remaining = await icebergManifests({ metadata: f.metadata(), resolver: f.conn.resolver })
    expect(remaining.flatMap(m => m.entries.map(e => e.data_file.partition.site_id)).sort((a, b) => Number(a) - Number(b))).toEqual([5, 8, 12])
  })

  it('refuses delete manifests (content=1) and delete file entries (data_file.content!=0) without mutating the table', async () => {
    const f = await createPartitionedFixture()
    await f.appendBingPage(10, '2026-12-01', '/a', 's10-1')
    const prior = await loadPriorManifests(f.metadata(), f.conn.resolver)
    const snapshot = f.metadata().snapshots!.at(-1)!

    // Case 1: delete manifest (content = 1) in manifest list.
    await writeManifestList({
      writer: f.conn.resolver.writer!(snapshot['manifest-list']!),
      snapshotId: BigInt(snapshot['snapshot-id']),
      sequenceNumber: BigInt(snapshot['sequence-number']),
      manifests: [prior[0]!, { ...prior[0]!, manifest_path: `${f.metadata().location}/metadata/pos-deletes.avro`, content: 1 }],
      formatVersion: 2,
    })
    const commitsBefore = f.commits()
    const writesBefore = f.written.length
    expect(await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 10, encoding: 'int32' })).toEqual({
      _tag: 'Err',
      reason: 'unsupported-deletes',
    })
    expect(f.commits()).toBe(commitsBefore)
    expect(f.written).toHaveLength(writesBefore)

    // Case 2: data manifest (content = 0) unexpectedly carrying a delete file entry (data_file.content = 1).
    const manifestPath = prior[0]!.manifest_path
    const bytes = f.objects.get(manifestPath)!.getBuffer()
    const reader = { view: new DataView(bytes), offset: 0 }
    const decoded = avroMetadata(reader)
    const records = avroRead({ reader, ...decoded })
    records[0]!.data_file.content = 1
    const writer = f.conn.resolver.writer!(manifestPath)
    await avroWrite({ writer, schema: decoded.metadata['avro.schema'], records, metadata: {
      'format-version': '2',
      'schema-id': '0',
      'content': 'data',
      'schema': JSON.stringify(f.metadata().schemas[0]),
      'partition-spec': JSON.stringify(f.metadata()['partition-specs'][0]!.fields),
      'partition-spec-id': '0',
    } })
    prior[0]!.manifest_length = BigInt(writer.offset)
    await writeManifestList({
      writer: f.conn.resolver.writer!(snapshot['manifest-list']!),
      snapshotId: BigInt(snapshot['snapshot-id']),
      sequenceNumber: BigInt(snapshot['sequence-number']),
      manifests: prior,
      formatVersion: 2,
    })
    const commitsBefore2 = f.commits()
    const writesBefore2 = f.written.length
    expect(await deleteIcebergPartitionValue(f.conn, 'pages', { field: 'site_id', value: 10, encoding: 'int32' })).toEqual({
      _tag: 'Err',
      reason: 'unsupported-deletes',
    })
    expect(f.commits()).toBe(commitsBefore2)
    expect(f.written).toHaveLength(writesBefore2)
  })
})
