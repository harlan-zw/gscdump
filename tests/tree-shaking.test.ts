import type { OutputChunk } from 'rolldown'
import { Buffer } from 'node:buffer'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { rolldown } from 'rolldown'
import { describe, expect, it } from 'vitest'
import { OPERATION_ROUTES } from '../packages/contracts/src/v1/route-catalog.generated'

interface TreeShakeCase {
  entry: string
  exportName: string
  maxBytes: number
  allowedImports?: readonly string[]
  allowedDynamicImports?: readonly string[]
  expectAsyncChunks?: boolean
}

/**
 * A bundle that grows with each operation, so nobody edits a number for a new
 * one. It has the size that was measured with 117 operations, with 500 B of
 * room, and a little more for each operation since then.
 */
function growing(measured: number, forEachNew: number): number {
  return measured + 500 + (Object.keys(OPERATION_ROUTES).length - 117) * forEachNew
}

const cases: readonly TreeShakeCase[] = [
  { entry: 'packages/gscdump/dist/index.mjs', exportName: 'MS_PER_DAY', maxBytes: 100 },
  {
    entry: 'packages/gscdump/dist/query/index.mjs',
    exportName: 'SearchTypes',
    maxBytes: 200,
    allowedImports: ['@gscdump/contracts/search-types'],
  },
  {
    entry: 'packages/engine/dist/index.mjs',
    exportName: 'DEFAULT_SEARCH_TYPE',
    maxBytes: 100,
    allowedImports: ['gscdump/dates'],
  },
  {
    entry: 'packages/engine-duckdb-wasm/dist/index.mjs',
    exportName: 'overlayViewBody',
    maxBytes: 1_000,
  },
  {
    entry: 'packages/engine-gsc-api/dist/index.mjs',
    exportName: 'canProxyToGsc',
    maxBytes: 500,
    allowedImports: ['gscdump', 'gscdump/query'],
  },
  {
    entry: 'packages/engine-sqlite/dist/index.mjs',
    exportName: 'aggClicks',
    maxBytes: 500,
    allowedImports: ['drizzle-orm'],
  },
  { entry: 'packages/analysis/dist/index.mjs', exportName: 'createSorter', maxBytes: 500 },
  {
    entry: 'packages/contracts/dist/index.mjs',
    exportName: 'hasRequiredAnalyticsScope',
    maxBytes: 1_000,
  },
  {
    entry: 'packages/contracts/dist/search-types.mjs',
    exportName: 'GSC_SEARCH_TYPES',
    maxBytes: 200,
  },
  {
    entry: 'packages/contracts/dist/sql.mjs',
    exportName: 'GSC_POSITION_MACRO_SQL',
    maxBytes: 250,
  },
  {
    entry: 'packages/lakehouse/dist/index.mjs',
    exportName: 'DEFAULT_PARTITION_KEY_ENCODING',
    maxBytes: 100,
  },
  {
    entry: 'packages/lakehouse/dist/index.mjs',
    exportName: 'toIcebergDayCount',
    maxBytes: 500,
  },
  {
    entry: 'packages/lakehouse/dist/date.mjs',
    exportName: 'toIcebergDayCount',
    maxBytes: 500,
  },
  {
    entry: 'packages/lakehouse/dist/dataset.mjs',
    exportName: 'defineIcebergDataset',
    maxBytes: 10_000,
    expectAsyncChunks: true,
  },
  {
    entry: 'packages/contracts/dist/v1/realtime.mjs',
    exportName: 'createRealtimeV1Schemas',
    maxBytes: 12_000,
    allowedImports: ['zod'],
  },
  {
    entry: 'packages/contracts/dist/v1/browser.mjs',
    exportName: 'createGscdumpV1BrowserSchemas',
    maxBytes: 25_000,
    allowedImports: ['zod'],
  },
  {
    entry: 'packages/contracts/dist/v1/http.mjs',
    exportName: 'createGscdumpV1Protocol',
    // About 19,600 B of it are the words for the inputs. A plain read adds about 560 B.
    maxBytes: growing(265_325, 1_000),
    allowedImports: ['zod'],
  },
  {
    entry: 'packages/contracts/dist/v1/paths.mjs',
    exportName: 'createGscdumpV1Paths',
    // A plain read adds about 105 B.
    maxBytes: growing(15_367, 150),
  },
  {
    entry: 'packages/sdk/dist/v1/http.mjs',
    exportName: 'createGscdumpV1Client',
    // The names of the methods come from the paths entry, which has no Zod. The
    // schemas still load on the first call.
    maxBytes: 9_000,
    allowedImports: ['@gscdump/contracts/v1/paths'],
    allowedDynamicImports: ['@gscdump/contracts/v1/http'],
  },
  {
    entry: 'packages/sdk/dist/v1/realtime.mjs',
    exportName: 'createGscdumpRealtimeV1Client',
    maxBytes: 20_000,
    allowedImports: ['@gscdump/contracts/v1/realtime'],
  },
  { entry: 'packages/sdk/dist/lifecycle.mjs', exportName: 'viewOf', maxBytes: 2_500 },
  { entry: 'packages/sdk/dist/lifecycle.mjs', exportName: 'resolveSiteDataStates', maxBytes: 5_000 },
  {
    entry: 'packages/sdk/dist/indexing.mjs',
    exportName: 'portfolioIssueCounts',
    maxBytes: 2_500,
  },
]

async function bundleExport(testCase: TreeShakeCase): Promise<{
  asyncChunks: number
  bytes: number
  dynamicImports: string[]
  imports: string[]
}> {
  const entry = resolve(testCase.entry)
  const bundle = await rolldown({
    cwd: process.cwd(),
    input: '#tree-shake-entry',
    logLevel: 'silent',
    platform: 'neutral',
    external: id =>
      id !== '#tree-shake-entry'
      && id !== entry
      && !id.startsWith('.')
      && !id.startsWith(process.cwd()),
    plugins: [{
      name: 'tree-shake-entry',
      resolveId(id) {
        if (id === '#tree-shake-entry')
          return id
      },
      load(id) {
        if (id === '#tree-shake-entry')
          return `export { ${testCase.exportName} } from ${JSON.stringify(entry)}`
      },
    }],
  })
  const { output } = await bundle.generate({
    codeSplitting: true,
    minify: true,
  })
  await bundle.close()

  const chunks = output.filter((item): item is OutputChunk => item.type === 'chunk')
  const chunksByFile = new Map(chunks.map(chunk => [chunk.fileName, chunk]))
  const initialChunks = new Set(chunks.filter(chunk => chunk.isEntry))
  for (const chunk of initialChunks) {
    for (const imported of chunk.imports) {
      const dependency = chunksByFile.get(imported)
      if (dependency)
        initialChunks.add(dependency)
    }
  }
  return {
    asyncChunks: chunks.length - initialChunks.size,
    bytes: [...initialChunks].reduce((total, chunk) => total + Buffer.byteLength(chunk.code), 0),
    dynamicImports: [...new Set(
      [...initialChunks].flatMap(chunk =>
        [...chunk.code.matchAll(/\bimport\((['"`])([^'"`]+)\1\)/g)]
          .map(match => match[2]!)
          .filter(imported => !imported.startsWith('.')),
      ),
    )].sort(),
    imports: [...new Set(
      [...initialChunks].flatMap(chunk => chunk.imports.filter(imported => !chunksByFile.has(imported))),
    )].sort(),
  }
}

describe('published tree shaking', () => {
  for (const testCase of cases) {
    it.skipIf(!existsSync(testCase.entry))(`${testCase.entry} isolates ${testCase.exportName}`, async () => {
      const result = await bundleExport(testCase)
      expect(result.bytes).toBeLessThanOrEqual(testCase.maxBytes)
      expect(result.imports).toEqual([...(testCase.allowedImports ?? [])].sort())
      expect(result.dynamicImports).toEqual([...(testCase.allowedDynamicImports ?? [])].sort())
      if (testCase.expectAsyncChunks)
        expect(result.asyncChunks).toBeGreaterThan(0)
    })
  }
})
