import type { OutputChunk } from 'rolldown'
import { Buffer } from 'node:buffer'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { rolldown } from 'rolldown'
import { describe, expect, it } from 'vitest'

interface TreeShakeCase {
  entry: string
  exportName: string
  maxBytes: number
  allowedImports?: readonly string[]
  allowedDynamicImports?: readonly string[]
  expectAsyncChunks?: boolean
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
    // Include the optional agent journey and skill response schemas, IndexNow automatic sending and host switch, Submission summaries and outcomes, Bing keyword and Page totals, Fleet summary, and chart annotations.
    // The two Site record export operations include a column manifest and Parquet response.
    // The partner Bing authorization confirm adds its request and result schemas.
    // Generative AI reporting includes live rows and saved capture coverage.
    // Site platform properties add eight partner operations. The measured registry is 259,374 B.
    // Bing totals query sort, filter, and comparison fields bring the measured registry to 260,847 B.
    // The shared bounded linear-regex validator for Bing facets brings the measured registry to 269,799 B.
    maxBytes: 272_000,
    allowedImports: ['zod'],
  },
  {
    entry: 'packages/contracts/dist/v1/paths.mjs',
    exportName: 'createGscdumpV1Paths',
    // The Site platform paths bring the measured path catalog to 15,182 B.
    maxBytes: 15_500,
  },
  {
    entry: 'packages/sdk/dist/v1/http.mjs',
    exportName: 'createGscdumpV1Client',
    // The Site platform methods bring the SDK facade to 16,705 B. It still loads the registry on demand.
    // Analytics SQL query + schema methods bring the measured SDK facade to 17,087 B.
    maxBytes: 17_500,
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
