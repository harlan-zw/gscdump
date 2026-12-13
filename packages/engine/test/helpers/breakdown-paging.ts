import type { TopNBreakdownQuery } from '@gscdump/contracts/archetypes'
import type { BuilderState } from 'gscdump/query'
import { createNodeDuckDBHandle, resetNodeDuckDB } from '@gscdump/engine/node'
import { formatLiteral } from '@gscdump/engine/sql'
import { between, date } from 'gscdump/query'
import { afterAll, beforeAll, expect } from 'vitest'

export const db = createNodeDuckDBHandle()
export const parquetPath = db.makeTempPath('parquet')
export const currentRange = { start: '2026-03-01', end: '2026-03-31' }
export const previousRange = { start: '2026-02-01', end: '2026-02-28' }
const expected = Array.from({ length: 240 }, (_, i) => `term-${String(i).padStart(3, '0')}`)

export function pagingState(limit: number, range = currentRange): BuilderState {
  return {
    dimensions: ['query'],
    metrics: ['clicks', 'impressions', 'ctr', 'position'],
    filter: between(date, range.start, range.end),
    orderBy: { column: 'clicks', dir: 'desc' },
    rowLimit: limit,
  }
}

export function pagingArchetype(limit: number, comparison: boolean): TopNBreakdownQuery {
  return {
    archetype: 'top-n-breakdown',
    siteId: 'site-1',
    searchType: 'web',
    range: currentRange,
    ...(comparison ? { compareRange: previousRange } : {}),
    dimension: 'query',
    metrics: ['clicks', 'impressions', 'ctr', 'position'],
    orderBy: { metric: 'clicks', dir: 'desc' },
    limit,
  }
}

beforeAll(async () => {
  await db.query('CREATE TABLE queries (date DATE, query VARCHAR, clicks INTEGER, impressions INTEGER, sum_position DOUBLE)')
  // Every metric ties. Storage order must not decide which page contains a row.
  const values = [...expected].reverse().flatMap(key => [
    `('2026-03-05', '${key}', 0, 10, 20)`,
    `('2026-02-05', '${key}', 0, 10, 20)`,
  ])
  await db.query(`INSERT INTO queries VALUES ${values.join(', ')}`)
  await db.query('INSERT INTO queries VALUES (\'2026-03-05\', \'z-current\', 0, 10, 20), (\'2026-02-05\', \'z-previous\', 0, 10, 20)')
  await db.query(`COPY queries TO ${formatLiteral(parquetPath)} (FORMAT PARQUET)`)
  await db.query('CREATE TABLE page_queries AS SELECT q.*, suffix.url FROM queries q CROSS JOIN (VALUES (\'https://example.com/b\'), (\'https://example.com/a\')) suffix(url)')
})

afterAll(resetNodeDuckDB)

export async function verifyPaging(compile: (limit: number) => { sql: string, params: unknown[] }, comparison = false): Promise<void> {
  const exported: string[] = []
  for (const end of [100, 200, 300]) {
    const plan = compile(end)
    const rows = await db.query(plan.sql, plan.params)
    exported.push(...rows.slice(end - 100, end).map(row => String(row.query)))
  }
  const keys = [...expected, 'z-current', ...(comparison ? ['z-previous'] : [])]
  expect(exported).toEqual(keys)
  expect(new Set(exported).size).toBe(keys.length)
}

export async function verifyCompositePaging(compile: (limit: number) => { sql: string, params: unknown[] }): Promise<void> {
  const exported: string[] = []
  for (const end of [100, 200, 300, 400, 500]) {
    const plan = compile(end)
    const rows = await db.query(plan.sql, plan.params)
    exported.push(...rows.slice(end - 100, end).map(row => `${row.query}|${row.page}`))
  }
  const keys = [...expected, 'z-current'].flatMap(key => [
    `${key}|/a`,
    `${key}|/b`,
  ])
  expect(exported).toEqual(keys)
  expect(new Set(exported).size).toBe(keys.length)
}

export async function verifyMoverRanking(compile: (query: TopNBreakdownQuery) => { sql: string, params: unknown[] }): Promise<void> {
  await db.query(`
    CREATE TABLE mover_inputs AS SELECT date::DATE AS date, query, clicks, impressions, sum_position
    FROM (VALUES
      ('2026-02-05', 'alpha', 2, 8, 32), ('2026-03-05', 'alpha', 10, 12, 24),
      ('2026-02-05', 'beta', 8, 10, 10), ('2026-03-05', 'beta', 3, 100, 100),
      ('2026-02-05', 'gamma', 9, 30, 90), ('2026-03-05', 'gamma', 3, 20, 120),
      ('2026-03-05', 'only current', 0, 200, 0)
    ) AS facts(date, query, clicks, impressions, sum_position)
  `)
  const cases = [
    ['clicks', 'improving', ['alpha']],
    ['impressions', 'improving', ['only current', 'beta']],
    ['impressions', 'declining', ['gamma']],
    ['ctr', 'declining', ['beta', 'gamma']],
    ['position', 'improving', ['alpha']],
    ['position', 'declining', ['gamma']],
  ] as const
  for (const [moverMetric, movers, expected] of cases) {
    const query = { ...pagingArchetype(2, true), movers, moverMetric } satisfies TopNBreakdownQuery
    const plan = compile(query)
    const rows = await db.query(plan.sql, plan.params)
    expect(rows.map(row => row.query), `${movers} ${moverMetric}`).toEqual(expected)
  }
}

export async function verifyDeviceMovers(compile: (query: TopNBreakdownQuery) => { sql: string, params: unknown[] }): Promise<void> {
  await db.query(`
    CREATE TABLE dates AS SELECT date::DATE AS date,
      clicks_desktop, impressions_desktop, sum_position_desktop,
      clicks_mobile, impressions_mobile, sum_position_mobile,
      0 AS clicks_tablet, 0 AS impressions_tablet, 0 AS sum_position_tablet
    FROM (VALUES
      ('2026-02-05', 6, 20, 40, 2, 100, 100),
      ('2026-03-05', 5, 80, 160, 12, 110, 110)
    ) AS facts(date, clicks_desktop, impressions_desktop, sum_position_desktop,
      clicks_mobile, impressions_mobile, sum_position_mobile)
  `)
  const plan = compile({ ...pagingArchetype(1, true), dimension: 'device', movers: 'improving', moverMetric: 'impressions' })
  const rows = await db.query(plan.sql, plan.params)
  expect(rows.map(row => row.device)).toEqual(['DESKTOP'])
}
