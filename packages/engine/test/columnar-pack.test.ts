import { describe, expect, it } from 'vitest'
import {
  COLUMNAR_PACK_MAX_COMPRESSED_BYTES,
  decodeColumnarReadPack,
  encodeColumnarReadPack,
  matchPackQueryRegex,
  packRegexFilter,
  parsePackQueryRegex,
  planColumnarPackArchetype,
  readColumnarPackArchetype,
} from '../src/columnar-pack'

const OPERATOR_PATTERN = String.raw`(^|\s|-)(site|inurl):\S`

describe('columnar read pack', () => {
  it('round trips facts, scope, and flags through the GSC1 format', async () => {
    const bytes = await encodeColumnarReadPack({
      dates: [{ date: '2026-11-01', clicks: 3, impressions: 30, sumPosition: 45 }],
      queries: [{ date: '2026-11-01', entity: 'nuxt seo', clicks: 3, impressions: 30, sumPosition: 45 }],
      pages: [{ date: '2026-11-01', entity: '/docs', clicks: 3, impressions: 30, sumPosition: 45 }],
      scope: { dates: ['2026-11-01'], gaps: [{ startDate: '2026-11-02', endDate: '2026-11-03' }] },
      selection: [['2026-11-01', 'wave_1', 1]],
      verbatimPages: true,
    })
    expect(bytes.byteLength).toBeLessThan(COLUMNAR_PACK_MAX_COMPRESSED_BYTES)
    const pack = await decodeColumnarReadPack(bytes)
    expect(pack.datesDict).toEqual(['2026-11-01'])
    expect(pack.queries.dictionary).toEqual(['nuxt seo'])
    expect(pack.scope.gaps).toEqual([{ startDate: '2026-11-02', endDate: '2026-11-03' }])
    expect(pack.selection).toEqual([['2026-11-01', 'wave_1', 1]])
    expect(pack.verbatimPages).toBe(true)

    const plan = planColumnarPackArchetype({
      archetype: 'top-n-breakdown',
      siteId: 's_example',
      searchType: 'web',
      range: { start: '2026-11-01', end: '2026-11-01' },
      dimension: 'queryCanonical',
      metrics: ['clicks', 'position'],
      orderBy: { metric: 'clicks', dir: 'desc' },
      facets: [{ column: 'query', op: 'notRegex', value: OPERATOR_PATTERN }],
      includeTotal: true,
      limit: 10,
    })
    expect(readColumnarPackArchetype(pack, plan!)).toEqual({
      rows: [{ queryCanonical: 'nuxt seo', clicks: 3, position: 2.5, variantCount: 1 }],
      totalRows: 1,
    })
  })

  it('rejects bytes that are not a pack', async () => {
    const stream = new Blob([new Uint8Array([1, 2, 3, 4])]).stream().pipeThrough(new CompressionStream('gzip'))
    await expect(decodeColumnarReadPack(await new Response(stream).arrayBuffer())).rejects.toThrow()
  })
})

describe('pack regex shapes', () => {
  it('matches the operator token and literal shapes without a regex engine', () => {
    const operator = parsePackQueryRegex(OPERATOR_PATTERN)!
    expect(matchPackQueryRegex('nuxt site:example.com', operator)).toBe(true)
    expect(matchPackQueryRegex('website builder', operator)).toBe(false)
    expect(packRegexFilter({ column: 'query', op: 'regex', value: 'seo' })).toMatchObject({ operator: 'matchesPackRegex' })
  })

  it('declines a generic regex and a value whose lowering splits SQL engines', () => {
    expect(parsePackQueryRegex('a.*b')).toBeNull()
    expect(matchPackQueryRegex('Kelvin', parsePackQueryRegex('elvin')!)).toBeUndefined()
  })
})
