import { Buffer } from 'node:buffer'
import fs from 'node:fs/promises'
import process from 'node:process'
import { defineCommand } from 'citty'
import { assertSafeSql, normalizeEngineDialect } from 'gscdump/sql'
import { resolveAuthentication } from '../auth-state'
import { sqlCommandMeta } from '../command-meta'
import { loadConfig } from '../config'
import { runHostedSql, runHostedSqlSchema } from '../hosted-sql'
import { runLocalSqlMode } from '../sql-runner'
import { commandLineError } from '../stop'
import { ALL_SEARCH_TYPES, parseSearchType, setJsonOutput } from '../utils'

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const POSITIVE_INTEGER_RE = /^\d+$/
const MAX_SQL_LIMIT = 10_000

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin)
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  return Buffer.concat(chunks).toString('utf8')
}

function parseOptionalLimit(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === '')
    return undefined
  const text = String(raw).trim()
  const value = Number(text)
  if (!POSITIVE_INTEGER_RE.test(text) || !Number.isSafeInteger(value) || value < 1 || value > MAX_SQL_LIMIT)
    throw commandLineError(`Invalid --limit. Use an integer from 1 to ${MAX_SQL_LIMIT}.`)
  return value
}

function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value))
    return false
  const [year, month, day] = value.split('-').map(Number)
  const utc = new Date(Date.UTC(year!, month! - 1, day!))
  return utc.getUTCFullYear() === year
    && utc.getUTCMonth() === month! - 1
    && utc.getUTCDate() === day
}

function parseOptionalRange(startRaw: unknown, endRaw: unknown): { startDate?: string, endDate?: string } {
  const startDate = startRaw != null && String(startRaw).trim() !== '' ? String(startRaw).trim() : undefined
  const endDate = endRaw != null && String(endRaw).trim() !== '' ? String(endRaw).trim() : undefined
  if (Boolean(startDate) !== Boolean(endDate))
    throw commandLineError('Provide both --start and --end together.')
  if (startDate && !isValidIsoDate(startDate))
    throw commandLineError('Invalid --start date. Use a valid YYYY-MM-DD calendar date.')
  if (endDate && !isValidIsoDate(endDate))
    throw commandLineError('Invalid --end date. Use a valid YYYY-MM-DD calendar date.')
  if (startDate && endDate && startDate > endDate)
    throw commandLineError('--end must be on or after --start.')
  return { startDate, endDate }
}

export const sqlCommand = defineCommand({
  meta: sqlCommandMeta,
  args: {
    'statement': {
      type: 'positional',
      required: false,
      description: 'Read-only DuckDB SQL query (SELECT or WITH)',
    },
    'sql': {
      type: 'string',
      description: 'Read-only DuckDB SQL query (alternative to positional statement)',
    },
    'file': {
      type: 'string',
      description: 'Read SQL query from a file path',
    },
    'stdin': {
      type: 'boolean',
      default: false,
      description: 'Read SQL query from stdin',
    },
    'schema': {
      type: 'boolean',
      default: false,
      description: 'List available SQL tables, columns, date ranges, and macros',
    },
    'site': {
      type: 'string',
      alias: 's',
      description: 'Site URL or Site ID (for example example.com or s_...)',
    },
    'type': {
      type: 'string',
      description: `Search type. One of: ${ALL_SEARCH_TYPES.join(',')}`,
    },
    'start': {
      type: 'string',
      description: 'Start date (YYYY-MM-DD, paired with --end)',
    },
    'end': {
      type: 'string',
      description: 'End date (YYYY-MM-DD, paired with --start)',
    },
    'limit': {
      type: 'string',
      alias: 'l',
      description: `Maximum rows to return (1 to ${MAX_SQL_LIMIT})`,
    },
    'format': {
      type: 'string',
      alias: 'f',
      description: 'Output format: table, json, or csv (default: saved defaultFormat or json)',
    },
    'json': {
      type: 'boolean',
      default: false,
      description: 'Output as JSON (shorthand for --format json)',
    },
    'output': {
      type: 'string',
      alias: 'o',
      description: 'Output file path (default: stdout)',
    },
    'quiet': {
      type: 'boolean',
      alias: 'q',
      default: false,
      description: 'Suppress progress output',
    },
    'local': {
      type: 'boolean',
      default: false,
      description: 'Run against the local Store even when Hosted mode is active',
    },
    'api-key': {
      type: 'string',
      description: 'Hosted API key; defaults to GSCDUMP_API_KEY',
    },
    'api-root': {
      type: 'string',
      description: 'Hosted API root; defaults to the saved Hosted mode or https://gscdump.com/api',
    },
  },
  async run({ args }) {
    const ctxConfig = await loadConfig()
    if (args.json && args.format !== undefined && args.format !== 'json')
      throw commandLineError('Cannot combine --json with --format. Use --json or --format alone.')
    const format = args.json ? 'json' : (args.format ?? ctxConfig.defaultFormat ?? 'json')
    if (format !== 'json' && format !== 'csv' && format !== 'table')
      throw commandLineError('Invalid --format. Use table, json, or csv.')
    setJsonOutput(format === 'json')

    const extraPositionals = ((args._ as string[] | undefined) ?? []).slice(args.statement ? 1 : 0)
    if (extraPositionals.length > 0)
      throw commandLineError(`Unexpected positional argument: ${extraPositionals[0]}.`)

    const searchType = parseSearchType(args.type, '--type')
    const limit = parseOptionalLimit(args.limit)
    const { startDate, endDate } = parseOptionalRange(args.start, args.end)
    const output = args.output ? String(args.output) : undefined
    const quiet = Boolean(args.quiet)
    const forceLocal = Boolean(args.local)

    const hasPositional = typeof args.statement === 'string' && args.statement.length > 0
    const hasSqlFlag = typeof args.sql === 'string' && args.sql.length > 0
    const hasFile = typeof args.file === 'string' && args.file.length > 0
    const hasStdin = Boolean(args.stdin)
    const sourceCount = Number(hasPositional) + Number(hasSqlFlag) + Number(hasFile) + Number(hasStdin)

    if (args.schema && sourceCount > 0)
      throw commandLineError('Cannot combine --schema with a SQL statement, --sql, --file, or --stdin.')
    if (!args.schema && sourceCount === 0)
      throw commandLineError('Provide a SQL statement, --sql, --file, --stdin, or --schema.')
    if (sourceCount > 1)
      throw commandLineError('Provide SQL from one source: positional statement, --sql, --file, or --stdin.')

    const useHosted = !forceLocal && (Boolean(args['api-key']) || (await resolveAuthentication())._tag === 'Hosted')

    if (args.schema) {
      if (useHosted) {
        await runHostedSqlSchema({
          args: args as Record<string, unknown>,
          searchType,
          format,
          output,
          quiet,
        })
        return
      }
      await runLocalSqlMode({
        mode: { kind: 'schema' },
        site: args.site ? String(args.site) : undefined,
        output,
        format,
        quiet,
        forceLive: false,
        searchType,
        label: 'sql',
      })
      return
    }

    const rawSql = hasFile
      ? await fs.readFile(String(args.file), 'utf8')
      : hasStdin
        ? await readStdin()
        : hasSqlFlag
          ? String(args.sql)
          : String(args.statement)

    const normalized = normalizeEngineDialect(rawSql)
    const guard = assertSafeSql(normalized)
    if (!guard.ok)
      throw commandLineError(`Unsafe SQL: ${guard.reason}`)

    if (useHosted) {
      await runHostedSql({
        args: args as Record<string, unknown>,
        sql: normalized,
        searchType,
        startDate,
        endDate,
        limit,
        format,
        output,
        quiet,
      })
      return
    }

    await runLocalSqlMode({
      mode: { kind: 'sql', sql: normalized },
      site: args.site ? String(args.site) : undefined,
      output,
      format,
      quiet,
      forceLive: false,
      searchType,
      label: 'sql',
      startDate,
      endDate,
      limit,
    })
  },
})
