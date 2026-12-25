/**
 * The one check for SQL that only reads, for every place that runs SQL from a
 * caller. `assertSafeSql` adds the list of known tables.
 *
 * It refuses on doubt. It must not be the only wall: lock the engine too, with
 * no external access and only the files of the query. Never change text after
 * this check. Change it first, and check the result.
 *
 * What a word means depends on where it stands. `version(` is a call, and
 * `WITH version(a) AS (…)` names a table. `FROM` starts a list of tables, and
 * `AS from` is a name. The walk below follows the grammar of DuckDB 2.0.1, and
 * the tests compare it with DuckDB's parse tree.
 */
import type { SqlToken } from './sql-scanner'
import { scanSql } from './sql-scanner'

export interface SqlInspection {
  /** Every name that is called, `name(`. */
  functions: Set<string>
  /** Functions that are called as a table. */
  tableFunctions: Set<string>
  /** Tables that are read by name and are not a CTE of the statement. */
  relations: Set<string>
  /** Tables of the engine itself. A CTE with such a name does not hide it. */
  systemRelations: Set<string>
  /** `FROM '…'`: DuckDB opens the text as a file. */
  readsStringAsTable: boolean
  /** `FROM "a/b.csv"` and `FROM data.csv`: DuckDB opens a name with a dot as a file too. */
  fileRelations: Set<string>
  /** The first word of a statement that is not a query, such as `INSERT` in the body of a CTE. */
  otherStatement: string | null
}

export type SqlCheck
  = | { ok: true, relations: Set<string> }
    | { ok: false, reason: string }

export interface SqlCheckOptions {
  /** The only files that `read_parquet` may name. Without it, `read_parquet` is refused like every file reader. */
  readableFiles?: ReadonlySet<string>
}

// Functions that read files, settings or the catalog, that run SQL from text, or that wait.
// A list of the good ones would hold about a thousand names. The tests call every function of
// the engine that this list lets through, and fail when one tells something about the engine.
// A function that is called as a table must be in SAFE_TABLE_FUNCTIONS, so this list need not name those.
const BANNED_FUNCTIONS = new Set([
  'check_peg_parser',
  'checkpoint',
  'current_catalog',
  'current_connection_id',
  'current_database',
  'current_query',
  'current_query_id',
  'current_schema',
  'current_schemas',
  'current_setting',
  'current_transaction_id',
  'force_checkpoint',
  'format_type',
  'get_block_size',
  'getenv',
  'getvariable',
  'glob',
  'inet_client_addr',
  'inet_client_port',
  'inet_server_addr',
  'inet_server_port',
  'json_deserialize_sql',
  'json_execute_serialized_sql',
  'json_serialize_plan',
  'json_serialize_sql',
  'load_aws_credentials',
  'query',
  'query_table',
  'setvariable',
  'sleep',
  'sleep_ms',
  'sniff_csv',
  'temp_directory',
  'txid_current',
  'version',
  'which_secret',
  'write_log',
])
const BANNED_FUNCTION_PREFIX = /^(?:read|parquet|duckdb|pragma|pg|show|enable|disable|sqlite|postgres|mysql|iceberg|delta|s3|http|aws|azure|gcs|_)_/
const SAFE_PG_FUNCTIONS = new Set(['pg_size_pretty', 'pg_typeof'])

const SAFE_TABLE_FUNCTIONS = new Set([
  'generate_series',
  'json_each',
  'json_tree',
  'range',
  'repeat',
  'repeat_row',
  'unnest',
])
/** These read the table that their first argument names, so that name is a table of the statement. */
const FUNCTIONS_OF_A_TABLE = new Set(['histogram', 'histogram_values'])
/** DuckDB reads that argument as SQL once more, so quotes and dots inside the name would name another table. */
const PLAIN_TABLE_NAME = /^[^\s"'`.\\]+$/

// The schemas and views that every DuckDB session has. A caller's own `pg_totals` is fine.
const SYSTEM_CATALOG_NAMES = new Set([
  'duckdb_columns',
  'duckdb_constraints',
  'duckdb_databases',
  'duckdb_indexes',
  'duckdb_logs',
  'duckdb_schemas',
  'duckdb_secrets',
  'duckdb_settings',
  'duckdb_tables',
  'duckdb_types',
  'duckdb_views',
  'information_schema',
  'pg_am',
  'pg_attrdef',
  'pg_attribute',
  'pg_catalog',
  'pg_class',
  'pg_collation',
  'pg_constraint',
  'pg_database',
  'pg_depend',
  'pg_description',
  'pg_enum',
  'pg_index',
  'pg_indexes',
  'pg_namespace',
  'pg_prepared_statements',
  'pg_proc',
  'pg_sequence',
  'pg_sequences',
  'pg_settings',
  'pg_tables',
  'pg_tablespace',
  'pg_type',
  'pg_views',
  'pragma_database_list',
  'sqlite_master',
  'sqlite_schema',
  'sqlite_temp_master',
  'sqlite_temp_schema',
])

const READ_PARQUET_OPTIONS = new Set([
  'binary_as_string',
  'file_row_number',
  'filename',
  'hive_partitioning',
  'hive_types_autocast',
  'union_by_name',
])

// Words that start a query. DuckDB takes no other statement in brackets, but a CTE can hold `INSERT` and `COPY`.
const QUERY_START_KEYWORDS = new Set(['select', 'with', 'values', 'from', 'table'])
// Reserved words of statements that DuckDB does take as a subquery. As a name they need `AS` or quotes.
const OTHER_STATEMENT_KEYWORDS = new Set(['describe', 'pivot', 'pivot_longer', 'pivot_wider', 'show', 'summarize', 'unpivot'])
const TABLE_START_KEYWORDS = new Set(['from', 'join', 'table'])
const TABLE_MODIFIERS = new Set(['lateral', 'only'])
const SET_OPERATORS = new Set(['except', 'intersect', 'union'])
// Reserved words that end the list of tables. `values` and `set` can be an alias, so they do not.
const CLAUSE_END_KEYWORDS = new Set([
  ...SET_OPERATORS,
  'fetch',
  'for',
  'from',
  'group',
  'having',
  'into',
  'limit',
  'offset',
  'order',
  'qualify',
  'returning',
  'select',
  'where',
  'window',
])
// `main.pages` and `memory.main.pages` are a table of the session. Any other qualified name can only be a file.
const SESSION_SCHEMAS = new Set(['main', 'memory', 'temp'])
const CLOSING_BRACKETS: Record<string, string> = { '(': ')', '[': ']', '{': '}' }
/** The time that DuckDB needs to plan nested lists and joins grows fast with their depth. Real queries stay far below this. */
const MAX_BRACKET_DEPTH = 100
/** DuckDB plans the body of a lambda twice, so each level inside another doubles the work. */
const MAX_LAMBDA_DEPTH = 8

function isBannedFunction(name: string): boolean {
  return BANNED_FUNCTIONS.has(name) || name.endsWith('_scan')
    || (BANNED_FUNCTION_PREFIX.test(name) && !SAFE_PG_FUNCTIONS.has(name))
}

function isWord(token: SqlToken | undefined, word: string): boolean {
  return token?.kind === 'word' && token.value === word
}

function isOperator(token: SqlToken | undefined, operator: string): boolean {
  return token?.kind === 'operator' && token.value === operator
}

function isIdentifier(token: SqlToken | undefined): boolean {
  return token?.kind === 'word' || token?.kind === 'name'
}

function opensBracket(token: SqlToken | undefined): boolean {
  return token?.kind === 'operator' && token.value in CLOSING_BRACKETS
}

interface Statement {
  tokens: readonly SqlToken[]
  /** For each opening bracket, the index of the bracket that closes it. */
  closing: ReadonlyMap<number, number>
  bracketsMatch: boolean
  depth: number
  /** The most lambdas, each inside the body or the arguments of another. */
  lambdaDepth: number
}

/** After `AS` and after a dot, every word is a name: `SELECT 1 AS from FROM pages`. */
function namesAsNames(tokens: readonly SqlToken[]): SqlToken[] {
  const out = [...tokens]
  for (let i = 0; i < out.length - 1; i++) {
    const next = out[i + 1]!
    if (next.kind === 'word' && (isWord(out[i], 'as') || isOperator(out[i], '.')))
      out[i + 1] = { ...next, kind: 'name' }
  }
  return out
}

function readStatement(sql: readonly SqlToken[]): Statement {
  const tokens = namesAsNames(sql)
  const closing = new Map<number, number>()
  const open: Array<{ index: number, lambda: boolean, innerLambdas: number }> = []
  let bracketsMatch = true
  let depth = 0
  let lambdaDepth = 0
  for (const [index, token] of tokens.entries()) {
    const level = open.at(-1)
    if (opensBracket(token)) {
      open.push({ index, lambda: false, innerLambdas: 0 })
      depth = Math.max(depth, open.length)
    }
    else if (isOperator(token, ')') || isOperator(token, ']') || isOperator(token, '}')) {
      open.pop()
      if (!level || CLOSING_BRACKETS[tokens[level.index]!.value] !== token.value) {
        bracketsMatch = false
        continue
      }
      closing.set(level.index, index)
      const lambdas = level.innerLambdas + Number(level.lambda)
      lambdaDepth = Math.max(lambdaDepth, lambdas)
      const outer = open.at(-1)
      if (outer)
        outer.innerLambdas = Math.max(outer.innerLambdas, lambdas)
    }
    else if (level && (isWord(token, 'lambda')
      || (isOperator(token, '-') && isOperator(tokens[index + 1], '>') && tokens[index + 1]!.start === token.end)
      || (isWord(token, 'for') && isOperator(tokens[level.index], '[')))) {
      // `lambda x: …`, `x -> …`, and the list `[… for x in …]`, which is a lambda too.
      level.lambda = true
    }
  }
  return { tokens, closing, bracketsMatch: bracketsMatch && open.length === 0, depth, lambdaDepth }
}

/** The CTE names of one query level. A linked list, so that a level costs nothing when it adds none. */
interface CteScope {
  names: Set<string>
  /** The names exist from this token on. */
  from: number
  outer: CteScope | null
}

function hasCte(scope: CteScope | null, name: string, at: number): boolean {
  for (let level = scope; level; level = level.outer) {
    if (at >= level.from && level.names.has(name))
      return true
  }
  return false
}

type InspectMode = 'expression' | 'table' | 'after-table' | 'join-condition'

/** Walks a statement once, and tells where each name stands. */
function inspectStatement(statement: Statement): SqlInspection {
  const { tokens } = statement
  const found: SqlInspection = {
    functions: new Set(),
    tableFunctions: new Set(),
    relations: new Set(),
    systemRelations: new Set(),
    readsStringAsTable: false,
    fileRelations: new Set(),
    otherStatement: null,
  }
  // `version(a)` in `WITH version(a) AS (…)` and in `FROM pages AS version(a)` is a name with a list of columns.
  const columnLists = new Set<number>()

  const closingBracket = (open: number, end: number): number => Math.min(statement.closing.get(open) ?? end, end)
  const firstWord = (start: number, end: number): SqlToken | undefined => {
    let i = start
    while (i < end && isOperator(tokens[i], '('))
      i++
    return i < end ? tokens[i] : undefined
  }
  const startsQuery = (start: number, end: number): boolean => {
    const first = firstWord(start, end)
    return first?.kind === 'word' && QUERY_START_KEYWORDS.has(first.value)
  }
  const expectQuery = (start: number, end: number): void => {
    if (!startsQuery(start, end))
      found.otherStatement ??= firstWord(start, end)?.value ?? ''
  }
  const isColumnList = (open: number, close: number): boolean => {
    for (let i = open + 1; i < close; i += 2) {
      if (!isIdentifier(tokens[i]) || (i + 1 < close && !isOperator(tokens[i + 1], ',')))
        return false
    }
    return close > open + 1
  }

  /** Records the table whose name starts at `start`, and returns the index after the name. */
  function readTableName(start: number, end: number, ctes: CteScope | null): { next: number, name: string, path: readonly string[] } {
    const path = [tokens[start]!.value]
    let i = start + 1
    while (i + 1 < end && isOperator(tokens[i], '.')) {
      path.push(tokens[i + 1]!.value)
      found.readsStringAsTable ||= tokens[i + 1]!.kind === 'string'
      i += 2
    }
    const name = path.at(-1)!
    if (isOperator(tokens[i], '('))
      return { next: i, name, path }
    const system = path.find(part => SYSTEM_CATALOG_NAMES.has(part))
    if (system !== undefined)
      found.systemRelations.add(system)
    if (path.length > 1 || !hasCte(ctes, name, start)) {
      found.relations.add(name)
      if (path.slice(0, -1).some(part => !SESSION_SCHEMAS.has(part)) || name.includes('.'))
        found.fileRelations.add(path.join('.'))
    }
    return { next: i, name, path }
  }

  /** `histogram(pages, clicks)` reads `pages`. Records it, and tells if the first argument is a plain table name. */
  function readTableArgument(open: number, close: number, ctes: CteScope | null): boolean {
    if (!isIdentifier(tokens[open + 1]))
      return false
    const { next, path } = readTableName(open + 1, close + 1, ctes)
    return isOperator(tokens[next], ',') && path.every(part => PLAIN_TABLE_NAME.test(part))
  }

  /** An argument list is an expression too, and its FROM is syntax: `extract(year FROM date)`. */
  function inspectBracket(open: number, end: number, ctes: CteScope | null): number {
    const close = closingBracket(open, end)
    if (isOperator(tokens[open], '(') && startsQuery(open + 1, close)) {
      inspectRange(open + 1, close, ctes, 'expression')
    }
    else {
      for (let i = open + 1; i < close; i++) {
        if (opensBracket(tokens[i]))
          i = inspectBracket(i, close, ctes) - 1
      }
    }
    return close + 1
  }

  /**
   * Where the recursive part of a CTE starts: after its last UNION. Only there is
   * its own name the CTE. Before it, DuckDB reads a table with that name, and with
   * `UNION BY NAME` it does so in the whole body.
   */
  function recursivePart(start: number, end: number): number {
    if (isOperator(tokens[start], '(') && closingBracket(start, end) === end - 1)
      return recursivePart(start + 1, end - 1)
    let last = Number.POSITIVE_INFINITY
    for (let i = start; i < end; i++) {
      const token = tokens[i]!
      if (opensBracket(token))
        i = closingBracket(i, end)
      else if (isWord(token, 'union'))
        last = tokens.slice(i + 1, i + 4).some((next, at, words) => isWord(next, 'by') && isWord(words[at + 1], 'name')) ? Number.POSITIVE_INFINITY : i
      else if (isWord(token, 'except'))
        last = Number.POSITIVE_INFINITY
    }
    return last
  }

  /** `WITH a AS (…), b(x) AS (…)`. Adds each name after its own body, and returns the index after the list. */
  function inspectCtes(start: number, end: number, ctes: CteScope): number {
    let i = start + 1
    const recursive = isWord(tokens[i], 'recursive')
    if (recursive)
      i++
    while (i < end && isIdentifier(tokens[i])) {
      const { value: name } = tokens[i]!
      if (isOperator(tokens[i + 1], '(')) {
        const close = closingBracket(i + 1, end)
        if (isColumnList(i + 1, close) && isWord(tokens[close + 1], 'as'))
          columnLists.add(i)
        i = close + 1
      }
      else {
        i++
      }
      // `AS`, `AS MATERIALIZED` or `AS NOT MATERIALIZED`. The walk calls a word after AS a name.
      while (i < end && isIdentifier(tokens[i]) && ['as', 'materialized', 'not'].includes(tokens[i]!.value))
        i++
      if (!isOperator(tokens[i], '('))
        break
      const close = closingBracket(i, end)
      expectQuery(i + 1, close)
      const own: CteScope = { names: new Set([name]), from: recursive ? recursivePart(i + 1, close) : Number.POSITIVE_INFINITY, outer: ctes }
      inspectBracket(i, end, own)
      ctes.names.add(name)
      i = close + 1
      if (isWord(tokens[i], 'using') && isWord(tokens[i + 1], 'key') && isOperator(tokens[i + 2], '('))
        i = closingBracket(i + 2, end) + 1
      if (!isOperator(tokens[i], ','))
        break
      i++
    }
    expectQuery(i, end)
    return i
  }

  /** Reads one query level. A bracket is a level of its own. */
  function inspectRange(start: number, end: number, outerCtes: CteScope | null, startMode: InspectMode): void {
    const ctes: CteScope = { names: new Set(), from: 0, outer: outerCtes }
    let i = startMode === 'expression' && isWord(tokens[start], 'with') ? inspectCtes(start, end, ctes) : start
    let mode = startMode
    while (i < end) {
      const token = tokens[i]!

      if (mode === 'table') {
        if (token.kind === 'word' && TABLE_MODIFIERS.has(token.value)) {
          i++
        }
        else if ((isIdentifier(token) || token.kind === 'string') && isOperator(tokens[i + 1], ':')) {
          // A prefix alias, `FROM name: table`. The table is still to come.
          i += 2
        }
        else if (token.kind === 'word' && CLAUSE_END_KEYWORDS.has(token.value)) {
          // A reserved word is never a table. Read it again as the word it is.
          mode = 'expression'
        }
        else {
          mode = 'after-table'
          if (token.kind === 'string') {
            found.readsStringAsTable = true
            i++
          }
          else if (isOperator(token, '(')) {
            // `((SELECT 1) AS a JOIN b)` starts with a bracket and is a table, so only a word can start a query here.
            const close = closingBracket(i, end)
            const query = !isOperator(tokens[i + 1], '(') && startsQuery(i + 1, close)
            inspectRange(i + 1, close, ctes, query ? 'expression' : 'table')
            i = close + 1
          }
          else if (isIdentifier(token) && !isWord(token, 'values')) {
            const { next, name } = readTableName(i, end, ctes)
            i = next
            if (isOperator(tokens[i], '(')) {
              const close = closingBracket(i, end)
              // DuckDB never returns from `summary(table)`. It needs a subquery.
              const known = FUNCTIONS_OF_A_TABLE.has(name)
                ? readTableArgument(i, close, ctes)
                : name === 'summary' && startsQuery(i + 1, close)
              if (!known)
                found.tableFunctions.add(name)
            }
          }
          else {
            // `VALUES (…)`, and a `{{TABLE_name}}` placeholder.
            i = opensBracket(token) ? inspectBracket(i, end, ctes) : i + 1
          }
        }
        continue
      }

      if (opensBracket(token)) {
        i = inspectBracket(i, end, ctes)
        continue
      }
      if (token.kind === 'word' && SET_OPERATORS.has(token.value)) {
        let next = i + 1
        while (['all', 'by', 'distinct', 'name'].includes(tokens[next]?.value ?? ''))
          next++
        if (isWord(tokens[next], 'desc'))
          found.otherStatement ??= 'desc'
      }
      if (isWord(token, 'from') && isWord(tokens[i - 1], 'distinct') && (isWord(tokens[i - 2], 'is') || isWord(tokens[i - 2], 'not'))) {
        // `a IS DISTINCT FROM b` compares two values, also in a join condition.
        i++
      }
      else if (mode === 'expression') {
        if (token.kind === 'word' && TABLE_START_KEYWORDS.has(token.value))
          mode = 'table'
        i++
      }
      else if (token.kind === 'word' && CLAUSE_END_KEYWORDS.has(token.value)) {
        mode = 'expression'
      }
      else {
        if (isWord(token, 'join') || isOperator(token, ','))
          mode = 'table'
        else if (isWord(token, 'on'))
          mode = 'join-condition'
        else if (mode === 'after-table' && isIdentifier(token) && isOperator(tokens[i + 1], '(') && isColumnList(i + 1, closingBracket(i + 1, end)))
          columnLists.add(i)
        i++
      }
    }
  }

  // One level of brackets is one call. `checkReadOnlySql` refuses the deeper text.
  if (statement.depth <= MAX_BRACKET_DEPTH)
    inspectRange(0, tokens.length, null, 'expression')
  for (const [index, token] of tokens.entries()) {
    if (isIdentifier(token) && isOperator(tokens[index + 1], '(') && !columnLists.has(index))
      found.functions.add(token.value)
    // `desc` ends an ORDER BY term, and at the start of a bracket it is DESCRIBE.
    if (token.kind === 'word' && (OTHER_STATEMENT_KEYWORDS.has(token.value) || (token.value === 'desc' && isOperator(tokens[index - 1], '('))))
      found.otherStatement ??= token.value
  }
  return found
}

/** The tables, files and functions that a statement names. */
export function inspectSql(sql: string): SqlInspection {
  return inspectStatement(readStatement(scanSql(sql).filter(token => token.kind !== 'comment' && token.kind !== 'unicode-space')))
}

/** The text of a plain `'…'` literal. Every other string spelling is null. */
export function plainStringValue(token: SqlToken | undefined): string | null {
  return token?.kind === 'string' && token.closed && token.value.startsWith('\'')
    ? token.value.slice(1, -1).replaceAll('\'\'', '\'')
    : null
}

/**
 * The first argument of each `read_parquet(` call must be a file of the request,
 * or a list of them, written as plain strings. An expression could name another file.
 */
function readParquetReason(tokens: readonly SqlToken[], readableFiles: ReadonlySet<string>): string | null {
  const wrong = 'read_parquet may name only the files of this request'
  for (const [index, token] of tokens.entries()) {
    if (!isIdentifier(token) || token.value !== 'read_parquet')
      continue
    let i = index + 1
    if (!isOperator(tokens[i], '('))
      return wrong
    i++
    const list = isOperator(tokens[i], '[')
    if (list)
      i++
    for (;;) {
      const file = plainStringValue(tokens[i])
      if (file === null || !readableFiles.has(file))
        return wrong
      i++
      if (!list || !isOperator(tokens[i], ','))
        break
      i++
    }
    if (list) {
      if (!isOperator(tokens[i], ']'))
        return wrong
      i++
    }
    while (isOperator(tokens[i], ',')) {
      const option = tokens[i + 1]
      if (!isIdentifier(option) || !READ_PARQUET_OPTIONS.has(option!.value) || !isOperator(tokens[i + 2], '=')
        || !(isWord(tokens[i + 3], 'true') || isWord(tokens[i + 3], 'false'))) {
        return 'disallowed read_parquet option'
      }
      i += 4
    }
    if (!isOperator(tokens[i], ')'))
      return wrong
  }
  return null
}

/** One SELECT or WITH statement that reads named tables, and no file, setting or catalog. */
export function checkReadOnlySql(sql: string, options: SqlCheckOptions = {}): SqlCheck {
  const refuse = (reason: string): SqlCheck => ({ ok: false, reason })
  // The engine takes a C string, so it stops at a NUL that this check would read past.
  if (sql.includes('\0'))
    return refuse('disallowed NUL character')

  const all = scanSql(sql)
  const tokens = all.filter(token => token.kind !== 'comment')
  const [first] = tokens
  if (!first)
    return refuse('empty query')
  if (all.some(token => !token.closed))
    return refuse('a string, quoted name or comment has no end')
  if (tokens.some(token => token.kind === 'unicode-space'))
    return refuse('disallowed space character')
  if (tokens.some((token, index) => isOperator(token, ';') && index < tokens.length - 1 && !isOperator(tokens[index + 1], ';')))
    return refuse('only a single statement is allowed')
  if (!isWord(first, 'select') && !isWord(first, 'with'))
    return refuse('only SELECT / WITH queries are allowed')
  const statement = readStatement(tokens)
  if (!statement.bracketsMatch)
    return refuse('the parentheses do not match')
  if (statement.depth > MAX_BRACKET_DEPTH)
    return refuse(`more than ${MAX_BRACKET_DEPTH} nested parentheses`)
  if (statement.lambdaDepth > MAX_LAMBDA_DEPTH)
    return refuse(`more than ${MAX_LAMBDA_DEPTH} nested lambdas`)

  const found = inspectStatement(statement)
  const readsFiles = options.readableFiles !== undefined
  for (const name of found.functions) {
    if (isBannedFunction(name) && !(readsFiles && name === 'read_parquet'))
      return refuse(`disallowed function: ${name}()`)
  }
  for (const name of found.tableFunctions) {
    if (name === 'summary')
      return refuse('summary() needs a subquery: summary((SELECT * FROM pages))')
    if (FUNCTIONS_OF_A_TABLE.has(name))
      return refuse(`${name}() needs a table name and a column: ${name}(pages, clicks)`)
    if (!SAFE_TABLE_FUNCTIONS.has(name) && !(readsFiles && name === 'read_parquet'))
      return refuse(`disallowed function: ${name}()`)
  }
  const wrongFile = readsFiles ? readParquetReason(tokens, options.readableFiles!) : null
  if (wrongFile)
    return refuse(wrongFile)
  if (found.readsStringAsTable)
    return refuse('disallowed string literal table source')
  // The walk finds each table. These names have no other use, so look for them everywhere too. A column can be called `pg_type`.
  const [systemRelation = tokens.find(token => isIdentifier(token) && SYSTEM_CATALOG_NAMES.has(token.value) && (token.value === 'pg_catalog' || !token.value.startsWith('pg_')))?.value] = found.systemRelations
  if (systemRelation !== undefined)
    return refuse(`disallowed system relation: ${systemRelation}`)
  const [file] = found.fileRelations
  if (file !== undefined)
    return refuse(`disallowed table relation: ${file}`)
  if (found.otherStatement !== null)
    return refuse(found.otherStatement ? `disallowed keyword: ${found.otherStatement}` : 'only SELECT / WITH queries are allowed')
  return { ok: true, relations: found.relations }
}
