// Pure, edge-safe SQL safety guard, dialect normalizer, table-ref rewriter,
// engine-error sanitizer, and canonical GSC/Bing SQL catalog metadata.
// Zero runtime dependencies and zero import-time side effects.

export type SqlGuardResult = { ok: true } | { ok: false, reason: string }

export interface AssertSafeSqlOptions {
  /**
   * Fact tables bound directly in the target DuckDB session.
   * When omitted, every table in `factTables` is allowed bare.
   * When provided (including `[]`), any bare fact table outside `boundTables`
   * and outside caller-defined CTEs is rejected with a `{{TABLE_<name>}}` hint.
   */
  boundTables?: readonly string[]
  /**
   * Allowed fact table names for `{{TABLE_<name>}}` placeholder validation
   * and bare-table checks. Defaults to {@link ALL_SQL_TABLE_NAMES}.
   */
  factTables?: readonly string[]
  /**
   * Allow DuckDB `icu`-extension date/time functions such as `CURRENT_DATE`,
   * `today()`, and `now() - INTERVAL ...`. Defaults to `false` so SQL stays
   * portable across icu-less WASM and hosted DuckDB workers.
   */
  allowIcuFunctions?: boolean
}

export interface SqlDatePeriod {
  start: string
  end: string
}

export interface TableRefRewrite {
  sql: string
  /** Lowercased table names the rewrite touched. */
  referenced: Set<string>
}

export type SqlTableSource = 'gsc' | 'bing' | 'generative-ai'

export interface SqlColumnSpec {
  name: string
  type: string
  nullable?: boolean
  description?: string
}

export interface SqlTableSpec {
  name: string
  source: SqlTableSource
  grain: string
  notes?: readonly string[]
  columns: readonly SqlColumnSpec[]
}

export interface SqlMacroSpec {
  name: string
  signature: string
  description: string
  sql: string
}

/**
 * Impression-weighted average position macro for GSC tables.
 * Stored `sum_position` is zero-based (`(position - 1) * impressions`), so the
 * macro adds 1 back after dividing by total impressions.
 */
export const GSC_POSITION_MACRO_SQL = 'CREATE OR REPLACE MACRO gsc_position(sum_position, impressions) AS SUM(sum_position) / NULLIF(SUM(impressions), 0) + 1'

export const GSC_SQL_MACROS: readonly SqlMacroSpec[] = [
  {
    name: 'gsc_position',
    signature: 'gsc_position(sum_position, impressions)',
    description: 'Impression-weighted average Google Search position (adds 1 to zero-based sum_position / impressions). Use with GROUP BY.',
    sql: GSC_POSITION_MACRO_SQL,
  },
] as const

const GSC_METRIC_COLUMNS: readonly SqlColumnSpec[] = [
  { name: 'clicks', type: 'INTEGER', description: 'Total search clicks.' },
  { name: 'impressions', type: 'INTEGER', description: 'Total search impressions.' },
  { name: 'sum_position', type: 'DOUBLE', description: 'Zero-based position multiplied by impressions; use gsc_position(sum_position, impressions).' },
] as const

const GENERATIVE_AI_METRIC_COLUMNS: readonly SqlColumnSpec[] = [
  { name: 'clicks', type: 'INTEGER', description: 'Total clicks in generative AI search results.' },
  { name: 'impressions', type: 'INTEGER', description: 'Total impressions in generative AI search results.' },
] as const

export const GSC_SQL_TABLES: readonly SqlTableSpec[] = /* @__PURE__ */ (() => [
  {
    name: 'dates',
    source: 'gsc',
    grain: 'One row per day with authoritative Site totals and desktop/mobile/tablet pivot columns.',
    notes: [
      'Use dates for authoritative daily Site totals; pages and queries omit anonymized long-tail rows.',
    ],
    columns: [
      { name: 'date', type: 'DATE', description: 'Reporting date (YYYY-MM-DD).' },
      { name: 'clicks', type: 'INTEGER', description: 'Authoritative daily Site clicks.' },
      { name: 'impressions', type: 'INTEGER', description: 'Authoritative daily Site impressions.' },
      { name: 'sum_position', type: 'DOUBLE', description: 'Zero-based position multiplied by impressions.' },
      { name: 'anonymized_impressions_pct', type: 'DOUBLE', description: 'Share of impressions withheld by Google at query grain.' },
      { name: 'clicks_desktop', type: 'INTEGER', description: 'Desktop clicks.' },
      { name: 'clicks_mobile', type: 'INTEGER', description: 'Mobile clicks.' },
      { name: 'clicks_tablet', type: 'INTEGER', description: 'Tablet clicks.' },
      { name: 'impressions_desktop', type: 'INTEGER', description: 'Desktop impressions.' },
      { name: 'impressions_mobile', type: 'INTEGER', description: 'Mobile impressions.' },
      { name: 'impressions_tablet', type: 'INTEGER', description: 'Tablet impressions.' },
      { name: 'sum_position_desktop', type: 'DOUBLE', description: 'Zero-based desktop position multiplied by impressions.' },
      { name: 'sum_position_mobile', type: 'DOUBLE', description: 'Zero-based mobile position multiplied by impressions.' },
      { name: 'sum_position_tablet', type: 'DOUBLE', description: 'Zero-based tablet position multiplied by impressions.' },
    ],
  },
  {
    name: 'pages',
    source: 'gsc',
    grain: 'One row per (url, date).',
    columns: [
      { name: 'url', type: 'VARCHAR', description: 'Normalized page path (or URL in hosted views).' },
      { name: 'date', type: 'DATE', description: 'Reporting date (YYYY-MM-DD).' },
      ...GSC_METRIC_COLUMNS,
    ],
  },
  {
    name: 'queries',
    source: 'gsc',
    grain: 'One row per (query, date).',
    columns: [
      { name: 'query', type: 'VARCHAR', description: 'Search query string.' },
      { name: 'date', type: 'DATE', description: 'Reporting date (YYYY-MM-DD).' },
      ...GSC_METRIC_COLUMNS,
    ],
  },
  {
    name: 'countries',
    source: 'gsc',
    grain: 'One row per (country, date).',
    columns: [
      { name: 'country', type: 'VARCHAR', description: 'ISO 3166-1 alpha-3 country code (lowercase).' },
      { name: 'date', type: 'DATE', description: 'Reporting date (YYYY-MM-DD).' },
      ...GSC_METRIC_COLUMNS,
    ],
  },
  {
    name: 'page_queries',
    source: 'gsc',
    grain: 'One row per (url, query, date).',
    columns: [
      { name: 'url', type: 'VARCHAR', description: 'Normalized page path.' },
      { name: 'query', type: 'VARCHAR', description: 'Search query string.' },
      { name: 'date', type: 'DATE', description: 'Reporting date (YYYY-MM-DD).' },
      ...GSC_METRIC_COLUMNS,
    ],
  },
  {
    name: 'search_appearance',
    source: 'gsc',
    grain: 'One row per (searchAppearance, date).',
    columns: [
      { name: 'searchAppearance', type: 'VARCHAR', description: 'Google Search appearance feature name.' },
      { name: 'date', type: 'DATE', description: 'Reporting date (YYYY-MM-DD).' },
      ...GSC_METRIC_COLUMNS,
    ],
  },
  {
    name: 'search_appearance_dates',
    source: 'gsc',
    grain: 'One row per (searchAppearance, date).',
    columns: [
      { name: 'searchAppearance', type: 'VARCHAR', description: 'Google Search appearance feature name.' },
      { name: 'date', type: 'DATE', description: 'Reporting date (YYYY-MM-DD).' },
      ...GSC_METRIC_COLUMNS,
    ],
  },
  {
    name: 'search_appearance_pages',
    source: 'gsc',
    grain: 'One row per (searchAppearance, url, date).',
    columns: [
      { name: 'searchAppearance', type: 'VARCHAR', description: 'Google Search appearance feature name.' },
      { name: 'url', type: 'VARCHAR', description: 'Normalized page path.' },
      { name: 'date', type: 'DATE', description: 'Reporting date (YYYY-MM-DD).' },
      ...GSC_METRIC_COLUMNS,
    ],
  },
  {
    name: 'search_appearance_queries',
    source: 'gsc',
    grain: 'One row per (searchAppearance, query, date).',
    columns: [
      { name: 'searchAppearance', type: 'VARCHAR', description: 'Google Search appearance feature name.' },
      { name: 'query', type: 'VARCHAR', description: 'Search query string.' },
      { name: 'date', type: 'DATE', description: 'Reporting date (YYYY-MM-DD).' },
      ...GSC_METRIC_COLUMNS,
    ],
  },
  {
    name: 'search_appearance_page_queries',
    source: 'gsc',
    grain: 'One row per (searchAppearance, url, query, date).',
    columns: [
      { name: 'searchAppearance', type: 'VARCHAR', description: 'Google Search appearance feature name.' },
      { name: 'url', type: 'VARCHAR', description: 'Normalized page path.' },
      { name: 'query', type: 'VARCHAR', description: 'Search query string.' },
      { name: 'date', type: 'DATE', description: 'Reporting date (YYYY-MM-DD).' },
      ...GSC_METRIC_COLUMNS,
    ],
  },
  {
    name: 'hourly_pages',
    source: 'gsc',
    grain: 'One row per (url, hour, date) for Discover hourly slices.',
    columns: [
      { name: 'url', type: 'VARCHAR', description: 'Normalized page path.' },
      { name: 'hour', type: 'INTEGER', description: 'Pacific time hour of day (0-23).' },
      { name: 'date', type: 'DATE', description: 'Pacific reporting date (YYYY-MM-DD).' },
      ...GSC_METRIC_COLUMNS,
    ],
  },
  {
    name: 'generative_ai_dates',
    source: 'generative-ai',
    grain: 'One row per day for Google generative AI search performance (clicks and impressions only).',
    notes: [
      'Overall GSC traffic already includes generative AI results; do not add generative_ai_* totals onto dates.',
    ],
    columns: [
      { name: 'date', type: 'DATE', description: 'Reporting date (YYYY-MM-DD).' },
      ...GENERATIVE_AI_METRIC_COLUMNS,
    ],
  },
  {
    name: 'generative_ai_pages',
    source: 'generative-ai',
    grain: 'One row per (url, date) for Google generative AI search performance.',
    columns: [
      { name: 'url', type: 'VARCHAR', description: 'Full page URL including query string.' },
      { name: 'date', type: 'DATE', description: 'Reporting date (YYYY-MM-DD).' },
      ...GENERATIVE_AI_METRIC_COLUMNS,
    ],
  },
  {
    name: 'generative_ai_queries',
    source: 'generative-ai',
    grain: 'One row per (query, date) for Google generative AI search performance when available.',
    columns: [
      { name: 'query', type: 'VARCHAR', description: 'Search query string.' },
      { name: 'date', type: 'DATE', description: 'Reporting date (YYYY-MM-DD).' },
      ...GENERATIVE_AI_METRIC_COLUMNS,
    ],
  },
  {
    name: 'generative_ai_countries',
    source: 'generative-ai',
    grain: 'One row per (country, date) for Google generative AI search performance.',
    columns: [
      { name: 'country', type: 'VARCHAR', description: 'ISO 3166-1 alpha-3 country code.' },
      { name: 'date', type: 'DATE', description: 'Reporting date (YYYY-MM-DD).' },
      ...GENERATIVE_AI_METRIC_COLUMNS,
    ],
  },
  {
    name: 'generative_ai_devices',
    source: 'generative-ai',
    grain: 'One row per (device, date) for Google generative AI search performance (not available for Discover).',
    columns: [
      { name: 'device', type: 'VARCHAR', description: 'Device type (DESKTOP, MOBILE, TABLET).' },
      { name: 'date', type: 'DATE', description: 'Reporting date (YYYY-MM-DD).' },
      ...GENERATIVE_AI_METRIC_COLUMNS,
    ],
  },
])()

export const BING_SQL_TABLES: readonly SqlTableSpec[] = [
  {
    name: 'bing_traffic',
    source: 'bing',
    grain: 'One row per day with authoritative Bing Webmaster Tools Site totals.',
    notes: [
      'Use bing_traffic for Bing Site totals; never sum bing_pages or bing_keywords into Site totals.',
    ],
    columns: [
      { name: 'date', type: 'DATE', description: 'Reporting date (YYYY-MM-DD).' },
      { name: 'clicks', type: 'BIGINT', description: 'Authoritative daily Bing clicks.' },
      { name: 'impressions', type: 'BIGINT', description: 'Authoritative daily Bing impressions.' },
      { name: 'observed_at', type: 'VARCHAR', description: 'ISO 8601 UTC timestamp when gscdump captured the row.' },
    ],
  },
  {
    name: 'bing_pages',
    source: 'bing',
    grain: 'Weekly ranked grain per (date, url) from Bing Webmaster Tools. Never sum into Site totals; use bing_traffic for Site totals.',
    notes: [
      'Weekly ranked grain: Bing reports top ranked pages per weekly bucket. Never sum bing_pages into Site totals; use bing_traffic instead.',
    ],
    columns: [
      { name: 'date', type: 'DATE', description: 'Weekly bucket date (YYYY-MM-DD).' },
      { name: 'url', type: 'VARCHAR', description: 'Page URL reported by Bing.' },
      { name: 'clicks', type: 'BIGINT', description: 'Clicks for the URL in this weekly bucket.' },
      { name: 'impressions', type: 'BIGINT', description: 'Impressions for the URL in this weekly bucket.' },
      { name: 'avg_click_position', type: 'DOUBLE', nullable: true, description: 'Average rank on clicked impressions.' },
      { name: 'avg_impression_position', type: 'DOUBLE', nullable: true, description: 'Average rank across all impressions.' },
      { name: 'observed_at', type: 'VARCHAR', description: 'ISO 8601 UTC timestamp when gscdump captured the row.' },
    ],
  },
  {
    name: 'bing_keywords',
    source: 'bing',
    grain: 'Weekly ranked grain per (date, query) from Bing Webmaster Tools. Never sum into Site totals; use bing_traffic for Site totals.',
    notes: [
      'Weekly ranked grain: Bing reports top ranked queries per weekly bucket. Never sum bing_keywords into Site totals; use bing_traffic instead.',
    ],
    columns: [
      { name: 'date', type: 'DATE', description: 'Weekly bucket date (YYYY-MM-DD).' },
      { name: 'query', type: 'VARCHAR', description: 'Raw Bing search query.' },
      { name: 'query_canonical', type: 'VARCHAR', description: 'Normalized canonical query key for cross-engine grouping.' },
      { name: 'clicks', type: 'BIGINT', description: 'Clicks for the query in this weekly bucket.' },
      { name: 'impressions', type: 'BIGINT', description: 'Impressions for the query in this weekly bucket.' },
      { name: 'avg_click_position', type: 'DOUBLE', nullable: true, description: 'Average rank on clicked impressions.' },
      { name: 'avg_impression_position', type: 'DOUBLE', nullable: true, description: 'Average rank across all impressions.' },
      { name: 'observed_at', type: 'VARCHAR', description: 'ISO 8601 UTC timestamp when gscdump captured the row.' },
    ],
  },
  {
    name: 'bing_crawl',
    source: 'bing',
    grain: 'One row per day with Bing Webmaster Tools crawl counts and HTTP status code breakdowns.',
    columns: [
      { name: 'date', type: 'DATE', description: 'Reporting date (YYYY-MM-DD).' },
      { name: 'crawled_pages', type: 'INTEGER', description: 'Pages crawled by Bingbot.' },
      { name: 'in_index', type: 'INTEGER', description: 'Pages reported in Bing index.' },
      { name: 'in_links', type: 'INTEGER', description: 'Inbound link count reported by Bing.' },
      { name: 'crawl_errors', type: 'INTEGER', description: 'Total crawl errors.' },
      { name: 'blocked_by_robots_txt', type: 'INTEGER', description: 'Pages blocked by robots.txt.' },
      { name: 'contains_malware', type: 'INTEGER', description: 'Pages flagged for malware.' },
      { name: 'code_2xx', type: 'INTEGER', description: 'HTTP 2xx responses.' },
      { name: 'code_301', type: 'INTEGER', description: 'HTTP 301 responses.' },
      { name: 'code_302', type: 'INTEGER', description: 'HTTP 302 responses.' },
      { name: 'code_4xx', type: 'INTEGER', description: 'HTTP 4xx responses.' },
      { name: 'code_5xx', type: 'INTEGER', description: 'HTTP 5xx responses.' },
      { name: 'all_other_codes', type: 'INTEGER', description: 'Other HTTP status responses.' },
      { name: 'connection_timeout', type: 'INTEGER', nullable: true, description: 'Connection timeout count.' },
      { name: 'dns_failures', type: 'INTEGER', nullable: true, description: 'DNS resolution failure count.' },
      { name: 'observed_at', type: 'VARCHAR', description: 'ISO 8601 UTC timestamp when gscdump captured the row.' },
    ],
  },
] as const

export const ALL_SQL_TABLES: readonly SqlTableSpec[] = /* @__PURE__ */ (() => [
  ...GSC_SQL_TABLES,
  ...BING_SQL_TABLES,
])()

export const ALL_SQL_TABLE_NAMES: readonly string[] = [
  'dates',
  'pages',
  'queries',
  'countries',
  'page_queries',
  'search_appearance',
  'search_appearance_dates',
  'search_appearance_pages',
  'search_appearance_queries',
  'search_appearance_page_queries',
  'hourly_pages',
  'generative_ai_dates',
  'generative_ai_pages',
  'generative_ai_queries',
  'generative_ai_countries',
  'generative_ai_devices',
  'bing_traffic',
  'bing_pages',
  'bing_keywords',
  'bing_crawl',
] as const

// ---------------------------------------------------------------------------
// Safety guard
// ---------------------------------------------------------------------------

// Table/file-reading, serialized-SQL execution, and metadata FUNCTION calls
// (matched as `name(`), so a column or CTE named `query` or `glob` stays allowed.
const BANNED_EXACT_FUNCTIONS: Readonly<Record<string, true>> = {
  current_setting: true,
  getenv: true,
  glob: true,
  http_get: true,
  http_post: true,
  json_deserialize_sql: true,
  json_execute_serialized_sql: true,
  load_aws_credentials: true,
  query: true,
  query_table: true,
  sniff_csv: true,
  temp_directory: true,
  which_secret: true,
}

const BANNED_FUNCTION_PATTERN = /^(?:read_|parquet_|duckdb_|pragma_)|_scan$/
const FUNCTION_CALL_RE = /\b([a-z_][\w$]*)\s*\(/g

function findDisallowedFunction(lower: string): string | null {
  for (const match of lower.matchAll(FUNCTION_CALL_RE)) {
    const fn = match[1]!
    if (Object.hasOwn(BANNED_EXACT_FUNCTIONS, fn) || BANNED_FUNCTION_PATTERN.test(fn))
      return fn
  }
  return null
}

// Statement-level DDL/DML/session keywords that must never appear.
const BANNED_KEYWORDS = [
  'attach',
  'detach',
  'copy',
  'create',
  'drop',
  'alter',
  'insert',
  'update',
  'delete',
  'set',
  'reset',
  'install',
  'load',
  'pragma',
  'call',
  'export',
  'import',
  'checkpoint',
  'vacuum',
  'analyze',
] as const

const PLACEHOLDER_OCCURRENCE = /\{\{([^{}]*)\}\}/g

const ICU_DATE_NOTE = 'note CAST(now() AS DATE) does NOT work either (TIMESTAMP WITH TIME ZONE -> DATE is unimplemented); the cast must go via ::TIMESTAMP'

const ICU_ONLY_FUNCTIONS: ReadonlyArray<readonly [name: string, hint: string]> = [
  ['today', `use now()::TIMESTAMP::DATE instead; ${ICU_DATE_NOTE}`],
  ['current_localtimestamp', 'use now()::TIMESTAMP instead (it is already UTC)'],
  ['current_localtime', 'use now()::TIMESTAMP instead (it is already UTC)'],
  ['make_timestamptz', 'there is no replacement; build a TIMESTAMP literal and keep it in UTC'],
  ['timezone', 'there is no replacement; now() is already UTC, so cast with ::TIMESTAMP instead of converting'],
]

const ICU_PREFIXED_FUNCTION = /\b(icu_\w+)\s*\(/

const ICU_TZ_OVERLOAD_FUNCTIONS = [
  'date_trunc',
  'datetrunc',
  'date_part',
  'datepart',
  'date_diff',
  'datediff',
  'date_sub',
  'datesub',
  'date_add',
  'dateadd',
  'extract',
  'age',
  'last_day',
  'monthname',
  'dayname',
  'time_bucket',
  'epoch',
  'year',
  'month',
  'day',
  'hour',
  'minute',
  'second',
  'quarter',
  'week',
  'dayofweek',
  'dayofyear',
  'weekofyear',
] as const

const TZ_SOURCE = /\b(?:now\s*\(\s*\)|get_current_timestamp\s*\(\s*\)|current_timestamp|to_timestamp\s*\([^()]*\))/
const TZ_SOURCE_CAST = /\b(?:now\s*\(\s*\)|get_current_timestamp\s*\(\s*\)|current_timestamp|to_timestamp\s*\([^()]*\))\s*::\s*timestamp\b/g
const TZ_SOURCE_CAST_FN = /\bcast\s*\(\s*(?:now\s*\(\s*\)|get_current_timestamp\s*\(\s*\)|current_timestamp|to_timestamp\s*\([^()]*\))\s+as\s+timestamp\s*\)/g
const TZ_INTERVAL_ARITHMETIC = /\b(?:now\s*\(\s*\)|get_current_timestamp\s*\(\s*\)|current_timestamp|to_timestamp\s*\([^()]*\))\s*[-+]\s*interval\b/
const AT_TIME_ZONE = /\bat\s+time\s+zone\b/

// PostgreSQL/DuckDB dollar-quote tag: empty `$$` or `$tag$` where tag starts
// with a letter, underscore, or non-ASCII character (never a digit like `$1$`).
const DOLLAR_TAG_RE = /^\$(?:[A-Z_\u0080-\uFFFF][\w\u0080-\uFFFF]*)?\$/i
const SQL_IDENT_CHAR_RE = /[\w$\u0080-\uFFFF]/

type SqlLexSpanKind = 'line-comment' | 'block-comment' | 'string' | 'identifier'

type SqlLexVisitor = (
  kind: SqlLexSpanKind,
  start: number,
  end: number,
  contentStart: number,
  contentEnd: number,
) => void

/**
 * Single DuckDB/PostgreSQL lexer core shared by `stripSql` and `maskSqlLiterals`:
 * handles `--` line comments, nested `/* ... *\/` block comments, `E'...'`/`e'...'`
 * backslash-escape strings, `'...'` strings with `''` escapes, `"..."` identifiers
 * with `""` escapes, and PostgreSQL `$tag$...$tag$` dollar-quoted strings.
 */
function scanSqlSpans(sql: string, visit: SqlLexVisitor): void {
  let i = 0
  const n = sql.length
  while (i < n) {
    const c = sql[i]!
    const next = sql[i + 1]
    if (c === '-' && next === '-') {
      const start = i
      i += 2
      while (i < n && sql[i] !== '\n')
        i++
      visit('line-comment', start, i, start, i)
      continue
    }
    if (c === '/' && next === '*') {
      const start = i
      i += 2
      let depth = 1
      while (i < n && depth > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') {
          depth++
          i += 2
          continue
        }
        if (sql[i] === '*' && sql[i + 1] === '/') {
          depth--
          i += 2
          continue
        }
        i++
      }
      visit('block-comment', start, i, start, i)
      continue
    }
    if ((c === 'E' || c === 'e') && next === '\'' && (i === 0 || !SQL_IDENT_CHAR_RE.test(sql[i - 1]!))) {
      const start = i
      const contentStart = i + 2
      i = contentStart
      let closed = false
      while (i < n) {
        if (sql[i] === '\\') {
          i = Math.min(i + 2, n)
          continue
        }
        if (sql[i] === '\'' && sql[i + 1] === '\'') {
          i += 2
          continue
        }
        if (sql[i] === '\'') {
          closed = true
          i++
          break
        }
        i++
      }
      visit('string', start, i, contentStart, closed ? i - 1 : n)
      continue
    }
    if (c === '\'') {
      const start = i
      const contentStart = i + 1
      i = contentStart
      let closed = false
      while (i < n) {
        if (sql[i] === '\'' && sql[i + 1] === '\'') {
          i += 2
          continue
        }
        if (sql[i] === '\'') {
          closed = true
          i++
          break
        }
        i++
      }
      visit('string', start, i, contentStart, closed ? i - 1 : n)
      continue
    }
    if (c === '"') {
      const start = i
      const contentStart = i + 1
      i = contentStart
      let closed = false
      while (i < n) {
        if (sql[i] === '"' && sql[i + 1] === '"') {
          i += 2
          continue
        }
        if (sql[i] === '"') {
          closed = true
          i++
          break
        }
        i++
      }
      visit('identifier', start, i, contentStart, closed ? i - 1 : n)
      continue
    }
    if (c === '$') {
      const m = DOLLAR_TAG_RE.exec(sql.slice(i))
      if (m) {
        const tag = m[0]
        const start = i
        const contentStart = i + tag.length
        const close = sql.indexOf(tag, contentStart)
        const contentEnd = close === -1 ? n : close
        i = close === -1 ? n : close + tag.length
        visit('string', start, i, contentStart, contentEnd)
        continue
      }
    }
    i++
  }
}

function denotesTable(tokens: string, index: number): boolean {
  const preceding = tokens.slice(0, index).trimEnd().replace(/\bmain\s*\.$/, '').trimEnd()
  if (/\b(?:from|join)(?:\s+lateral)?$/.test(preceding))
    return true
  if (!preceding.endsWith(','))
    return false
  const clause = nearestSameDepthClauseKeyword(tokens, preceding.length - 1)
  return clause === 'FROM' || clause === 'JOIN'
}

type StripMode = 'drop-identifiers' | 'keep-identifiers' | 'mark-strings'

function stripSql(sql: string, mode: StripMode): string {
  let out = ''
  let last = 0
  scanSqlSpans(sql, (kind, start, end, contentStart, contentEnd) => {
    out += sql.slice(last, start)
    if (kind === 'string') {
      out += mode === 'mark-strings' ? ' __SQL_STRING__ ' : ' '
    }
    else if (kind === 'identifier') {
      out += mode === 'keep-identifiers'
        ? ` ${sql.slice(contentStart, contentEnd).replace(/""/g, '"')} `
        : ' '
    }
    else {
      out += ' '
    }
    last = end
  })
  return out + sql.slice(last)
}

export function stripLiteralsAndComments(sql: string): string {
  return stripSql(sql, 'drop-identifiers')
}

export function tokenScanSql(sql: string): string {
  return stripSql(sql, 'keep-identifiers')
}

function stringSourceScanSql(sql: string): string {
  return stripSql(sql, 'mark-strings')
}

export function namedSqlRelations<Table extends string>(sql: string, candidates: readonly Table[]): Table[] {
  const tokens = tokenScanSql(sql).toLowerCase()
  return candidates.filter(table => [...tokens.matchAll(new RegExp(`\\b${table}\\b`, 'g'))]
    .some(match => denotesTable(tokens, match.index)))
}

function maskCastTimestamps(lower: string): string {
  return lower
    .replace(TZ_SOURCE_CAST_FN, ' __tzcast__ ')
    .replace(TZ_SOURCE_CAST, ' __tzcast__ ')
}

function callArgumentLists(lower: string, name: string): string[] {
  const out: string[] = []
  for (const match of lower.matchAll(new RegExp(`\\b${name}\\s*\\(`, 'g'))) {
    const start = match.index + match[0].length
    let depth = 1
    let i = start
    while (i < lower.length && depth > 0) {
      if (lower[i] === '(')
        depth++
      else if (lower[i] === ')')
        depth--
      i++
    }
    out.push(lower.slice(start, depth === 0 ? i - 1 : lower.length))
  }
  return out
}

function assertNoIcuOnlyDateFunctions(lower: string, keywordLower: string): SqlGuardResult | null {
  const unavailable = (subject: string, hint: string): SqlGuardResult => ({
    ok: false,
    reason: `${subject} is unavailable on this endpoint: it lives in DuckDB's icu extension, which this build cannot load; ${hint}`,
  })

  for (const [fn, hint] of ICU_ONLY_FUNCTIONS) {
    if (new RegExp(`\\b${fn}\\s*\\(`).test(lower))
      return unavailable(`${fn}()`, hint)
  }
  const prefixed = ICU_PREFIXED_FUNCTION.exec(lower)
  if (prefixed)
    return unavailable(`${prefixed[1]}()`, 'there is no replacement; icu collation and calendar helpers are not available here')

  for (const match of keywordLower.matchAll(/\bcurrent_date\b/g)) {
    const preceding = keywordLower.slice(0, match.index).trimEnd()
    if (/\bas$/.test(preceding) || preceding.endsWith('.'))
      continue
    return unavailable('current_date', `use now()::TIMESTAMP::DATE instead; ${ICU_DATE_NOTE}`)
  }

  const masked = maskCastTimestamps(lower)
  for (const fn of ICU_TZ_OVERLOAD_FUNCTIONS) {
    for (const args of callArgumentLists(masked, fn)) {
      if (TZ_SOURCE.test(args)) {
        return {
          ok: false,
          reason: `${fn}() has no TIMESTAMP WITH TIME ZONE overload on this endpoint: that overload lives in DuckDB's icu extension, which this build cannot load. Cast the argument first, e.g. ${fn}(..., now()::TIMESTAMP). ${ICU_DATE_NOTE}`,
        }
      }
    }
  }
  if (TZ_INTERVAL_ARITHMETIC.test(masked)) {
    return {
      ok: false,
      reason: `INTERVAL arithmetic on now() / current_timestamp is unavailable on this endpoint: the TIMESTAMP WITH TIME ZONE +/- INTERVAL operator lives in DuckDB's icu extension, which this build cannot load. Cast first, e.g. now()::TIMESTAMP - INTERVAL 28 DAY, or now()::TIMESTAMP::DATE - INTERVAL 28 DAY for a date. ${ICU_DATE_NOTE}`,
    }
  }
  if (AT_TIME_ZONE.test(keywordLower))
    return unavailable('AT TIME ZONE', 'now() is already UTC, so cast with ::TIMESTAMP instead of converting')

  return null
}

/**
 * Defense-in-depth guard for caller-supplied DuckDB SQL.
 * Enforces a single read-only SELECT/WITH query, bans file/table-scanning and
 * secret-reading functions, bans string-literal replacement scans (`FROM '...'`),
 * bans DDL/DML/session keywords, validates `{{TABLE_*}}` placeholders, checks
 * bare fact-table bindings when `boundTables` is given, and optionally rejects
 * DuckDB icu-only date/time functions with portable replacement hints.
 */
export function assertSafeSql(sql: string, options: AssertSafeSqlOptions = {}): SqlGuardResult {
  if (typeof sql !== 'string' || !sql.trim())
    return { ok: false, reason: 'empty query' }

  const naked = stripLiteralsAndComments(sql).trim()
  if (!naked)
    return { ok: false, reason: 'empty query' }

  if (/;\s*\S/.test(naked))
    return { ok: false, reason: 'only a single statement is allowed' }

  if (!/^(?:select|with)\b/i.test(naked))
    return { ok: false, reason: 'only SELECT / WITH queries are allowed' }

  const lower = tokenScanSql(sql).toLowerCase()
  const keywordLower = naked.toLowerCase()
  const stringSourceLower = stringSourceScanSql(sql).toLowerCase()

  const disallowedFn = findDisallowedFunction(lower)
  if (disallowedFn)
    return { ok: false, reason: `disallowed function: ${disallowedFn}()` }

  if (/\b(?:from|join)\s+(?:lateral\s+)?(?:\(\s*)?__sql_string__\b/.test(stringSourceLower))
    return { ok: false, reason: 'disallowed string literal table source' }

  for (const match of stringSourceLower.matchAll(/\b__sql_string__\b/g)) {
    if (denotesTable(stringSourceLower, match.index))
      return { ok: false, reason: 'disallowed string literal table source' }
  }

  for (const kw of BANNED_KEYWORDS) {
    if (new RegExp(`\\b${kw}\\b`).test(keywordLower))
      return { ok: false, reason: `disallowed keyword: ${kw}` }
  }

  const factTables = options.factTables ?? ALL_SQL_TABLE_NAMES

  for (const match of sql.matchAll(PLACEHOLDER_OCCURRENCE)) {
    const name = match[1] ?? ''
    if (name === 'TABLE')
      continue
    const table = name.startsWith('TABLE_') ? name.slice('TABLE_'.length) : null
    if (table && factTables.includes(table))
      continue
    return {
      ok: false,
      reason: `unknown placeholder '{{${name}}}': bind fact tables as {{TABLE_<name>}}, one of: ${factTables.join(', ')}`,
    }
  }

  if (options.boundTables !== undefined) {
    const bound = options.boundTables
    for (const table of factTables) {
      if (bound.includes(table))
        continue
      const boundByCte = new RegExp(`\\b${table}(?:\\s*\\([^)]*\\))?\\s+as\\s+(?:not\\s+)?(?:materialized\\s+)?\\(`).test(lower)
      if (boundByCte)
        continue
      for (const match of lower.matchAll(new RegExp(`\\b${table}\\b`, 'g'))) {
        if (!denotesTable(lower, match.index))
          continue
        return {
          ok: false,
          reason: `bare table name '${table}' is not bound on this endpoint: reference fact tables via {{TABLE_${table}}} placeholders`,
        }
      }
    }
  }

  if (!options.allowIcuFunctions) {
    const icuVerdict = assertNoIcuOnlyDateFunctions(lower, keywordLower)
    if (icuVerdict)
      return icuVerdict
  }

  return { ok: true }
}

// ---------------------------------------------------------------------------
// Literal masking, rewriting, table refs, and row capping
// ---------------------------------------------------------------------------

function globalRe(re: RegExp): RegExp {
  return re.flags.includes('g') ? new RegExp(re.source, re.flags) : new RegExp(re.source, `${re.flags}g`)
}

/**
 * Blank the contents of single-quoted / `E'...'` string literals, dollar-quoted
 * blocks, and `--` / nested block comments while preserving every offset and
 * length. Double-quoted identifiers remain intact so table rewrites still see them.
 */
export function maskSqlLiterals(sql: string): string {
  const out = sql.split('')
  const blank = (from: number, to: number): void => {
    for (let i = from; i < to && i < out.length; i++) {
      if (out[i] !== '\n')
        out[i] = ' '
    }
  }
  scanSqlSpans(sql, (kind, start, end, contentStart, contentEnd) => {
    if (kind === 'identifier')
      return
    if (kind === 'string')
      blank(contentStart, contentEnd)
    else
      blank(start, end)
  })
  return out.join('')
}

/**
 * Run `re` against a literal-masked copy of `sql` and splice `replace(...)`
 * into the original text at the matched offsets.
 */
export function rewriteOutsideSqlLiterals(
  sql: string,
  re: RegExp,
  replace: (m: RegExpExecArray) => string,
  premasked?: string,
): string {
  const masked = premasked ?? maskSqlLiterals(sql)
  const scan = globalRe(re)
  scan.lastIndex = 0
  let out = ''
  let last = 0
  for (let m = scan.exec(masked); m; m = scan.exec(masked)) {
    out += sql.slice(last, m.index) + replace(m)
    last = m.index + m[0].length
    if (m[0].length === 0)
      scan.lastIndex++
  }
  return out + sql.slice(last)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Build the table-reference rewrite regex for a given set of logical table names.
 * Matches both bare names (including optional `"main".` schema qualifier) and
 * `{{TABLE_<name>}}` placeholders after `FROM`, `JOIN`, or a continuing comma.
 */
export function buildTableRe(names: readonly string[]): RegExp {
  if (names.length === 0) {
    // eslint-disable-next-line regexp/no-empty-lookarounds-assertion -- empty table list intentionally matches nothing
    return /(?!)/g
  }
  const alternatives = [...names]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|')
  return new RegExp(`(\\b(?:FROM|JOIN)\\s+|,\\s*)(?:(?:"?main"?\\s*\\.\\s*)?"?(${alternatives})"?|\\{\\{TABLE_(${alternatives})\\}\\})(?=[\\s,;)]|$)`, 'gi')
}

interface TableRefHit {
  name: string
  index: number
  length: number
  lead: string
  aliased: boolean
}

const NON_ALIAS_KEYWORDS: Readonly<Record<string, true>> = {
  ALL: true,
  ANALYSE: true,
  ANALYZE: true,
  AND: true,
  ANTI: true,
  ANY: true,
  ARRAY: true,
  ASC: true,
  ASOF: true,
  ASYMMETRIC: true,
  AT: true,
  BETWEEN: true,
  BOTH: true,
  BY: true,
  CASE: true,
  CAST: true,
  CHECK: true,
  CLUSTER: true,
  COLLATE: true,
  COLUMN: true,
  CONSTRAINT: true,
  CREATE: true,
  CROSS: true,
  DEFAULT: true,
  DEFERRABLE: true,
  DESC: true,
  DESCRIBE: true,
  DISTINCT: true,
  DISTRIBUTE: true,
  DO: true,
  ELSE: true,
  END: true,
  EXCEPT: true,
  EXCLUDE: true,
  FALSE: true,
  FETCH: true,
  FOR: true,
  FOREIGN: true,
  FROM: true,
  FULL: true,
  GRANT: true,
  GROUP: true,
  HAVING: true,
  IN: true,
  INITIALLY: true,
  INNER: true,
  INTERSECT: true,
  INTO: true,
  IS: true,
  JOIN: true,
  LATERAL: true,
  LEADING: true,
  LEFT: true,
  LIKE: true,
  LIMIT: true,
  NATURAL: true,
  NOT: true,
  NULL: true,
  OFFSET: true,
  ON: true,
  ONLY: true,
  OR: true,
  ORDER: true,
  OUTER: true,
  PIVOT: true,
  PIVOT_LONGER: true,
  PIVOT_WIDER: true,
  PLACING: true,
  POSITIONAL: true,
  PRIMARY: true,
  QUALIFY: true,
  REFERENCES: true,
  REPLACE: true,
  RETURNING: true,
  RIGHT: true,
  SAMPLE: true,
  SELECT: true,
  SEMI: true,
  SHOW: true,
  SOME: true,
  SORT: true,
  SYMMETRIC: true,
  TABLE: true,
  TABLESAMPLE: true,
  THEN: true,
  TO: true,
  TRAILING: true,
  TRUE: true,
  UNION: true,
  UNIQUE: true,
  UNPIVOT: true,
  USING: true,
  VALUES: true,
  VARIADIC: true,
  WHEN: true,
  WHERE: true,
  WINDOW: true,
  WITH: true,
}

function aliasAfter(masked: string, from: number): { aliased: boolean, end: number } {
  const rest = masked.slice(from)
  const m = /^\s+("?)([A-Z_$][\w$]*)\1/i.exec(rest)
  if (!m)
    return { aliased: false, end: from }
  const quoted = m[1] === '"'
  const token = m[2]!.toUpperCase()
  if (!quoted && token !== 'AS' && Object.hasOwn(NON_ALIAS_KEYWORDS, token))
    return { aliased: false, end: from }
  if (quoted || token !== 'AS')
    return { aliased: true, end: from + m[0].length }
  const named = /^\s+("?)[A-Z_$][\w$]*\1/i.exec(rest.slice(m[0].length))
  return { aliased: true, end: from + m[0].length + (named?.[0].length ?? 0) }
}

const TABLE_LIST_STOP_KEYWORDS: Readonly<Record<string, true>> = {
  EXCEPT: true,
  FROM: true,
  GROUP: true,
  HAVING: true,
  INTERSECT: true,
  INTO: true,
  JOIN: true,
  LIMIT: true,
  OFFSET: true,
  ORDER: true,
  QUALIFY: true,
  RETURNING: true,
  SELECT: true,
  SET: true,
  UNION: true,
  VALUES: true,
  WHERE: true,
  WINDOW: true,
  WITH: true,
}

function nearestSameDepthClauseKeyword(masked: string, index: number): string | null {
  let parenDepth = 0
  let bracketDepth = 0
  let i = index - 1
  while (i >= 0) {
    const c = masked[i]!
    if (c === ')') {
      parenDepth++
      i--
      continue
    }
    if (c === '(') {
      if (parenDepth === 0)
        return null
      parenDepth--
      i--
      continue
    }
    if (c === ']') {
      bracketDepth++
      i--
      continue
    }
    if (c === '[') {
      if (bracketDepth === 0)
        return null
      bracketDepth--
      i--
      continue
    }
    if (parenDepth === 0 && bracketDepth === 0 && /[A-Z_]/i.test(c)) {
      let start = i
      while (start > 0 && /[\w$]/.test(masked[start - 1]!))
        start--
      const word = masked.slice(start, i + 1).toUpperCase()
      if (Object.hasOwn(TABLE_LIST_STOP_KEYWORDS, word))
        return word
      i = start - 1
      continue
    }
    i--
  }
  return null
}

function scanTableRefs(masked: string, tableRe: RegExp): TableRefHit[] {
  const scan = globalRe(tableRe)
  scan.lastIndex = 0
  const hits: TableRefHit[] = []
  let itemEnd = -1
  for (let m = scan.exec(masked); m; m = scan.exec(masked)) {
    const lead = m[1]!
    if (lead.startsWith(',')) {
      const continuesPrevItem = itemEnd >= 0 && masked.slice(itemEnd, m.index).trim() === ''
      if (!continuesPrevItem) {
        const clause = nearestSameDepthClauseKeyword(masked, m.index)
        if (clause !== 'FROM' && clause !== 'JOIN')
          continue
      }
    }
    const alias = aliasAfter(masked, m.index + m[0].length)
    hits.push({ name: (m[2] ?? m[3])!, index: m.index, length: m[0].length, lead, aliased: alias.aliased })
    itemEnd = alias.end
  }
  return hits
}

/** Tables a query references, lowercased, in first-seen order. */
export function findTableRefs(sql: string, tableRe: RegExp): string[] {
  const out = new Set<string>()
  for (const hit of scanTableRefs(maskSqlLiterals(sql), tableRe))
    out.add(hit.name.toLowerCase())
  return [...out]
}

/**
 * Rewrite every logical table reference to a concrete view name and optional
 * date-window subquery, preserving caller aliases and re-attaching `AS "<table>"`
 * when unaliased so bare qualifiers (`pages.clicks`) keep resolving.
 */
export function rewriteTableRefs(
  sql: string,
  tableRe: RegExp,
  viewFor: (table: string) => string,
  periodFor?: (table: string) => SqlDatePeriod | null,
): TableRefRewrite {
  const referenced = new Set<string>()
  let out = ''
  let last = 0
  for (const hit of scanTableRefs(maskSqlLiterals(sql), tableRe)) {
    const lower = hit.name.toLowerCase()
    referenced.add(lower)
    const view = `"${viewFor(lower)}"`
    const period = periodFor?.(lower)
    const source = period ? `(SELECT * FROM ${view} WHERE date BETWEEN DATE '${period.start}' AND DATE '${period.end}')` : view
    const relation = `${hit.lead}${source}`
    out += sql.slice(last, hit.index) + (hit.aliased ? relation : `${relation} AS "${hit.name}"`)
    last = hit.index + hit.length
  }
  return { sql: out + sql.slice(last), referenced }
}

/**
 * Wrap a single read-only SELECT/WITH query in a bounded outer `LIMIT`.
 * Strips any trailing statement terminator outside literals/comments and places
 * newlines around the inner query so a trailing `--` line comment cannot swallow
 * the closing parenthesis.
 */
export function capSql(sql: string, limit: number): string {
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new RangeError('limit must be a positive safe integer')
  const masked = maskSqlLiterals(sql)
  let end = masked.length
  while (end > 0 && /\s/.test(masked[end - 1]!))
    end--
  let inner = sql.trim()
  if (end > 0 && masked[end - 1] === ';')
    inner = sql.slice(0, end - 1).trimEnd()
  return `SELECT * FROM (\n${inner}\n) AS _gscdump_sql LIMIT ${limit}`
}

// ---------------------------------------------------------------------------
// Portable DuckDB dialect normalization
// ---------------------------------------------------------------------------

const NOW_DATE = 'now()::TIMESTAMP::DATE'
const NOW_TIMESTAMP = 'now()::TIMESTAMP'

const ICU_DIALECT_RE = /\bCAST\s*\(\s*now\s*\(\s*\)\s+AS\s+DATE\s*\)|\bnow\s*\(\s*\)\s*::\s*DATE\b|\bCURRENT_DATE\s*([+-])\s*(\d{1,6})(?![\w.])(?!\s*[*/%^])|\bCURRENT_DATE\b|\btoday\s*\(\s*\)|\bcurrent_localtimestamp\b\s*(?:\(\s*\))?|\bnow\s*\(\s*\)(?!\s*::\s*TIMESTAMP\b)|\bcurrent_timestamp\b/gi

function portableSpelling(m: RegExpExecArray): string {
  if (m[1] && m[2])
    return `((${NOW_DATE} ${m[1]} INTERVAL ${m[2]} DAY)::DATE)`
  const token = m[0].replace(/\s+/g, '').toLowerCase()
  if (token === 'now()' || token === 'current_timestamp' || token.startsWith('current_localtimestamp'))
    return `(${NOW_TIMESTAMP})`
  return `(${NOW_DATE})`
}

/**
 * Rewrite DuckDB date/time idioms that fail on icu-less or WASM builds into
 * the portable `now()::TIMESTAMP::DATE` / `now()::TIMESTAMP` forms.
 * Literal-safe, comment-safe, and idempotent.
 */
export function normalizeEngineDialect(sql: string): string {
  return rewriteOutsideSqlLiterals(sql, ICU_DIALECT_RE, portableSpelling)
}

// ---------------------------------------------------------------------------
// Engine error sanitization
// ---------------------------------------------------------------------------

const MAX_ENGINE_ERROR_CHARS = 400
const MAX_RAW_SCAN_CHARS = 20_000
// eslint-disable-next-line no-control-regex -- stripping control bytes is intentional
const CONTROL_AND_REPLACEMENT_RE = /[\u0000-\u0008\v\f\u000E-\u001F\u007F-\u009F\uFFFD]/g
const CORRUPTION_NOTICE = ' [the engine\'s error text was corrupted at this point and has been truncated: this can happen on VALID SQL, so run the same query once more before rewriting it]'

function rawMessage(input: unknown): string {
  if (typeof input === 'string')
    return input
  if (input instanceof Error && typeof input.message === 'string')
    return input.message
  if (input && typeof input === 'object') {
    const e = input as { message?: unknown, statusMessage?: unknown, data?: unknown }
    if (e.data && typeof e.data === 'object') {
      const nested = e.data as { message?: unknown, statusMessage?: unknown }
      if (typeof nested.message === 'string' && nested.message)
        return nested.message
      if (typeof nested.statusMessage === 'string' && nested.statusMessage)
        return nested.statusMessage
    }
    if (typeof e.data === 'string' && e.data)
      return e.data
    if (typeof e.message === 'string' && e.message)
      return e.message
    if (typeof e.statusMessage === 'string' && e.statusMessage)
      return e.statusMessage
    return ''
  }
  return input == null ? '' : String(input)
}

function firstCorruptIndex(s: string): number {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c <= 0x08 || c === 0x0B || c === 0x0C || (c >= 0x0E && c <= 0x1F) || (c >= 0x7F && c <= 0x9F) || c === 0xFFFD)
      return i
    if (c >= 0xD800 && c <= 0xDBFF) {
      const next = s.charCodeAt(i + 1)
      if (next >= 0xDC00 && next <= 0xDFFF) {
        i++
        continue
      }
      return i
    }
    if (c >= 0xDC00 && c <= 0xDFFF)
      return i
  }
  return -1
}

/**
 * True when an engine error carries control bytes, replacement characters, or
 * unpaired surrogates indicating corrupted memory output from DuckDB-WASM.
 */
export function isCorruptEngineError(input: unknown): boolean {
  return firstCorruptIndex(rawMessage(input).slice(0, MAX_RAW_SCAN_CHARS)) !== -1
}

/**
 * Reduce any engine error to a short, control-character-free, single-line
 * string safe for display, agent responses, and storage.
 */
export function sanitizeEngineErrorMessage(input: unknown, fallback = 'the query engine rejected the query'): string {
  const raw = rawMessage(input).slice(0, MAX_RAW_SCAN_CHARS)
  const cut = firstCorruptIndex(raw)
  const cleaned = (cut === -1 ? raw : raw.slice(0, cut))
    .replace(CONTROL_AND_REPLACEMENT_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned)
    return cut === -1 ? fallback : `${fallback}${CORRUPTION_NOTICE}`
  const capped = cleaned.length > MAX_ENGINE_ERROR_CHARS
    ? `${cleaned.slice(0, MAX_ENGINE_ERROR_CHARS - 1).trimEnd()}…`
    : cleaned
  return cut === -1 ? capped : `${capped}${CORRUPTION_NOTICE}`
}
