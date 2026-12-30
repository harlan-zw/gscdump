// One table of comparison reads, answered by every engine that joins two windows.
// The expected rows come from FACTS below, never from another engine, so two
// engines that agree on a wrong row still fail.

import type { AnalysisParams } from '@gscdump/engine/analysis-types'
import type { ColumnarEntityFact } from '@gscdump/engine/columnar-pack'
import type { ComparisonFilter, ComparisonOrderBy, ResolverOptions } from '@gscdump/engine/resolver'
import type { BuilderState, Filter } from 'gscdump/query'
import type { SQLInputValue } from 'node:sqlite'
import { DatabaseSync } from 'node:sqlite'
import { analyzeInBrowser } from '@gscdump/analysis'
import { defaultAnalyzerRegistry } from '@gscdump/analysis/registry'
import { createGscApiQuerySource } from '@gscdump/engine-gsc-api'
import { sqliteResolverAdapter } from '@gscdump/engine-sqlite'
import { runAnalyzerFromSource } from '@gscdump/engine/analyzer'
import { decodeColumnarReadPack, encodeColumnarReadPack, queryColumnarReadPack } from '@gscdump/engine/columnar-pack'
import { createNodeDuckDBHandle, resetNodeDuckDB } from '@gscdump/engine/node'
import { createIcebergResolverAdapter, resolveComparisonSQL, resolveComparisonSQLOptimized } from '@gscdump/engine/resolver'
import { and, between, clicks, ctr, date, extractDateRange, extractMetricFilters, gt, gte, impressions, lt, lte, page, position, query, topLevel } from 'gscdump/query'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const SITE = 42
const NOW = { startDate: '2026-03-08', endDate: '2026-03-14' }
const BEFORE = { startDate: '2026-03-01', endDate: '2026-03-07' }

interface Metrics { clicks: number, impressions: number, position: number }
interface Fact { now?: Metrics, before?: Metrics }

const QUERIES: Record<string, Fact> = {
  'steady': { now: { clicks: 20, impressions: 200, position: 2 }, before: { clicks: 18, impressions: 180, position: 2 } },
  // Still has traffic, below 100 impressions now.
  'shrunk': { now: { clicks: 9, impressions: 50, position: 4 }, before: { clicks: 10, impressions: 200, position: 4 } },
  // More clicks from fewer impressions, below 100 impressions now.
  'sharper': { now: { clicks: 8, impressions: 60, position: 2 }, before: { clicks: 4, impressions: 160, position: 7 } },
  // Still has traffic, below page one now.
  'slipped': { now: { clicks: 5, impressions: 300, position: 14 }, before: { clicks: 30, impressions: 300, position: 3 } },
  'lost big': { before: { clicks: 12, impressions: 240, position: 5 } },
  // Stored rows without impressions. The row is lost, as if it had none.
  'faded': { now: { clicks: 0, impressions: 0, position: 0 }, before: { clicks: 6, impressions: 120, position: 4 } },
  'lost small': { before: { clicks: 1, impressions: 10, position: 30 } },
  'new big': { now: { clicks: 7, impressions: 140, position: 6 } },
  'new small': { now: { clicks: 1, impressions: 5, position: 9 } },
}
const PAGES: Record<string, Fact> = {
  '/docs': { now: { clicks: 4, impressions: 40, position: 3 }, before: { clicks: 4, impressions: 40, position: 3 } },
  '/docs/deep': { now: { clicks: 7, impressions: 200, position: 2 }, before: { clicks: 7, impressions: 200, position: 2 } },
  '/old': { before: { clicks: 6, impressions: 60, position: 4 } },
}

interface Case {
  name: string
  dimension?: 'query' | 'page'
  /** Every condition the caller sets, on the current and on the previous state. */
  filters?: Filter<any>[]
  comparisonFilter?: ComparisonFilter
  comparisonOrderBy?: ComparisonOrderBy
  rowLimit?: number
  /** Row keys in order. */
  rows: string[]
  /** Rows before the row cap. Defaults to the number of rows. */
  total?: number
}

const byChange = { column: 'clicksChange', dir: 'asc' } as const
const LOST = ['faded', 'lost big', 'lost small']

const CASES: Case[] = [
  { name: 'no threshold', rows: ['steady', 'shrunk', 'sharper', 'new big', 'slipped', 'new small', ...LOST] },

  // A minimum of clicks or impressions. A list of changes keeps a row that either window lifts over it.
  { name: 'minimum impressions', filters: [gte(impressions, 100)], rows: ['steady', 'new big', 'slipped', 'faded', 'lost big'] },
  { name: 'minimum impressions, new', filters: [gte(impressions, 100)], comparisonFilter: 'new', rows: ['new big'] },
  { name: 'minimum impressions, lost', filters: [gte(impressions, 100)], comparisonFilter: 'lost', rows: ['faded', 'lost big'] },
  { name: 'minimum impressions, declining', filters: [gte(impressions, 100)], comparisonFilter: 'declining', rows: ['shrunk', 'slipped', 'faded', 'lost big'] },
  { name: 'minimum impressions, improving', filters: [gte(impressions, 100)], comparisonFilter: 'improving', rows: ['steady', 'sharper', 'new big'] },
  { name: 'minimum impressions, largest losses first', filters: [gte(impressions, 100)], comparisonOrderBy: byChange, rows: ['slipped', 'lost big', 'faded', 'shrunk', 'steady', 'sharper', 'new big'] },
  { name: 'minimum impressions, lost, largest losses first', filters: [gte(impressions, 100)], comparisonFilter: 'lost', comparisonOrderBy: byChange, rows: ['lost big', 'faded'] },
  { name: 'minimum impressions, new, largest losses first', filters: [gte(impressions, 100)], comparisonFilter: 'new', comparisonOrderBy: byChange, rows: ['new big'] },
  { name: 'minimum impressions and a row cap', filters: [gte(impressions, 100)], rowLimit: 2, rows: ['steady', 'new big'], total: 5 },
  { name: 'minimum impressions, largest losses first, and a row cap', filters: [gte(impressions, 100)], comparisonOrderBy: byChange, rowLimit: 4, rows: ['slipped', 'lost big', 'faded', 'shrunk'], total: 7 },
  { name: 'minimum clicks', filters: [gte(clicks, 10)], rows: ['steady', 'lost big'] },
  { name: 'minimum clicks, declining', filters: [gte(clicks, 10)], comparisonFilter: 'declining', rows: ['shrunk', 'slipped', 'lost big'] },
  { name: 'more impressions than, declining', filters: [gt(impressions, 200)], comparisonFilter: 'declining', rows: ['slipped', 'lost big'] },

  // A maximum of clicks, impressions, or CTR. A lost row has none now, so it meets every one.
  { name: 'maximum clicks', filters: [lte(clicks, 5)], rows: ['slipped', 'new small', ...LOST] },
  { name: 'zero clicks, lost', filters: [lte(clicks, 0)], comparisonFilter: 'lost', rows: LOST },
  { name: 'zero clicks, declining', filters: [lte(clicks, 0)], comparisonFilter: 'declining', rows: LOST },
  { name: 'fewer clicks than, lost', filters: [lt(clicks, 1)], comparisonFilter: 'lost', rows: LOST },
  { name: 'maximum impressions, declining', filters: [lte(impressions, 60)], comparisonFilter: 'declining', rows: ['shrunk', ...LOST] },
  { name: 'maximum CTR', filters: [lte(ctr, 0.06)], rows: ['new big', 'slipped', ...LOST] },
  { name: 'maximum CTR, lost', filters: [lte(ctr, 0.01)], comparisonFilter: 'lost', rows: LOST },

  // CTR and position are not amounts. They test the current window, or the earlier one of a lost row.
  { name: 'minimum CTR', filters: [gte(ctr, 0.09)], rows: ['steady', 'shrunk', 'sharper', 'new small', 'lost small'] },
  { name: 'minimum CTR, declining', filters: [gte(ctr, 0.09)], comparisonFilter: 'declining', rows: ['shrunk', 'lost small'] },
  { name: 'maximum position', filters: [lte(position, 10)], rows: ['steady', 'shrunk', 'sharper', 'new big', 'new small', 'faded', 'lost big'] },
  { name: 'maximum position, lost', filters: [lte(position, 10)], comparisonFilter: 'lost', rows: ['faded', 'lost big'] },
  { name: 'maximum position, new', filters: [lte(position, 8)], comparisonFilter: 'new', rows: ['new big'] },
  { name: 'maximum position, declining', filters: [lte(position, 10)], comparisonFilter: 'declining', rows: ['shrunk', 'faded', 'lost big'] },
  { name: 'maximum position, largest losses first', filters: [lte(position, 10)], comparisonOrderBy: byChange, rows: ['lost big', 'faded', 'shrunk', 'new small', 'steady', 'sharper', 'new big'] },
  { name: 'minimum position', filters: [gte(position, 10)], rows: ['slipped', 'lost small'] },

  // A range is a minimum and a maximum.
  ...[
    { name: 'range of impressions', filters: [between(impressions, 100, 250)] },
    { name: 'minimum and maximum impressions', filters: [gte(impressions, 100), lte(impressions, 250)] },
  ].flatMap((range): Case[] => [
    { ...range, rows: ['steady', 'new big', 'faded', 'lost big'] },
    { ...range, name: `${range.name}, declining`, comparisonFilter: 'declining', rows: ['shrunk', 'faded', 'lost big'] },
    { ...range, name: `${range.name}, lost`, comparisonFilter: 'lost', rows: ['faded', 'lost big'] },
  ]),
  { name: 'range of positions, declining', filters: [between(position, 4, 14)], comparisonFilter: 'declining', rows: ['shrunk', 'slipped', 'faded', 'lost big'] },
  { name: 'minimum impressions and maximum position', filters: [gte(impressions, 100), lte(position, 10)], rows: ['steady', 'new big', 'faded', 'lost big'] },
  { name: 'minimum impressions and maximum position, declining', filters: [gte(impressions, 100), lte(position, 10)], comparisonFilter: 'declining', rows: ['shrunk', 'faded', 'lost big'] },

  { name: 'lost pages', dimension: 'page', comparisonFilter: 'lost', rows: ['/old'] },
  { name: 'top level pages', dimension: 'page', filters: [topLevel(page)], rows: ['/docs', '/old'] },
  { name: 'top level pages, lost', dimension: 'page', filters: [topLevel(page)], comparisonFilter: 'lost', rows: ['/old'] },
]

type Row = Record<string, string | number>
interface Answer { rows: Row[], total: number }

const EMPTY: Metrics = { clicks: 0, impressions: 0, position: 0 }

function factsFor(testCase: Case): Record<string, Fact> {
  return testCase.dimension === 'page' ? PAGES : QUERIES
}

function expectedRow(key: string, fact: Fact): Row {
  const now = fact.now ?? EMPTY
  const before = fact.before ?? EMPTY
  return {
    key,
    clicks: now.clicks,
    impressions: now.impressions,
    ctr: now.impressions ? now.clicks / now.impressions : 0,
    position: now.position,
    prevClicks: before.clicks,
    prevImpressions: before.impressions,
    prevCtr: before.impressions ? before.clicks / before.impressions : 0,
    prevPosition: before.position,
  }
}

function pickRow(row: Record<string, unknown>, dimension: string): Row {
  const metrics = ['clicks', 'impressions', 'ctr', 'position', 'prevClicks', 'prevImpressions', 'prevCtr', 'prevPosition']
  return { key: String(row[dimension]), ...Object.fromEntries(metrics.map(metric => [metric, Number(row[metric])])) }
}

function windowState(testCase: Case, range: typeof NOW): BuilderState {
  const dimension = testCase.dimension === 'page' ? page : query
  return {
    dimensions: [dimension.dimension],
    metrics: ['clicks', 'impressions', 'ctr', 'position'],
    filter: and(between(date, range.startDate, range.endDate), ...(testCase.filters ?? [])),
    orderBy: { column: 'clicks', dir: 'desc' },
    rowLimit: testCase.rowLimit ?? 50,
  }
}

// Each window total is spread over two days, so a threshold must read the sum.
function dailyFacts(facts: Record<string, Fact>): ColumnarEntityFact[] {
  return Object.entries(facts).flatMap(([entity, fact]) => ([['now', '2026-03-09', '2026-03-12'], ['before', '2026-03-02', '2026-03-05']] as const).flatMap(([window, first, second]) => {
    const metrics = fact[window]
    if (!metrics)
      return []
    const half = Math.floor(metrics.impressions / 2)
    return [
      { date: first, entity, clicks: metrics.clicks, impressions: half, sumPosition: (metrics.position - 1) * half },
      { date: second, entity, clicks: 0, impressions: metrics.impressions - half, sumPosition: (metrics.position - 1) * (metrics.impressions - half) },
    ]
  }))
}

const duckdb = createNodeDuckDBHandle()
const sqlite = new DatabaseSync(':memory:')
let pack: Awaited<ReturnType<typeof decodeColumnarReadPack>>

beforeAll(async () => {
  for (const [table, legacyTable, column, facts] of [['queries', 'gsc_keywords', 'query', QUERIES], ['pages', 'gsc_pages', 'url', PAGES]] as const) {
    await duckdb.query(`CREATE OR REPLACE TABLE ${table} (site_id INTEGER, search_type INTEGER, date DATE, ${column} VARCHAR, clicks INTEGER, impressions INTEGER, sum_position DOUBLE)`)
    sqlite.exec(`CREATE TABLE ${legacyTable} (site_id INTEGER, date TEXT, ${column} TEXT, clicks INTEGER, impressions INTEGER, sum_position REAL)`)
    for (const row of dailyFacts(facts)) {
      await duckdb.query(`INSERT INTO ${table} VALUES (?, 0, ?, ?, ?, ?, ?)`, [SITE, row.date, row.entity, row.clicks, row.impressions, row.sumPosition])
      sqlite.prepare(`INSERT INTO ${legacyTable} VALUES (?, ?, ?, ?, ?, ?)`).run(SITE, row.date, row.entity, row.clicks, row.impressions, row.sumPosition)
    }
  }
  pack = await decodeColumnarReadPack(await encodeColumnarReadPack({
    dates: [],
    queries: dailyFacts(QUERIES),
    pages: dailyFacts(PAGES),
    scope: { dates: [], gaps: [] },
    selection: [],
    verbatimPages: true,
  }))
})

afterAll(() => {
  resetNodeDuckDB()
  sqlite.close()
})

type RunSql = (sql: string, params: unknown[]) => Promise<Record<string, unknown>[]>
const runDuckDB: RunSql = async (sql, params) => duckdb.query(sql, params)
const runSqlite: RunSql = async (sql, params) => sqlite.prepare(sql).all(...params as SQLInputValue[])

async function readWithResolver<TKey extends string>(options: ResolverOptions<TKey>, run: RunSql, testCase: Case): Promise<Answer> {
  const args = [windowState(testCase, NOW), windowState(testCase, BEFORE), options, testCase.comparisonFilter, testCase.comparisonOrderBy] as const
  const plain = resolveComparisonSQL(...args)
  const counted = resolveComparisonSQLOptimized(...args)
  const [rows, count, countedRows] = await Promise.all([run(plain.sql, plain.params), run(plain.countSql, plain.countParams), run(counted.sql, counted.params)])
  expect(countedRows.map(({ totalCount: _totalCount, ...row }) => row)).toEqual(rows)
  expect(Number(countedRows[0]?.totalCount ?? 0)).toBe(Number(count[0]!.total))
  return { rows, total: Number(count[0]!.total) } as Answer
}

function analyzerParams(testCase: Case): AnalysisParams {
  return {
    type: 'data-query',
    q: windowState(testCase, NOW),
    qc: windowState(testCase, BEFORE),
    comparisonFilter: testCase.comparisonFilter,
    comparisonOrderBy: testCase.comparisonOrderBy,
  }
}

/** Google returns the rows of one window. It knows no metric threshold and no `topLevel`. */
function googleClient() {
  return {
    async* query(_siteUrl: string, builder: { getState: () => BuilderState }) {
      const state = builder.getState()
      const { startDate } = extractDateRange(state.filter)
      const dimension = state.dimensions[0]
      const facts = dimension === 'page' ? PAGES : QUERIES
      if (!dimension) {
        yield [{ clicks: 1, impressions: 1, ctr: 1, position: 1 }]
        return
      }
      yield Object.entries(facts).flatMap(([key, fact]) => {
        const metrics = startDate === NOW.startDate ? fact.now : fact.before
        return metrics?.impressions ? [{ [dimension]: key, ...metrics, ctr: metrics.clicks / metrics.impressions }] : []
      }).sort((a, b) => Number(b.clicks) - Number(a.clicks)).slice(0, state.rowLimit)
    },
  }
}

const ENGINES: Record<string, (testCase: Case) => Promise<Answer>> = {
  'DuckDB': testCase => readWithResolver({ adapter: createIcebergResolverAdapter(), siteId: SITE, searchType: 0 }, runDuckDB, testCase),
  'R2 SQL dialect': testCase => readWithResolver({ adapter: createIcebergResolverAdapter({ dialect: 'r2sql' }), siteId: SITE, searchType: 0 }, runDuckDB, testCase),
  'SQLite': testCase => readWithResolver({ adapter: sqliteResolverAdapter, siteId: SITE }, runSqlite, testCase),
  'browser': async (testCase) => {
    const { results, meta } = await analyzeInBrowser({ query: (sql, params) => runDuckDB(sql, params ?? []) as never }, { schema: 'main' }, analyzerParams(testCase), defaultAnalyzerRegistry)
    return { rows: results as Row[], total: Number(meta.totalCount) }
  },
  'columnar pack': async (testCase) => {
    const metricFilters = extractMetricFilters(windowState(testCase, NOW).filter).map(filter => ({
      metric: filter.dimension as 'clicks',
      operator: filter.operator as 'metricGte',
      value: Number(filter.expression),
      ...(filter.expression2 === undefined ? {} : { value2: Number(filter.expression2) }),
    }))
    const read = queryColumnarReadPack(pack, {
      table: testCase.dimension === 'page' ? 'pages' : 'queries',
      range: NOW,
      previousRange: BEFORE,
      metricFilters,
      comparisonFilter: testCase.comparisonFilter,
      comparisonOrderBy: testCase.comparisonOrderBy,
      orderBy: { column: 'clicks', dir: 'desc' },
      offset: 0,
      limit: testCase.rowLimit ?? 50,
    })
    return { rows: read.rows as Row[], total: read.totalCount }
  },
  'live row join': async (testCase) => {
    const source = createGscApiQuerySource({ client: googleClient() as never, siteUrl: 'sc-domain:example.com' })
    const { results, meta } = await runAnalyzerFromSource(source, analyzerParams(testCase), defaultAnalyzerRegistry)
    return { rows: results as Row[], total: Number(meta.totalCount) }
  },
}

describe.each(Object.keys(ENGINES))('comparison rows from %s', (engine) => {
  // A pack holds no `topLevel` filter. The caller sends that read to SQL.
  const cases = CASES.filter(testCase => engine !== 'columnar pack' || !testCase.filters?.some(filter => filter._filters[0]!.operator === 'topLevel'))

  it.each(cases)('$name', async (testCase) => {
    const answer = await ENGINES[engine]!(testCase)
    const facts = factsFor(testCase)
    const actual = answer.rows.map(row => pickRow(row, testCase.dimension ?? 'query'))
    const expected = testCase.rows.map(key => expectedRow(key, facts[key]!))
    expect(actual.map(row => row.key)).toEqual(testCase.rows)
    for (const [index, row] of actual.entries()) {
      for (const [column, value] of Object.entries(expected[index]!)) {
        if (typeof value === 'number')
          expect(row[column], `${row.key} ${column}`).toBeCloseTo(value, 9)
      }
    }
    expect(answer.total).toBe(testCase.total ?? testCase.rows.length)
  })
})
