import type { TopNBreakdownQuery } from '@gscdump/contracts/archetypes'
import { buildArchetypeSql, TABLE_PLACEHOLDER } from '@gscdump/cloudflare/server-tail'
import { expect, it } from 'vitest'
import { db, pagingArchetype, verifyPaging } from '../../engine/test/helpers/breakdown-paging'

it.each([false, true])('exports tied server breakdown rows with comparison=%s', async (comparison) => {
  await verifyPaging((limit) => {
    const plan = buildArchetypeSql(pagingArchetype(limit, comparison), { partitionPruned: true })
    return { ...plan, sql: plan.sql.replaceAll(TABLE_PLACEHOLDER, 'queries') }
  }, comparison)
})

it('exports tied new-query movers without losing rows at page boundaries', async () => {
  await verifyPaging((limit) => {
    const query = { ...pagingArchetype(limit, true), compareRange: { start: '2026-01-01', end: '2026-01-31' }, movers: 'new' as const }
    const plan = buildArchetypeSql(query, { partitionPruned: true })
    return { ...plan, sql: plan.sql.replaceAll(TABLE_PLACEHOLDER, 'queries') }
  })
})

it('filters and ranks movers by the requested change before applying the row limit', async () => {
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
    const plan = buildArchetypeSql(query, { partitionPruned: true })
    const rows = await db.query(plan.sql.replaceAll(TABLE_PLACEHOLDER, 'mover_inputs'), plan.params)
    expect(rows.map(row => row.query), `${movers} ${moverMetric}`).toEqual(expected)
  }
})
