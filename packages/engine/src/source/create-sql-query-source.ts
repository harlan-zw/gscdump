/**
 * Generic factory: turns a `(sql, params) → rows` execute function plus a
 * dialect-specific `ResolverAdapter` into an `AnalysisQuerySource` with
 * an `executeSql` method and adapter capability metadata.
 *
 * Adapters (`engine-duckdb-wasm`, `engine-sqlite`, future Postgres / BigQuery)
 * reduce to driver glue + one call here. Keeps the typed-builder path,
 * the raw-SQL escape hatch, and capability reporting in a single place.
 */

import type { ResolverTenant } from '../resolver/types'
import type { AnalysisQuerySource, AnalysisSourceKind, QueryRow, SourceCapabilities } from './source-types'
import { coerceRows } from '../coerce'
import { resolveToSQL } from '../resolver/compile'

/** The adapter and the tenant values that its tables need, plus the driver glue. */
export type CreateSqlQuerySourceOptions<TKey extends string> = ResolverTenant<TKey> & {
  /** Debug-only identifier surfaced on the source for error messages. */
  name: string
  /** Telemetry tag stamped onto analyzer result meta. */
  kind?: AnalysisSourceKind
  /** Drives the underlying DB. Called for both typed queries and raw SQL. */
  execute: (sql: string, params: unknown[]) => Promise<QueryRow[]>
  /** Additional capability flags merged on top of `adapter.capabilities`. */
  extraCapabilities?: Partial<SourceCapabilities>
}

export function createSqlQuerySource<TKey extends string>(
  options: CreateSqlQuerySourceOptions<TKey>,
): AnalysisQuerySource {
  const { name, kind, adapter, execute, siteId, searchType, extraCapabilities } = options
  return {
    name,
    kind,
    capabilities: { ...adapter.capabilities, ...extraCapabilities, adapter: true },
    adapter,
    siteId,
    searchType,
    async queryRows(state) {
      const resolved = resolveToSQL(state, options)
      const rows = await execute(resolved.sql, resolved.params)
      return coerceRows(rows)
    },
    async executeSql(sql, params) {
      const rows = await execute(sql, params ?? [])
      return coerceRows(rows)
    },
  }
}
