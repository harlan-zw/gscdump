/**
 * CONTRACT — `gsc.*` Iceberg table schema + partition spec (Wave-1, frozen;
 * dataset-def-derived since ADR-0021 R2-FIXES C5).
 *
 * The canonical definition of the 9 global GSC Iceberg fact tables and their
 * shared partition spec — the engine's OWN dataset-registry instance
 * (ADR-0021 "What stays": this file + `../schema.ts` ARE the registry
 * instance for `gsc.*`, built on `@gscdump/lakehouse`'s `defineIcebergDataset`
 * rather than hand-retyping schema/partition/dedupe-key logic). Every writer
 * (`IcebergAppendSink`) and every reader (R2 SQL, DuckDB, DuckDB-WASM) is
 * built against this file.
 *
 * Locked decisions encoded here (POC findings 2026-05-22):
 * - GLOBAL tables — `pages`, `queries`, `countries`, `page_queries`,
 *   `dates`, plus the four `search_appearance*` tables — NOT per-site tables.
 *   Avoids the unverified R2 Data Catalog table-count limit. `dates` carries
 *   true site totals + a device pivot, replacing the old standalone `devices`
 *   table and `daily_totals` rollup. The authoritative list/count is
 *   {@link ICEBERG_TABLES}.
 * - Partition spec: `site_id` (identity) + `search_type` (dims) +
 *   `month(date)`. Filtering `site_id=` prunes cleanly; `month(date)` is an
 *   Iceberg partition TRANSFORM, not a stored column. `search_type` is the
 *   canonical `dims` example (ADR-0021 amendment 5): its `toPartitionValue`
 *   maps through {@link SEARCH_TYPE_INT} under `'int'` encoding and its
 *   `boundEncoding` tracks the identity encoding so reader-side manifest
 *   bound-decoding is derived, not guessed.
 * - Identity: `{ kind: 'site-int', encoding }` (amendment 4) — BOTH the legacy
 *   `'string'` and the fleet-migrated `'int'` encoding axis stay expressible
 *   through the same def, selected per catalog via {@link PartitionKeyEncoding}.
 *
 * Column sets are derived from `@gscdump/engine`'s `SCHEMAS` / `TABLE_METADATA`
 * (the existing drizzle pg-core schema) PLUS the two Iceberg-only partition
 * identity columns (`site_id`, `search_type`) that the bespoke parquet path
 * carried implicitly in the object-key prefix. `defineIcebergDataset` assigns
 * field ids (identity, then dims, then declared columns, in that order) — the
 * derived spec is proven byte-identical to the pre-C5 hand-written constants
 * in `test/iceberg-dataset-shape.test.ts` for all 9 tables × both encodings.
 *
 * TYPES + CONST DEFINITIONS ONLY — no writer/reader logic (that lives in
 * `./append-sink.ts`, which reads its dedupe key / cluster-sort key from the
 * `IcebergDataset` instances this file exports).
 */

import type { ColumnType, TableName } from '@gscdump/contracts'
import type {
  IcebergDataset,
  IcebergDatasetColumnDef,
  IcebergDatasetDef,
} from '@gscdump/lakehouse'
import type {
  IcebergColumn,
  IcebergColumnType,
  IcebergPartitionField,
  IcebergTableSpec,
  PartitionKeyEncoding,
} from '@gscdump/lakehouse/schema'
import type { SearchType } from '../storage'
import { GENERATIVE_AI_TABLES } from '@gscdump/contracts/search-types'
import { defineIcebergDataset } from '@gscdump/lakehouse'
import { DEFAULT_PARTITION_KEY_ENCODING } from '@gscdump/lakehouse/schema'
import { SCHEMAS, TABLE_METADATA } from '../schema'

// Package-internal aliases used by the GSC dataset implementation. They are
// deliberately not re-exported from `@gscdump/engine/iceberg`; application
// code imports these generic shapes from `@gscdump/lakehouse`.
export { DEFAULT_PARTITION_KEY_ENCODING } from '@gscdump/lakehouse/schema'
export type {
  IcebergColumn,
  IcebergColumnType,
  IcebergPartitionField,
  IcebergPartitionTransform,
  IcebergS3Config,
  IcebergTableSpec,
  PartitionKeyEncoding,
} from '@gscdump/lakehouse/schema'

function mapColumnType(t: ColumnType): IcebergColumnType {
  switch (t) {
    case 'VARCHAR': return 'STRING'
    case 'INTEGER': return 'INT'
    case 'BIGINT': return 'LONG'
    case 'DOUBLE': return 'DOUBLE'
    case 'DATE': return 'DATE'
  }
}

/** Tables provisioned for the standard Search Analytics capture. */
export type ClassicIcebergTableName = Extract<
  TableName,
  'pages' | 'queries' | 'countries' | 'page_queries' | 'dates' | 'search_appearance' | 'search_appearance_pages' | 'search_appearance_queries' | 'search_appearance_page_queries'
>

export type IcebergTableName = ClassicIcebergTableName | typeof GENERATIVE_AI_TABLES[number]

/** The 9 Iceberg table names, in canonical order. */
export const ICEBERG_TABLES: readonly ClassicIcebergTableName[] = [
  'pages',
  'queries',
  'countries',
  'page_queries',
  'dates',
  'search_appearance',
  'search_appearance_pages',
  'search_appearance_queries',
  'search_appearance_page_queries',
] as const

/** Tables available for optional AI captures. Existing catalogs provision these on demand. */
export const GENERATIVE_AI_ICEBERG_TABLES = GENERATIVE_AI_TABLES
const ALL_ICEBERG_TABLES = [...ICEBERG_TABLES, ...GENERATIVE_AI_ICEBERG_TABLES]

/**
 * Stable `search_type` enum → int map for `'int'`-encoded catalogs. Engine-owned
 * and FROZEN: never renumber or reuse an id (it's the on-disk partition value).
 */
export const SEARCH_TYPE_INT: Record<SearchType, number> = {
  web: 1,
  image: 2,
  video: 3,
  news: 4,
  discover: 5,
  googleNews: 6,
  webMultimodal: 7,
}

/** Reverse of {@link SEARCH_TYPE_INT} — int → `search_type`, for read-result mapping. */
export const INT_SEARCH_TYPE: Record<number, SearchType> = Object.fromEntries(
  Object.entries(SEARCH_TYPE_INT).map(([k, v]) => [v, k as SearchType]),
) as Record<number, SearchType>

/**
 * The two partition-identity columns Iceberg rows carry that the legacy
 * parquet path encoded in the object-key prefix instead. Field ids 1–2 are
 * the first two columns; per-table metric/dimension columns follow
 * contiguously from id 3 (see `ICEBERG_FIELD_ID_BASE`).
 */
export const ICEBERG_PARTITION_COLUMNS: readonly IcebergColumn[] = [
  { name: 'site_id', type: 'STRING', required: true, fieldId: 1 },
  { name: 'search_type', type: 'STRING', required: true, fieldId: 2 },
] as const

/**
 * The two partition-identity columns for a given {@link PartitionKeyEncoding}.
 * `'string'` returns {@link ICEBERG_PARTITION_COLUMNS} verbatim; `'int'` swaps
 * BOTH to INT — `site_id` (the app's small `user_sites.int_id`; ≪ 2.1B sites, so
 * INT is ample) and `search_type` (its fixed enum code). Integer identity columns
 * avoid R2 SQL's truncated-string-stats equality undercount and restore pruning.
 * Field ids are unchanged (1, 2) — only the column types differ.
 */
export function icebergPartitionColumns(encoding: PartitionKeyEncoding = DEFAULT_PARTITION_KEY_ENCODING): readonly IcebergColumn[] {
  if (encoding === 'string')
    return ICEBERG_PARTITION_COLUMNS
  return [
    { name: 'site_id', type: 'INT', required: true, fieldId: 1 },
    { name: 'search_type', type: 'INT', required: true, fieldId: 2 },
  ]
}

/**
 * First field id used for per-table (non-partition) columns — immediately
 * after the two partition-identity columns (`site_id`=1, `search_type`=2).
 * No longer read by `defineDataset` below (field ids are now assigned by
 * `defineIcebergDataset` itself, identity-then-dims-then-columns) — kept as a
 * documented, byte-identity-tested constant for existing external readers.
 */
export const ICEBERG_FIELD_ID_BASE = 3

/** Shared partition spec — identical across every table. */
export const ICEBERG_PARTITION_SPEC: readonly IcebergPartitionField[] = [
  { sourceColumn: 'site_id', transform: 'identity', name: 'site_id' },
  { sourceColumn: 'search_type', transform: 'identity', name: 'search_type' },
  { sourceColumn: 'date', transform: 'month', name: 'date_month' },
] as const

function dataColumnsFor(table: IcebergTableName): IcebergDatasetColumnDef[] {
  return SCHEMAS[table].columns.map(col => ({
    name: col.name,
    type: mapColumnType(col.type),
    required: !col.nullable,
  }))
}

/**
 * `search_type` as a `dims` declaration (ADR-0021 amendment 5's canonical
 * example): `toPartitionValue` maps the GSC search-type string through
 * {@link SEARCH_TYPE_INT} under `'int'` encoding (identity under `'string'`);
 * `boundEncoding` tracks whichever identity encoding the def was built for so
 * manifest bound-decoding on the read side is derived, not guessed.
 */
function searchTypeDim(encoding: PartitionKeyEncoding): NonNullable<IcebergDatasetDef['dims']>['search_type'] {
  return {
    toPartitionValue: (v: string) => (encoding === 'int' ? SEARCH_TYPE_INT[v as SearchType] : v),
    boundEncoding: encoding === 'int' ? 'int32' : 'string',
  }
}

/**
 * Build the `defineIcebergDataset` def for one of the 9 `gsc.*` fact tables.
 * Column set / natural key / cluster key are derived from the existing
 * drizzle-derived `SCHEMAS`/`TABLE_METADATA` (`../schema.ts`) — nothing here
 * is hand-retyped. `identity`/`dims` encode the two-axis partition-key
 * encoding (ADR-0021 amendments 4 + 5): legacy catalogs stay `'string'`,
 * fleet-migrated (2026-06-30) catalogs use `'int'`.
 */
function gscDatasetDef(table: IcebergTableName, encoding: PartitionKeyEncoding): IcebergDatasetDef {
  const meta = TABLE_METADATA[table]
  return {
    namespace: 'gsc',
    table,
    identity: { kind: 'site-int', encoding },
    dims: { search_type: searchTypeDim(encoding) },
    columns: dataColumnsFor(table),
    partition: ICEBERG_PARTITION_SPEC,
    naturalKey: meta.sortKey,
    clusterKey: meta.clusterKey,
  }
}

/** `IcebergDataset` instances for every `gsc.*` table, legacy `'string'` encoding. */
export const GSC_DATASETS_STRING: Record<IcebergTableName, IcebergDataset>
  = Object.fromEntries(
    ALL_ICEBERG_TABLES.map(t => [t, defineIcebergDataset(gscDatasetDef(t, 'string'))] as const),
  ) as Record<IcebergTableName, IcebergDataset>

/** `IcebergDataset` instances for every `gsc.*` table, `'int'` encoding (default for new catalogs). */
export const GSC_DATASETS_INT: Record<IcebergTableName, IcebergDataset>
  = Object.fromEntries(
    ALL_ICEBERG_TABLES.map(t => [t, defineIcebergDataset(gscDatasetDef(t, 'int'))] as const),
  ) as Record<IcebergTableName, IcebergDataset>

/**
 * The `IcebergDataset` registry instance for one `gsc.*` table + encoding —
 * the single source `./append-sink.ts`'s identity injection / dedupe key /
 * cluster pre-sort and `./catalog.ts`'s create-table derivation read from.
 */
export function gscDataset(table: IcebergTableName, encoding: PartitionKeyEncoding = DEFAULT_PARTITION_KEY_ENCODING): IcebergDataset {
  return (encoding === 'int' ? GSC_DATASETS_INT : GSC_DATASETS_STRING)[table]
}

/**
 * Derive the full Iceberg table spec for a table + encoding. Thin wrapper
 * over {@link gscDataset}'s `tableSpec` (ADR-0021 R2-FIXES C5) — kept as a
 * named GSC-specific export. Generic schema authoring types are owned by
 * `@gscdump/lakehouse`.
 *
 * CONTRACT NOTE: implementation agents must treat the RETURNED VALUE as the
 * source of truth — do not hand-list columns elsewhere.
 */
export function icebergTableSpec(table: IcebergTableName, encoding: PartitionKeyEncoding = DEFAULT_PARTITION_KEY_ENCODING): IcebergTableSpec {
  return gscDataset(table, encoding).tableSpec
}

/** All Iceberg table specs in legacy `'string'` encoding, keyed by table name. */
export const ICEBERG_SCHEMAS_STRING: Record<IcebergTableName, IcebergTableSpec>
  = Object.fromEntries(
    ALL_ICEBERG_TABLES.map(t => [t, icebergTableSpec(t, 'string')] as const),
  ) as Record<IcebergTableName, IcebergTableSpec>

/** All Iceberg table specs in `'int'` encoding (INT site_id + INT search_type). */
export const ICEBERG_SCHEMAS_INT: Record<IcebergTableName, IcebergTableSpec>
  = Object.fromEntries(
    ALL_ICEBERG_TABLES.map(t => [t, icebergTableSpec(t, 'int')] as const),
  ) as Record<IcebergTableName, IcebergTableSpec>

/** All Iceberg table specs for the default new-catalog encoding. */
export const ICEBERG_SCHEMAS: Record<IcebergTableName, IcebergTableSpec> = ICEBERG_SCHEMAS_INT

/** Table specs for the given encoding (`'int'` default). */
export function icebergSchemasFor(encoding: PartitionKeyEncoding = DEFAULT_PARTITION_KEY_ENCODING): Record<IcebergTableName, IcebergTableSpec> {
  return encoding === 'int' ? ICEBERG_SCHEMAS_INT : ICEBERG_SCHEMAS_STRING
}

const CLASSIC_ICEBERG_TABLE_SET: ReadonlySet<string> = new Set(ICEBERG_TABLES)
const ICEBERG_TABLE_SET: ReadonlySet<string> = new Set(ALL_ICEBERG_TABLES)

/** True for the original Search Console tables in {@link ICEBERG_TABLES}. */
export function isClassicIcebergTable(table: string): table is ClassicIcebergTableName {
  return CLASSIC_ICEBERG_TABLE_SET.has(table)
}

/** True for a classic or generative AI Iceberg table. */
export function isIcebergTable(table: string): table is IcebergTableName {
  return ICEBERG_TABLE_SET.has(table)
}

/**
 * Narrow an arbitrary table name to a canonical {@link IcebergTableName},
 * throwing a clear error otherwise. Guards write paths that index
 * `ICEBERG_SCHEMAS` (a `Record<IcebergTableName, …>`) — a non-canonical name
 * silently yields `undefined` there, propagating a corrupt/empty spec into the
 * Iceberg job instead of failing loudly.
 */
export function assertIcebergTable(table: string): IcebergTableName {
  if (!isIcebergTable(table)) {
    throw new Error(
      `Unknown Iceberg table '${table}'. Expected one of: ${ALL_ICEBERG_TABLES.join(', ')}`,
    )
  }
  return table
}

/**
 * Re-exported so downstream agents have one import for the searchType union
 * the partition column carries.
 */
export type { SearchType }
