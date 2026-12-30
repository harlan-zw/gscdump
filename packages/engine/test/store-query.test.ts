// `engine.query` on the real Store: Parquet files, manifest, and DuckDB.

import type { BuilderState, Filter } from 'gscdump/query'
import type { NodeHarness } from '../src/adapters/node-harness'
import type { Row, TableName } from '../src/storage'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { and, between, contains, country, date, eq, gsc, gte, impressions, inArray, or, page, query, regex } from 'gscdump/query'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createNodeHarness, resetNodeDuckDB } from '../src/adapters/node'
import { rebuildRollups } from '../src/rollups'

let dir: string
let store: NodeHarness
const DAY = '2026-12-01'
const NEXT_DAY = '2026-12-02'
const range = between(date, DAY, NEXT_DAY)

function fact(column: string, entity: string, clicks: number, impressionCount: number, day = DAY): Row {
  return { [column]: entity, date: day, clicks, impressions: impressionCount, sum_position: impressionCount }
}

async function write(table: TableName, day: string, rows: Row[], searchType?: 'image'): Promise<void> {
  await store.engine.writeDay({ userId: store.userId, siteId: 's', table, date: day, ...(searchType ? { searchType } : {}) }, rows)
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'gscdump-store-query-'))
  store = createNodeHarness({ dataDir: dir })
  await write('countries', DAY, [fact('country', 'usa', 10, 100), fact('country', 'gbr', 9, 90), fact('country', 'fra', 8, 80)])
  await write('countries', DAY, [fact('country', 'usa', 90, 900)], 'image')
  await write('queries', DAY, [fact('query', 'nuxt seo', 6, 60), fact('query', 'vue seo', 4, 80), fact('query', 'other', 9, 5)])
  await write('queries', NEXT_DAY, [fact('query', 'nuxt seo', 1, 5, NEXT_DAY)])
  await write('pages', DAY, [fact('url', '/a', 3, 30), fact('url', '/b', 2, 20)])
})

afterAll(async () => {
  resetNodeDuckDB()
  await rm(dir, { recursive: true, force: true })
})

async function read(state: BuilderState): Promise<Row[]> {
  const { rows } = await store.engine.query({ userId: store.userId, siteId: 's', searchType: 'web' }, state)
  return rows
}

function where(...filters: Filter<any>[]): Filter<any> {
  return and(range, ...filters)
}

describe('store query', () => {
  it('returns every value of a list', async () => {
    const rows = await read(gsc.select(country).where(where(inArray(country, ['usa', 'gbr']))).getState())
    expect(rows).toMatchObject([{ country: 'usa', clicks: 10 }, { country: 'gbr', clicks: 9 }])
  })

  it('joins an OR group with OR and the rest with AND', async () => {
    const either = or(contains(query, 'nuxt'), contains(query, 'vue'))
    expect((await read(gsc.select(query).where(where(either)).getState())).map(row => row.query)).toEqual(['nuxt seo', 'vue seo'])
    expect((await read(gsc.select(query).where(where(either, gte(impressions, 70))).getState())).map(row => row.query)).toEqual(['vue seo'])
  })

  it('leaves out the stored rows that a prefilter refuses', async () => {
    const rows = await read(gsc.select(query).where(range).prefilter(gte(impressions, 10)).getState())
    expect(rows).toMatchObject([{ query: 'nuxt seo', clicks: 6, impressions: 60 }, { query: 'vue seo', clicks: 4 }])
  })

  it('finds a Page by its full URL', async () => {
    expect(await read(gsc.select(page).where(where(eq(page, 'https://example.com/a'))).getState())).toMatchObject([{ page: '/a', clicks: 3 }])
  })

  it('sorts by a metric that the state does not select', async () => {
    const state: BuilderState = { ...gsc.select(query).where(range).getState(), metrics: ['clicks'], orderBy: { column: 'impressions', dir: 'desc' } }
    expect(await read(state)).toEqual([{ query: 'vue seo', clicks: 4 }, { query: 'nuxt seo', clicks: 7 }, { query: 'other', clicks: 9 }])
  })

  it('reads one day when a filter names it', async () => {
    expect(await read(gsc.select(query).where(where(eq(date, NEXT_DAY))).getState())).toMatchObject([{ query: 'nuxt seo', clicks: 1 }])
  })

  it.each([
    ['contains', contains(date, '2026-12')],
    ['a regex', regex(date, '^2026')],
    ['an impossible day', eq(date, '2026-13-45')],
  ])('refuses %s on a date', async (_name, filter) => {
    await expect(read(gsc.select(query).where(where(filter)).getState())).rejects.toMatchObject({ queryError: { kind: 'invalid-filter' } })
  })

  it('returns up to 1,000 rows when the state sets no limit', async () => {
    await write('pages', NEXT_DAY, Array.from({ length: 1200 }, (_, i) => fact('url', `/p/${i}`, 1, 10, NEXT_DAY)))
    const rows = await read(gsc.select(page).where(between(date, NEXT_DAY, NEXT_DAY)).getState())
    expect(rows).toHaveLength(1000)
  })
})

describe('store query scope', () => {
  const state = gsc.select(country).where(where(eq(country, 'usa'))).getState()

  it('adds all search types only when the caller asks for all', async () => {
    const { rows } = await store.engine.query({ userId: store.userId, siteId: 's', searchType: 'all' }, state)
    expect(rows).toMatchObject([{ country: 'usa', clicks: 100 }])
  })

  // JavaScript callers and casts skip the required type.
  it('refuses an untyped caller that names no search type', async () => {
    const tenant = { userId: store.userId, siteId: 's' }
    await expect(store.engine.query(tenant as never, state)).rejects.toThrow(/searchType/)
    await expect(store.engine.runSQL({ ctx: tenant, fileSets: { FILES: { table: 'countries' } }, sql: 'SELECT 1 FROM read_parquet({{FILES}})' } as never)).rejects.toThrow(/searchType/)
  })

  it('refuses a rollup without one search type, and writes nothing', async () => {
    const written: string[] = []
    const rebuild = (searchType: unknown) => rebuildRollups({
      engine: { runSQL: opts => store.engine.runSQL(opts), listPartitions: async () => [] },
      dataSource: { ...store.dataSource, write: async (key: string) => void written.push(key) },
      ctx: { userId: store.userId, siteId: 's' },
      defs: [{ id: 'fixed', windowDays: null, build: async () => 1 }],
      searchType,
    } as never)
    await expect(rebuild(undefined)).rejects.toThrow(/searchType/)
    await expect(rebuild('all')).rejects.toThrow(/searchType/)
    expect(written).toEqual([])
    await rebuild('web')
    expect(written).toHaveLength(1)
  })

  it('refuses a state that asks for another search type than the context', async () => {
    const image: BuilderState = { ...state, searchType: 'image' }
    await expect(store.engine.query({ userId: store.userId, siteId: 's', searchType: 'web' }, image)).rejects.toThrow(/image.*web/)
    await expect(store.engine.query({ userId: store.userId, siteId: 's', searchType: 'all' }, image)).rejects.toThrow(/image.*all/)
    expect((await store.engine.query({ userId: store.userId, siteId: 's', searchType: 'image' }, image)).rows).toMatchObject([{ clicks: 90 }])
  })
})
