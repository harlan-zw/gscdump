/**
 * A caller can hand the brand analyzer a ready pattern instead of terms, so
 * the analyzer splits brand traffic by the caller's own matcher. The SQL path
 * and the row path must pick the same queries from one fixture.
 */

import type { Row } from '@gscdump/engine/contracts'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createDuckDBCodec,
  createDuckDBExecutor,
  createStorageEngine,
} from '@gscdump/engine'
import { runAnalyzerFromSource } from '@gscdump/engine/analyzer'
import {
  createFilesystemDataSource,
  createFilesystemManifestStore,
} from '@gscdump/engine/filesystem'
import { createNodeDuckDBHandle, resetNodeDuckDB } from '@gscdump/engine/node'
import { runAnalyzerWithEngine } from '@gscdump/engine/source'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { analyzeBrandSegmentation } from '../src'
import { defaultAnalyzerRegistry } from '../src/default-registry'
import { createInMemoryQuerySource } from '../src/source/in-memory'

afterAll(() => {
  resetNodeDuckDB()
})

const DATE = '2026-04-10'
// "h&m" as whole tokens with any separator between them.
const PATTERN = '((^|[^a-z0-9])h[^a-z0-9]+m($|[^a-z0-9])|^[^a-z0-9]*h[^a-z0-9]*m[^a-z0-9]*$)'
const QUERIES: Array<[query: string, clicks: number]> = [
  ['H&M jeans', 9],
  ['h & m sale', 7],
  ['hm', 5],
  ['ohm meter', 4],
  ['acme corp', 3],
  ['shampoo', 2],
]
const BRAND = ['H&M jeans', 'h & m sale', 'hm']

function seedRows(): Row[] {
  return QUERIES.map(([query, clicks], i) => ({ url: `/p${i}`, query, date: DATE, clicks, impressions: 100, sum_position: 100 }))
}

function brandQueries(results: unknown[]): string[] {
  return (results as Array<{ query: string, segment: string }>)
    .filter(row => row.segment === 'brand')
    .map(row => row.query)
    .sort()
}

describe('brand analyzer with a brand pattern', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'gscdump-brand-pattern-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('splits by the pattern on the SQL path and the row path alike', async () => {
    const handle = createNodeDuckDBHandle()
    const factory = { getDuckDB: async () => handle }
    const engine = createStorageEngine({
      dataSource: createFilesystemDataSource({ rootDir: dir }),
      manifestStore: createFilesystemManifestStore({ path: join(dir, 'manifest.json') }),
      codec: createDuckDBCodec(factory),
      executor: createDuckDBExecutor(factory),
    })
    await engine.writeDay({ userId: 'u1', siteId: 's1', table: 'page_queries', date: DATE }, seedRows())

    // The pattern wins over the terms: "acme" is not brand here.
    const params = { type: 'brand', startDate: DATE, endDate: DATE, brandTerms: ['acme'], brandPattern: PATTERN } as const
    const sql = await runAnalyzerWithEngine({ engine }, { userId: 'u1', siteId: 's1' }, params as never, defaultAnalyzerRegistry)

    const rows = QUERIES.map(([query, clicks], i) => ({ query, page: `/p${i}`, clicks, impressions: 100, ctr: clicks / 100, position: 2 }))
    const source = createInMemoryQuerySource({ queryRows: () => rows })
    const fromRows = await runAnalyzerFromSource(source, params as never, defaultAnalyzerRegistry)

    expect(brandQueries(sql.results)).toEqual(BRAND)
    expect(brandQueries(fromRows.results)).toEqual(BRAND)
    const summary = { brandClicks: 21, nonBrandClicks: 9 }
    expect(sql.meta?.summary).toMatchObject(summary)
    expect(fromRows.meta?.summary).toMatchObject(summary)
  }, 30_000)

  it('takes a pattern without terms in the pure helper', () => {
    const rows = QUERIES.map(([query, clicks]) => ({ query, clicks, impressions: 100 }))
    const result = analyzeBrandSegmentation(rows, { brandPattern: PATTERN })
    expect(result.brand.map(row => row.query).sort()).toEqual(BRAND)
    expect(result.summary.brandClicks).toBe(21)
  })

  it('still asks for terms when neither terms nor a pattern is given', async () => {
    const source = createInMemoryQuerySource({ queryRows: () => [] })
    await expect(runAnalyzerFromSource(source, { type: 'brand', startDate: DATE, endDate: DATE } as never, defaultAnalyzerRegistry))
      .rejects
      .toThrow('Brand analysis requires brandTerms')
  })
})

describe('brand analyzer Latin diacritic folding parity (SQL vs rows)', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'gscdump-brand-diacritic-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  async function runBothPaths(
    queries: readonly string[],
    brandOptions: { brandTerms?: string[], brandPattern?: string },
  ): Promise<{ sql: string[], rows: string[] }> {
    const handle = createNodeDuckDBHandle()
    const factory = { getDuckDB: async () => handle }
    const engine = createStorageEngine({
      dataSource: createFilesystemDataSource({ rootDir: dir }),
      manifestStore: createFilesystemManifestStore({ path: join(dir, 'manifest.json') }),
      codec: createDuckDBCodec(factory),
      executor: createDuckDBExecutor(factory),
    })
    const seeded: Row[] = queries.map((query, i) => ({
      url: `/p${i}`,
      query,
      date: DATE,
      clicks: 10 + i,
      impressions: 100,
      sum_position: 100,
    }))
    await engine.writeDay({ userId: 'u1', siteId: 's1', table: 'page_queries', date: DATE }, seeded)

    const params = { type: 'brand', startDate: DATE, endDate: DATE, ...brandOptions } as const
    const sqlOut = await runAnalyzerWithEngine({ engine }, { userId: 'u1', siteId: 's1' }, params as never, defaultAnalyzerRegistry)

    const rowInputs = queries.map((query, i) => ({
      query,
      page: `/p${i}`,
      clicks: 10 + i,
      impressions: 100,
      ctr: (10 + i) / 100,
      position: 2,
    }))
    const source = createInMemoryQuerySource({ queryRows: () => rowInputs })
    const rowsOut = await runAnalyzerFromSource(source, params as never, defaultAnalyzerRegistry)

    return {
      sql: brandQueries(sqlOut.results),
      rows: brandQueries(rowsOut.results),
    }
  }

  it('folds Latin diacritics for ASCII brand terms and patterns identically across SQL and row paths', async () => {
    const fixture = [
      'café pricing',
      'CAFÉ menu',
      'łódź guide',
      'ŁÓDŹ hotel',
      'séparé',
      'par excellence',
      'example-brand review',
      'éxample-brand pricing',
      'đakovo travel',
      'øresund bridge',
      'istanbul guide',
      'İstanbul guide',
      '東京 カフェ',
      'Москва',
      'تهران',
    ]

    const cafePattern = '(c[^a-z0-9]*a[^a-z0-9]*f[^a-z0-9]*e)'
    const lodzPattern = '(l[^a-z0-9]*o[^a-z0-9]*d[^a-z0-9]*z)'
    const parPattern = '((^|[^a-z0-9])par($|[^a-z0-9])|^[^a-z0-9]*p[^a-z0-9]*a[^a-z0-9]*r[^a-z0-9]*$)'

    const cafe = await runBothPaths(fixture, { brandPattern: cafePattern })
    expect(cafe.sql).toEqual(['CAFÉ menu', 'café pricing'])
    expect(cafe.rows).toEqual(cafe.sql)

    const lodz = await runBothPaths(fixture, { brandPattern: lodzPattern })
    expect(lodz.sql).toEqual(['ŁÓDŹ hotel', 'łódź guide'])
    expect(lodz.rows).toEqual(lodz.sql)

    // Folding turns 'séparé' into 'separe', so bounded 'par' does not falsely match inside it.
    const par = await runBothPaths(fixture, { brandPattern: parPattern })
    expect(par.sql).toEqual(['par excellence'])
    expect(par.rows).toEqual(par.sql)

    const byTerms = await runBothPaths(fixture, { brandTerms: ['cafe', 'lodz', 'example-brand'] })
    expect(byTerms.sql).toEqual(['CAFÉ menu', 'café pricing', 'example-brand review', 'éxample-brand pricing', 'ŁÓDŹ hotel', 'łódź guide'])
    expect(byTerms.rows).toEqual(byTerms.sql)
  }, 30_000)

  it('keeps explicitly accented non-ASCII brand patterns exact without folding queries', async () => {
    const fixture = ['creme', 'crème brûlée', 'Crème de la crème', 'écrème']
    const cremeBoundedPattern = '((^|[^\\p{L}\\p{N}])crème($|[^\\p{L}\\p{N}]))'

    const bounded = await runBothPaths(fixture, { brandPattern: cremeBoundedPattern })
    expect(bounded.sql).toEqual(['Crème de la crème', 'crème brûlée'])
    expect(bounded.rows).toEqual(bounded.sql)

    const byTerm = await runBothPaths(fixture, { brandTerms: ['Crème'] })
    expect(byTerm.sql).not.toContain('creme')
    expect(byTerm.sql).toContain('crème brûlée')
    expect(byTerm.rows).toEqual(byTerm.sql)
  }, 30_000)

  it('runs a 40-character accented stress query in linear time', () => {
    const stress = 'é'.repeat(40)
    const rows = [{ query: stress, clicks: 5, impressions: 100 }]
    const pattern = '((^|[^a-z0-9])par($|[^a-z0-9])|^[^a-z0-9]*p[^a-z0-9]*a[^a-z0-9]*r[^a-z0-9]*$)'
    const start = performance.now()
    const result = analyzeBrandSegmentation(rows, { brandPattern: pattern })
    const elapsedMs = performance.now() - start
    expect(result.brand).toEqual([])
    expect(result.nonBrand).toHaveLength(1)
    expect(elapsedMs).toBeLessThan(10)
  })
})
