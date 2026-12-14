// SQL views for `gscdump query --sql`. Each synced table becomes one view
// over the Store's Parquet files, tagged with `site` and `search_type`, so a
// query can join tables and group by search type without double counting.

import type { DuckDBConnection, DuckDBType } from '@duckdb/node-api'
import type { SearchType } from 'gscdump/query'
import type { LocalStore, TableName } from './local-store'
import type { TableSource } from './table-sources'
import { DuckDBInstance, DuckDBTypeId } from '@duckdb/node-api'
import { attachParquetIndex } from '@gscdump/engine/node'
import { SCHEMAS } from '@gscdump/engine/schema'
import { buildTableRe, findTableRefs, GSC_POSITION_MACRO_SQL, maskSqlLiterals } from 'gscdump/sql'
import { allTables } from './local-store'
import { readSiteMap } from './store-sites'
import { exportColumns, groupTableSources } from './table-sources'

const RAW_SCHEMA = 'gsc_raw'
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * `gsc_position(sum_position, impressions)` is the impression-weighted
 * average position. The Store keeps `sum_position` zero-based, so the
 * macro adds 1 back. Use it with GROUP BY, like any aggregate.
 */
export const GSC_POSITION_MACRO = GSC_POSITION_MACRO_SQL

export interface SqlViewScope {
  /** Limit the views to these Store site ids. Omit for every Site. */
  siteIds?: readonly string[]
  /** Limit the views to one search type. Omit for every search type. */
  searchType?: SearchType
  /** Inclusive start date (`YYYY-MM-DD`) applied inside every Store view. */
  startDate?: string
  /** Inclusive end date (`YYYY-MM-DD`) applied inside every Store view. */
  endDate?: string
  /**
   * Lock down DuckDB external access (`allowed_paths` restricted to the
   * Store Parquet files, extensions disabled, configuration locked).
   * Defaults to `true`.
   */
  isolated?: boolean
}

export interface SqlView {
  table: TableName
  /** Columns in view order, with DuckDB types. */
  columns: Array<{ name: string, type: string }>
  /** One entry per Site and search type with synced files. Empty when the table has no synced data. */
  sources: Array<{ site: string, searchType: SearchType, files: number, rows: number }>
}

export interface SqlResult {
  columns: string[]
  rows: Array<Record<string, unknown>>
}

export interface SqlViews {
  views: SqlView[]
  /** Tables with no synced data in the scope. Their views exist but hold no rows. */
  emptyTables: TableName[]
  run: (sql: string) => Promise<SqlResult>
  close: () => void
}

const CTE_DEF_RE = /\b([a-z_][\w$]*)(?:\s*\([^)]*\))?\s+as\s+(?:not\s+)?(?:materialized\s+)?\(/gi

/**
 * Extract CTE definitions and their parenthesized body spans from literal-masked SQL.
 * Used so `referencedTables` does not mistake a caller's CTE named `dates` or `pages`
 * for the Store table of the same name unless the CTE body itself reads that Store table.
 */
function cteBodyByName(masked: string): Map<string, string> {
  const bodies = new Map<string, string>()
  CTE_DEF_RE.lastIndex = 0
  for (let m = CTE_DEF_RE.exec(masked); m; m = CTE_DEF_RE.exec(masked)) {
    const name = m[1]!.toLowerCase()
    const bodyStart = m.index + m[0].length
    let depth = 1
    let i = bodyStart
    while (i < masked.length && depth > 0) {
      if (masked[i] === '(')
        depth++
      else if (masked[i] === ')')
        depth--
      i++
    }
    bodies.set(name, masked.slice(bodyStart, depth === 0 ? i - 1 : masked.length))
  }
  return bodies
}

/** The Store tables of `tables` that a query actually reads in FROM/JOIN position, excluding shadowed CTEs. */
export function referencedTables(sql: string, tables: readonly TableName[]): TableName[] {
  if (tables.length === 0)
    return []
  const masked = maskSqlLiterals(sql)
  const tableRe = buildTableRe(tables)
  const refs = new Set(findTableRefs(masked, tableRe))
  const ctes = cteBodyByName(masked)
  return tables.filter((table) => {
    if (!refs.has(table))
      return false
    const cteBody = ctes.get(table)
    if (cteBody === undefined)
      return true
    return findTableRefs(cteBody, buildTableRe([table])).includes(table)
  })
}

/**
 * Turn one DuckDB value into a JSON-ready value. DATE becomes `YYYY-MM-DD`,
 * TIMESTAMP becomes ISO 8601, and an integer becomes a number when it fits a
 * double exactly. A larger integer stays an exact decimal string.
 */
export function toJsonValue(value: unknown, type?: DuckDBType): unknown {
  if (value === null || value === undefined)
    return null
  if (typeof value === 'bigint')
    return value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value.toString()
  if (value instanceof Date)
    return type?.typeId === DuckDBTypeId.DATE ? value.toISOString().slice(0, 10) : value.toISOString()
  if (Array.isArray(value))
    return value.map(item => toJsonValue(item))
  if (value instanceof Uint8Array)
    return value
  if (typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, toJsonValue(item)]))
  return value
}

function emptyViewSql(table: TableName): string {
  const columns = exportColumns(table).map(column => `NULL::${column.type} AS ${column.name}`)
  return `CREATE OR REPLACE VIEW main.${table} AS SELECT ${withPageAlias(table, columns).join(', ')} WHERE false`
}

/** `page` sits next to `url`: it is the name the query builder and the Search Console API use. */
function withPageAlias(table: TableName, columns: string[]): string[] {
  const index = SCHEMAS[table].columns.findIndex(column => column.name === 'url')
  if (index === -1)
    return columns
  const at = index + 3
  return [...columns.slice(0, at), 'url AS page', ...columns.slice(at)]
}

async function viewColumns(connection: DuckDBConnection, table: TableName): Promise<Array<{ name: string, type: string }>> {
  const reader = await connection.runAndReadAll(`DESCRIBE main.${table}`)
  return reader.getRowObjectsJS().map(row => ({ name: String(row.column_name), type: String(row.column_type) }))
}

function escapeSqlLiteral(value: string): string {
  return value.replace(/'/g, '\'\'')
}

interface SqlViewDateBounds {
  startDate: string
  endDate: string
}

function resolveDateBounds(scope: SqlViewScope): SqlViewDateBounds | undefined {
  if (scope.startDate === undefined && scope.endDate === undefined)
    return undefined
  if (!scope.startDate || !scope.endDate)
    throw new Error('Provide both startDate and endDate together.')
  if (!ISO_DATE_RE.test(scope.startDate) || !ISO_DATE_RE.test(scope.endDate))
    throw new Error('Date bounds must use YYYY-MM-DD.')
  if (scope.startDate > scope.endDate)
    throw new Error('endDate must be on or after startDate.')
  return { startDate: scope.startDate, endDate: scope.endDate }
}

async function isolateConnection(connection: DuckDBConnection, allowedFiles: readonly string[]): Promise<void> {
  const allowedPaths = [...new Set(allowedFiles)]
    .map(file => `'${escapeSqlLiteral(file)}'`)
    .join(', ')
  await connection.run(`SET allowed_paths = [${allowedPaths}]`)
  await connection.run('SET autoinstall_known_extensions = false')
  await connection.run('SET autoload_known_extensions = false')
  await connection.run('SET enable_external_access = false')
  await connection.run('SET lock_configuration = true')
}

async function createViews(
  connection: DuckDBConnection,
  sources: readonly TableSource[],
  dateBounds?: SqlViewDateBounds,
): Promise<void> {
  const byTable = new Map<TableName, TableSource[]>()
  for (const source of sources)
    byTable.set(source.table, [...(byTable.get(source.table) ?? []), source])

  await attachParquetIndex(async (sql) => {
    await connection.run(sql)
    return []
  }, {
    schema: RAW_SCHEMA,
    tables: Object.fromEntries([...byTable].map(([table, group]) => [table, group.map(source => ({
      urls: source.files,
      constants: { site: source.site, search_type: source.searchType },
    }))])),
  })

  for (const table of allTables()) {
    if (!byTable.has(table)) {
      await connection.run(emptyViewSql(table))
      continue
    }
    // Files written before a column existed lack it; read it as NULL. DATE
    // columns are cast because older files hold them as VARCHAR.
    const present = new Set((await connection.runAndReadAll(`DESCRIBE ${RAW_SCHEMA}.${table}`)).getRowObjectsJS().map(row => String(row.column_name)))
    const columns = exportColumns(table).map((column) => {
      if (!present.has(column.name))
        return `NULL::${column.type} AS ${column.name}`
      return column.type === 'DATE' ? `CAST(${column.name} AS DATE) AS ${column.name}` : column.name
    })
    const whereClause = dateBounds && present.has('date')
      ? ` WHERE CAST(date AS DATE) >= DATE '${dateBounds.startDate}' AND CAST(date AS DATE) <= DATE '${dateBounds.endDate}'`
      : ''
    await connection.run(`CREATE OR REPLACE VIEW main.${table} AS SELECT ${withPageAlias(table, columns).join(', ')} FROM ${RAW_SCHEMA}.${table}${whereClause}`)
  }
}

/** Open an in-memory DuckDB session with one view per Store table and the `gsc_position` macro. */
export async function openSqlViews(store: LocalStore, scope: SqlViewScope = {}): Promise<SqlViews> {
  const dateBounds = resolveDateBounds(scope)
  const entries = await store.engine.listLive({
    userId: store.userId,
    ...(scope.searchType !== undefined ? { searchType: scope.searchType } : {}),
  })
  const siteIds = scope.siteIds ? new Set(scope.siteIds) : undefined
  const siteMap = await readSiteMap(store.dataDir, store.userId)
  const sources = groupTableSources(entries.filter(entry => !siteIds || (entry.siteId !== undefined && siteIds.has(entry.siteId))), store.dataDir, siteMap)

  const instance = await DuckDBInstance.create(':memory:')
  const connection = await instance.connect()
  const close = (): void => {
    connection.closeSync()
    instance.closeSync()
  }
  try {
    if (scope.isolated ?? true)
      await isolateConnection(connection, sources.flatMap(source => source.files))
    await createViews(connection, sources, dateBounds)
    await connection.run(GSC_POSITION_MACRO)
    const views: SqlView[] = []
    for (const table of allTables()) {
      views.push({
        table,
        columns: await viewColumns(connection, table),
        sources: sources.filter(source => source.table === table).map(source => ({
          site: source.site,
          searchType: source.searchType,
          files: source.files.length,
          rows: source.rows,
        })),
      })
    }
    return {
      views,
      emptyTables: views.filter(view => view.sources.length === 0).map(view => view.table),
      async run(sql) {
        const reader = await connection.runAndReadAll(sql)
        const columns = reader.columnNames()
        const types = reader.columnTypes()
        const rows = reader.getRowsJS().map(values => Object.fromEntries(columns.map((name, index) => [name, toJsonValue(values[index], types[index])])))
        return { columns, rows }
      },
      close,
    }
  }
  catch (error) {
    close()
    throw error
  }
}
