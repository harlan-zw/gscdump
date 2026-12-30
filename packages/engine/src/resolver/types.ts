/**
 * Canonical contracts for dialect-neutral SQL composition.
 *
 * `ResolverAdapter` is the only interface dialect modules (`browser/`,
 * `sqlite/`, `duckdb/`) need to satisfy. Composers in `core/compiler.ts`
 * consume it; dialect impls supply schema + regex + compile.
 *
 * `scope` names what the tables of an adapter mix. It decides which tenant
 * values a read must pass, so a read that forgets one does not compile.
 */

import type { SQL } from 'drizzle-orm'
import type { Dimension, InternalFilter, Metric } from 'gscdump/query'
import type { LogicalDataset, PlannerCapabilities } from 'gscdump/query/plan'

interface ResolverAdapterBase<TableKey extends string> {
  readonly METRIC_NAMES: readonly Metric[]
  readonly capabilities: PlannerCapabilities
  readonly schema: Record<TableKey, unknown>
  tableKeyForDataset: (dataset: LogicalDataset) => TableKey
  inferTable: (dimensions: Dimension[], filterDims?: Dimension[]) => TableKey
  dimColumn: (dim: Dimension, tableKey: TableKey) => string
  isMetricDimension: (dim: string) => dim is Metric
  tableRef: (tableKey: TableKey) => SQL
  fromSql: (tableKey: TableKey, options?: { queryCanonical?: boolean }) => SQL
  dateColRef: (tableKey: TableKey) => SQL
  urlToPathExpr: (col: string) => string
  dimExprSql: (dim: Dimension, tableKey: TableKey) => SQL
  metricSql: (metric: Metric, tableKey: TableKey) => SQL
  dimensionPredicates: (filters: InternalFilter[], tableKey: TableKey) => SQL[]
  havingPredicates: (filters: InternalFilter[], tableKey: TableKey) => SQL[]
  prefilterPredicates: (filters: InternalFilter[], tableKey: TableKey) => SQL[]
  topLevelPredicate: (filters: InternalFilter[], tableKey: TableKey) => SQL | undefined
  compile: (query: SQL) => { sql: string, params: unknown[] }
}

/** The files hold one Site and one search type, such as the Parquet Store. */
export interface UnscopedResolverAdapter<TableKey extends string = string> extends ResolverAdapterBase<TableKey> {
  readonly scope: 'none'
}

/** The tables hold the rows of many Sites, such as the D1 `gsc_*` tables. */
export interface SiteResolverAdapter<TableKey extends string = string> extends ResolverAdapterBase<TableKey> {
  readonly scope: 'site'
  siteIdColRef: (tableKey: TableKey) => SQL
}

/** The tables hold the rows of many Sites and search types, such as the Iceberg fact tables. */
export interface SiteAndTypeResolverAdapter<TableKey extends string = string> extends ResolverAdapterBase<TableKey> {
  readonly scope: 'site-and-type'
  siteIdColRef: (tableKey: TableKey) => SQL
  searchTypeColRef: (tableKey: TableKey) => SQL
}

export type ResolverAdapter<TableKey extends string = string>
  = | UnscopedResolverAdapter<TableKey>
    | SiteResolverAdapter<TableKey>
    | SiteAndTypeResolverAdapter<TableKey>

export type ResolverScope = ResolverAdapter['scope']

export type ComparisonFilter = 'new' | 'lost' | 'improving' | 'declining'

/**
 * Order for a comparison read, applied to the joined rows before the row cap.
 * `clicksChange` is current clicks minus previous clicks, so `asc` puts the
 * biggest losers first and `desc` the biggest gainers.
 */
export interface ComparisonOrderBy {
  column: 'clicksChange'
  dir: 'asc' | 'desc'
}

/**
 * An adapter with every tenant value that its tables need. If the adapter is
 * only known at run time, build these with `resolverOptionsFor`.
 *
 * `searchType` is the int-encoded code (`SEARCH_TYPE_INT`) for catalogs whose
 * `search_type` partition column is INT, so the partition prunes. It is the name
 * for string-encoded catalogs. `'all'` adds the rows of every search type.
 */
export type ResolverTenant<TableKey extends string = string>
  = | { adapter: UnscopedResolverAdapter<TableKey>, siteId?: undefined, searchType?: undefined }
    | { adapter: SiteResolverAdapter<TableKey>, siteId: string | number, searchType?: undefined }
    | { adapter: SiteAndTypeResolverAdapter<TableKey>, siteId: string | number, searchType: string | number }

export interface ResolverReadOptions {
  /**
   * Optional non-comparison scan guard. When set, direct row/totals queries
   * add `impressions >= value` before aggregation. This can materially reduce
   * stored-row reads because zero-impression long-tail rows contribute
   * nothing to metric aggregates. Comparison SQL deliberately ignores it so
   * `lost`/`declining` rows remain observable.
   */
  minimumImpressions?: number
}

export type ResolverOptions<TableKey extends string = string> = ResolverTenant<TableKey> & ResolverReadOptions

export interface ResolvedSQL {
  sql: string
  params: unknown[]
  countSql: string
  countParams: unknown[]
}

export interface ResolvedSQLOptimized {
  sql: string
  params: unknown[]
}

export interface ResolvedComparisonSQL {
  sql: string
  params: unknown[]
  countSql: string
  countParams: unknown[]
}

/**
 * Totals SQL for the current and previous windows of a comparison read.
 * `Combined` is one statement for both windows. `Separate` is one statement
 * per window, for windows that read different tables or filter different rows.
 */
export type ResolvedComparisonTotalsSQL
  = | { _tag: 'Combined', sql: string, params: unknown[] }
    | { _tag: 'Separate', current: ResolvedSQLOptimized, previous: ResolvedSQLOptimized }

export interface ExtraQuery {
  key: string
  sql: string
  params: unknown[]
}
