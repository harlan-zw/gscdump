import type { TopNBreakdownQuery } from '@gscdump/contracts/archetypes'
import { compileArchetypeSql } from '@gscdump/engine-duckdb-wasm'
import { it } from 'vitest'
import { pagingArchetype, verifyDeviceMovers, verifyMoverRanking, verifyPaging } from '../../engine/test/helpers/breakdown-paging'

it.each([false, true])('exports tied browser SQL breakdown rows with comparison=%s', async (comparison) => {
  await verifyPaging(limit => compileArchetypeSql(pagingArchetype(limit, comparison)), comparison)
})

it('exports tied new-query movers without losing rows at page boundaries', async () => {
  await verifyPaging(limit => compileArchetypeSql({
    ...pagingArchetype(limit, true),
    compareRange: { start: '2026-01-01', end: '2026-01-31' },
    movers: 'new',
  }))
})

function compileMovers(query: TopNBreakdownQuery) {
  const plan = compileArchetypeSql(query)
  return { ...plan, sql: plan.sql.replaceAll(/\bqueries\b/g, 'mover_inputs') }
}

it('filters and ranks movers before applying the row limit', async () => {
  await verifyMoverRanking(compileMovers)
})

it('ranks device movers by selected metric change', async () => {
  await verifyDeviceMovers(compileMovers)
})
