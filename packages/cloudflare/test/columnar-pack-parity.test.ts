import type { ArchetypeFacet, ArchetypeQuery } from '@gscdump/contracts/archetypes'
import type { ColumnarDateFact, ColumnarEntityFact, ColumnarPackInput } from '@gscdump/engine/columnar-pack'
import { Buffer } from 'node:buffer'
import { writeFileSync } from 'node:fs'
import process from 'node:process'
import { columnarPackWindowScope, decodeColumnarReadPack, encodeColumnarReadPack, planColumnarPackArchetype, readColumnarPackArchetype } from '@gscdump/engine/columnar-pack'
import { createNodeDuckDBHandle, resetNodeDuckDB } from '@gscdump/engine/node'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildArchetypeSql, inlineParams, TABLE_PLACEHOLDER } from '../src/server-tail'

// Every read a dashboard table, chart, or sparkline sends, through the
// `@gscdump/engine/columnar-pack` archetype functions and through the server
// tail SQL (`buildArchetypeSql`) in DuckDB. Both must
// return the same rows and totals. Set `WRITE_PACK_GOLDEN=<file>` to write the
// pack, the queries, and the SQL answers as a fixture for other consumers.

const OPERATOR_PATTERN = String.raw`(^|\s|-)(site|inurl|intitle|intext|allintitle|allinurl|allintext|filetype|related):\S`
const BRAND_PATTERN = '(n[^a-z0-9]*u[^a-z0-9]*x[^a-z0-9]*t[^a-z0-9]*s[^a-z0-9]*e[^a-z0-9]*o|(^|[^a-z0-9])ab($|[^a-z0-9]))'
// NuxtSEO `brandQueryPattern` output. A short term matches as bounded tokens or as the whole query.
const BRAND_PATTERN_SHORT = '((^|[^a-z0-9])ul($|[^a-z0-9])|^[^a-z0-9]*u[^a-z0-9]*l[^a-z0-9]*$)'
const BRAND_PATTERN_DOMAIN = '((^|[^a-z0-9])x[^a-z0-9]+ai($|[^a-z0-9])|^[^a-z0-9]*x[^a-z0-9]*a[^a-z0-9]*i[^a-z0-9]*$|(^|[^a-z0-9])x($|[^a-z0-9])|^[^a-z0-9]*x[^a-z0-9]*$)'
const BRAND_PATTERN_MIXED = '(n[^a-z0-9]*u[^a-z0-9]*x[^a-z0-9]*t[^a-z0-9]*s[^a-z0-9]*e[^a-z0-9]*o|(^|[^a-z0-9])ul($|[^a-z0-9])|^[^a-z0-9]*u[^a-z0-9]*l[^a-z0-9]*$|(^|[^a-z0-9])x[^a-z0-9]+ai($|[^a-z0-9])|^[^a-z0-9]*x[^a-z0-9]*a[^a-z0-9]*i[^a-z0-9]*$|(^|[^a-z0-9])x($|[^a-z0-9])|^[^a-z0-9]*x[^a-z0-9]*$)'
const BRAND_PATTERN_DIACRITIC = '(c[^a-z0-9]*a[^a-z0-9]*f[^a-z0-9]*e|l[^a-z0-9]*o[^a-z0-9]*d[^a-z0-9]*z|(^|[^a-z0-9])par($|[^a-z0-9])|^[^a-z0-9]*p[^a-z0-9]*a[^a-z0-9]*r[^a-z0-9]*$)'
const shortBrandPatterns = { 'ul': BRAND_PATTERN_SHORT, 'x.ai': BRAND_PATTERN_DOMAIN, 'nuxt seo, ul, x.ai': BRAND_PATTERN_MIXED, 'cafe, lodz, par': BRAND_PATTERN_DIACRITIC }
const escapeSearch = (text: string) => text.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const current = { start: '2026-11-08', end: '2026-11-14' }
const previous = { start: '2026-11-01', end: '2026-11-07' }
const fact = (date: string, entity: string, clicks: number, impressions: number, position = 2): ColumnarEntityFact => ({ date, entity, clicks, impressions, sumPosition: impressions * (position - 1) })

const queries: ColumnarEntityFact[] = [
  fact('2026-11-08', 'nuxt seo', 9, 90, 3),
  fact('2026-11-08', 'Nuxt-SEO guide', 4, 40, 5.5),
  fact('2026-11-03', 'nuxtseo', 7, 50, 2.25),
  fact('2026-11-03', 'nuxt seo', 3, 80, 4),
  fact('2026-11-09', 'nuxt sitemap', 6, 60, 7),
  fact('2026-11-09', 'site:nuxtseo.com', 0, 30),
  fact('2026-11-10', 'nuxt robots inurl:docs', 1, 20),
  fact('2026-11-10', 'unlighthouse ci', 3, 30, 9),
  fact('2026-11-10', 'ab testing', 2, 25),
  fact('2026-11-10', 'abc news', 5, 45, 11),
  fact('2026-11-11', 'vue seo', 1, 12, 15),
  fact('2026-11-11', 'zero', 0, 0, 1),
  fact('2026-11-02', 'lost nuxt seo', 4, 40),
  fact('2026-11-05', 'nuxt sitemap', 2, 70, 12),
  fact('2026-11-12', 'tie b', 1, 10),
  fact('2026-11-12', 'tie a', 1, 10),
  fact('2026-11-14', 'nuxt seo', 2, 30, 2.5),
  // Short brand terms: `ul` and `x.ai`.
  fact('2026-11-08', 'ul', 8, 70, 2),
  fact('2026-11-09', 'U.L.', 3, 35, 4),
  fact('2026-11-04', 'u.l.', 5, 40, 3),
  fact('2026-11-10', 'UL listed', 2, 22, 6),
  fact('2026-11-11', 'full stack', 4, 33, 8),
  fact('2026-11-12', 'x ai', 3, 28, 3),
  fact('2026-11-13', 'x.ai pricing', 6, 48, 2),
  fact('2026-11-06', 'x.ai pricing', 2, 26, 5),
  fact('2026-11-13', 'xai', 1, 18, 7),
  fact('2026-11-13', 'max ai', 2, 21, 9),
  fact('2026-11-14', 'X', 1, 9, 4),
  // Latin diacritics: ASCII brand patterns fold queries, keeping word boundaries intact.
  fact('2026-11-10', 'café pricing', 5, 42, 2.5),
  fact('2026-11-11', 'łódź guide', 4, 36, 3.5),
  fact('2026-11-12', 'séparé', 3, 27, 6),
  fact('2026-11-12', 'par guide', 2, 19, 4),
]
const pages: ColumnarEntityFact[] = [
  fact('2026-11-08', '/', 20, 200, 1.5),
  fact('2026-11-08', '/docs/', 9, 90, 4),
  fact('2026-11-09', '/docs/nuxt-seo', 7, 70, 3),
  fact('2026-11-03', '/docs/nuxt-seo', 9, 70, 6),
  fact('2026-11-10', '/Docs/Guide', 4, 40),
  fact('2026-11-11', '/blog?page=2', 2, 25),
  fact('2026-11-12', '/blog', 5, 50, 8),
  fact('2026-11-02', '/lost/docs', 6, 60),
  fact('2026-11-13', '/tie-b', 1, 10),
  fact('2026-11-13', '/tie-a', 1, 10),
]
const countries: ColumnarEntityFact[] = [
  fact('2026-11-08', 'usa', 20, 300, 4),
  fact('2026-11-09', 'aus', 9, 120, 6),
  fact('2026-11-03', 'usa', 12, 250, 5),
  fact('2026-11-10', 'gbr', 4, 80),
  fact('2026-11-02', 'deu', 3, 30),
  fact('2026-11-12', 'fra', 0, 15),
]
const days = [...new Set([...queries, ...pages, ...countries].map(row => row.date))].sort()
const dates: ColumnarDateFact[] = days.map((date, index) => ({ date, clicks: 10 + index, impressions: index === 3 ? 0 : 100 + index * 7, sumPosition: index === 3 ? 0 : (100 + index * 7) * 2.5 }))
const packInput: ColumnarPackInput = {
  dates,
  queries,
  pages,
  countries,
  scope: { dates: ['2026-11-02', '2026-11-03'], gaps: [] },
  selection: [],
  verbatimPages: true,
}

const base = { siteId: 's_example', searchType: 'web' } as const
const metrics = ['clicks', 'impressions', 'ctr', 'position'] as const
const queryFacets: Record<string, ArchetypeFacet[]> = {
  'no facet': [],
  'operators': [{ column: 'query', op: 'notRegex', value: OPERATOR_PATTERN }],
  'operators, branded': [{ column: 'query', op: 'notRegex', value: OPERATOR_PATTERN }, { column: 'query', op: 'regex', value: BRAND_PATTERN }],
  'operators, non-branded': [{ column: 'query', op: 'notRegex', value: OPERATOR_PATTERN }, { column: 'query', op: 'notRegex', value: BRAND_PATTERN }],
  'operators, query search': [{ column: 'query', op: 'notRegex', value: OPERATOR_PATTERN }, { column: 'query', op: 'regex', value: escapeSearch('SEO') }],
  // Daily reads and sparklines carry these without the operator exclusion.
  'branded': [{ column: 'query', op: 'regex', value: BRAND_PATTERN }],
  'non-branded': [{ column: 'query', op: 'notRegex', value: BRAND_PATTERN }],
  'query search': [{ column: 'query', op: 'regex', value: escapeSearch('SEO') }],
  ...Object.fromEntries(Object.entries(shortBrandPatterns).flatMap(([terms, value]) => [
    [`operators, non-branded ${terms}`, [{ column: 'query', op: 'notRegex', value: OPERATOR_PATTERN }, { column: 'query', op: 'notRegex', value }]],
    [`branded ${terms}`, [{ column: 'query', op: 'regex', value }]],
    [`non-branded ${terms}`, [{ column: 'query', op: 'notRegex', value }]],
  ])),
}
const pageFacets: Record<string, ArchetypeFacet[]> = {
  'no facet': [],
  'page search': [{ column: 'page', op: 'regex', value: escapeSearch('Docs') }],
  'page eq': [{ column: 'page', op: 'eq', value: '/docs/nuxt-seo' }],
}
const countryFacets: Record<string, ArchetypeFacet[]> = {
  'no facet': [],
  'country eq': [{ column: 'country', op: 'eq', value: 'usa' }],
}

function topN(dimension: string, facets: ArchetypeFacet[], variant: Record<string, unknown>): ArchetypeQuery {
  return {
    ...base,
    archetype: 'top-n-breakdown',
    dimension,
    range: current,
    metrics,
    orderBy: { metric: 'clicks', dir: 'desc' },
    facets,
    includeTotal: true,
    limit: 3,
    ...variant,
  } as ArchetypeQuery
}

const topNVariants: Record<string, unknown>[] = [
  {},
  { offset: 2 },
  { orderBy: { metric: 'position', dir: 'asc' } },
  { compareRange: previous },
  { compareRange: previous, movers: 'lost' },
  { compareRange: previous, movers: 'new' },
  { compareRange: previous, movers: 'declining', moverMetric: 'impressions' },
  { compareRange: previous, movers: 'improving', moverMetric: 'position' },
]

function readsFor(): Array<[string, ArchetypeQuery]> {
  const reads: Array<[string, ArchetypeQuery]> = []
  const groups: Array<[string[], Record<string, ArchetypeFacet[]>, string[], string]> = [
    [['query', 'queryCanonical'], queryFacets, ['nuxt seo', 'nuxt sitemap', 'abc news', 'ul', 'x.ai pricing', 'full stack'], 'query'],
    [['page'], pageFacets, ['/docs/nuxt-seo', '/', '/blog'], 'page'],
    [['country'], countryFacets, ['usa', 'aus'], 'country'],
  ]
  for (const [dimensions, facetSets, entities] of groups) {
    for (const [facetName, facets] of Object.entries(facetSets)) {
      for (const dimension of dimensions) {
        for (const variant of topNVariants)
          reads.push([`top-n ${dimension} ${facetName} ${JSON.stringify(variant)}`, topN(dimension, facets, variant)])
        if (dimension !== 'country') {
          reads.push([`sparkline ${dimension} ${facetName}`, { ...base, archetype: 'entity-daily-sparkline', dimension, range: current, entities, metric: 'clicks', facets } as ArchetypeQuery])
          reads.push([`sparkline position ${dimension} ${facetName}`, { ...base, archetype: 'entity-daily-sparkline', dimension, range: current, entities, metric: 'position', facets } as ArchetypeQuery])
          if (!facets.some(facet => facet.op === 'eq')) {
            for (const value of entities.slice(0, 2))
              reads.push([`entity-daily ${dimension} ${value} ${facetName}`, { ...base, archetype: 'entity-daily-timeseries', entity: { dimension, value }, range: current, metrics, facets } as ArchetypeQuery])
          }
        }
      }
      if (facets.length)
        reads.push([`site-daily ${dimensions[0]} ${facetName}`, { ...base, archetype: 'site-daily-timeseries', range: current, metrics, facets } as ArchetypeQuery])
    }
  }
  reads.push(['site-daily no facet', { ...base, archetype: 'site-daily-timeseries', range: current, metrics } as ArchetypeQuery])
  return reads
}

describe('columnar pack archetype reads match server tail SQL', () => {
  const db = createNodeDuckDBHandle()
  let packBytes: ArrayBuffer
  beforeAll(async () => {
    await db.query('CREATE TABLE dates (site_id VARCHAR, search_type VARCHAR, date DATE, clicks DOUBLE, impressions DOUBLE, sum_position DOUBLE)')
    await db.query('CREATE TABLE queries (site_id VARCHAR, search_type VARCHAR, date DATE, query VARCHAR, clicks DOUBLE, impressions DOUBLE, sum_position DOUBLE)')
    await db.query('CREATE TABLE pages (site_id VARCHAR, search_type VARCHAR, date DATE, url VARCHAR, clicks DOUBLE, impressions DOUBLE, sum_position DOUBLE)')
    await db.query('CREATE TABLE countries (site_id VARCHAR, search_type VARCHAR, date DATE, country VARCHAR, clicks DOUBLE, impressions DOUBLE, sum_position DOUBLE)')
    await db.query('CREATE TABLE query_dim (query VARCHAR, query_canonical VARCHAR)')
    for (const row of dates)
      await db.query('INSERT INTO dates VALUES (?, ?, ?, ?, ?, ?)', ['s_example', 'web', row.date, row.clicks, row.impressions, row.sumPosition])
    for (const [table, rows] of [['queries', queries], ['pages', pages], ['countries', countries]] as const) {
      for (const row of rows)
        await db.query(`INSERT INTO ${table} VALUES (?, ?, ?, ?, ?, ?, ?)`, ['s_example', 'web', row.date, row.entity, row.clicks, row.impressions, row.sumPosition])
    }
    packBytes = await encodeColumnarReadPack(packInput)
  })
  afterAll(async () => {
    await resetNodeDuckDB()
  })

  async function sql(query: ArchetypeQuery): Promise<{ rows: Record<string, unknown>[], totalRows?: number }> {
    const plan = buildArchetypeSql(query)
    const raw = await db.query(inlineParams(plan.sql.replaceAll(TABLE_PLACEHOLDER, plan.table), plan.params))
    const normalized = raw.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [
      key,
      key === 'date' && typeof value === 'number' ? new Date(value).toISOString().slice(0, 10) : value instanceof Date ? value.toISOString().slice(0, 10) : typeof value === 'bigint' ? Number(value) : value,
    ])))
    let totalRows: number | undefined
    if (query.archetype === 'top-n-breakdown' && query.includeTotal) {
      const first = normalized[0] ?? (query.offset ? (await sql({ ...query, offset: 0 })).rows[0] : undefined)
      totalRows = first && '__total' in first ? Number(first.__total) : (query.offset ? (await sql({ ...query, offset: 0 })).totalRows : 0)
    }
    return { rows: normalized.map(({ __total: _total, ...row }) => row), ...(totalRows === undefined ? {} : { totalRows }) }
  }

  // Daily SQL rows carry every metric. The archetype keeps the requested ones in order.
  const sortDaily = (rows: readonly Record<string, unknown>[]) => rows.map(row => JSON.stringify(Object.keys(row).sort().map(key => [key, row[key]]))).sort()

  it('answers every dashboard read shape like SQL', async () => {
    const pack = await decodeColumnarReadPack(packBytes)
    const golden: Array<{ name: string, query: ArchetypeQuery, rows: Record<string, unknown>[], totalRows?: number }> = []
    let compared = 0
    for (const [name, query] of readsFor()) {
      const plan = planColumnarPackArchetype(query)
      expect(plan, name).not.toBeNull()
      const read = readColumnarPackArchetype(pack, plan!)
      expect(read, name).not.toBeNull()
      const expected = await sql(query)
      if (query.archetype === 'top-n-breakdown') {
        expect(read!.rows, name).toEqual(expected.rows)
        expect(read!.totalRows, name).toBe(expected.totalRows)
      }
      else {
        expect(sortDaily(read!.rows), name).toEqual(sortDaily(expected.rows))
      }
      golden.push({ name, query, rows: read!.rows, ...(read!.totalRows === undefined ? {} : { totalRows: read!.totalRows }) })
      compared++
    }
    expect(compared).toBeGreaterThan(150)
    if (process.env.WRITE_PACK_GOLDEN) {
      writeFileSync(process.env.WRITE_PACK_GOLDEN, `${JSON.stringify({
        generatedBy: '@gscdump/cloudflare test/columnar-pack-parity.test.ts',
        pack: Buffer.from(packBytes).toString('base64'),
        reads: golden,
      }, null, 2)}\n`)
    }
  })

  it('scopes legacy dates and clips gaps to the read window', () => {
    const scope = { scope: { dates: ['2026-11-02', '2026-11-09'], gaps: [{ startDate: '2026-11-05', endDate: '2026-11-10' }] } }
    expect(columnarPackWindowScope(scope, '2026-11-08', '2026-11-14')).toEqual({
      legacyDates: ['2026-11-09'],
      legacyGaps: [{ startDate: '2026-11-08', endDate: '2026-11-10' }],
    })
  })
})

describe('planColumnarPackArchetype', () => {
  const read = topN('query', [], {})

  it('names the tables and every window the read touches', () => {
    expect(planColumnarPackArchetype({ ...read, compareRange: previous } as ArchetypeQuery)).toMatchObject({
      tables: ['queries'],
      coverStart: previous.start,
      coverEnd: current.end,
      latestWindowStart: current.start,
      windows: [{ startDate: current.start, endDate: current.end }, { startDate: previous.start, endDate: previous.end }],
      usesQueryCanonical: false,
      needsVerbatimPages: false,
    })
    expect(planColumnarPackArchetype({ ...base, archetype: 'site-daily-timeseries', range: current, metrics } as ArchetypeQuery)?.tables).toEqual([])
    expect(planColumnarPackArchetype(topN('queryCanonical', [], {}))?.usesQueryCanonical).toBe(true)
    expect(planColumnarPackArchetype(topN('page', pageFacets['page search']!, {}))?.needsVerbatimPages).toBe(true)
  })

  it.each([
    ['a device breakdown', topN('device', [], {})],
    ['a page past the route limit', topN('query', [], { limit: 10_001 })],
    ['an offset past the route limit', topN('query', [], { offset: 100_001 })],
    ['a non-web search type', { ...read, searchType: 'image' }],
    ['a generic regex', topN('query', [{ column: 'query', op: 'regex', value: 'a.*b' }], {})],
    // NuxtSEO `brandQueryPattern(['c++'])` keeps the escaped punctuation.
    ['a brand pattern with an escape', topN('query', [{ column: 'query', op: 'regex', value: String.raw`((^|[^a-z0-9])c\+\+($|[^a-z0-9])|^[^a-z0-9]*c[^a-z0-9]*$)` }], {})],
    ['an escaped bounded domain', topN('query', [{ column: 'query', op: 'notRegex', value: String.raw`((^|[^a-z0-9])x\.ai($|[^a-z0-9])|^[^a-z0-9]*x[^a-z0-9]*a[^a-z0-9]*i[^a-z0-9]*$)` }], {})],
    ['a non-ASCII brand term', topN('query', [{ column: 'query', op: 'regex', value: '((^|[^a-z0-9])crème($|[^a-z0-9])|c[^a-z0-9]*r[^a-z0-9]*m[^a-z0-9]*e)' }], {})],
    ['facets on two columns', topN('query', [{ column: 'page', op: 'eq', value: '/' }], {})],
    ['a page search beside a full URL equality', topN('page', [...pageFacets['page search']!, { column: 'page', op: 'eq', value: 'https://example.com/docs' }], {})],
    ['a non-standard metric', topN('query', [], { metrics: ['clicks', 'sessions'] })],
    ['a two-dimension read', { ...base, archetype: 'two-dimension-detail', range: current, metrics }],
    ['an empty sparkline', { ...base, archetype: 'entity-daily-sparkline', dimension: 'query', range: current, entities: [], metric: 'clicks' }],
  ])('declines %s', (_name, query) => {
    expect(planColumnarPackArchetype(query as ArchetypeQuery)).toBeNull()
  })

  it('declines a page search on a pack built without verbatimPages', async () => {
    const pack = await decodeColumnarReadPack(await encodeColumnarReadPack({ ...packInput, verbatimPages: false }))
    expect(readColumnarPackArchetype(pack, planColumnarPackArchetype(topN('page', pageFacets['page search']!, {}))!)).toBeNull()
  })
})
