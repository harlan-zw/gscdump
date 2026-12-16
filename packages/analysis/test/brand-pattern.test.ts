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
