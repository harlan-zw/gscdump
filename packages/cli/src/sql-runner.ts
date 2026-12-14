import type { SearchType } from 'gscdump/query'
import type { RouteRequest } from './route'
import type { SqlResult, SqlViews } from './sql-views'
import fs from 'node:fs/promises'
import { isGenerativeAiTable } from 'gscdump/contracts'
import {
  buildTableRe,
  capSql,
  normalizeEngineDialect,
  rewriteTableRefs,
  sanitizeEngineErrorMessage,
} from 'gscdump/sql'
import { createCommandContext, formatSiteResolution } from './context'
import { allTables } from './local-store'
import { columnsFor } from './render/analysis'
import { renderTable } from './render/layout'
import { terminalOutputOptions } from './render/terminal'
import { decideRoute, readRouteState, stopAtRoute } from './route'
import { openSqlViews, referencedTables } from './sql-views'
import { logger, toCSV } from './utils'

export type SqlMode
  = | { kind: 'sql', sql: string }
    | { kind: 'schema' }

export interface LocalSqlModeOptions {
  mode: SqlMode
  site: string | undefined
  output: string | undefined
  format: 'json' | 'csv' | 'table'
  quiet: boolean
  forceLive: boolean
  searchType?: SearchType
  label?: string
  startDate?: string
  endDate?: string
  limit?: number
}

export interface LocalSqlExecutionResult extends SqlResult {
  warnings: string[]
  truncated?: boolean
}

/** Human `--schema` output: one line per view, then its columns. A table would cut the column list. */
export function renderSqlSchema(rows: ReadonlyArray<Record<string, unknown>>): string {
  return rows.map((row) => {
    const summary = row.rows === 0
      ? 'no synced data'
      : `${Number(row.rows).toLocaleString()} rows, ${row.start} to ${row.end}, ${row.search_types}, ${row.sites}`
    return `${row.view}  ${summary}\n  ${row.columns}`
  }).join('\n')
}

/** One row per view: its columns, the Sites and search types it holds, and its date range. */
export async function describeSqlViews(views: SqlViews): Promise<LocalSqlExecutionResult> {
  const rows: Array<Record<string, unknown>> = []
  for (const view of views.views) {
    const range = view.sources.length === 0
      ? { start: null, end: null }
      : (await views.run(`SELECT min(date) AS start, max(date) AS end FROM ${view.table}`)).rows[0]!
    rows.push({
      view: view.table,
      columns: view.columns.map(column => `${column.name} ${column.type}`).join(', '),
      sites: [...new Set(view.sources.map(source => source.site))].join(', '),
      search_types: [...new Set(view.sources.map(source => source.searchType))].join(', '),
      rows: view.sources.reduce((sum, source) => sum + source.rows, 0),
      start: range.start ?? null,
      end: range.end ?? null,
    })
  }
  return { columns: ['view', 'columns', 'sites', 'search_types', 'rows', 'start', 'end'], rows, warnings: [] }
}

export async function executeLocalSql(
  views: SqlViews,
  sql: string,
  options: { startDate?: string, endDate?: string, limit?: number } = {},
): Promise<LocalSqlExecutionResult> {
  const warnings = referencedTables(sql, views.emptyTables)
    .map(table => `No synced data for table ${table}. Run gscdump sync${isGenerativeAiTable(table) ? ' --scope generativeAi' : ''} --tables ${table} to fill it.`)
  for (const warning of warnings)
    logger.warn(warning)

  let statement = normalizeEngineDialect(sql)
  if (options.startDate && options.endDate) {
    const tableRe = buildTableRe(allTables())
    const period = { start: options.startDate, end: options.endDate }
    statement = rewriteTableRefs(statement, tableRe, table => table, () => period).sql
  }
  if (options.limit !== undefined)
    statement = capSql(statement, options.limit + 1)

  const result = await views.run(statement).catch((e: Error) => {
    throw new Error(`SQL failed: ${sanitizeEngineErrorMessage(e)}`, { cause: e })
  })

  if (options.limit !== undefined) {
    const truncated = result.rows.length > options.limit
    const rows = truncated ? result.rows.slice(0, options.limit) : result.rows
    return { columns: result.columns, rows, warnings, truncated }
  }

  return { ...result, warnings }
}

export async function writeSqlOutput(payload: string, output: string | undefined, quiet: boolean): Promise<void> {
  if (output && output !== '-') {
    await fs.writeFile(output, payload)
    if (!quiet)
      logger.info(`Written to ${output}`)
  }
  else {
    console.log(payload)
  }
}

export function serializeCsvRows(rows: ReadonlyArray<Record<string, unknown>>): Record<string, unknown>[] {
  return rows.map(row =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => [key, value !== null && typeof value === 'object' ? JSON.stringify(value) : value]),
    ),
  )
}

export async function runLocalSqlMode(opts: LocalSqlModeOptions): Promise<void> {
  // The views cover every Site in the Store. --site resolves against Store Sites only.
  const ctx = await createCommandContext({ needsStore: true })
  const store = ctx.store!
  const found = opts.site ? await ctx.matchSite(opts.site, { scope: 'store' }) : undefined
  if (found && found.kind !== 'resolved')
    throw new Error(formatSiteResolution(found, 'store'))
  const site = found?.kind === 'resolved' ? found.siteUrl : undefined
  const siteIds = site ? [store.siteIdFor(site)] : undefined
  const views = await openSqlViews(store, {
    ...(siteIds ? { siteIds } : {}),
    ...(opts.searchType !== undefined ? { searchType: opts.searchType } : {}),
  })
  try {
    if (opts.mode.kind === 'sql') {
      const tables = referencedTables(opts.mode.sql, allTables())
      if (tables.length > 0) {
        const emptyAiTables = tables.filter(table => isGenerativeAiTable(table) && views.emptyTables.includes(table))
        const completed = await Promise.all(emptyAiTables.map(async (table) => {
          const states = await store.engine.getSyncStates({
            userId: store.userId,
            siteId: siteIds?.[0],
            searchType: opts.searchType,
            table,
          })
          return states.some(state => state.state === 'done') ? table : undefined
        }))
        views.emptyTables = views.emptyTables.filter(table => !completed.includes(table))
        const req: RouteRequest = {
          site,
          siteHint: opts.site,
          label: opts.label ?? 'query --sql',
          localCapable: true,
          liveCapable: false,
          forceLive: opts.forceLive,
        }
        const routeState = await readRouteState({ store, site, needs: [], states: [] })
        const stored = tables.some(table => !views.emptyTables.includes(table))
        const route = decideRoute(req, { ...routeState, coverage: [{ kind: 'any', tables, stored }] })
        if (route.kind === 'syncing' || route.kind === 'prompt')
          stopAtRoute(route, req, routeState.auth)
      }
    }
    const result = opts.mode.kind === 'schema'
      ? await describeSqlViews(views)
      : await executeLocalSql(views, opts.mode.sql, {
          startDate: opts.startDate,
          endDate: opts.endDate,
          limit: opts.limit,
        })
    const rows = result.rows
    const payload = opts.format === 'table' && opts.mode.kind === 'schema'
      ? renderSqlSchema(rows)
      : opts.format === 'table'
        ? renderTable(rows, columnsFor(rows), terminalOutputOptions(Boolean(opts.output && opts.output !== '-'))).join('\n')
        : opts.format === 'csv'
          ? toCSV(serializeCsvRows(rows), result.columns)
          : JSON.stringify({
              total: rows.length,
              data: rows,
              ...(result.truncated !== undefined ? { truncated: result.truncated } : {}),
              ...(result.warnings.length > 0 ? { warnings: result.warnings } : {}),
            }, null, 2)
    await writeSqlOutput(payload, opts.output, opts.quiet)
  }
  finally {
    views.close()
  }
}
