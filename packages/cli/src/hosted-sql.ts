import type { AnalyticsSqlSchemaDataV1 } from '@gscdump/contracts/v1/http'
import type { SearchType } from 'gscdump/query'
import { withDataState } from './hosted-inspections'
import { resolveHostedSite } from './hosted-site'
import { columnsFor } from './render/analysis'
import { renderTable } from './render/layout'
import { terminalOutputOptions } from './render/terminal'
import { useCliRuntime } from './runtime'
import { explainsItself, recordLine, sqlStateWarning } from './site-state'
import { serializeCsvRows, writeSqlOutput } from './sql-runner'
import { logger, toCSV } from './utils'

export interface HostedSqlOptions {
  args: Record<string, unknown>
  sql: string
  searchType?: SearchType
  startDate?: string
  endDate?: string
  limit?: number
  format: 'json' | 'csv' | 'table'
  output: string | undefined
  quiet: boolean
}

export interface HostedSqlSchemaOptions {
  args: Record<string, unknown>
  searchType?: SearchType
  format: 'json' | 'csv' | 'table'
  output: string | undefined
  quiet: boolean
}

function renderHostedSchema(data: AnalyticsSqlSchemaDataV1): string {
  const lines: string[] = []
  for (const table of data.tables) {
    const status = !table.available
      ? 'unavailable'
      : table.dateRange
        ? `${table.source}, ${table.dateRange.start} to ${table.dateRange.end}${table.rowCount !== null ? `, ${table.rowCount.toLocaleString()} rows` : ''}`
        : `${table.source}, available`
    const cols = table.columns.map(column => `${column.name} ${column.type}`).join(', ')
    lines.push(`${table.name}  ${status}`)
    lines.push(`  grain: ${table.grain}`)
    lines.push(`  ${cols}`)
  }
  if (data.macros.length > 0) {
    lines.push('')
    lines.push('Macros:')
    for (const macro of data.macros)
      lines.push(`  ${macro.signature}  ${macro.description}`)
  }
  if (data.notes.length > 0) {
    lines.push('')
    lines.push('Notes:')
    for (const note of data.notes)
      lines.push(`  - ${note}`)
  }
  return lines.join('\n')
}

export async function runHostedSql(opts: HostedSqlOptions): Promise<void> {
  const { client, site, siteManager, searchConsole, note } = await resolveHostedSite({ ...opts.args, _: [] }, {
    name: 'sql',
    localAlternative: 'pass --local to query the local Store',
  })
  // The synced days count Search Console rows. A refusal about generative AI days must not offer them.
  if (/\bgenerative_ai_/i.test(opts.sql))
    useCliRuntime().hostedSite = { note, synced: null }
  if (!opts.quiet)
    logger.debug(`Running SQL on ${site.siteUrl} through gscdump...`)

  const response = await client.queryAnalyticsSql({
    params: { siteId: site.siteId },
    body: {
      sql: opts.sql,
      ...(opts.searchType !== undefined ? { searchType: opts.searchType } : {}),
      ...(opts.startDate !== undefined ? { startDate: opts.startDate } : {}),
      ...(opts.endDate !== undefined ? { endDate: opts.endDate } : {}),
      ...(opts.limit !== undefined ? { limit: opts.limit } : {}),
    },
  })

  const { columns, rows, meta } = response.data
  const stateWarning = searchConsole && sqlStateWarning(searchConsole, siteManager, { rows, tables: meta.tables, period: meta.requestedRange, warnings: meta.warnings })
  const warnings = stateWarning ? [...meta.warnings, stateWarning] : meta.warnings
  for (const warning of warnings)
    logger.warn(warning)

  const columnNames = columns.map(column => column.name)
  const payload = opts.format === 'table'
    ? renderTable(rows, columnsFor(rows), terminalOutputOptions(Boolean(opts.output && opts.output !== '-'))).join('\n')
    : opts.format === 'csv'
      ? toCSV(serializeCsvRows(rows), columnNames)
      : JSON.stringify(withDataState({
          siteUrl: site.siteUrl,
          siteId: site.siteId,
          columns,
          total: rows.length,
          data: rows,
          meta: { source: 'hosted', ...meta, warnings },
        }, response.meta), null, 2)

  await writeSqlOutput(payload, opts.output, opts.quiet)
}

export async function runHostedSqlSchema(opts: HostedSqlSchemaOptions): Promise<void> {
  const { client, site, siteManager, searchConsole } = await resolveHostedSite({ ...opts.args, _: [] }, {
    name: 'sql',
    localAlternative: 'pass --local to inspect local Store views',
  })
  if (!opts.quiet)
    logger.debug(`Reading SQL schema for ${site.siteUrl} through gscdump...`)

  const response = await client.getAnalyticsSqlSchema({
    params: { siteId: site.siteId },
    query: {
      ...(opts.searchType !== undefined ? { searchType: opts.searchType } : {}),
    },
  })

  // An unavailable table says nothing about its cause. An older gscdump.com leaves it out of the notes, so the state of the Site gives it.
  const stateNote = searchConsole && recordLine(searchConsole, siteManager)
  const data = stateNote && !explainsItself(response.data.notes, stateNote) ? { ...response.data, notes: [...response.data.notes, stateNote] } : response.data
  const csvRows = data.tables.map(table => ({
    table: table.name,
    source: table.source,
    available: table.available,
    grain: table.grain,
    start: table.dateRange?.start ?? null,
    end: table.dateRange?.end ?? null,
    rows: table.rowCount,
    columns: table.columns.map(column => `${column.name} ${column.type}`).join(', '),
  }))

  const payload = opts.format === 'table'
    ? renderHostedSchema(data)
    : opts.format === 'csv'
      ? toCSV(csvRows, ['table', 'source', 'available', 'grain', 'start', 'end', 'rows', 'columns'])
      : JSON.stringify({
          siteUrl: site.siteUrl,
          siteId: site.siteId,
          ...data,
          meta: { source: 'hosted' },
        }, null, 2)

  await writeSqlOutput(payload, opts.output, opts.quiet)
}
