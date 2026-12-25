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
      ['CR terminates line comment before semicolon statement', 'SELECT 1 -- comment\r; DROP TABLE pages', 'single statement'],
      ['dollar inside identifier does not open dollar-quoted string', 'SELECT foo$bar$, read_parquet(\'x.parquet\') -- $bar$', 'disallowed function: read_parquet()'],
      ['dollar inside identifier does not hide DROP', 'SELECT foo$bar$; DROP TABLE pages -- $bar$', 'single statement'],
      ['TABLE string replacement scan', 'SELECT * FROM (TABLE \'/etc/passwd\')', 'disallowed string literal table source'],
      ['PIVOT string replacement scan', 'SELECT * FROM (PIVOT \'/etc/passwd\')', 'disallowed keyword: pivot'],
      ['UNPIVOT clause', 'SELECT * FROM (UNPIVOT pages ON clicks)', 'disallowed keyword: unpivot'],
      ['DESCRIBE clause', 'SELECT * FROM (DESCRIBE pages)', 'disallowed keyword: describe'],
      ['SUMMARIZE clause', 'SELECT * FROM (SUMMARIZE pages)', 'disallowed keyword: summarize'],
      ['information_schema catalog', 'SELECT * FROM information_schema.tables', 'disallowed system relation: information_schema'],
      ['quoted information_schema catalog', 'SELECT * FROM "information_schema"."tables"', 'disallowed system relation: information_schema'],
      ['pg_catalog schema', 'SELECT * FROM pg_catalog.pg_tables', 'disallowed system relation: pg_catalog'],
      ['sqlite_master table', 'SELECT * FROM sqlite_master', 'disallowed system relation: sqlite_master'],
      ['sqlite_temp_master table', 'SELECT * FROM sqlite_temp_master', 'disallowed system relation: sqlite_temp_master'],
      ['paren-free duckdb_secrets view', 'SELECT * FROM duckdb_secrets', 'disallowed system relation: duckdb_secrets'],
      ['paren-free pragma_database_list view', 'SELECT * FROM pragma_database_list', 'disallowed system relation: pragma_database_list'],
      ['getvariable call', 'SELECT getvariable(\'x\')', 'disallowed function: getvariable()'],
      ['setvariable call', 'SELECT setvariable(\'x\', 1)', 'disallowed function: setvariable()'],
      ['json_serialize_sql call', 'SELECT json_serialize_sql(\'SELECT 1\')', 'disallowed function: json_serialize_sql()'],
      ['current_database call', 'SELECT current_database()', 'disallowed function: current_database()'],
      ['current_schema call', 'SELECT current_schema()', 'disallowed function: current_schema()'],
      ['version call', 'SELECT version()', 'disallowed function: version()'],
      ['enable_logging call', 'SELECT enable_logging()', 'disallowed function: enable_logging()'],
      ['force_checkpoint call', 'SELECT force_checkpoint()', 'disallowed function: force_checkpoint()'],
      ['s3_* prefix call', 'SELECT s3_list(\'s3://bucket/\')', 'disallowed function: s3_list()'],
      ['aws_* prefix call', 'SELECT aws_secret()', 'disallowed function: aws_secret()'],
      ['show_tables call', 'SELECT * FROM show_tables()', 'disallowed function: show_tables()'],
      ['show_databases call', 'SELECT * FROM show_databases()', 'disallowed function: show_databases()'],
      ['show_tables_expanded call', 'SELECT * FROM show_tables_expanded()', 'disallowed function: show_tables_expanded()'],
      ['json_serialize_plan call', 'SELECT json_serialize_plan(\'SELECT 1\')', 'disallowed function: json_serialize_plan()'],
      ['sql_auto_complete call', 'SELECT * FROM sql_auto_complete(\'SEL\')', 'disallowed function: sql_auto_complete()'],
      ['pg_sleep call', 'SELECT pg_sleep(1)', 'disallowed function: pg_sleep()'],
      ['sleep call', 'SELECT sleep(1)', 'disallowed function: sleep()'],
      ['sleep_ms call', 'SELECT sleep_ms(1)', 'disallowed function: sleep_ms()'],
      ['write_log call', 'SELECT write_log(\'hi\')', 'disallowed function: write_log()'],
      ['enable_peg_parser call', 'SELECT enable_peg_parser()', 'disallowed function: enable_peg_parser()'],
      ['disable_peg_parser call', 'SELECT disable_peg_parser()', 'disallowed function: disable_peg_parser()'],
      ['check_peg_parser call', 'SELECT check_peg_parser(\'SELECT 1\')', 'disallowed function: check_peg_parser()'],
      ['enable_object_cache call', 'SELECT enable_object_cache()', 'disallowed function: enable_object_cache()'],
      ['disable_optimizer call', 'SELECT disable_optimizer()', 'disallowed function: disable_optimizer()'],
      ['pg_views catalog view', 'SELECT * FROM pg_views', 'disallowed system relation: pg_views'],
      ['quoted pg_views catalog view', 'SELECT * FROM "pg_views"', 'disallowed system relation: pg_views'],
      ['schema-qualified pg_settings catalog view', 'SELECT * FROM main.pg_settings', 'disallowed system relation: pg_settings'],
      ['pg_tables catalog view', 'SELECT * FROM pg_tables', 'disallowed system relation: pg_tables'],
      ['pg_class catalog view', 'SELECT * FROM pg_class', 'disallowed system relation: pg_class'],
      ['pg_namespace catalog view', 'SELECT * FROM pg_namespace', 'disallowed system relation: pg_namespace'],
      ['pg_attribute catalog view', 'SELECT * FROM pg_attribute', 'disallowed system relation: pg_attribute'],
      ['pg_proc catalog view', 'SELECT * FROM pg_proc', 'disallowed system relation: pg_proc'],
      ['quoted duckdb_secrets view', 'SELECT * FROM "duckdb_secrets"', 'disallowed system relation: duckdb_secrets'],
      ['string literal FROM scan', 'SELECT * FROM \'s3://bucket/other.parquet\'', 'disallowed string literal table source'],
      ['ONLY string literal FROM scan', 'SELECT * FROM ONLY \'/etc/passwd\'', 'disallowed string literal table source'],
      ['comma ONLY string literal FROM scan', 'SELECT * FROM (SELECT 1) a, ONLY \'/etc/passwd\'', 'disallowed string literal table source'],
      ['string literal comma after AS where alias', 'SELECT * FROM (SELECT 1) AS where, \'/etc/passwd\'', 'disallowed string literal table source'],
      ['string literal comma after qualified order column', 'SELECT * FROM dates d JOIN queries q ON d.order = q.order, \'/etc/passwd\'', 'disallowed string literal table source'],
      ['string literal comma after bare values alias', 'SELECT * FROM (SELECT 1) values, \'/etc/passwd\'', 'disallowed string literal table source'],
      ['string literal comma after struct literal in JOIN ON', 'SELECT * FROM pages d JOIN queries q ON d.meta = {\'a\': 1, \'b\': 2}, \'/etc/passwd\'', 'disallowed string literal table source'],
      ['string literal comma after WITH ORDINALITY', 'SELECT * FROM unnest([1]) WITH ORDINALITY AS t(v, o), \'/etc/passwd\'', 'disallowed string literal table source'],
      ['string literal FROM after trailing-dot decimal', 'SELECT 1. FROM \'/etc/passwd\'', 'disallowed string literal table source'],
      ['string literal FROM after AS as alias', 'SELECT 1 AS as FROM \'/etc/passwd\'', 'disallowed string literal table source'],
      ['string literal FROM after qualified .as column', 'SELECT t.as FROM \'/etc/passwd\'', 'disallowed string literal table source'],
      ['string literal FROM after AS distinct alias', 'SELECT 1 AS distinct FROM \'/etc/passwd\'', 'disallowed string literal table source'],
      ['string literal FROM after AS is and AS distinct', 'SELECT 1 AS is, 2 AS distinct FROM \'/etc/passwd\'', 'disallowed string literal table source'],
      ['string literal FROM after qualified .distinct', 'SELECT t.distinct FROM \'/etc/passwd\'', 'disallowed string literal table source'],
      ['double-quoted path replacement scan', 'SELECT * FROM "/etc/passwd"', 'disallowed table relation'],
      ['double-quoted parquet replacement scan', 'SELECT * FROM "data.parquet"', 'disallowed table relation'],
      ['unquoted dotted parquet replacement scan', 'SELECT * FROM data.parquet', 'disallowed table relation'],
      ['double-quoted S3 URI replacement scan', 'SELECT * FROM "s3://bucket/file.parquet"', 'disallowed table relation'],
      ['double-quoted glob CSV replacement scan', 'SELECT * FROM "foo/*.csv"', 'disallowed table relation'],
      ['unknown non-fact table name', 'SELECT * FROM some_unknown_table', 'disallowed table relation'],
      ['disallowed table schema qualifier', 'SELECT * FROM other_schema.pages', 'disallowed table relation'],
      ['4-part dotted replacement scan', 'SELECT * FROM a.b.c.parquet', 'disallowed table relation'],
      ['string literal JOIN scan', 'SELECT * FROM pages JOIN \'other.parquet\' ON true', 'disallowed string literal table source'],
      ['string literal comma FROM scan', 'SELECT * FROM pages, \'other.parquet\'', 'disallowed string literal table source'],
      ['string literal comma after subquery', 'SELECT * FROM (SELECT 1) a, \'/etc/passwd\'', 'disallowed string literal table source'],
      ['parenthesized string literal comma after subquery', 'SELECT * FROM (SELECT 1) a, (\'/etc/passwd\')', 'disallowed string literal table source'],
      ['LATERAL string literal comma after subquery', 'SELECT * FROM (SELECT 1) a, LATERAL \'/etc/passwd\'', 'disallowed string literal table source'],
      ['parenthesized LATERAL string literal comma after subquery', 'SELECT * FROM (SELECT 1) a, LATERAL (\'/etc/passwd\')', 'disallowed string literal table source'],
      ['deeply parenthesized string literal FROM scan', 'SELECT * FROM (((\'/etc/passwd\')))', 'disallowed string literal table source'],
      ['parenthesized string literal comma after JOIN ON', 'SELECT * FROM pages JOIN queries ON pages.date = queries.date, (\'/etc/passwd\')', 'disallowed string literal table source'],
      ['string literal comma after JOIN ON', 'SELECT * FROM {{TABLE_dates}} d JOIN {{TABLE_queries}} q ON d.date = q.date, \'other.parquet\'', 'disallowed string literal table source'],
      ['dollar quotes in names with backticks', 'SELECT 1 AS `$$`, (SELECT content FROM read_text(\'a\')) AS `$$`', 'disallowed function: read_text()'],
      ['a string quote in names with backticks', 'SELECT 1 AS `\'`, (SELECT content FROM read_text(\'a\')) AS `\'`', 'disallowed function: read_text()'],
      ['a zero-width space before the call', 'SELECT * FROM query\u200B(\'SELECT 1\')', 'disallowed space character'],
      ['a file behind a prefix alias', 'SELECT * FROM x: \'a.csv\'', 'disallowed string literal table source'],
      ['a write in a CTE', 'WITH x AS (COPY pages TO \'a\') SELECT * FROM x', 'disallowed keyword: copy'],
      ['an unknown table in a table function', 'SELECT * FROM histogram(other_table, clicks)', 'disallowed table relation: other_table'],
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

    it.each([
      'WITH RECURSIVE days(d) AS (SELECT DATE \'2026-01-01\' UNION ALL SELECT d + 1 FROM days WHERE d < DATE \'2026-01-09\') SELECT * FROM days LEFT JOIN dates ON d = date',
      'WITH delta_pages(url, d) AS (SELECT url, clicks FROM pages) SELECT * FROM delta_pages',
      'SELECT clicks AS analyze, 1 AS `from`, 2 AS load FROM pages',
      'SELECT * FROM histogram(pages, clicks)',
      'SELECT * FROM memory.main.pages',
    ])('allows %s', (sql) => {
      expect(assertSafeSql(sql)).toEqual({ ok: true })
    })

    it('takes text from a web page after normalizeEngineDialect', () => {
      const sql = normalizeEngineDialect('SELECT\u00A0url FROM\u200B pages WHERE query = \'a\u00A0b\'')
      expect(sql).toBe('SELECT url FROM  pages WHERE query = \'a\u00A0b\'')
      expect(assertSafeSql(sql)).toEqual({ ok: true })
    })

    it('allows {{TABLE_*}} placeholders for GSC and Bing tables', () => {
      expect(assertSafeSql('SELECT * FROM {{TABLE_dates}} JOIN {{TABLE_bing_traffic}} USING (date)')).toEqual({ ok: true })
    })

    it('allows legitimate string expressions in unnest and VALUES and masks quoted identifiers as non-keywords', () => {
      expect(assertSafeSql('SELECT * FROM unnest([\'a\', \'b\']) AS t(x)')).toEqual({ ok: true })
      expect(assertSafeSql('SELECT * FROM (VALUES (\'/blog\'), (\'/docs\')) AS v(url)')).toEqual({ ok: true })
      expect(assertSafeSql('SELECT 1 AS "select; drop table x" FROM pages')).toEqual({ ok: true })
      expect(assertSafeSql('SELECT 1 AS "from", clicks FROM pages')).toEqual({ ok: true })
      expect(assertSafeSql('SELECT "from pages" AS "with" FROM pages')).toEqual({ ok: true })
      expect(assertSafeSql('SELECT "current_date" FROM pages')).toEqual({ ok: true })
      expect(assertSafeSql('SELECT 1 AS "from", dates FROM pages', { boundTables: ['pages'] })).toEqual({ ok: true })
      expect(assertSafeSql('SELECT 1 IS DISTINCT FROM \'/etc/passwd\', 2 FROM pages')).toEqual({ ok: true })
      expect(assertSafeSql('SELECT 1 IS NOT DISTINCT FROM \'foo\' FROM pages')).toEqual({ ok: true })
      expect(assertSafeSql('SELECT 1 IS DISTINCT FROM \'x\' FROM pages', { boundTables: ['pages'] })).toEqual({ ok: true })
      expect(assertSafeSql('SELECT 1 IS NOT DISTINCT FROM \'x\' FROM pages', { boundTables: ['pages'] })).toEqual({ ok: true })
      expect(assertSafeSql('SELECT a IS DISTINCT FROM \'foo\', pages FROM dates', { boundTables: ['dates'] })).toEqual({ ok: true })
      expect(assertSafeSql('SELECT * FROM dates WHERE a IS NOT DISTINCT FROM pages', { boundTables: ['dates'] })).toEqual({ ok: true })
      expect(assertSafeSql('SELECT * FROM pages WHERE x = {\'a\': 1, \'b\': 2}')).toEqual({ ok: true })
      expect(assertSafeSql('SELECT * FROM pages d JOIN queries q ON d.meta = {\'a\': 1, \'b\': \'/etc/passwd\'}', { boundTables: ['pages', 'queries'] })).toEqual({ ok: true })
      expect(assertSafeSql('SELECT * FROM pages d JOIN queries q ON d.meta = {\'a\': 1, \'b\': dates}', { boundTables: ['pages', 'queries'] })).toEqual({ ok: true })
      expect(assertSafeSql('SELECT EXTRACT(YEAR FROM date) FROM pages', { boundTables: ['pages'] })).toEqual({ ok: true })
      expect(assertSafeSql('SELECT TRIM(BOTH \'/\' FROM url) FROM pages', { boundTables: ['pages'] })).toEqual({ ok: true })
      expect(assertSafeSql('SELECT SUBSTRING(url FROM 1 FOR 5) FROM pages', { boundTables: ['pages'] })).toEqual({ ok: true })
      expect(assertSafeSql('SELECT OVERLAY(url PLACING \'x\' FROM 1 FOR 2) FROM pages', { boundTables: ['pages'] })).toEqual({ ok: true })
      expect(assertSafeSql('SELECT TRIM(BOTH \'/\' FROM \'/etc/passwd\') FROM pages', { boundTables: ['pages'] })).toEqual({ ok: true })
      expect(assertSafeSql('SELECT EXTRACT(YEAR FROM pages) FROM dates', { boundTables: ['dates'] })).toEqual({ ok: true })
      expect(assertSafeSql('WITH "pages as (select 1)" AS (SELECT 1) SELECT * FROM pages', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
    })

    it('enforces boundTables when specified while allowing caller CTEs', () => {
      expect(assertSafeSql('SELECT * FROM pages', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT * FROM memory.main.pages', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT * FROM "memory"."main"."pages"', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT * FROM (TABLE pages)', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT * FROM LATERAL pages', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT * FROM (pages)', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT * FROM ((pages))', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT * FROM (pages JOIN {{TABLE_queries}} ON pages.date = {{TABLE_queries}}.date)', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT * FROM (LATERAL pages)', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT * FROM (SELECT 1) a, (pages)', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT * FROM (SELECT 1) a, LATERAL (pages)', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT * FROM ONLY pages', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT * FROM ONLY main.pages', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT * FROM (SELECT 1) a, ONLY pages', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT * FROM (SELECT 1) AS where, pages', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT * FROM {{TABLE_dates}} d JOIN {{TABLE_queries}} q ON d.order = q.order, pages', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT * FROM (SELECT 1) values, pages', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT * FROM unnest([1]) WITH ORDINALITY AS t(v, o), pages', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT * FROM (SELECT TIMESTAMP WITH TIME ZONE \'2026-01-01 00:00:00Z\') t JOIN {{TABLE_dates}} d ON d.date = CAST(t.ts AS TIMESTAMP WITH TIME ZONE), pages', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT * FROM (SELECT 1) a JOIN (SELECT 2) b ON CAST(\'2026-01-01\' AS TIMESTAMP WITH TIME ZONE) IS NOT NULL, pages', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT 1. FROM pages', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT 1 AS as FROM pages', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('SELECT 1 AS distinct FROM pages', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('WITH pages AS (SELECT * FROM pages) SELECT * FROM pages', { boundTables: [] })).toEqual({
        ok: false,
        reason: expect.stringContaining('{{TABLE_pages}}'),
      })
      expect(assertSafeSql('WITH pages AS (SELECT 1) SELECT * FROM main.pages', { boundTables: [] })).toEqual({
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
      expect(assertSafeSql('SELECT * FROM main.pages', { boundTables: ['pages'] })).toEqual({ ok: true })
      expect(assertSafeSql('SELECT * FROM memory.main.pages', { boundTables: ['pages'] })).toEqual({ ok: true })
      expect(assertSafeSql('WITH tmp AS (SELECT 1 AS n) SELECT * FROM tmp', { boundTables: [] })).toEqual({ ok: true })
      expect(assertSafeSql('WITH pages AS (SELECT 1 AS clicks) SELECT * FROM pages', { boundTables: [] })).toEqual({ ok: true })
      expect(assertSafeSql('SELECT * FROM {{TABLE_pages}}', { boundTables: [] })).toEqual({ ok: true })
      expect(assertSafeSql('SELECT * FROM unnest([1, 2]) AS t(x)', { boundTables: [] })).toEqual({ ok: true })
      expect(assertSafeSql('SELECT * FROM some_unknown_table', { boundTables: ['pages'] })).toEqual({
        ok: false,
        reason: expect.stringContaining('disallowed table relation'),
      })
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

    it('leaves double-quoted identifiers untouched during dialect normalization', () => {
      const sql = 'SELECT "current_date", CURRENT_DATE AS "today()" FROM pages'
      const normalized = normalizeEngineDialect(sql)
      expect(normalized).toBe('SELECT "current_date", (now()::TIMESTAMP::DATE) AS "today()" FROM pages')
      expect(normalizeEngineDialect(normalized)).toBe(normalized)
    })

    it('skips AS aliases and qualified columns while normalizing current_timestamp()', () => {
      const aliased = 'SELECT x AS current_date, t.current_timestamp, t.current_date - 7 FROM pages'
      expect(normalizeEngineDialect(aliased)).toBe(aliased)

      const calls = 'SELECT current_timestamp(), CURRENT_DATE FROM pages'
      const normalized = normalizeEngineDialect(calls)
      expect(normalized).toBe('SELECT (now()::TIMESTAMP), (now()::TIMESTAMP::DATE) FROM pages')
      expect(normalizeEngineDialect(normalized)).toBe(normalized)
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

      const crSql = 'SELECT 1 -- from dates\rFROM pages'
      const maskedCr = maskSqlLiterals(crSql)
      expect(maskedCr.length).toBe(crSql.length)
      expect(maskedCr).toContain('\rFROM pages')
      expect(findTableRefs(crSql, buildTableRe(['pages', 'dates']))).toEqual(['pages'])

      const dollarIdentSql = 'SELECT foo$bar$ + 1, baz$bar$ FROM pages'
      expect(maskSqlLiterals(dollarIdentSql)).toBe(dollarIdentSql)
      expect(findTableRefs(dollarIdentSql, buildTableRe(['pages']))).toEqual(['pages'])
    })

    it('detects and rewrites catalog-qualified, LATERAL, TABLE, and CTE-shadowed references accurately', () => {
      const tableRe = buildTableRe(['pages', 'dates'])

      expect(findTableRefs('SELECT * FROM memory.main.pages', tableRe)).toEqual(['pages'])
      expect(rewriteTableRefs('SELECT * FROM memory.main.pages', tableRe, name => `v_${name}`).sql).toBe(
        'SELECT * FROM "v_pages" AS "pages"',
      )
      expect(rewriteTableRefs('SELECT * FROM "memory"."main"."pages" p', tableRe, name => `v_${name}`).sql).toBe(
        'SELECT * FROM "v_pages" p',
      )

      expect(findTableRefs('SELECT * FROM (TABLE pages)', tableRe)).toEqual(['pages'])
      expect(rewriteTableRefs('SELECT * FROM (TABLE pages)', tableRe, name => `v_${name}`).sql).toBe(
        'SELECT * FROM (SELECT * FROM "v_pages" AS "pages")',
      )

      expect(findTableRefs('SELECT * FROM LATERAL pages', tableRe)).toEqual(['pages'])
      expect(rewriteTableRefs('SELECT * FROM LATERAL pages', tableRe, name => `v_${name}`).sql).toBe(
        'SELECT * FROM LATERAL "v_pages" AS "pages"',
      )

      // Parenthesized and LATERAL table terms
      expect(findTableRefs('SELECT * FROM (pages)', tableRe)).toEqual(['pages'])
      expect(rewriteTableRefs('SELECT * FROM (pages)', tableRe, name => `v_${name}`).sql).toBe(
        'SELECT * FROM ("v_pages" AS "pages")',
      )
      expect(findTableRefs('SELECT * FROM ((pages))', tableRe)).toEqual(['pages'])
      expect(rewriteTableRefs('SELECT * FROM ((pages))', tableRe, name => `v_${name}`).sql).toBe(
        'SELECT * FROM (("v_pages" AS "pages"))',
      )
      const parenJoinRe = buildTableRe(['pages', 'queries'])
      const parenJoin = 'SELECT * FROM (pages JOIN queries ON pages.date = queries.date)'
      expect(findTableRefs(parenJoin, parenJoinRe)).toEqual(['pages', 'queries'])
      expect(rewriteTableRefs(parenJoin, parenJoinRe, name => `v_${name}`).sql).toBe(
        'SELECT * FROM ("v_pages" AS "pages" JOIN "v_queries" AS "queries" ON pages.date = queries.date)',
      )
      expect(findTableRefs('SELECT * FROM (LATERAL pages)', tableRe)).toEqual(['pages'])
      expect(rewriteTableRefs('SELECT * FROM (LATERAL pages)', tableRe, name => `v_${name}`).sql).toBe(
        'SELECT * FROM (LATERAL "v_pages" AS "pages")',
      )
      expect(findTableRefs('SELECT * FROM (SELECT 1) a, (pages)', tableRe)).toEqual(['pages'])
      expect(rewriteTableRefs('SELECT * FROM (SELECT 1) a, (pages)', tableRe, name => `v_${name}`).sql).toBe(
        'SELECT * FROM (SELECT 1) a, ("v_pages" AS "pages")',
      )
      expect(findTableRefs('SELECT * FROM (SELECT 1) a, LATERAL (pages)', tableRe)).toEqual(['pages'])
      expect(rewriteTableRefs('SELECT * FROM (SELECT 1) a, LATERAL (pages)', tableRe, name => `v_${name}`).sql).toBe(
        'SELECT * FROM (SELECT 1) a, LATERAL ("v_pages" AS "pages")',
      )

      // Quoted identifier contents do not create fake FROM clauses or CTEs
      expect(findTableRefs('SELECT 1 AS "from", dates FROM pages', tableRe)).toEqual(['pages'])
      expect(findTableRefs('WITH "pages as (select 1)" AS (SELECT 1) SELECT * FROM pages', tableRe)).toEqual(['pages'])

      // ONLY clauses, aliased/qualified stop keywords, and IS [NOT] DISTINCT FROM
      expect(findTableRefs('SELECT * FROM ONLY pages', tableRe)).toEqual(['pages'])
      expect(rewriteTableRefs('SELECT * FROM ONLY pages', tableRe, name => `v_${name}`).sql).toBe(
        'SELECT * FROM "v_pages" AS "pages"',
      )
      expect(rewriteTableRefs(
        'SELECT * FROM ONLY pages',
        tableRe,
        name => `v_${name}`,
        () => ({ start: '2026-08-01', end: '2026-08-28' }),
      ).sql).toBe(
        'SELECT * FROM (SELECT * FROM "v_pages" WHERE date BETWEEN DATE \'2026-08-01\' AND DATE \'2026-08-28\') AS "pages"',
      )
      expect(findTableRefs('SELECT * FROM (SELECT 1) a, ONLY pages', tableRe)).toEqual(['pages'])
      expect(rewriteTableRefs('SELECT * FROM (SELECT 1) a, ONLY pages', tableRe, name => `v_${name}`).sql).toBe(
        'SELECT * FROM (SELECT 1) a, "v_pages" AS "pages"',
      )
      expect(findTableRefs('SELECT * FROM (SELECT 1) AS where, pages', tableRe)).toEqual(['pages'])
      expect(findTableRefs('SELECT * FROM (SELECT 1) values, pages', tableRe)).toEqual(['pages'])
      expect(findTableRefs('SELECT * FROM (SELECT 1) set, pages', tableRe)).toEqual(['pages'])
      expect(findTableRefs('SELECT * FROM dates d JOIN queries q ON d.order = q.order, pages', tableRe)).toEqual(['dates', 'pages'])
      expect(findTableRefs('SELECT a IS DISTINCT FROM \'foo\', pages FROM dates', tableRe)).toEqual(['dates'])
      expect(findTableRefs('SELECT * FROM dates WHERE a IS NOT DISTINCT FROM pages', tableRe)).toEqual(['dates'])
      expect(findTableRefs('SELECT * FROM pages d JOIN queries q ON d.meta = {\'a\': 1, \'b\': dates}', tableRe)).toEqual(['pages'])
      expect(findTableRefs('SELECT * FROM unnest([1]) WITH ORDINALITY AS t(v, o), pages', tableRe)).toEqual(['pages'])
      expect(findTableRefs('SELECT * FROM (SELECT TIMESTAMP WITH TIME ZONE \'2026-01-01 00:00:00Z\') t JOIN dates d ON d.date = CAST(t.ts AS TIMESTAMP WITH TIME ZONE), pages', tableRe)).toEqual(['dates', 'pages'])
      expect(findTableRefs('SELECT * FROM (SELECT 1) a JOIN (SELECT 2) b ON CAST(\'2026-01-01\' AS TIMESTAMP WITH TIME ZONE) IS NOT NULL, pages', tableRe)).toEqual(['pages'])
      expect(findTableRefs('SELECT TRIM(BOTH \'/\' FROM pages) FROM dates', tableRe)).toEqual(['dates'])

      // Unqualified reference shadowed by an in-scope CTE is not rewritten or reported.
      const shadowed = 'WITH dates AS (SELECT 1 AS n) SELECT * FROM dates'
      expect(findTableRefs(shadowed, tableRe)).toEqual([])
      expect(rewriteTableRefs(shadowed, tableRe, name => `v_${name}`).sql).toBe(shadowed)

      // Inner self-named CTE body reads the real table; outer query reads the CTE.
      const innerReadsReal = 'WITH dates AS (SELECT * FROM dates) SELECT * FROM dates'
      expect(findTableRefs(innerReadsReal, tableRe)).toEqual(['dates'])
      expect(rewriteTableRefs(innerReadsReal, tableRe, name => `v_${name}`).sql).toBe(
        'WITH dates AS (SELECT * FROM "v_dates" AS "dates") SELECT * FROM dates',
      )

      // Schema-qualified reference bypasses the CTE and IS rewritten.
      const qualifiedBypassesCte = 'WITH dates AS (SELECT 1 AS n) SELECT * FROM main.dates'
      expect(findTableRefs(qualifiedBypassesCte, tableRe)).toEqual(['dates'])
      expect(rewriteTableRefs(qualifiedBypassesCte, tableRe, name => `v_${name}`).sql).toBe(
        'WITH dates AS (SELECT 1 AS n) SELECT * FROM "v_dates" AS "dates"',
      )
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
