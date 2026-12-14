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

// Table/file-reading, serialized-SQL execution, logging, profiling, variable,
// and introspection FUNCTION calls (matched as `name(`), so a column or CTE
// named `query` or `glob` stays allowed.
const BANNED_EXACT_FUNCTIONS: Readonly<Record<string, true>> = {
  check_peg_parser: true,
  checkpoint: true,
  current_catalog: true,
  current_database: true,
  current_query: true,
  current_schema: true,
  current_schemas: true,
  current_setting: true,
  disable_logging: true,
  disable_profiling: true,
  enable_logging: true,
  enable_profiling: true,
  force_checkpoint: true,
  getenv: true,
  getvariable: true,
  glob: true,
  http_get: true,
  http_post: true,
  inet_client_addr: true,
  json_deserialize_sql: true,
  json_execute_serialized_sql: true,
  json_serialize_plan: true,
  json_serialize_sql: true,
  load_aws_credentials: true,
  pg_get_viewdef: true,
  pg_sleep: true,
  pg_table_is_visible: true,
  platform: true,
  query: true,
  query_table: true,
  setvariable: true,
  show_all_tables: true,
  show_databases: true,
  show_tables: true,
  show_tables_expanded: true,
  sleep: true,
  sleep_ms: true,
  sniff_csv: true,
  sql_auto_complete: true,
  temp_directory: true,
  test_all_types: true,
  test_vector_types: true,
  truncate_duckdb_logs: true,
  txid_current: true,
  version: true,
  which_secret: true,
  write_log: true,
}

const BANNED_FUNCTION_PATTERN = /^(?:read_|parquet_|duckdb_|pragma_|show_|enable_|disable_|sqlite_|postgres_|mysql_|iceberg_|delta_|s3_|http_|aws_|azure_|gcs_)|_scan$/

function findDisallowedFunction(tokens: readonly SqlToken[]): string | null {
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!
    if (tok.kind !== 'word' && tok.kind !== 'quoted_ident')
      continue
    const next = tokens[i + 1]
    if (!next || next.kind !== 'punct' || next.value !== '(')
      continue
    if (Object.hasOwn(BANNED_EXACT_FUNCTIONS, tok.value) || BANNED_FUNCTION_PATTERN.test(tok.value))
      return tok.value
  }
  return null
}

// System catalog schemas and paren-free DuckDB/PostgreSQL metadata views that
// expose secrets, databases, files, or internal schemas even without `(...)`.
const BANNED_SYSTEM_RELATIONS: Readonly<Record<string, true>> = {
  information_schema: true,
  pg_catalog: true,
  sqlite_master: true,
  sqlite_schema: true,
  sqlite_temp_master: true,
  sqlite_temp_schema: true,
}

const SYSTEM_METADATA_PREFIX_RE = /^(?:duckdb|pragma)_[\w$]+$/
const PG_SYSTEM_RELATION_RE = /^pg_[\w$]+$/

function findDisallowedSystemRelation(tokens: readonly SqlToken[]): string | null {
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!
    if (tok.kind !== 'word' && tok.kind !== 'quoted_ident')
      continue
    if (Object.hasOwn(BANNED_SYSTEM_RELATIONS, tok.value) || SYSTEM_METADATA_PREFIX_RE.test(tok.value))
      return tok.value
    if (PG_SYSTEM_RELATION_RE.test(tok.value) && tableTokenInfo(tokens, i).isTable)
      return tok.value
  }
  return null
}

// Statement-level DDL/DML/session/replacement-scan keywords that must never appear.
const BANNED_KEYWORDS: Readonly<Record<string, true>> = {
  alter: true,
  analyze: true,
  attach: true,
  call: true,
  checkpoint: true,
  copy: true,
  create: true,
  delete: true,
  describe: true,
  detach: true,
  drop: true,
  export: true,
  import: true,
  insert: true,
  install: true,
  load: true,
  pivot: true,
  pivot_longer: true,
  pivot_wider: true,
  pragma: true,
  reset: true,
  set: true,
  show: true,
  summarize: true,
  unpivot: true,
  update: true,
  vacuum: true,
}

const ICU_DATE_NOTE = 'note CAST(now() AS DATE) does NOT work either (TIMESTAMP WITH TIME ZONE -> DATE is unimplemented); the cast must go via ::TIMESTAMP'

const ICU_ONLY_FUNCTIONS: Readonly<Record<string, string>> = {
  current_localtime: 'use now()::TIMESTAMP instead (it is already UTC)',
  current_localtimestamp: 'use now()::TIMESTAMP instead (it is already UTC)',
  make_timestamptz: 'there is no replacement; build a TIMESTAMP literal and keep it in UTC',
  timezone: 'there is no replacement; now() is already UTC, so cast with ::TIMESTAMP instead of converting',
  today: `use now()::TIMESTAMP::DATE instead; ${ICU_DATE_NOTE}`,
}

const ICU_PREFIXED_IDENT = /^icu_\w+$/

const ICU_TZ_OVERLOAD_FUNCTIONS: Readonly<Record<string, true>> = {
  age: true,
  date_add: true,
  date_diff: true,
  date_part: true,
  date_sub: true,
  date_trunc: true,
  dateadd: true,
  datediff: true,
  datepart: true,
  datesub: true,
  datetrunc: true,
  day: true,
  dayname: true,
  dayofweek: true,
  dayofyear: true,
  epoch: true,
  extract: true,
  hour: true,
  last_day: true,
  minute: true,
  month: true,
  monthname: true,
  quarter: true,
  second: true,
  time_bucket: true,
  week: true,
  weekofyear: true,
  year: true,
}

const TZ_SOURCE = /\b(?:now\s*\(\s*\)|get_current_timestamp\s*\(\s*\)|current_timestamp|to_timestamp\s*\([^()]*\))/
const TZ_SOURCE_CAST = /\b(?:now\s*\(\s*\)|get_current_timestamp\s*\(\s*\)|current_timestamp|to_timestamp\s*\([^()]*\))\s*::\s*timestamp\b/g
const TZ_SOURCE_CAST_FN = /\bcast\s*\(\s*(?:now\s*\(\s*\)|get_current_timestamp\s*\(\s*\)|current_timestamp|to_timestamp\s*\([^()]*\))\s+as\s+timestamp\s*\)/g
const TZ_INTERVAL_ARITHMETIC = /\b(?:now\s*\(\s*\)|get_current_timestamp\s*\(\s*\)|current_timestamp|to_timestamp\s*\([^()]*\))\s*[-+]\s*interval\b/
const AT_TIME_ZONE = /\bat\s+time\s+zone\b/

// PostgreSQL/DuckDB dollar-quote tag: empty `$$` or `$tag$` where tag starts
// with a letter, underscore, or non-ASCII character (never a digit like `$1$`).
const DOLLAR_TAG_RE = /^\$(?:[A-Z_\u0080-\uFFFF][\w\u0080-\uFFFF]*)?\$/i
const SQL_IDENT_START_RE = /[A-Z_\u0080-\uFFFF]/i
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
 * handles `--` line comments (terminated by `\n` or `\r`), nested `/* ... *\/`
 * block comments, standalone `E'...'`/`e'...'` backslash-escape strings,
 * full unquoted identifiers (including `$` inside identifiers so `foo$bar$`
 * never opens a dollar-quoted string), `'...'` strings with `''` escapes,
 * `"..."` identifiers with `""` escapes, and PostgreSQL `$tag$...$tag$` strings.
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
      while (i < n && sql[i] !== '\n' && sql[i] !== '\r')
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
    if (SQL_IDENT_START_RE.test(c)) {
      if ((c === 'E' || c === 'e') && next === '\'') {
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
      // Consume the entire unquoted identifier (including any `$` chars) so
      // `foo$bar$` cannot open a dollar-quoted string and `date='...'` cannot
      // trigger an `E'...'` escape string.
      i++
      while (i < n && SQL_IDENT_CHAR_RE.test(sql[i]!))
        i++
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

type SqlTokenKind = 'word' | 'quoted_ident' | 'string' | 'placeholder' | 'number' | 'punct'

interface SqlToken {
  kind: SqlTokenKind
  /** Lowercased value for `word`/`quoted_ident`, raw inner name for `placeholder`, char for `punct`. */
  value: string
  /** Original-case identifier text (unquoted for `quoted_ident`), inner name for `placeholder`, or raw token slice. */
  raw: string
  start: number
  end: number
}

function tokenizeGap(sql: string, from: number, to: number, out: SqlToken[]): void {
  let i = from
  while (i < to) {
    const c = sql[i]!
    if (/\s/.test(c)) {
      i++
      continue
    }
    if (c === '{' && i + 1 < to && sql[i + 1] === '{') {
      let j = i + 2
      while (j < to && sql[j] !== '{' && sql[j] !== '}')
        j++
      if (j + 1 < to && sql[j] === '}' && sql[j + 1] === '}') {
        const inner = sql.slice(i + 2, j)
        out.push({ kind: 'placeholder', value: inner, raw: inner, start: i, end: j + 2 })
        i = j + 2
        continue
      }
    }
    if (SQL_IDENT_START_RE.test(c)) {
      let j = i + 1
      while (j < to && SQL_IDENT_CHAR_RE.test(sql[j]!))
        j++
      const raw = sql.slice(i, j)
      out.push({ kind: 'word', value: raw.toLowerCase(), raw, start: i, end: j })
      i = j
      continue
    }
    if (c >= '0' && c <= '9') {
      let j = i + 1
      while (j < to && sql[j]! >= '0' && sql[j]! <= '9')
        j++
      const raw = sql.slice(i, j)
      out.push({ kind: 'number', value: raw, raw, start: i, end: j })
      i = j
      continue
    }
    out.push({ kind: 'punct', value: c, raw: c, start: i, end: i + 1 })
    i++
  }
}

/**
 * Tokenize SQL on top of `scanSqlSpans`, keeping comments omitted, string
 * literals opaque, and double-quoted identifiers as dedicated `quoted_ident`
 * tokens so their contents never leak into keyword, clause, or CTE scans.
 */
function tokenizeSql(sql: string): SqlToken[] {
  const tokens: SqlToken[] = []
  let last = 0
  scanSqlSpans(sql, (kind, start, end, contentStart, contentEnd) => {
    if (start > last)
      tokenizeGap(sql, last, start, tokens)
    if (kind === 'string') {
      tokens.push({ kind: 'string', value: '', raw: '', start, end })
    }
    else if (kind === 'identifier') {
      const raw = sql.slice(contentStart, contentEnd).replace(/""/g, '"')
      tokens.push({ kind: 'quoted_ident', value: raw.toLowerCase(), raw, start, end })
    }
    last = end
  })
  if (last < sql.length)
    tokenizeGap(sql, last, sql.length, tokens)
  return tokens
}

interface CteScope {
  name: string
  startToken: number
  endToken: number
}

function findMatchingParenToken(tokens: readonly SqlToken[], openIdx: number): number {
  let depth = 1
  let i = openIdx + 1
  while (i < tokens.length && depth > 0) {
    const tok = tokens[i]!
    if (tok.kind === 'punct') {
      if (tok.value === '(')
        depth++
      else if (tok.value === ')')
        depth--
    }
    i++
  }
  return i
}

function findEnclosingScopeEndToken(tokens: readonly SqlToken[], startIdx: number): number {
  let depth = 0
  for (let i = startIdx; i < tokens.length; i++) {
    const tok = tokens[i]!
    if (tok.kind === 'punct') {
      if (tok.value === '(') {
        depth++
      }
      else if (tok.value === ')') {
        if (depth === 0)
          return i
        depth--
      }
    }
  }
  return tokens.length
}

/**
 * Parse every `WITH [RECURSIVE] cte AS (...)` definition from `SqlToken[]`.
 * Each CTE is in scope strictly AFTER its own body closes (`[bodyEnd, scopeEnd)`),
 * so a self-named CTE body (`WITH pages AS (SELECT * FROM pages)`) still resolves
 * its inner reference to the underlying fact table, and double-quoted strings like
 * `"with"` or `"pages as (select 1)"` never create false CTEs.
 */
function findCteScopes(tokens: readonly SqlToken[]): CteScope[] {
  const scopes: CteScope[] = []
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!
    if (tok.kind !== 'word' || tok.value !== 'with')
      continue
    const scopeEnd = findEnclosingScopeEndToken(tokens, i + 1)
    let pos = i + 1
    if (pos < scopeEnd && tokens[pos]!.kind === 'word' && tokens[pos]!.value === 'recursive')
      pos++

    while (pos < scopeEnd) {
      const nameTok = tokens[pos]
      if (!nameTok || (nameTok.kind !== 'word' && nameTok.kind !== 'quoted_ident'))
        break
      const name = nameTok.value
      pos++

      if (pos < scopeEnd && tokens[pos]!.kind === 'punct' && tokens[pos]!.value === '(')
        pos = findMatchingParenToken(tokens, pos)

      if (pos >= scopeEnd || tokens[pos]!.kind !== 'word' || tokens[pos]!.value !== 'as')
        break
      pos++

      if (pos < scopeEnd && tokens[pos]!.kind === 'word' && tokens[pos]!.value === 'not')
        pos++
      if (pos < scopeEnd && tokens[pos]!.kind === 'word' && tokens[pos]!.value === 'materialized')
        pos++

      if (pos >= scopeEnd || tokens[pos]!.kind !== 'punct' || tokens[pos]!.value !== '(')
        break
      const bodyEnd = findMatchingParenToken(tokens, pos)
      scopes.push({ name, startToken: bodyEnd, endToken: scopeEnd })
      pos = bodyEnd
      if (pos < scopeEnd && tokens[pos]!.kind === 'punct' && tokens[pos]!.value === ',')
        pos++
      else
        break
    }
  }
  return scopes
}

function isShadowedByCte(scopes: readonly CteScope[], nameLower: string, tokenIndex: number): boolean {
  return scopes.some(scope => scope.name === nameLower && tokenIndex >= scope.startToken && tokenIndex < scope.endToken)
}

const TABLE_LEAD_KEYWORDS: Readonly<Record<string, true>> = {
  from: true,
  join: true,
  pivot: true,
  pivot_longer: true,
  pivot_wider: true,
  table: true,
  unpivot: true,
}

const STRING_SOURCE_EXTRA_LEAD_KEYWORDS: Readonly<Record<string, true>> = {
  describe: true,
  summarize: true,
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
  UNION: true,
  VALUES: true,
  WHERE: true,
  WINDOW: true,
  WITH: true,
}

function isAliasedOrQualifiedWord(tokens: readonly SqlToken[], idx: number): boolean {
  const prev = tokens[idx - 1]
  return prev !== undefined && (
    (prev.kind === 'punct' && prev.value === '.')
    || (prev.kind === 'word' && prev.value === 'as')
  )
}

function isDistinctFromToken(tokens: readonly SqlToken[], idx: number): boolean {
  const prev = tokens[idx - 1]
  return prev !== undefined && prev.kind === 'word' && prev.value === 'distinct'
}

const FROM_EXPR_FUNCTIONS: Readonly<Record<string, true>> = {
  extract: true,
  overlay: true,
  substring: true,
  trim: true,
}

function isExpressionFromToken(tokens: readonly SqlToken[], fromIdx: number): boolean {
  let parenDepth = 0
  for (let i = fromIdx - 1; i >= 0; i--) {
    const tok = tokens[i]!
    if (tok.kind === 'punct') {
      if (tok.value === ')') {
        parenDepth++
        continue
      }
      if (tok.value === '(') {
        if (parenDepth === 0) {
          const fn = tokens[i - 1]
          return fn !== undefined
            && (fn.kind === 'word' || fn.kind === 'quoted_ident')
            && Object.hasOwn(FROM_EXPR_FUNCTIONS, fn.value)
        }
        parenDepth--
        continue
      }
    }
  }
  return false
}

function isCteWithToken(tokens: readonly SqlToken[], idx: number): boolean {
  const prev = tokens[idx - 1]
  return prev === undefined || (prev.kind === 'punct' && (prev.value === '(' || prev.value === ';'))
}

function isValuesClauseToken(tokens: readonly SqlToken[], idx: number): boolean {
  const prev = tokens[idx - 1]
  if (!prev)
    return true
  if (prev.kind === 'punct')
    return prev.value === '('
  return prev.kind === 'word' && (
    prev.value === 'union'
    || prev.value === 'intersect'
    || prev.value === 'except'
    || prev.value === 'all'
    || prev.value === 'distinct'
  )
}

function isCommaInTableList(
  tokens: readonly SqlToken[],
  commaIdx: number,
  includeDescribeSummarize = false,
): boolean {
  let parenDepth = 0
  let bracketDepth = 0
  let braceDepth = 0
  for (let i = commaIdx - 1; i >= 0; i--) {
    const tok = tokens[i]!
    if (tok.kind === 'punct') {
      if (tok.value === ')') {
        parenDepth++
        continue
      }
      if (tok.value === '(') {
        if (parenDepth === 0)
          return tableLeadInfo(tokens, i - 1, includeDescribeSummarize).isTable
        parenDepth--
        continue
      }
      if (tok.value === ']') {
        bracketDepth++
        continue
      }
      if (tok.value === '[') {
        if (bracketDepth === 0)
          return false
        bracketDepth--
        continue
      }
      if (tok.value === '}') {
        braceDepth++
        continue
      }
      if (tok.value === '{') {
        if (braceDepth === 0)
          return false
        braceDepth--
        continue
      }
      continue
    }
    if (parenDepth === 0 && bracketDepth === 0 && braceDepth === 0 && tok.kind === 'word') {
      const upper = tok.value.toUpperCase()
      if (Object.hasOwn(TABLE_LIST_STOP_KEYWORDS, upper)) {
        if (isAliasedOrQualifiedWord(tokens, i))
          continue
        if (upper === 'FROM' && (isDistinctFromToken(tokens, i) || isExpressionFromToken(tokens, i)))
          continue
        if (upper === 'VALUES' && !isValuesClauseToken(tokens, i))
          continue
        if (upper === 'WITH' && !isCteWithToken(tokens, i))
          continue
        return upper === 'FROM' || upper === 'JOIN'
      }
    }
  }
  return false
}

function tableLeadInfo(
  tokens: readonly SqlToken[],
  beforeIdx: number,
  includeDescribeSummarize = false,
): { isTable: boolean, leadKeyword: string | null, leadTokenIdx: number } {
  let p = beforeIdx
  while (p >= 0) {
    const tok = tokens[p]!
    if (tok.kind === 'punct' && tok.value === '(') {
      p--
      continue
    }
    if (tok.kind === 'word' && (tok.value === 'lateral' || tok.value === 'only')) {
      p--
      continue
    }
    break
  }
  if (p < 0)
    return { isTable: false, leadKeyword: null, leadTokenIdx: -1 }
  const lead = tokens[p]!
  if (lead.kind === 'word') {
    if (isAliasedOrQualifiedWord(tokens, p))
      return { isTable: false, leadKeyword: null, leadTokenIdx: -1 }
    if (lead.value === 'from' && (isDistinctFromToken(tokens, p) || isExpressionFromToken(tokens, p)))
      return { isTable: false, leadKeyword: null, leadTokenIdx: -1 }
    if (
      Object.hasOwn(TABLE_LEAD_KEYWORDS, lead.value)
      || (includeDescribeSummarize && Object.hasOwn(STRING_SOURCE_EXTRA_LEAD_KEYWORDS, lead.value))
    ) {
      return { isTable: true, leadKeyword: lead.value, leadTokenIdx: p }
    }
    return { isTable: false, leadKeyword: null, leadTokenIdx: -1 }
  }
  if (lead.kind === 'punct' && lead.value === ',') {
    return isCommaInTableList(tokens, p, includeDescribeSummarize)
      ? { isTable: true, leadKeyword: ',', leadTokenIdx: p }
      : { isTable: false, leadKeyword: null, leadTokenIdx: -1 }
  }
  return { isTable: false, leadKeyword: null, leadTokenIdx: -1 }
}

const NON_TABLE_LEAD_WORDS: Readonly<Record<string, true>> = {
  describe: true,
  from: true,
  lateral: true,
  only: true,
  pivot: true,
  pivot_longer: true,
  pivot_wider: true,
  select: true,
  summarize: true,
  table: true,
  unpivot: true,
  values: true,
  with: true,
}

function tableTokenInfo(
  tokens: readonly SqlToken[],
  idx: number,
  includeDescribeSummarize = false,
): { isTable: boolean, qualified: boolean, firstTokenIdx: number, leadKeyword: string | null, leadTokenIdx: number } {
  const tok = tokens[idx]!
  const next = tokens[idx + 1]
  if (tok.kind === 'word' && Object.hasOwn(NON_TABLE_LEAD_WORDS, tok.value))
    return { isTable: false, qualified: false, firstTokenIdx: idx, leadKeyword: null, leadTokenIdx: -1 }
  if (tok.kind !== 'string' && next && next.kind === 'punct' && (next.value === '.' || next.value === '('))
    return { isTable: false, qualified: false, firstTokenIdx: idx, leadKeyword: null, leadTokenIdx: -1 }

  let firstTokenIdx = idx
  let qualified = false
  if (tok.kind === 'word' || tok.kind === 'quoted_ident') {
    while (
      firstTokenIdx >= 2
      && tokens[firstTokenIdx - 1]!.kind === 'punct'
      && tokens[firstTokenIdx - 1]!.value === '.'
      && (tokens[firstTokenIdx - 2]!.kind === 'word' || tokens[firstTokenIdx - 2]!.kind === 'quoted_ident')
    ) {
      firstTokenIdx -= 2
      qualified = true
    }
  }
  const lead = tableLeadInfo(tokens, firstTokenIdx - 1, includeDescribeSummarize)
  return {
    isTable: lead.isTable,
    qualified,
    firstTokenIdx,
    leadKeyword: lead.leadKeyword,
    leadTokenIdx: lead.leadTokenIdx,
  }
}

const REPLACEMENT_SCAN_IDENT_RE = /[\\/*?[\]]|:\/\/|\.(?:parquet|csv|tsv|json|ndjson|jsonl|arrow|ipc|xlsx|avro|duckdb|db|sqlite3?|txt|gz|zst|orc|iceberg)$/i

function isAllowedTableQualifiers(qualifiers: readonly string[]): boolean {
  if (qualifiers.length === 0)
    return true
  if (qualifiers.length === 1)
    return qualifiers[0] === 'main'
  if (qualifiers.length === 2)
    return qualifiers[0] === 'memory' && qualifiers[1] === 'main'
  return false
}

type StripMode = 'drop-identifiers' | 'keep-identifiers'

function stripSql(sql: string, mode: StripMode): string {
  let out = ''
  let last = 0
  scanSqlSpans(sql, (kind, start, end, contentStart, contentEnd) => {
    out += sql.slice(last, start)
    if (kind === 'identifier' && mode === 'keep-identifiers')
      out += ` ${sql.slice(contentStart, contentEnd).replace(/""/g, '"')} `
    else
      out += ' '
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

export function namedSqlRelations<Table extends string>(sql: string, candidates: readonly Table[]): Table[] {
  const tokens = tokenizeSql(sql)
  const ctes = findCteScopes(tokens)
  const candidateByLower = new Map<string, Table>()
  for (const table of candidates)
    candidateByLower.set(table.toLowerCase(), table)
  const found = new Set<Table>()
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!
    if (tok.kind !== 'word' && tok.kind !== 'quoted_ident')
      continue
    const matched = candidateByLower.get(tok.value)
    if (matched === undefined || found.has(matched))
      continue
    const pos = tableTokenInfo(tokens, i)
    if (pos.isTable && (pos.qualified || !isShadowedByCte(ctes, tok.value, i)))
      found.add(matched)
  }
  return candidates.filter(table => found.has(table))
}

function maskCastTimestamps(lower: string): string {
  return lower
    .replace(TZ_SOURCE_CAST_FN, ' __tzcast__ ')
    .replace(TZ_SOURCE_CAST, ' __tzcast__ ')
}

function assertNoIcuOnlyDateFunctions(tokens: readonly SqlToken[], maskedLower: string): SqlGuardResult | null {
  const unavailable = (subject: string, hint: string): SqlGuardResult => ({
    ok: false,
    reason: `${subject} is unavailable on this endpoint: it lives in DuckDB's icu extension, which this build cannot load; ${hint}`,
  })

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!
    const next = tokens[i + 1]
    if ((tok.kind === 'word' || tok.kind === 'quoted_ident') && next && next.kind === 'punct' && next.value === '(') {
      if (Object.hasOwn(ICU_ONLY_FUNCTIONS, tok.value))
        return unavailable(`${tok.value}()`, ICU_ONLY_FUNCTIONS[tok.value]!)
      if (ICU_PREFIXED_IDENT.test(tok.value))
        return unavailable(`${tok.value}()`, 'there is no replacement; icu collation and calendar helpers are not available here')
    }
    if (tok.kind === 'word' && tok.value === 'current_date') {
      const prev = tokens[i - 1]
      if (prev && ((prev.kind === 'word' && prev.value === 'as') || (prev.kind === 'punct' && prev.value === '.')))
        continue
      return unavailable('current_date', `use now()::TIMESTAMP::DATE instead; ${ICU_DATE_NOTE}`)
    }
  }

  const masked = maskCastTimestamps(maskedLower)
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!
    const next = tokens[i + 1]
    if ((tok.kind !== 'word' && tok.kind !== 'quoted_ident') || !next || next.kind !== 'punct' || next.value !== '(')
      continue
    if (!Object.hasOwn(ICU_TZ_OVERLOAD_FUNCTIONS, tok.value))
      continue
    const closeAfter = findMatchingParenToken(tokens, i + 1)
    const argsStart = next.end
    const argsEnd = closeAfter > i + 1 && tokens[closeAfter - 1]?.kind === 'punct' && tokens[closeAfter - 1]?.value === ')'
      ? tokens[closeAfter - 1]!.start
      : maskedLower.length
    const args = maskCastTimestamps(maskedLower.slice(argsStart, argsEnd))
    if (TZ_SOURCE.test(args)) {
      return {
        ok: false,
        reason: `${tok.value}() has no TIMESTAMP WITH TIME ZONE overload on this endpoint: that overload lives in DuckDB's icu extension, which this build cannot load. Cast the argument first, e.g. ${tok.value}(..., now()::TIMESTAMP). ${ICU_DATE_NOTE}`,
      }
    }
  }
  if (TZ_INTERVAL_ARITHMETIC.test(masked)) {
    return {
      ok: false,
      reason: `INTERVAL arithmetic on now() / current_timestamp is unavailable on this endpoint: the TIMESTAMP WITH TIME ZONE +/- INTERVAL operator lives in DuckDB's icu extension, which this build cannot load. Cast first, e.g. now()::TIMESTAMP - INTERVAL 28 DAY, or now()::TIMESTAMP::DATE - INTERVAL 28 DAY for a date. ${ICU_DATE_NOTE}`,
    }
  }
  if (AT_TIME_ZONE.test(maskedLower))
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

  const tokens = tokenizeSql(sql)
  if (tokens.length === 0)
    return { ok: false, reason: 'empty query' }

  for (let i = 0; i < tokens.length - 1; i++) {
    const tok = tokens[i]!
    if (tok.kind === 'punct' && tok.value === ';')
      return { ok: false, reason: 'only a single statement is allowed' }
  }

  const first = tokens[0]!
  if (first.kind !== 'word' || (first.value !== 'select' && first.value !== 'with'))
    return { ok: false, reason: 'only SELECT / WITH queries are allowed' }

  const disallowedFn = findDisallowedFunction(tokens)
  if (disallowedFn)
    return { ok: false, reason: `disallowed function: ${disallowedFn}()` }

  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i]!.kind === 'string' && tableTokenInfo(tokens, i, true).isTable)
      return { ok: false, reason: 'disallowed string literal table source' }
  }

  const disallowedSystem = findDisallowedSystemRelation(tokens)
  if (disallowedSystem)
    return { ok: false, reason: `disallowed system relation: ${disallowedSystem}` }

  for (const tok of tokens) {
    if (tok.kind === 'word' && Object.hasOwn(BANNED_KEYWORDS, tok.value))
      return { ok: false, reason: `disallowed keyword: ${tok.value}` }
  }

  const factTables = options.factTables ?? ALL_SQL_TABLE_NAMES

  for (const tok of tokens) {
    if (tok.kind !== 'placeholder')
      continue
    const name = tok.raw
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

  const factSet = new Set(factTables.map(name => name.toLowerCase()))
  const allowedTables = options.boundTables !== undefined
    ? new Set(options.boundTables.map(name => name.toLowerCase()))
    : factSet
  const ctes = findCteScopes(tokens)

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!
    if (tok.kind !== 'word' && tok.kind !== 'quoted_ident')
      continue
    const pos = tableTokenInfo(tokens, i)
    if (!pos.isTable)
      continue

    const relationParts: string[] = []
    for (let j = pos.firstTokenIdx; j <= i; j += 2)
      relationParts.push(tokens[j]!.raw)
    const relationText = relationParts.join('.')

    if (REPLACEMENT_SCAN_IDENT_RE.test(relationText)) {
      return {
        ok: false,
        reason: `disallowed table relation: ${relationText}`,
      }
    }

    if (!pos.qualified && isShadowedByCte(ctes, tok.value, i))
      continue

    const qualifiers = relationParts.slice(0, -1).map(part => part.toLowerCase())
    if (!isAllowedTableQualifiers(qualifiers)) {
      return {
        ok: false,
        reason: `disallowed table relation: ${relationText}`,
      }
    }

    if (!allowedTables.has(tok.value)) {
      if (options.boundTables !== undefined && factSet.has(tok.value)) {
        return {
          ok: false,
          reason: `bare table name '${tok.value}' is not bound on this endpoint: reference fact tables via {{TABLE_${tok.value}}} placeholders`,
        }
      }
      return {
        ok: false,
        reason: `disallowed table relation: ${relationText}`,
      }
    }
  }

  if (!options.allowIcuFunctions) {
    const icuVerdict = assertNoIcuOnlyDateFunctions(tokens, maskSqlLiterals(sql).toLowerCase())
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
 * blocks, double-quoted identifiers, and `--` / nested block comments while
 * preserving every offset, newline, and length so keyword, clause, and dialect
 * scans never match inside literals or quoted identifiers.
 */
export function maskSqlLiterals(sql: string): string {
  const out = sql.split('')
  const blank = (from: number, to: number): void => {
    for (let i = from; i < to && i < out.length; i++) {
      if (out[i] !== '\n' && out[i] !== '\r')
        out[i] = ' '
    }
  }
  scanSqlSpans(sql, (kind, start, end, contentStart, contentEnd) => {
    if (kind === 'string' || kind === 'identifier')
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

let tableReNames: WeakMap<RegExp, ReadonlySet<string>> | undefined

/**
 * Build the table-reference rewrite regex for a given set of logical table names.
 * Matches bare, quoted, or catalog/schema-qualified names (1 to 3 parts) and
 * `{{TABLE_<name>}}` placeholders after `FROM`, `JOIN`, `TABLE`, `PIVOT`,
 * `UNPIVOT`, optional `LATERAL`, opening parentheses, or a continuing comma.
 */
export function buildTableRe(names: readonly string[]): RegExp {
  tableReNames ??= new WeakMap()
  if (names.length === 0) {
    // eslint-disable-next-line regexp/no-empty-lookarounds-assertion -- empty table list intentionally matches nothing
    const empty = /(?!)/g
    tableReNames.set(empty, new Set())
    return empty
  }
  const alternatives = [...names]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|')
  const qualifier = '(?:(?:"[^"]+"|[A-Za-z_][\\w$]*)\\s*\\.\\s*){1,2}'
  const parenOrLateral = '(?:(?:\\(|\\b(?:LATERAL|ONLY)\\b)\\s*)*'
  const re = new RegExp(`(\\b(?:FROM|JOIN|TABLE|PIVOT|UNPIVOT|PIVOT_WIDER|PIVOT_LONGER)(?:\\s+${parenOrLateral}|\\s*\\(\\s*${parenOrLateral})|,\\s*${parenOrLateral})(${qualifier})?(?:"?(${alternatives})"?|\\{\\{TABLE_(${alternatives})\\}\\})(?=[\\s,;)]|$)`, 'gi')
  tableReNames.set(re, new Set(names.map(name => name.toLowerCase())))
  return re
}

interface TableRefHit {
  name: string
  replaceStart: number
  replaceEnd: number
  prefix: string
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

function isAliasedAfterToken(tokens: readonly SqlToken[], tableTokenIdx: number): boolean {
  const next = tokens[tableTokenIdx + 1]
  if (!next)
    return false
  if (next.kind === 'quoted_ident')
    return true
  if (next.kind !== 'word')
    return false
  if (next.value === 'as') {
    const afterAs = tokens[tableTokenIdx + 2]
    return afterAs !== undefined && (afterAs.kind === 'word' || afterAs.kind === 'quoted_ident')
  }
  return !Object.hasOwn(NON_ALIAS_KEYWORDS, next.value.toUpperCase())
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

function nearestSameDepthClauseKeyword(masked: string, index: number): string | null {
  let parenDepth = 0
  let bracketDepth = 0
  let braceDepth = 0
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
    if (c === '}') {
      braceDepth++
      i--
      continue
    }
    if (c === '{') {
      if (braceDepth === 0)
        return null
      braceDepth--
      i--
      continue
    }
    if (parenDepth === 0 && bracketDepth === 0 && braceDepth === 0 && /[A-Z_]/i.test(c)) {
      let start = i
      while (start > 0 && /[\w$]/.test(masked[start - 1]!))
        start--
      const word = masked.slice(start, i + 1).toUpperCase()
      if (Object.hasOwn(TABLE_LIST_STOP_KEYWORDS, word)) {
        const before = masked.slice(0, start).trimEnd()
        if (before.endsWith('.') || /\bas$/i.test(before)) {
          i = start - 1
          continue
        }
        if (word === 'FROM' && /\bdistinct$/i.test(before)) {
          i = start - 1
          continue
        }
        if (word === 'VALUES' && before !== '' && !before.endsWith('(') && !/\b(?:union|intersect|except|all|distinct)$/i.test(before)) {
          i = start - 1
          continue
        }
        if (word === 'WITH' && before !== '' && !before.endsWith('(') && !before.endsWith(';')) {
          i = start - 1
          continue
        }
        return word
      }
      i = start - 1
      continue
    }
    i--
  }
  return null
}

function scanTableRefsFromTokens(sql: string, names: ReadonlySet<string>): TableRefHit[] {
  if (names.size === 0)
    return []
  const tokens = tokenizeSql(sql)
  const ctes = findCteScopes(tokens)
  const hits: TableRefHit[] = []
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!
    let name: string
    let isPlaceholder = false
    if (tok.kind === 'placeholder') {
      if (!tok.raw.startsWith('TABLE_'))
        continue
      name = tok.raw.slice('TABLE_'.length)
      if (!names.has(name.toLowerCase()))
        continue
      isPlaceholder = true
    }
    else if (tok.kind === 'word' || tok.kind === 'quoted_ident') {
      if (!names.has(tok.value))
        continue
      name = tok.raw
    }
    else {
      continue
    }

    const pos = tableTokenInfo(tokens, i)
    if (!pos.isTable)
      continue
    if (!pos.qualified && !isPlaceholder && isShadowedByCte(ctes, name.toLowerCase(), i))
      continue

    const aliased = isAliasedAfterToken(tokens, i)
    const prevBeforeFirst = tokens[pos.firstTokenIdx - 1]
    const replaceFirstIdx = prevBeforeFirst && prevBeforeFirst.kind === 'word' && prevBeforeFirst.value === 'only'
      ? pos.firstTokenIdx - 1
      : pos.firstTokenIdx
    if (pos.leadKeyword === 'table' && pos.leadTokenIdx >= 0) {
      const leadTok = tokens[pos.leadTokenIdx]!
      const between = sql.slice(leadTok.end, tokens[replaceFirstIdx]!.start)
      hits.push({
        name,
        replaceStart: leadTok.start,
        replaceEnd: tok.end,
        prefix: `SELECT * FROM${between}`,
        aliased,
      })
    }
    else {
      hits.push({
        name,
        replaceStart: tokens[replaceFirstIdx]!.start,
        replaceEnd: tok.end,
        prefix: '',
        aliased,
      })
    }
  }
  return hits
}

function scanTableRefs(sql: string, tableRe: RegExp): TableRefHit[] {
  const registeredNames = tableReNames?.get(tableRe)
  if (registeredNames !== undefined)
    return scanTableRefsFromTokens(sql, registeredNames)

  const masked = maskSqlLiterals(sql)
  const tokens = tokenizeSql(sql)
  const ctes = findCteScopes(tokens)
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
    const name = (m[3] ?? m[4])!
    const qualified = Boolean(m[2])
    const isPlaceholder = m[4] !== undefined
    const alias = aliasAfter(masked, m.index + m[0].length)
    itemEnd = alias.end
    const tokIdx = tokens.findIndex(tok => tok.start >= m.index && tok.end <= m.index + m[0].length && tok.value === name.toLowerCase())
    if (!qualified && !isPlaceholder && tokIdx >= 0 && isShadowedByCte(ctes, name.toLowerCase(), tokIdx))
      continue
    const prefix = /^table\s+/i.test(lead) ? lead.replace(/^table\s+/i, 'SELECT * FROM ') : lead
    hits.push({ name, replaceStart: m.index, replaceEnd: m.index + m[0].length, prefix, aliased: alias.aliased })
  }
  return hits
}

/** Tables a query references, lowercased, in first-seen order. */
export function findTableRefs(sql: string, tableRe: RegExp): string[] {
  const out = new Set<string>()
  for (const hit of scanTableRefs(sql, tableRe))
    out.add(hit.name.toLowerCase())
  return [...out]
}

/**
 * Rewrite every logical table reference to a concrete view name and optional
 * date-window subquery, preserving caller aliases and re-attaching `AS "<table>"`
 * when unaliased so bare qualifiers (`pages.clicks`) keep resolving.
 * Unqualified references shadowed by an in-scope CTE are left untouched.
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
  for (const hit of scanTableRefs(sql, tableRe)) {
    const lower = hit.name.toLowerCase()
    referenced.add(lower)
    const view = `"${viewFor(lower)}"`
    const period = periodFor?.(lower)
    const source = period ? `(SELECT * FROM ${view} WHERE date BETWEEN DATE '${period.start}' AND DATE '${period.end}')` : view
    const relation = `${hit.prefix}${source}`
    out += sql.slice(last, hit.replaceStart) + (hit.aliased ? relation : `${relation} AS "${hit.name}"`)
    last = hit.replaceEnd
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

const ICU_DIALECT_RE = /\bCAST\s*\(\s*now\s*\(\s*\)\s+AS\s+DATE\s*\)|\bnow\s*\(\s*\)\s*::\s*DATE\b|\bCURRENT_DATE\s*([+-])\s*(\d{1,6})(?![\w.])(?!\s*[*/%^])|\bCURRENT_DATE\b|\btoday\s*\(\s*\)|\bcurrent_localtimestamp\b\s*(?:\(\s*\))?|\bnow\s*\(\s*\)(?!\s*::\s*TIMESTAMP\b)|\bcurrent_timestamp\b\s*(?:\(\s*\))?/gi

function portableSpelling(m: RegExpExecArray): string {
  if (m[1] && m[2])
    return `((${NOW_DATE} ${m[1]} INTERVAL ${m[2]} DAY)::DATE)`
  const token = m[0].replace(/\s+/g, '').toLowerCase()
  if (token === 'now()' || token.startsWith('current_timestamp') || token.startsWith('current_localtimestamp'))
    return `(${NOW_TIMESTAMP})`
  return `(${NOW_DATE})`
}

/**
 * Rewrite DuckDB date/time idioms that fail on icu-less or WASM builds into
 * the portable `now()::TIMESTAMP::DATE` / `now()::TIMESTAMP` forms.
 * Literal-safe, comment-safe, alias/qualifier-safe, and idempotent.
 */
export function normalizeEngineDialect(sql: string): string {
  const masked = maskSqlLiterals(sql)
  return rewriteOutsideSqlLiterals(sql, ICU_DIALECT_RE, (m) => {
    if (!m[0].includes('(')) {
      const before = masked.slice(0, m.index).trimEnd()
      if (before.endsWith('.') || /\bas$/i.test(before))
        return m[0]
    }
    return portableSpelling(m)
  }, masked)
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
