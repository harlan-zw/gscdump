import type { Row } from '../src/storage'
import { between, date } from 'gscdump/query'
import { afterAll, describe, expect, it } from 'vitest'
import { createNodeDuckDBHandle, resetNodeDuckDB } from '../src/adapters/duckdb-node'
import { createDuckDBCodec, createDuckDBExecutor, createStorageEngine } from '../src/index'
import { createInMemoryDataSource, createInMemoryManifestStore } from './helpers/in-memory'

afterAll(resetNodeDuckDB)

const site = { userId: 'u', siteId: 's' }
const scope = { ...site, table: 'pages' as const }
const day = '2026-03-10'
const next = '2026-03-11'
const week = { raw: 1, d7: 999, d30: 999 }
const month = { raw: 1, d7: 1, d30: 999 }
const quarter = { raw: 1, d7: 1, d30: 1 }

function fixture(today = '2026-06-01') {
  const db = createNodeDuckDBHandle()
  const factory = { getDuckDB: async () => db }
  const dataSource = createInMemoryDataSource()
  const manifestStore = createInMemoryManifestStore()
  const codec = createDuckDBCodec(factory)
  let clock = Date.parse(today)
  const now = () => ++clock
  const engine = createStorageEngine({ dataSource, manifestStore, codec, executor: createDuckDBExecutor(factory), now })
  const rows = (date: string, urls: string[]): Row[] => urls.map(url => ({ date, url, clicks: 10, impressions: 100, sum_position: 100 }))
  const write = (date: string, ...urls: string[]) => engine.writeDay({ ...scope, date }, rows(date, urls))
  const compact = (thresholds: typeof week) => engine.compactTiered(scope, thresholds)
  const pages = async (start = day, end = next, all = false) => {
    const { rows } = await engine.query({ ...scope, searchType: all ? undefined : 'web' }, {
      dimensions: ['page'],
      filter: between(date, start, end),
    })
    return rows.map(row => row.page).sort()
  }
  async function legacyFile(partition: string, date: string, url: string, ...more: [date: string, url: string][]) {
    const objectKey = `${partition}.parquet`
    const all = [rows(date, [url]), ...more.map(([d, u]) => rows(d, [u]))].flat()
    const result = await codec.writeRows({ table: 'pages' }, all, objectKey, dataSource)
    const tier = partition.startsWith('weekly/') ? 'd7' : partition.startsWith('monthly/') ? 'd30' : 'd90'
    await manifestStore.registerVersion({ ...scope, objectKey, partition, tier, createdAt: now(), ...result })
  }
  return { engine, write, compact, pages, legacyFile }
}

describe('daily refreshes in the Store', () => {
  it.each([week, month])('keeps only refreshed keys after promoting overlapping files from %o', async (tier) => {
    const { engine, write, compact, pages } = fixture()
    await write(day, '/removed', '/unchanged')
    await write(next, '/other-day')
    await compact(tier)
    await write(day, '/replacement', '/unchanged')
    await compact(tier)
    const expected = ['/other-day', '/replacement', '/unchanged']
    expect(await pages()).toEqual(expected)
    await compact(quarter)
    expect(await pages()).toEqual(expected)
    expect(await engine.listLive(scope)).toMatchObject([{ tier: 'd90' }])
  })

  it('preserves empty days and days emptied by a URL purge', async () => {
    const { engine, write, compact, pages } = fixture()
    await write(day, '/stale')
    await write(next, '/also-stale')
    await compact(month)
    await write(day)
    await write(next, '/delete')
    await compact(week)
    expect(await pages()).toEqual(['/delete'])
    await engine.purgeUrls(site, ['/delete'])
    expect(await pages()).toEqual([])
    await compact(quarter)
    expect(await pages()).toEqual([])
    await write(day, '/new')
    expect(await pages()).toEqual(['/new'])
  })

  it('does not promote an older file above a newer refresh during URL removal', async () => {
    const { engine, write, compact, pages } = fixture()
    await write(day, '/stale', '/delete')
    await write(next, '/other-day')
    await compact(week)
    await write(day, '/current')
    await compact(week)
    await engine.purgeUrls(site, ['/delete'])
    expect(await pages()).toEqual(['/current', '/other-day'])
  })

  it('keeps uncovered days when reconciling a sparse refresh', async () => {
    const { engine, write, compact, pages } = fixture()
    await write(day, '/first')
    await write(next, '/second')
    await compact(week)
    await write(day, '/updated')
    await compact(week)
    await engine.reconcileSubsumed(scope)
    expect(await pages()).toEqual(['/second', '/updated'])
  })

  it('keeps each search type independent across promotions and URL rewrites', async () => {
    const { engine, write, compact, pages } = fixture()
    await write(day, '/removed', '/purge')
    await write(next, '/other-day')
    await engine.writeDay({ ...scope, date: day, searchType: 'image' }, [
      { url: '/image', date: day, clicks: 30, impressions: 100, sum_position: 100 },
    ])
    await compact(week)
    await write(day, '/current', '/purge')
    await compact(week)
    await engine.purgeUrls(site, ['/purge'])
    expect(await pages(day, next, true)).toEqual(['/current', '/image', '/other-day'])
    await compact(quarter)
    expect(await pages(day, next, true)).toEqual(['/current', '/image', '/other-day'])
    expect(await pages()).toEqual(['/current', '/other-day'])
  })

  it.each([
    ['monthly/2026-01', 'monthly/2026-02', '2026-02-01', '2026-02-02'],
    ['monthly/2026-03', 'monthly/2026-04', '2026-04-05', '2026-04-06'],
    ['quarterly/2026-Q1', 'quarterly/2026-Q2', '2026-04-05', '2026-04-06'],
  ])('uses the week starting in %s through Sunday', async (before, after, sunday, monday) => {
    const { engine, compact, pages, legacyFile } = fixture()
    await legacyFile(before, sunday, '/sunday')
    await legacyFile(after, monday, '/monday')
    expect(await pages(sunday, monday)).toEqual(['/monday', '/sunday'])
    await compact(quarter)
    expect(await pages(sunday, monday)).toEqual(['/monday', '/sunday'])
    if (before === 'monthly/2026-01')
      expect(await engine.listLive(scope)).toMatchObject([{ tier: 'd90' }])
  })

  it.each([
    ['2026-06-01', true],
    ['2026-06-01', false],
    ['2026-08-01', true],
    ['2026-08-01', false],
  ] as const)('preserves April 5 when compacting on %s (April newer %s)', async (today, aprilNewer) => {
    const { compact, pages, legacyFile } = fixture(today)
    const sunday = '2026-04-05'
    const older = aprilNewer ? 'monthly/2026-03' : 'monthly/2026-04'
    const newer = aprilNewer ? 'monthly/2026-04' : 'monthly/2026-03'
    await legacyFile(older, sunday, '/stale')
    await legacyFile(newer, sunday, '/current')
    // The opposite quarter contains a different day refreshed later.
    await legacyFile(aprilNewer ? 'monthly/2026-01' : 'monthly/2026-05', aprilNewer ? '2026-01-20' : '2026-05-20', '/unrelated')
    expect(await pages(sunday, sunday)).toEqual(['/current'])
    await compact(quarter)
    expect(await pages(sunday, sunday)).toEqual(['/current'])
  })

  it('respects a newer replacement that actually contains the same Sunday', async () => {
    const { compact, pages, legacyFile } = fixture()
    const sunday = '2026-02-01'
    await legacyFile('monthly/2026-01', sunday, '/removed')
    await legacyFile('monthly/2026-02', sunday, '/updated')
    expect(await pages(sunday, sunday)).toEqual(['/updated'])
    await compact(quarter)
    expect(await pages(sunday, sunday)).toEqual(['/updated'])
  })

  it('rejects ambiguous legacy coverage only for the affected dates', async () => {
    const { engine, write, compact, pages, legacyFile } = fixture()
    await legacyFile('monthly/2026-03', day, '/could-be-stale')
    await legacyFile('weekly/2026-03-09', next, '/updated')
    expect(await pages(next, next)).toEqual(['/updated'])
    await expect(pages()).rejects.toThrow(/incomplete.*2026-03-10/i)
    await compact(quarter)
    await expect(pages()).rejects.toThrow(/incomplete.*2026-03-10/i)
    await engine.reconcileSubsumed(scope)
    await expect(pages()).rejects.toThrow(/incomplete.*2026-03-10/i)
    await write(day)
    expect(await pages()).toEqual(['/updated'])
  })

  it.each([
    ['monthly/2026-03', 'reading'],
    ['quarterly/2026-Q1', 'reading'],
    ['monthly/2026-03', 'compacting'],
  ])('keeps a daily refresh above a later legacy %s file when %s', async (partition, mode) => {
    const { write, compact, pages, legacyFile } = fixture()
    await write(day, '/fresh')
    await write(next, '/other-day')
    // Legacy compaction stamped its own time, not the time of its rows.
    await legacyFile(partition, day, '/stale')
    if (mode === 'compacting')
      await compact(quarter)
    expect(await pages()).toEqual(['/fresh', '/other-day'])
  })

  it('reads a legacy file that is the only source for its days', async () => {
    const { write, pages, legacyFile } = fixture()
    await write(next, '/daily')
    await legacyFile('monthly/2026-03', day, '/legacy')
    expect(await pages()).toEqual(['/daily', '/legacy'])
  })

  it('keeps a legacy day emptied by a URL purge empty', async () => {
    const { engine, compact, pages, legacyFile } = fixture()
    const sunday = '2026-02-01'
    const monday = '2026-02-02'
    await legacyFile('monthly/2026-01', sunday, '/stale')
    await legacyFile('monthly/2026-02', sunday, '/purge', [monday, '/keep'])
    expect(await pages(sunday, monday)).toEqual(['/keep', '/purge'])
    await engine.purgeUrls(site, ['/purge'])
    expect(await pages(sunday, monday)).toEqual(['/keep'])
    await compact(quarter)
    expect(await pages(sunday, monday)).toEqual(['/keep'])
  })
})
