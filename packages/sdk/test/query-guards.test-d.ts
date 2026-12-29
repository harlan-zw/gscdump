// Wrong queries that must not compile. Each `@ts-expect-error` fails the typecheck
// when its guard stops working.

import type { StorageEngine } from '@gscdump/engine/contracts'
import type { RebuildRollupsOptions } from '@gscdump/engine/rollups'
import type { GscSearchAnalyticsFilterGroup } from 'gscdump/contracts'
import type { BuilderState } from 'gscdump/query'
import type { LogicalQueryPlan } from 'gscdump/query/plan'
import { createIcebergResolverAdapter, pgResolverAdapter, resolveToSQL } from '@gscdump/engine/resolver'
import { createSqlQuerySource } from '@gscdump/engine/source'
import { between, clicks, contains, date, eq, gte, or, page, query, searchType, topLevel } from 'gscdump/query'
import { describe, it } from 'vitest'

declare const state: BuilderState
declare const store: StorageEngine
const adapter = createIcebergResolverAdapter()
declare const execute: () => Promise<never[]>

describe('a query that reads too much does not compile', () => {
  it('names the Site and the search type of a shared table', () => {
    resolveToSQL(state, { adapter: pgResolverAdapter })
    resolveToSQL(state, { adapter, siteId: 1, searchType: 0 })
    // @ts-expect-error The search type is missing.
    resolveToSQL(state, { adapter, siteId: 1 })
    // @ts-expect-error The Site is missing.
    resolveToSQL(state, { adapter, searchType: 0 })
    // @ts-expect-error A spread that can leave the Site out is not enough.
    resolveToSQL(state, { adapter, searchType: 0, ...({} as { siteId?: number }) })
    // @ts-expect-error The source of a shared table needs both.
    createSqlQuerySource({ name: 'lake', adapter, execute, siteId: 1 })
  })

  it('names the search type of a Store read', () => {
    store.query({ userId: 'u', searchType: 'web' }, state)
    // @ts-expect-error The search type is missing.
    store.query({ userId: 'u' }, state)
    // @ts-expect-error The search type is missing.
    store.runSQL({ ctx: { userId: 'u' }, fileSets: {}, sql: '' })
    // @ts-expect-error A rollup over all types would overwrite the web rollup.
    const scope: RebuildRollupsOptions['searchType'] = 'all'
    void scope
  })
})

describe('an OR group that no engine can apply does not compile', () => {
  it('holds dimension conditions only', () => {
    or(contains(query, 'nuxt'), eq(page, '/'))
    // @ts-expect-error A threshold applies to every row.
    or(contains(query, 'nuxt'), gte(clicks, 10))
    // @ts-expect-error A date range applies to every row.
    or(contains(query, 'nuxt'), between(date, '2026-01-01', '2026-01-31'))
    // @ts-expect-error A search type applies to every row.
    or(contains(query, 'nuxt'), eq(searchType, 'web'))
    // @ts-expect-error topLevel applies to every row.
    or(contains(query, 'nuxt'), topLevel(page))
  })

  it('never reaches Google as an OR group', () => {
    // @ts-expect-error Google answers HTTP 400.
    const group: GscSearchAnalyticsFilterGroup = { groupType: 'or', filters: [] }
    void group
  })

  it('leaves a compiler no flat list to join with AND', () => {
    const plan = {} as LogicalQueryPlan
    // @ts-expect-error Read `dimensionFilterTree`.
    void plan.dimensionFilters
  })
})
