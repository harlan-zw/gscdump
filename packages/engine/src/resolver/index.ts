/**
 * `@gscdump/engine/resolver` — dialect-neutral SQL composition kit.
 *
 * Exports the `ResolverAdapter` contract and SQL composers
 * (`resolveToSQL`, `resolveComparisonSQL`, etc). Dialect compile fns are
 * colocated with their adapters: `compilePg` is internal to `pg-adapter`;
 * `compileSqlite` lives in `@gscdump/engine-sqlite`. Source-layer types
 * and the `createSqlQuerySource` factory live in `@gscdump/engine/source`.
 *
 * Engine adapter packages (`@gscdump/engine-duckdb-wasm`, `@gscdump/engine-sqlite`)
 * and analyzer dispatch (`@gscdump/engine/analyzer`) import from here.
 */

export { createResolverAdapter } from './adapter'
export type { CreateResolverAdapterConfig } from './adapter'
export { canonicalRollupCovers } from './canonical-source'
export {
  buildComparisonTotalsSql,
  buildExtrasQueries,
  buildTotalsSql,
  mergeExtras,
  resolveComparisonSQL,
  resolveComparisonSQLOptimized,
  resolveToSQL,
  resolveToSQLOptimized,
  splitComparisonTotalsRow,
} from './compile'
export {
  assertDimensionsSupported,
  DIMENSION_SURFACES,
  dimensionColumn,
  inferLogicalDataset,
  isDatasetResolvable,
  LOGICAL_DATASETS,
  supportsDimensionOnSurface,
  UnresolvableDatasetError,
} from './datasets'
export type {
  DimensionBinding,
  DimensionSurface,
  LogicalDataset,
  LogicalDatasetDefinition,
} from './datasets'
export { createRollupExtrasOverlay } from './extras-overlay'
export type { RollupRowsReader } from './extras-overlay'
export {
  dimensionValue,
  getDimensionFilters,
  getFilterDimensions,
  getInternalFilters,
  matchesComparisonMetricFilters,
  matchesDimensionFilter,
  matchesMetricFilter,
  matchesTopLevelPage,
  metricValue,
} from './filter-utils'
export { createSqlFragments } from './fragments'
export type { SqlFragments, SqlFragmentsConfig } from './fragments'
export {
  createIcebergResolverAdapter,
  createParquetResolverAdapter,
  createR2SqlResolverAdapter,
  pgResolverAdapter,
} from './pg-adapter'
export type { PgTableKey, R2SqlResolverAdapterOptions, ResolverAdapterOptions } from './pg-adapter'
export type {
  CanonicalQueryDimSource,
  ComparisonQueryResult,
  OptimizedQueryResult,
  PrimaryColumnarSource,
  QuerySourceDecision,
  QuerySourceFallback,
  QuerySourceFallbackKind,
  QuerySourceKind,
  ResolveExtraFn,
  RunOptimizedQueryOptions,
  RunQueryCtx,
  RunSQLFn,
} from './run-query'
export { QuerySourceCoverageError, runComparisonQuery, runOptimizedQuery } from './run-query'
export { assertSchemaInSync } from './schema-drift'
export type { AssertSchemaInSyncOptions } from './schema-drift'
export { resolverOptionsFor } from './tenant'
export type {
  ComparisonFilter,
  ComparisonOrderBy,
  ExtraQuery,
  ResolvedComparisonSQL,
  ResolvedComparisonTotalsSQL,
  ResolvedSQL,
  ResolvedSQLOptimized,
  ResolverAdapter,
  ResolverOptions,
  ResolverReadOptions,
  ResolverScope,
  ResolverTenant,
  SiteAndTypeResolverAdapter,
  SiteResolverAdapter,
  UnscopedResolverAdapter,
} from './types'
