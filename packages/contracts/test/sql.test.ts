import {
  ALL_SQL_TABLES,
  assertSafeSql,
  BING_SQL_TABLES,
  buildTableRe,
  capSql,
  findTableRefs,
  GSC_POSITION_MACRO_SQL,
  GSC_SQL_MACROS,
  GSC_SQL_TABLES,
  isCorruptEngineError,
  maskSqlLiterals,
  namedSqlRelations,
  normalizeEngineDialect,
  rewriteOutsideSqlLiterals,
  rewriteTableRefs,
  sanitizeEngineErrorMessage,
} from '@gscdump/contracts/sql'
import { describe, expect, it } from 'vitest'

describe('@gscdump/contracts/sql', () => {
  describe('assertSafeSql', () => {
    it.each([
      ['empty string', '', 'empty query'],
      ['comment only', '-- just a comment\n/* block */', 'empty query'],
      ['multi statement', 'SELECT 1; SELECT 2', 'single statement'],
      ['DDL create', 'CREATE TABLE evil AS SELECT 1', 'SELECT / WITH'],
      ['DML delete inside CTE', 'WITH x AS (DELETE FROM pages) SELECT * FROM x', 'disallowed keyword: delete'],
      ['COPY statement', 'COPY (SELECT * FROM pages) TO \'/tmp/x\'', 'SELECT / WITH'],
      ['PRAGMA statement', 'PRAGMA version', 'SELECT / WITH'],
      ['read_parquet call', 'SELECT * FROM read_parquet(\'s3://bucket/other.parquet\')', 'disallowed function: read_parquet()'],
      ['quoted read_parquet call', 'SELECT * FROM "read_parquet"(\'s3://bucket/other.parquet\')', 'disallowed function: read_parquet()'],
      ['glob call', 'SELECT * FROM glob(\'/etc/*\')', 'disallowed function: glob()'],
      ['query table function', 'SELECT * FROM query(\'SELECT 1\')', 'disallowed function: query()'],
      ['duckdb_secrets call', 'SELECT * FROM duckdb_secrets()', 'disallowed function: duckdb_secrets()'],
      ['duckdb_databases call', 'SELECT * FROM duckdb_databases()', 'disallowed function: duckdb_databases()'],
      ['pragma_database_list call', 'SELECT * FROM pragma_database_list()', 'disallowed function: pragma_database_list()'],
      ['json_execute_serialized_sql call', 'SELECT * FROM json_execute_serialized_sql(\'{}\')', 'disallowed function: json_execute_serialized_sql()'],
      ['json_deserialize_sql call', 'SELECT json_deserialize_sql(\'{}\')', 'disallowed function: json_deserialize_sql()'],
      ['current_setting call', 'SELECT current_setting(\'memory_limit\')', 'disallowed function: current_setting()'],
      ['schema-qualified current_setting call', 'SELECT pg_catalog.current_setting(\'memory_limit\')', 'disallowed function: current_setting()'],
      ['read_blob call', 'SELECT * FROM read_blob(\'/etc/passwd\')', 'disallowed function: read_blob()'],
      ['generic read_* prefix call', 'SELECT * FROM read_custom_source(\'x\')', 'disallowed function: read_custom_source()'],
      ['sqlite_scan call', 'SELECT * FROM sqlite_scan(\'/tmp/a.db\', \'t\')', 'disallowed function: sqlite_scan()'],
      ['generic *_scan suffix call', 'SELECT * FROM custom_scan(\'x\')', 'disallowed function: custom_scan()'],
      ['parquet_file_metadata call', 'SELECT * FROM parquet_file_metadata(\'x.parquet\')', 'disallowed function: parquet_file_metadata()'],
      ['getenv call', 'SELECT getenv(\'AWS_SECRET_ACCESS_KEY\')', 'disallowed function: getenv()'],
      ['temp_directory call', 'SELECT temp_directory()', 'disallowed function: temp_directory()'],
      ['http_get call', 'SELECT http_get(\'https://example.com\')', 'disallowed function: http_get()'],
      ['nested block comment hiding read_parquet', 'SELECT /* outer /* inner */ */ read_parquet(\'x.parquet\')', 'disallowed function: read_parquet()'],
      ['escape string backslash before read_parquet', 'SELECT E\'foo\\\\\' FROM read_parquet(\'x.parquet\')', 'disallowed function: read_parquet()'],
      ['dollar param $1/$2 not misread as dollar quote', 'SELECT $1, $2 FROM read_parquet(\'x.parquet\')', 'disallowed function: read_parquet()'],
      ['digit dollar tag $1$ not treated as dollar quote', 'SELECT $1$ FROM read_parquet(\'x.parquet\') $1$', 'disallowed function: read_parquet()'],
      ['string literal FROM scan', 'SELECT * FROM \'s3://bucket/other.parquet\'', 'disallowed string literal table source'],
      ['string literal JOIN scan', 'SELECT * FROM pages JOIN \'other.parquet\' ON true', 'disallowed string literal table source'],
      ['string literal comma FROM scan', 'SELECT * FROM pages, \'other.parquet\'', 'disallowed string literal table source'],
      ['string literal comma after JOIN ON', 'SELECT * FROM {{TABLE_dates}} d JOIN {{TABLE_queries}} q ON d.date = q.date, \'other.parquet\'', 'disallowed string literal table source'],
      ['unknown placeholder', 'SELECT * FROM {{pages}}', 'unknown placeholder'],
      ['unknown TABLE placeholder', 'SELECT * FROM {{TABLE_secrets}}', 'unknown placeholder'],
    ])('rejects %s', (_label, sql, expected) => {
      const result = assertSafeSql(sql)
      expect(result.ok).toBe(false)
      if (!result.ok)
        expect(result.reason).toContain(expected)
    })

    it('allows read-only SELECT/WITH queries with query columns, string filters, and trailing semicolon', () => {
      const sql = `
        WITH recent AS (
          SELECT query, url, clicks, impressions, sum_position,
                 json_extract('{"a":1}', '$.a') AS a,
                 json_object('k', query) AS obj,
                 COALESCE(regexp_matches(query, 'foo'), false) AS matched,
                 date_trunc('month', date) AS month
          FROM page_queries
          WHERE query LIKE '%read_parquet%' AND date='2026-08-01'
            AND query != E'don\\'t read_parquet()'
            AND query != $tag$DROP TABLE pages$tag$
            /* outer /* inner */ DROP TABLE pages */
        )
        SELECT query, SUM(clicks) AS clicks, gsc_position(sum_position, impressions) AS pos FROM recent GROUP BY query;
      `
      expect(assertSafeSql(sql)).toEqual({ ok: true })
    })

    it('allows {{TABLE_*}} placeholders for GSC and Bing tables', () => {
      expect(assertSafeSql('SELECT * FROM {{TABLE_dates}} JOIN {{TABLE_bing_traffic}} USING (date)')).toEqual({ ok: true })
    })

    it('enforces boundTables when specified while allowing caller CTEs', () => {
      expect(assertSafeSql('SELECT * FROM pages', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT * FROM (SELECT 1) AS seed, pages', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT * FROM {{TABLE_dates}} d JOIN {{TABLE_queries}} q ON d.date = q.date, pages', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT * FROM {{TABLE_dates}} JOIN {{TABLE_queries}} USING (date), pages', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT pages FROM {{TABLE_dates}}', { boundTables: [] })).toEqual({ ok: true })
      expect(assertSafeSql('SELECT * FROM {{TABLE_dates}} d JOIN {{TABLE_queries}} q ON d.url IN (q.url, pages)', { boundTables: [] })).toEqual({ ok: true })
      expect(assertSafeSql('SELECT * FROM {{TABLE_dates}} d JOIN {{TABLE_queries}} q ON d.arr[1, pages] = 1', { boundTables: [] })).toEqual({ ok: true })
      expect(assertSafeSql('SELECT * FROM pages', { boundTables: ['pages'] })).toEqual({ ok: true })
      expect(assertSafeSql('WITH pages AS (SELECT 1 AS clicks) SELECT * FROM pages', { boundTables: [] })).toEqual({ ok: true })
      expect(assertSafeSql('SELECT * FROM {{TABLE_pages}}', { boundTables: [] })).toEqual({ ok: true })
    })

    it('rejects icu-only date idioms by default and allows them when allowIcuFunctions is true', () => {
      for (const sql of [
        'SELECT * FROM dates WHERE date >= CURRENT_DATE',
        'SELECT today() FROM dates',
        'SELECT date_trunc(\'month\', now()) FROM dates',
        'SELECT * FROM dates WHERE date >= now() - INTERVAL 7 DAY',
        'SELECT now() AT TIME ZONE \'UTC\'',
      ]) {
        expect(assertSafeSql(sql).ok, sql).toBe(false)
        expect(assertSafeSql(sql, { allowIcuFunctions: true }), sql).toEqual({ ok: true })
      }
      expect(assertSafeSql('SELECT MAX(date) AS current_date FROM dates')).toEqual({ ok: true })
      expect(assertSafeSql('SELECT date_trunc(\'month\', now()::TIMESTAMP) FROM dates')).toEqual({ ok: true })
    })
  })

  describe('normalizeEngineDialect', () => {
    it('rewrites icu-dependent date expressions to portable UTC forms and is idempotent', () => {
      const input = `
        SELECT CURRENT_DATE AS d1,
               today() AS d2,
               now()::DATE AS d3,
               CAST(now() AS DATE) AS d4,
               current_localtimestamp() AS ts1,
               current_timestamp AS ts2,
               now() AS ts3
        FROM dates
        WHERE date >= CURRENT_DATE - 28
          AND query != 'CURRENT_DATE - 7'
          -- CURRENT_DATE inside comment
      `
      const once = normalizeEngineDialect(input)
      expect(once).toContain('((now()::TIMESTAMP::DATE - INTERVAL 28 DAY)::DATE)')
      expect(once).toContain('\'CURRENT_DATE - 7\'')
      expect(once).toContain('-- CURRENT_DATE inside comment')
      expect(once).not.toMatch(/\btoday\s*\(/i)
      expect(assertSafeSql(once)).toEqual({ ok: true })
      expect(normalizeEngineDialect(once)).toBe(once)
    })
  })

  describe('maskSqlLiterals, table refs, and capSql', () => {
    it('masks single-quoted, dollar-quoted, and comment contents while preserving length', () => {
      const sql = 'SELECT \'from pages\' AS a, $$from dates$$ AS b -- from queries\nFROM pages /* from countries */'
      const masked = maskSqlLiterals(sql)
      expect(masked.length).toBe(sql.length)
      expect(masked).not.toContain('dates')
      expect(masked).not.toContain('queries')
      expect(masked).not.toContain('countries')
      expect(findTableRefs(sql, buildTableRe(['pages', 'dates', 'queries', 'countries']))).toEqual(['pages'])
    })

    it('rewrites outside SQL literals without touching string contents', () => {
      const rewritten = rewriteOutsideSqlLiterals('SELECT \'foo\', foo FROM pages', /\bfoo\b/g, () => 'bar')
      expect(rewritten).toBe('SELECT \'foo\', bar FROM pages')
    })

    it('rewrites bare, placeholder, aliased, and comma-joined table refs with optional date windows', () => {
      const tableRe = buildTableRe(['pages', 'page_queries', 'bing_traffic'])
      const sql = 'SELECT p.url, page_queries.query FROM pages p, bing_traffic bt JOIN {{TABLE_page_queries}} ON p.url = page_queries.url'
      const result = rewriteTableRefs(
        sql,
        tableRe,
        name => `v_${name}`,
        name => name === 'pages' ? { start: '2026-08-01', end: '2026-08-28' } : null,
      )
      expect([...result.referenced]).toEqual(['pages', 'bing_traffic', 'page_queries'])
      expect(result.sql).toBe(
        'SELECT p.url, page_queries.query FROM (SELECT * FROM "v_pages" WHERE date BETWEEN DATE \'2026-08-01\' AND DATE \'2026-08-28\') p, "v_bing_traffic" bt JOIN "v_page_queries" AS "page_queries" ON p.url = page_queries.url',
      )
    })

    it('masks nested block comments, E-strings, dollar-quoted blocks, and ignores $1 parameters', () => {
      const sql = 'SELECT E\'from \\\'dates\\\'\' AS a, E\'\\\\\' AS b, $tag$from queries$tag$ AS c, $1, $2 FROM pages /* outer /* from countries */ from bing_traffic */'
      const masked = maskSqlLiterals(sql)
      expect(masked.length).toBe(sql.length)
      expect(masked).not.toContain('dates')
      expect(masked).not.toContain('queries')
      expect(masked).not.toContain('countries')
      expect(masked).not.toContain('bing_traffic')
      expect(masked).toContain('$1, $2')
      expect(findTableRefs(sql, buildTableRe(['pages', 'dates', 'queries', 'countries', 'bing_traffic']))).toEqual(['pages'])
    })

    it('detects and rewrites comma-joined tables after JOIN ON and JOIN USING without matching USING columns', () => {
      const tableRe = buildTableRe(['dates', 'pages', 'queries', 'url'])
      const afterOn = 'SELECT * FROM dates d JOIN pages p ON d.date = p.date, queries'
      expect(findTableRefs(afterOn, tableRe)).toEqual(['dates', 'pages', 'queries'])
      expect(rewriteTableRefs(afterOn, tableRe, name => `v_${name}`).sql).toBe(
        'SELECT * FROM "v_dates" d JOIN "v_pages" p ON d.date = p.date, "v_queries" AS "queries"',
      )

      const afterUsing = 'SELECT * FROM dates JOIN pages USING (date, url), queries'
      expect(findTableRefs(afterUsing, tableRe)).toEqual(['dates', 'pages', 'queries'])
      expect(rewriteTableRefs(afterUsing, tableRe, name => `v_${name}`).sql).toBe(
        'SELECT * FROM "v_dates" AS "dates" JOIN "v_pages" AS "pages" USING (date, url), "v_queries" AS "queries"',
      )
    })

    it('detects comma-joined tables after parenthesized subqueries without matching SELECT/GROUP/CTE commas', () => {
      const tableRe = buildTableRe(['pages', 'dates'])
      const subqSql = 'SELECT COUNT(*) FROM (SELECT 1) AS seed, pages'
      expect(findTableRefs(subqSql, tableRe)).toEqual(['pages'])
      expect(rewriteTableRefs(subqSql, tableRe, name => `v_${name}`).sql).toBe(
        'SELECT COUNT(*) FROM (SELECT 1) AS seed, "v_pages" AS "pages"',
      )
      expect(findTableRefs('SELECT clicks, pages FROM dates GROUP BY clicks, pages', tableRe)).toEqual(['dates'])
      expect(findTableRefs('WITH seed AS (SELECT 1), pages AS (SELECT 2) SELECT * FROM seed', tableRe)).toEqual([])
    })

    it('finds named relations only in table position', () => {
      expect(namedSqlRelations('SELECT pages, dates FROM queries JOIN bing_traffic USING (date)', ['pages', 'dates', 'queries', 'bing_traffic'])).toEqual(['queries', 'bing_traffic'])
    })

    it('caps SQL safely even with trailing semicolons and line comments', () => {
      expect(capSql('SELECT * FROM dates; -- trailing note', 50)).toBe('SELECT * FROM (\nSELECT * FROM dates\n) AS _gscdump_sql LIMIT 50')
      expect(capSql('WITH d AS (SELECT 1) SELECT * FROM d -- end', 10)).toBe('SELECT * FROM (\nWITH d AS (SELECT 1) SELECT * FROM d -- end\n) AS _gscdump_sql LIMIT 10')
      expect(() => capSql('SELECT 1', 0)).toThrow(RangeError)
    })
  })

  describe('engine error sanitization', () => {
    it('detects corrupt engine bytes and preserves clean errors', () => {
      expect(isCorruptEngineError(new Error('Binder Error: column foo not found'))).toBe(false)
      expect(isCorruptEngineError('emoji 😀 is valid UTF-16')).toBe(false)
      expect(isCorruptEngineError('Binder Error: bad\0heap garbage')).toBe(true)
      expect(isCorruptEngineError('Binder Error: bad\uFFFDutf8')).toBe(true)

      const clean = sanitizeEngineErrorMessage(new Error('Binder Error:   missing\n  column '))
      expect(clean).toBe('Binder Error: missing column')

      const corrupt = sanitizeEngineErrorMessage('Binder Error: bad\0era(timestamp)')
      expect(corrupt).toContain('Binder Error: bad')
      expect(corrupt).not.toContain('era(timestamp)')
      expect(corrupt).toContain('run the same query once more')
    })
  })

  describe('catalog metadata', () => {
    it('documents grain warnings on weekly ranked Bing tables and defines gsc_position macro', () => {
      const bingPages = BING_SQL_TABLES.find(table => table.name === 'bing_pages')
      const bingKeywords = BING_SQL_TABLES.find(table => table.name === 'bing_keywords')
      expect(bingPages?.grain.toLowerCase()).toContain('weekly')
      expect(bingKeywords?.grain.toLowerCase()).toContain('weekly')
      expect(ALL_SQL_TABLES.length).toBe(GSC_SQL_TABLES.length + BING_SQL_TABLES.length)
      expect(GSC_SQL_MACROS[0]?.sql).toBe(GSC_POSITION_MACRO_SQL)
    })
  })
})
