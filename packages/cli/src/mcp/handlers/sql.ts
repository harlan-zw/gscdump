import type { LocalStore } from '../../local-store'
import type { RunSqlInput } from '../types'
import { resolveSiteInput } from 'gscdump'
import { isGenerativeAiTable } from 'gscdump/contracts'
import {
  assertSafeSql,
  capSql,
  GSC_SQL_MACROS,
  normalizeEngineDialect,
  sanitizeEngineErrorMessage,
} from 'gscdump/sql'
import { formatSiteResolution } from '../../context'
import { allTables } from '../../local-store'
import { describeSqlViews } from '../../sql-runner'
import { openSqlViews, referencedTables } from '../../sql-views'
import { listStoreSites } from '../../store-sites'

const DEFAULT_MCP_SQL_LIMIT = 100
const MAX_MCP_SQL_LIMIT = 1000

export interface McpRunSqlSchemaResult {
  views: Array<Record<string, unknown>>
  macros: Array<{ name: string, signature: string, description: string }>
}

export interface McpRunSqlQueryResult {
  columns: string[]
  rows: Array<Record<string, unknown>>
  rowCount: number
  truncated: boolean
  warnings: string[]
}

export type McpRunSqlResult = McpRunSqlSchemaResult | McpRunSqlQueryResult

export async function runSqlHandler(
  input: RunSqlInput,
  getStore: () => Promise<LocalStore> | LocalStore,
): Promise<McpRunSqlResult> {
  const store = await getStore()

  let siteIds: string[] | undefined
  if (input.siteUrl) {
    const candidates = (await listStoreSites(store.dataDir)).map(site => ({ siteUrl: site.siteUrl, inStore: true }))
    const resolution = resolveSiteInput(input.siteUrl, candidates)
    if (resolution.kind !== 'resolved')
      throw new Error(formatSiteResolution(resolution, 'store'))
    siteIds = [store.siteIdFor(resolution.siteUrl)]
  }

  const views = await openSqlViews(store, {
    ...(siteIds ? { siteIds } : {}),
    ...(input.searchType ? { searchType: input.searchType } : {}),
    isolated: true,
  })
  try {
    if (input.schemaOnly) {
      const schema = await describeSqlViews(views)
      return {
        views: schema.rows,
        macros: GSC_SQL_MACROS.map(({ name, signature, description }) => ({ name, signature, description })),
      }
    }

    const rawSql = input.sql?.trim()
    if (!rawSql)
      throw new Error('Provide a read-only SQL query in `sql`, or set `schemaOnly: true` to inspect Store views.')

    const normalized = normalizeEngineDialect(rawSql)
    const tables = allTables()
    const guard = assertSafeSql(normalized, { factTables: tables, boundTables: tables })
    if (!guard.ok)
      throw new Error(`Unsafe SQL: ${guard.reason}`)

    const limit = Math.min(MAX_MCP_SQL_LIMIT, Math.max(1, input.limit ?? DEFAULT_MCP_SQL_LIMIT))
    const warnings = referencedTables(normalized, views.emptyTables)
      .map(table => `No synced data for table ${table}. Run gscdump sync${isGenerativeAiTable(table) ? ' --scope generativeAi' : ''} --tables ${table} to fill it.`)

    const capped = capSql(normalized, limit + 1)
    const result = await views.run(capped).catch((error: unknown) => {
      throw new Error(`SQL failed: ${sanitizeEngineErrorMessage(error)}`, { cause: error })
    })

    const truncated = result.rows.length > limit
    const rows = truncated ? result.rows.slice(0, limit) : result.rows
    return {
      columns: result.columns,
      rows,
      rowCount: rows.length,
      truncated,
      warnings,
    }
  }
  finally {
    views.close()
  }
}
