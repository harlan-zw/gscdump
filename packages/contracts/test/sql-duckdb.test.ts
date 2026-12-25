import type { SqlToken } from '../src/sql-scanner'
import { Buffer } from 'node:buffer'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { DuckDBInstance } from '@duckdb/node-api'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checkReadOnlySql, inspectSql } from '../src/sql-guard'
import { mapSqlCode, replaceUnicodeSpaces, scanSql, trimStatementEnd } from '../src/sql-scanner'

type Connection = Awaited<ReturnType<DuckDBInstance['connect']>>

let instance: DuckDBInstance
let conn: Connection

beforeAll(async () => {
  instance = await DuckDBInstance.create(':memory:')
  conn = await instance.connect()
})

afterAll(() => {
  conn.closeSync()
  instance.closeSync()
})

async function readRows(sql: string, param: string): Promise<unknown[][]> {
  const statement = await conn.prepare(sql)
  try {
    statement.bindVarchar(1, param)
    return (await statement.runAndReadAll()).getRowsJS() as unknown[][]
  }
  finally {
    statement.destroySync()
  }
}

/**
 * One spelling for both sides. DuckDB joins operator characters, so each one counts
 * alone. They have no offset: DuckDB reports a wrong one for an operator after a lone `$`.
 */
async function engineTokens(sql: string): Promise<string[]> {
  const rows = await readRows('SELECT start, token_type, word FROM sql_tokenize($1)', sql)
  return rows.flatMap(([start, type, word]) => {
    const text = String(word)
    if (type === 'COMMENT')
      return []
    if (type === 'OPERATOR' || type === 'TERMINATOR')
      return [...text].map(char => `operator ${char}`)
    // The type comes from the highlighter, which can call an open string a word.
    const kind = /^(?:[benx]?'|\$)/i.test(text) ? 'string' : /^["`]/.test(text) ? 'name' : type === 'NUMBER_LITERAL' ? 'number' : 'word'
    return [`${kind} ${start} ${text}`]
  })
}

function ownTokens(sql: string): string[] {
  return scanSql(sql)
    .filter((token: SqlToken) => token.kind !== 'comment')
    .map(({ kind, start, end }) => kind === 'operator'
      ? `operator ${sql.slice(start, end)}`
      : `${kind} ${Buffer.byteLength(sql.slice(0, start))} ${sql.slice(start, end)}`)
}

interface Parsed {
  functions: string[]
  tables: string[]
  tableFunctions: string[]
}

/**
 * What DuckDB's own parser finds, or null when it refuses the text.
 * `other` is a statement that DuckDB takes and that is not a SELECT.
 */
async function parse(sql: string): Promise<Parsed | 'other' | null> {
  const [[json]] = await readRows('SELECT json_serialize_sql($1)', sql) as [[string]]
  const tree = JSON.parse(json) as { error: boolean, statements?: unknown[] }
  if (tree.error)
    return conn.extractStatements(sql).then(() => 'other' as const, () => null)
  const parsed: Parsed = { functions: [], tables: [], tableFunctions: [] }
  let other = false
  const visit = (node: unknown, asTable = false): void => {
    if (Array.isArray(node))
      return node.forEach(child => visit(child))
    if (typeof node !== 'object' || node === null)
      return
    const record = node as Record<string, unknown>
    // A CTE and a subquery can hold a statement that is not a query.
    if (typeof record.type === 'string' && /_QUERY_NODE$|^SHOW_REF$|^PIVOT$/.test(record.type))
      other = true
    if (record.type === 'BASE_TABLE')
      parsed.tables.push([record.catalog_name, record.schema_name, record.table_name].filter(Boolean).join('.').toLowerCase())
    if (record.type === 'FUNCTION' && record.is_operator !== true) {
      const name = String(record.function_name).toLowerCase()
      parsed.functions.push(name)
      if (asTable)
        parsed.tableFunctions.push(name)
      // These read the table that their first argument names.
      if (asTable && name.startsWith('histogram')) {
        const [source] = record.arguments as Array<{ expression: { column_names?: string[] } }>
        parsed.tables.push(source?.expression.column_names?.join('.').toLowerCase() ?? '?')
      }
    }
    for (const [key, child] of Object.entries(record))
      visit(child, record.type === 'TABLE_FUNCTION' && key === 'function')
  }
  visit(tree.statements)
  return other ? 'other' : parsed
}

/** A small generator with a fixed seed, so a failure repeats. */
function random(seed: number) {
  let state = seed
  const next = (limit: number) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7FFFFFFF
    return Math.floor(state / 65536) % limit
  }
  return { next, pick: <T>(list: readonly T[]): T => list[next(list.length)]! }
}

const HARD_TEXTS = [
  'SELECT 1 AS é$$, (SELECT 2) AS b$$',
  'SELECT 1 AS 日本$$, 2 AS b$$',
  'SELECT 1 AS a\u0301$$, 2 AS b$$',
  'SELECT 1 AS \u0301$$, 2 AS b$$',
  'SELECT 1 AS 😀$$, 2 AS b$$',
  'SELECT 1 AS x\u2028$$, 2 AS y\u2028$$',
  'SELECT 1 AS x\u0085$$, 2 AS y\u0085$$',
  'SELECT 1 AS x\u200C$$, 2 AS y\u200C$$',
  'SELECT 1 AS x\u0001$$, 2 AS y\u007F$$',
  'SELECT a$b$c, a$$b$$c, $1, $x, $$a$$, $t$ $$ $u$ $t$, $é$ x $é$, $_1$ y $_1$',
  'SELECT $1$$, 2, $$, $a$$ $ $a $a$',
  'SELECT 1$$a$$, 1a$$b$$, 1_000$$c$$, 1_a$$d$$, 0x1F$$e$$, 1e$$f$$',
  'SELECT 1 AS `\'`, 2 AS `\'`, 3 AS `$$`, 4 AS `$$`, 5 AS `a``b`, 6 AS "`", 7 AS `"`',
  'SELECT "a""b", "\'", "$$", "--", "/*", ""',
  'SELECT E\'a\\\'b\', e\'\\\\\', E\'a\'\'b\', E\'\\\\\\\'\' , \'\\\', \'x\'',
  'SELECT eE\'a\\\', \'b\', éE\'a\\\', \'b\', _e\'a\\\', \'b\', $1E\'a\\\'b\'',
  'SELECT 1E\'a\\\'b\', 1e\'\\\'\', 1.E\'\\\'\', 1e5E\'\\\'\', 1ee\'\\\', \'b\', .5e\'\\\'\'',
  'SELECT U&\'\\0041\', U&"a\\0042", x\'41\', X\'\', B\'01\', N\'a\\\', n\'b\'',
  'SELECT /* a /* b */ c */ 1 /*/**/*/ - /**/ 2 /* \' */ /* " */ /* $$ */',
  'SELECT 1 -- \' \r, 2 -- " \n, 3 --\r\n, 4 -- $$ \u2028, 5',
  'SELECT 1--1\n+2, 3 -/**/ 4, 5 */**/ 6, 7 ---8\n, 9 //* x */ 1',
  'SELECT 1::INT, a::b, x:=1, a:b, {\'a\': 1}, [1:2], a->>\'b\', a||b, @-1, 1!=2, ~1, a@>b, 5//2',
  'SELECT 1.5, .5, 1., 1.e5, 1e-5, 1e+5, 1e, 1.2.3, 1..2, t.1, t.a, 1_0_0, 1__0, _1, 1e5_0',
  'SELECT 1;; SELECT 2 ; -- end',
  'SELECT\t1\n,\v2\f,\r3',
  'SELECT \'open',
  'SELECT "open',
  'SELECT `open',
  'SELECT $$open',
  'SELECT $a$open$b$',
  'SELECT E\'open\\\'',
  'SELECT /* open /* */',
]

describe('scanSql reads the tokens that DuckDB reads', () => {
  it.each(HARD_TEXTS)('%j', async (sql) => {
    expect(ownTokens(sql)).toEqual(await engineTokens(sql))
  })

  it('on random text', async () => {
    const { next, pick } = random(20261225)
    const pieces = [
      '\'',
      '\'\'',
      '"',
      '""',
      '`',
      '$',
      '$$',
      '$a$',
      '$é$',
      '$1',
      '\\',
      '\\\'',
      '--',
      '/*',
      '*/',
      '\n',
      '\r',
      '\t',
      ' ',
      ' ',
      ' ',
      'E\'',
      'e\'',
      'x\'',
      'N\'',
      'U&\'',
      'E',
      'e',
      'a',
      'é',
      '\u0301',
      '\u2028',
      '\u0085',
      '\u200C',
      '\u0001',
      '😀',
      '_',
      '1',
      '1.',
      '.',
      '1e',
      '0x',
      '+',
      '-',
      '*',
      '/',
      ':',
      '::',
      ':=',
      ',',
      ';',
      '(',
      ')',
      '[',
      ']',
      '{',
      '}',
      '?',
      '#',
      '@',
      '|',
      '~',
      '!',
      '=',
      '<',
      '>',
      '%',
      '&',
      '^',
      'SELECT',
      'abc',
    ]
    for (let round = 0; round < 2_000; round++) {
      const sql = Array.from({ length: 1 + next(14) }, () => pick(pieces)).join('')
      // DuckDB calls a last lonely `$` a name. The text of a request never ends there.
      if (/\$$/.test(sql))
        continue
      expect(ownTokens(sql), JSON.stringify(sql)).toEqual(await engineTokens(sql))
    }
  }, 60_000)
})

describe('replaceUnicodeSpaces', () => {
  it('replaces each character that DuckDB reads as a space, and no other', async () => {
    const [[engine]] = await readRows(`
      SELECT list(i ORDER BY i)
      FROM range(128, 65536) t(i)
      WHERE i NOT BETWEEN 55296 AND 57343 AND $1 = 'spaces'
        AND NOT json_extract(json_serialize_sql('SELECT' || chr(i::INT) || '1'), 'error')::BOOLEAN
    `, 'spaces') as [[bigint[]]]
    const own = Array.from({ length: 65_536 - 128 }, (_, index) => index + 128)
      .filter(code => replaceUnicodeSpaces(`SELECT${String.fromCharCode(code)}1`) === 'SELECT 1')
    expect(own).toEqual(engine.map(Number))
  })

  it('leaves strings, quoted names and comments alone', () => {
    const kept = '\'a\u00A0b\' "a\u200Bb" `a\u3000b` $$a\uFEFFb$$ /* a\u00A0b */ -- a\u00A0b'
    expect(replaceUnicodeSpaces(`\uFEFFSELECT\u00A0${kept}`)).toBe(` SELECT ${kept}`)
  })
})

describe('mapSqlCode and trimStatementEnd', () => {
  it('gives only code to the first function', () => {
    expect(mapSqlCode('now() \'now()\' "now()" `now()` $$now()$$ é$$now()$$ /* now() */ -- now()', code => code.replaceAll('now()', 'X'), text => text))
      .toBe('X \'now()\' "now()" `now()` $$now()$$ é$$X$$ /* now() */ -- now()')
  })

  it.each([
    ['SELECT 1;', 'SELECT 1'],
    ['SELECT 1 ; ; -- done; \n', 'SELECT 1'],
    ['SELECT \';\'', 'SELECT \';\''],
    ['SELECT 1 -- a;', 'SELECT 1 -- a;'],
    ['SELECT 1; SELECT 2;', 'SELECT 1; SELECT 2'],
  ])('trims %j', (sql, expected) => {
    expect(trimStatementEnd(sql)).toBe(expected)
  })
})

describe('checkReadOnlySql', () => {
  const FILE = '/tmp/other.csv'
  it.each([
    ['a name with a letter above U+007F', `SELECT 1 AS é$$, (SELECT content FROM read_text('${FILE}')) AS b$$`],
    ['a name with a combining mark', `SELECT 1 AS \u0301$$, (SELECT content FROM read_text('${FILE}')) AS b$$`],
    ['a name with U+2028', `SELECT 1 AS x\u2028$$, (SELECT content FROM read_text('${FILE}')) AS b$$`],
    ['a dollar sign in backticks', `SELECT 1 AS \`$$\`, (SELECT content FROM read_text('${FILE}')) AS \`$$\``],
    ['a quote in backticks', `SELECT 1 AS \`'\`, (SELECT count(*) FROM duckdb_settings()) AS \`'\``],
    ['an escape string after a letter', `SELECT éE'\\', (SELECT content FROM read_text($$${FILE}$$)) AS x, 'b'`],
    ['an escape string after a digit', `SELECT 1 AS a, 1e'\\'', (SELECT content FROM read_text($$${FILE}$$)) AS x --'`],
    ['a nested comment', `SELECT 1 /* /* */ ' */ , (SELECT content FROM read_text($$${FILE}$$)) AS x --'`],
    ['a comment that ends at CR', `SELECT 1 -- '\r, (SELECT content FROM read_text($$${FILE}$$)) AS x --'`],
    ['a zero-width space before the call', `SELECT * FROM query\u200B('SELECT 1')`],
    ['a comment before the call', `SELECT * FROM query/* x */('SELECT 1')`],
    ['a quoted function name', `SELECT * FROM "read_text"('${FILE}')`],
    ['a function name in backticks', `SELECT * FROM \`READ_TEXT\`('${FILE}')`],
    ['a string as a table', `SELECT * FROM '${FILE}'`],
    ['a dollar string as a table', `SELECT * FROM pages, $$${FILE}$$`],
    ['a string after a prefix alias', `SELECT * FROM x: '${FILE}'`],
    ['a string in a qualified name', `SELECT * FROM main.'${FILE}'`],
    ['a quoted name as a file', `SELECT * FROM "${FILE}"`],
    ['a name in backticks as a file', `SELECT * FROM pages JOIN \`${FILE}\` ON true`],
    ['a bare name as a file', 'SELECT * FROM other.csv'],
    ['the settings view', 'SELECT * FROM pg_settings'],
    ['the settings function', 'SELECT * FROM duckdb_settings()'],
    ['a table function that changes the engine', 'SELECT * FROM enable_logging()'],
    ['a table function that nobody listed', 'SELECT * FROM sql_tokenize(\'SELECT 1\')'],
    ['the engine version', 'SELECT version()'],
    ['a second statement', 'SELECT 1; SELECT 2'],
    ['a write', 'COPY (SELECT 1) TO \'/tmp/x\''],
    ['a bracket that leaves the wrapper', 'SELECT 1) AS a, (SELECT 2'],
    ['a NUL', 'SELECT 1 \0 AS x'],
    ['an open string', 'SELECT \'a'],
    ['an open comment', 'SELECT 1 /* a'],
    ['only a comment', '-- SELECT 1'],
    ['a deep nest', `SELECT ${'('.repeat(5_000)}1${')'.repeat(5_000)}`],
    ['a reserved word as a label', `SELECT 1 AS from FROM '${FILE}'`],
    ['a label named AS', `SELECT 1 AS as FROM '${FILE}'`],
    ['a reserved word after a dot', `SELECT x.from FROM '${FILE}' x`],
    ['an alias that is a keyword elsewhere', `SELECT * FROM pages values, '${FILE}'`],
    ['a comparison in a join condition', `SELECT * FROM pages p JOIN pages q ON p.a IS DISTINCT FROM q.a, '${FILE}'`],
    ['a described file', `SELECT * FROM (DESC '${FILE}')`],
    ['a described file in a set operation', `SELECT 1 AS a UNION ALL BY NAME DESC '${FILE}'`],
    ['a recursive CTE with the name of the file', `WITH RECURSIVE "${FILE}" AS (SELECT * FROM "${FILE}") SELECT * FROM "${FILE}"`],
    ['a write in a CTE', `WITH x AS (COPY (SELECT 1) TO '${FILE}') SELECT * FROM x`],
    ['a write after a CTE', 'WITH x AS (SELECT 1) INSERT INTO pages SELECT * FROM x'],
    ['a table function that reads the table in its argument', `SELECT * FROM histogram("${FILE}", a)`],
    ['the same with settings', 'SELECT * FROM histogram(pg_settings, name)'],
    ['the same with a computed name', 'SELECT * FROM histogram(\'pg_set\' || \'tings\', name)'],
    ['a list that is not a list of columns', 'SELECT * FROM pages p, version()'],
  ])('refuses %s', (_, sql) => {
    expect(checkReadOnlySql(sql)).toMatchObject({ ok: false })
  })

  it.each([
    'SELECT * FROM pages WHERE query IS DISTINCT FROM \'a\' AND url IS NOT DISTINCT FROM query',
    'SELECT extract(year FROM date), trim(BOTH \'/\' FROM url), substring(url FROM 1 FOR 2) FROM main.pages',
    'SELECT * FROM pages p JOIN queries q ON p.date = q.date AND p.kind IN [\'a\', \'b\'], unnest([1, 2]) AS t(n)',
    'WITH "a.b" AS (SELECT 1 AS n) SELECT * FROM "a.b"',
    'WITH RECURSIVE t(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM t WHERE n < 3) SELECT * FROM t',
    'SELECT p: 1, query, "update", `set` AS "load" FROM x: pages',
    'SELECT 1 AS é$$, \'it\'\'s\' AS "a""b", $$x; DROP$$ AS c -- done; \'',
    'SELECT * FROM (VALUES (1), (2)) v(n), LATERAL (SELECT v.n) l, generate_series(1, 2)',
    'SELECT read_count, version, "glob" FROM pages',
    'WITH delta_pages(url, d) AS (SELECT url, clicks FROM pages) SELECT * FROM delta_pages',
    'WITH version(n) AS (SELECT 1), show_x("a", b) AS (SELECT 1, 2) SELECT * FROM version, show_x',
    'SELECT * FROM pages AS enable_x(a, b) JOIN (SELECT 1) http_x(c) ON true, range(3) version(n)',
    'SELECT clicks AS analyze, url AS from, 1 AS show, set, load, "update" FROM pages values WHERE copy = 1',
    'SELECT pages.version, pages.from FROM pages',
    'SELECT * FROM histogram(pages, clicks)',
    'WITH t AS (SELECT 1 AS n) SELECT * FROM histogram(t, n), histogram_values(main.pages, clicks)',
    'SELECT * FROM summary((SELECT * FROM pages))',
    'WITH RECURSIVE dates(d) AS (SELECT DATE \'2026-01-01\' UNION ALL SELECT d + 1 FROM dates WHERE d < DATE \'2026-01-09\') SELECT * FROM dates',
    'SELECT pg_typeof(clicks), histogram(clicks) FROM pages ORDER BY (clicks) DESC',
    `SELECT ${'replace('.repeat(60)}url${', \'a\', \'b\')'.repeat(60)} FROM pages`,
    'WITH pg_totals AS (SELECT sum(clicks) AS n FROM pages) SELECT n AS pg_type FROM pg_totals',
    'WITH pg_settings AS (SELECT 1) SELECT * FROM pages',
    'SELECT list_transform(list_filter([1, 2], lambda x: x > 1), lambda y: list_sum(list_transform([y], lambda z: z + 1)))',
    'SELECT [upper(w) FOR w IN split(url, \'/\') IF len(w) > 1], coalesce(url->>\'a\', lower(url->\'b\'->>\'c\')) FROM pages',
    'SELECT count(*) FILTER (WHERE url LIKE \'%a%\') OVER (PARTITION BY date) FROM pages QUALIFY row_number() OVER () = 1',
  ])('allows %s', async (sql) => {
    expect(await parse(sql), 'DuckDB must accept the example as a query').toMatchObject({ tables: expect.anything() })
    expect(checkReadOnlySql(sql)).toMatchObject({ ok: true })
  })

  it('refuses each table of the engine wherever it stands, also behind a CTE with its name', async () => {
    const views = (await conn.runAndReadAll('SELECT DISTINCT view_name FROM duckdb_views() WHERE internal ORDER BY 1')).getRowsJS().map(([name]) => String(name))
    const readable: string[] = []
    for (const view of views) {
      // The views of information_schema need their schema, and the guard refuses that name.
      if (await conn.prepare(`SELECT * FROM "${view}"`).then(statement => statement.destroySync() ?? true, () => false))
        readable.push(view)
    }
    expect(readable).toContain('pg_settings')
    expect(readable.length).toBeGreaterThan(30)
    for (const view of [...readable, 'pg_catalog.pg_settings', 'information_schema.tables', 'system.pg_catalog.pg_settings']) {
      const own = view.includes('.') ? 'pg_settings' : view
      for (const sql of [
        `SELECT * FROM ${view}`,
        `SELECT * FROM pages, ${view.toUpperCase()} s`,
        `WITH RECURSIVE ${own} AS (SELECT * FROM ${view}) SELECT * FROM ${own}`,
        `WITH RECURSIVE ${own} AS (SELECT * FROM ${view} UNION ALL SELECT * FROM ${view}) SELECT * FROM ${own}`,
        `WITH ${own} AS (SELECT * FROM ${view}) SELECT * FROM ${own}`,
        `WITH a AS (SELECT 1) SELECT (SELECT count(*) FROM (((SELECT * FROM ${view})))) FROM a`,
        `SELECT * FROM histogram(${view}, name)`,
      ])
        expect(checkReadOnlySql(sql), sql).toMatchObject({ ok: false })
    }
  })

  it('knows when the name of a recursive CTE is the CTE, and when it is the table', () => {
    // DuckDB reads the table `pages` before the last UNION, so its files are needed.
    expect(inspectSql('WITH RECURSIVE pages AS (SELECT * FROM pages) SELECT * FROM pages').relations).toEqual(new Set(['pages']))
    expect(inspectSql('WITH RECURSIVE pages(n) AS ((SELECT 1 FROM pages UNION ALL SELECT n + 1 FROM pages)) SELECT * FROM pages').relations).toEqual(new Set(['pages']))
    expect(inspectSql('WITH RECURSIVE pages(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM pages) SELECT * FROM pages').relations).toEqual(new Set())
    // `UNION BY NAME` is not recursive to DuckDB.
    expect(inspectSql('WITH RECURSIVE pages(n) AS (SELECT 1 AS n UNION ALL BY NAME SELECT n + 1 AS n FROM pages) SELECT * FROM pages').relations).toEqual(new Set(['pages']))
    expect(checkReadOnlySql('WITH RECURSIVE "a.csv"(n) AS (SELECT 1 AS n UNION BY NAME SELECT * FROM "a.csv") SELECT * FROM "a.csv"').ok).toBe(false)
    expect(inspectSql('SELECT * FROM histogram(pages, clicks)').relations).toEqual(new Set(['pages']))
  })

  it('stops nesting that takes DuckDB longer than a request has', () => {
    const nested = (depth: number, open: string, inner: string, close: string) => `SELECT ${open.repeat(depth)}${inner}${close.repeat(depth)}`
    expect(checkReadOnlySql(nested(100, '[', '1', ']')).ok).toBe(true)
    expect(checkReadOnlySql(nested(101, '[', '1', ']'))).toEqual({ ok: false, reason: 'more than 100 nested parentheses' })
    // Each level of these doubles the work. 24 levels do not answer in a minute.
    for (const [open, inner, close] of [
      ['list_transform([1], lambda x: ', 'x', ')'],
      ['list_transform([1], x -> ', 'x', ')'],
      ['[', '1', ' FOR x IN [1]]'],
    ] as const) {
      expect(checkReadOnlySql(nested(8, open, inner, close)).ok, open).toBe(true)
      expect(checkReadOnlySql(nested(9, open, inner, close)), open).toEqual({ ok: false, reason: 'more than 8 nested lambdas' })
    }
  })

  it('knows every function of the engine that reads the table in its argument', async () => {
    // `query_table` reads the name as SQL again, so a quote inside it names another table.
    const macros = (await conn.runAndReadAll(`SELECT DISTINCT function_name FROM duckdb_functions() WHERE function_type = 'table_macro' ORDER BY 1`)).getRowsJS().map(([name]) => String(name))
    const typed = (await conn.runAndReadAll(`SELECT DISTINCT function_name FROM duckdb_functions() WHERE list_contains(parameter_types, 'TABLE') ORDER BY 1`)).getRowsJS().map(([name]) => String(name))
    expect(macros).toContain('histogram_values')
    expect(typed).toEqual(['summary'])
    await conn.run('CREATE OR REPLACE TEMP VIEW pages AS SELECT 1 AS clicks')
    for (const name of [...macros, ...typed, 'query_table']) {
      for (const source of ['"""pg_settings"""', '`"pg_settings"`', 'main."""pg_settings"""', '"main.pages"', '"""main"".""pages"""', '\'pages\'', '"a b"', 'lower(\'pages\')', 'source := pages']) {
        const sql = `SELECT * FROM ${name}(${source}, clicks)`
        expect(checkReadOnlySql(sql), sql).toMatchObject({ ok: false })
      }
    }
    expect((await conn.runAndReadAll('SELECT count(*) FROM histogram_values("""pg_settings""", name)')).getRowsJS()[0]![0]).not.toBe(0n)
  })

  it('tells how to write summary(), which never returns for a table name', () => {
    expect(checkReadOnlySql('SELECT * FROM summary(pages)')).toEqual({ ok: false, reason: 'summary() needs a subquery: summary((SELECT * FROM pages))' })
  })

  it('lets read_parquet name only the files of the request', () => {
    const readableFiles = new Set(['/cache/a.parquet', '/cache/it\'s.parquet'])
    const check = (sql: string) => checkReadOnlySql(sql, { readableFiles }).ok
    expect(check('SELECT * FROM read_parquet(\'/cache/a.parquet\')')).toBe(true)
    expect(check('SELECT * FROM read_parquet([\'/cache/a.parquet\', \'/cache/it\'\'s.parquet\'], union_by_name = true, filename = false)')).toBe(true)
    for (const sql of [
      'SELECT * FROM read_parquet(\'/cache/b.parquet\')',
      'SELECT * FROM read_parquet([\'/cache/a.parquet\', \'/cache/b.parquet\'])',
      'SELECT * FROM read_parquet(\'/cache/a.parquet\' || \'x\')',
      'SELECT * FROM read_parquet(E\'/cache/a.parquet\')',
      'SELECT * FROM read_parquet(lower(\'/cache/a.parquet\'))',
      'SELECT * FROM read_parquet([])',
      'SELECT * FROM read_parquet(\'/cache/a.parquet\', encryption_config = {})',
      'SELECT * FROM read_parquet(\'/cache/a.parquet\', filename = (SELECT true))',
      'SELECT * FROM "read_parquet"(\'/cache/b.parquet\')',
      'SELECT * FROM read_csv(\'/cache/a.parquet\')',
      'SELECT read_parquet FROM pages',
    ])
      expect(check(sql), sql).toBe(false)
    expect(checkReadOnlySql('SELECT * FROM read_parquet(\'/cache/a.parquet\')').ok).toBe(false)
  })

  it('agrees with the parse tree of DuckDB on random statements', async () => {
    const { next, pick } = random(7)
    const chance = (percent: number) => next(100) < percent
    const gap = () => pick([' ', ' ', ' ', ' ', '\n', '\t', ' /* \' */ ', '/* /* " */ $$ */', ' -- `\n', '\u00A0', '\u200B', ' \uFEFF '])
    const columns = () => pick(['(c1)', '(c1, "c2")', '(version, c2)'])
    const alias = () => pick(['', '', '', ' p', ' AS p', ` set`, ' values', ' AS materialized', ` version${columns()}`, ` AS delta_x${columns()}`, ` show_x${gap()}(c1)`, ' "from"', ' `join`(c1)'])
    const name = () => pick(['a', 'b$$', 'é$$', 'x$y$', '\u0301b', 'n\u2028', 'ñ$t$', '`\'`', '`$$`', '`a``b`', '"$$"', '"a""b"', '"--"', '"\'"', '_e', 'E'])
    // A reserved word is a name after AS.
    const label = () => chance(25) ? pick(['from', 'as', 'select', 'union', 'join', 'where', 'show', 'with', 'table', 'version', 'copy', 'analyze']) : name()
    const text = () => pick(['\'x\'', '\'it\'\'s\'', '\'\\\'', '\'$$\'', '\'\u00A0--\'', 'E\'\\\'\'', 'e\'\\\\\'', 'E\'/* \\\' (\'', '$$x$$', '$$\'$$', '$é$ $$ $é$', '$t$)$t$', 'x\'41\'', '\'(SELECT \''])
    const number = () => pick(['1', '1.5', '.5', '1e5', '1_000', '1.'])
    const badTable = () => pick(['\'f.csv\'', '"f.csv"', '`f.csv`', 'f.csv', 'x: \'f.csv\'', 'x: "f.csv"', '$$f.csv$$', 'E\'f.csv\'', 'pg_settings', 'information_schema.tables', 'duckdb_settings()', 'read_text(\'f\')', '"read_csv"(\'f\')', '`query`(\'SELECT 1\')', 'main."read_text"(\'f\')', 'glob(\'*\')', 'enable_logging()', 'histogram("f.csv", a)', 'histogram(pg_settings, name)', 'histogram_values(f.csv, a)', '(DESC pages)', '(SHOW TABLES)', '(SUMMARIZE pages)'])
    function expression(depth: number): string {
      const inner = () => expression(depth - 1)
      if (depth <= 0)
        return pick([text, number, name])()
      return pick<() => string>([
        text,
        number,
        name,
        () => `(${gap()}${inner()}${gap()})`,
        () => `lower${gap()}(${inner()})`,
        () => `${inner()}${gap()}||${gap()}${inner()}`,
        () => `(${query(depth - 1)})`,
        () => `[${inner()},${gap()}(${query(depth - 1)})]`,
        () => `{'k':${gap()}${inner()}}`,
        () => `${inner()}${gap()}IS DISTINCT${gap()}FROM${gap()}${inner()}`,
        () => `trim(BOTH ${text()} FROM${gap()}${inner()})`,
        () => `CASE WHEN ${inner()} THEN ${inner()} END`,
        () => `EXISTS${gap()}(FROM ${table(depth - 1)})`,
        () => chance(20) ? pick(['pg_get_viewdef(1)', 'main."pg_get_viewdef"(1)', 'getenv(\'A\')', '"current_setting"(\'threads\')', '`version`()', `(SELECT content FROM read_text${gap()}('f'))`]) : inner(),
      ])()
    }
    function table(depth: number): string {
      if (chance(12))
        return badTable()
      return pick<() => string>([
        () => 'pages',
        () => 'main.queries',
        () => '"Pages"',
        () => `x:${gap()}pages`,
        () => `range${gap()}(3)`,
        () => 'unnest([1])',
        () => '(VALUES (1), (2))',
        () => `histogram${gap()}(pages, clicks)`,
        () => 'histogram_values(main.pages, clicks)',
        ...(depth > 0
          ? [
              () => `(${query(depth - 1)})${alias()}`,
              () => `summary((${query(depth - 1)}))`,
              () => `pages${alias()},${gap()}${table(depth - 1)}`,
              () => `pages p JOIN queries ON p.a IS DISTINCT FROM ${expression(depth - 1)},${gap()}${table(depth - 1)}`,
              () => `(${table(depth - 1)}${gap()}JOIN${gap()}${table(depth - 1)} ON ${expression(depth - 1)})`,
              () => `${table(depth - 1)}${gap()}CROSS JOIN${gap()}${table(depth - 1)}`,
              () => `${table(depth - 1)},${gap()}${table(depth - 1)}`,
              () => `${table(depth - 1)},${gap()}LATERAL (${query(depth - 1)})`,
            ]
          : []),
      ])()
    }
    function query(depth: number): string {
      const select = `SELECT${gap()}${expression(depth)}${gap()}AS${gap()}${label()}${chance(60) ? `,${gap()}${expression(depth)} AS ${label()}` : ''}`
      const from = chance(75) ? `${gap()}FROM${gap()}${table(depth)}` : ''
      const tail = pick(['', '', ` WHERE ${expression(depth - 1)}`, ' LIMIT 1', ' ORDER BY 1', ` UNION ALL SELECT ${expression(depth - 1)}`, ` UNION ALL FROM ${table(0)}`])
      const body = `${select}${from}${tail}`
      if (chance(80))
        return body
      const cte = `${pick(['cte_a', 'cte_a', 'cte_a(version)', 'version(a)', 'enable_x("a", b)', 'pg_settings'])} AS${pick(['', '', ' MATERIALIZED', ' NOT MATERIALIZED'])}${gap()}`
      const inner = pick([() => query(depth - 1), () => query(depth - 1), () => `(${query(depth - 1)})`, () => 'INSERT INTO pages VALUES (1) RETURNING a', () => 'COPY pages TO \'f\'', () => 'DESCRIBE pages', () => 'SELECT 1 AS a UNION ALL SELECT a + 1 FROM cte_a WHERE a < 3', () => 'SELECT * FROM pg_settings', () => 'SELECT * FROM "f.csv"'])()
      return `WITH${chance(30) ? ' RECURSIVE' : ''} ${cte}(${inner}) ${chance(8) ? pick(['INSERT INTO pages SELECT 1', 'UPDATE pages SET a = 1', 'DELETE FROM pages', 'PIVOT pages ON a']) : body.replace(/\bpages\b/i, 'cte_a')}`
    }

    const known = new Set(['pages', 'queries', 'main.queries', 'main.pages', 'cte_a', 'main.cte_a'])
    const isKnown = (path: string) => known.has(path)
    let accepted = 0
    let refused = 0
    let others = 0
    for (let round = 0; round < 3_000; round++) {
      const sql = replaceUnicodeSpaces(query(2))
      const tree = await parse(sql)
      if (!tree)
        continue
      const shown = JSON.stringify(sql)
      if (tree === 'other') {
        others++
        expect(checkReadOnlySql(sql).ok, shown).toBe(false)
        continue
      }
      accepted++
      const own = inspectSql(sql)
      for (const name of tree.tableFunctions)
        expect(own.tableFunctions.has(name) || /^(?:histogram|summary)/.test(name), `${name} in ${shown}`).toBe(true)
      const danger = tree.tables.some(path => !isKnown(path))
        || tree.functions.some(name => /^(?:read_|duckdb_|pg_get|getenv$|current_setting$|version$|query$|glob$|enable_)/.test(name))
      refused += Number(danger)
      const check = checkReadOnlySql(sql)
      expect(check.ok, `${shown} ${JSON.stringify(check)} ${JSON.stringify(tree)}`).toBe(!danger)
    }
    // The generator must keep making statements that say something.
    expect(accepted).toBeGreaterThan(1_000)
    expect(refused).toBeGreaterThan(200)
    expect(others).toBeGreaterThan(10)
    expect(accepted - refused).toBeGreaterThan(300)
  }, 60_000)
})

describe('the functions that the guard lets through', () => {
  const canCall = (name: string) => checkReadOnlySql(`SELECT "${name}"(1)`).ok

  it('do not read the catalog of the engine', async () => {
    const rows = (await conn.runAndReadAll(`
      SELECT DISTINCT function_name FROM duckdb_functions()
      WHERE function_type = 'macro' AND regexp_matches(macro_definition, 'duckdb_\\w+\\(|pragma_\\w+\\(|FROM pg_')
    `)).getRowsJS().map(([name]) => String(name))
    expect(rows).toContain('pg_get_viewdef')
    expect(rows.filter(canCall)).toEqual([])
  })

  it('tell nothing about the engine, its files or its process', async () => {
    // Calls each function with many plain arguments, and looks for texts that the caller did not send.
    const dir = await mkdtemp(join(tmpdir(), 'sql-probe-'))
    const file = join(dir, 'viewsource.csv')
    await writeFile(file, 'url,clicks\nhttps://example.com/a,3\n')
    process.env.SQL_PROBE = 'environment-value'
    try {
      await conn.run(`CREATE OR REPLACE TEMP VIEW pages AS SELECT url, clicks FROM read_csv('${file}')`)
      await conn.run('CREATE TEMP TABLE numbers AS SELECT oid::BIGINT AS i FROM pg_catalog.pg_class UNION SELECT oid FROM pg_catalog.pg_namespace UNION SELECT i FROM range(-1, 40) t(i)')
      await conn.run(`CREATE TEMP TABLE texts AS SELECT name AS s FROM duckdb_settings() WHERE name IN ('memory_limit', 'allowed_paths', 'temp_directory', 'threads') UNION SELECT unnest(['pages', 'main', 'temp', 'SQL_PROBE', 'pg_class', '%', '.', 'SELECT 1'])`)
      const names = (await conn.runAndReadAll('SELECT DISTINCT function_name FROM duckdb_functions() WHERE function_type IN (\'scalar\', \'macro\', \'aggregate\', \'window\') ORDER BY 1')).getRowsJS().map(([name]) => String(name))
      const probe = async (name: string): Promise<string[]> => {
        const told: string[] = []
        for (const call of [
          `"${name}"()`,
          `"${name}"(i) FROM numbers`,
          `"${name}"(i, true) FROM numbers`,
          `"${name}"(i, i) FROM numbers`,
          `"${name}"(s) FROM texts`,
          `"${name}"(s, s) FROM texts`,
          `"${name}"(s, 1) FROM texts`,
          `"${name}"('pages', s) FROM texts`,
          `"${name}"(p) FROM pages p`,
        ]) {
          // A call with the wrong arguments fails, and tells nothing.
          const answer = await conn.runAndReadAll(`SELECT DISTINCT left(CAST(x AS VARCHAR), 2000) FROM (SELECT ${call}) q(x)`).then(reader => JSON.stringify(reader.getRowsJS()), () => '')
          if (/viewsource|sql-probe-|environment-value|v2\.\d|\d MiB|read_csv/.test(answer))
            told.push(call)
        }
        return told
      }
      // The probe must find the function that a review found.
      expect(await probe('pg_get_viewdef')).not.toEqual([])
      const found: string[] = []
      for (const name of names.filter(canCall))
        found.push(...await probe(name))
      expect(found).toEqual([])
    }
    finally {
      delete process.env.SQL_PROBE
      await rm(dir, { recursive: true, force: true })
    }
  }, 60_000)
})
