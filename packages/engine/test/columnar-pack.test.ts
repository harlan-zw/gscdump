import { afterAll, describe, expect, it } from 'vitest'
import { createNodeDuckDBHandle, resetNodeDuckDB } from '../src/adapters/node'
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
// NuxtSEO `brandQueryPattern` output for each set of Brand Terms.
const BRAND: Record<string, string> = {
  'ab': '((^|[^a-z0-9])ab($|[^a-z0-9])|^[^a-z0-9]*a[^a-z0-9]*b[^a-z0-9]*$)',
  'H&M': '((^|[^a-z0-9])h[^a-z0-9]+m($|[^a-z0-9])|^[^a-z0-9]*h[^a-z0-9]*m[^a-z0-9]*$)',
  'x.io': '((^|[^a-z0-9])x[^a-z0-9]+io($|[^a-z0-9])|^[^a-z0-9]*x[^a-z0-9]*i[^a-z0-9]*o[^a-z0-9]*$|(^|[^a-z0-9])x($|[^a-z0-9])|^[^a-z0-9]*x[^a-z0-9]*$)',
  'ul': '((^|[^a-z0-9])ul($|[^a-z0-9])|^[^a-z0-9]*u[^a-z0-9]*l[^a-z0-9]*$)',
  'x.ai': '((^|[^a-z0-9])x[^a-z0-9]+ai($|[^a-z0-9])|^[^a-z0-9]*x[^a-z0-9]*a[^a-z0-9]*i[^a-z0-9]*$|(^|[^a-z0-9])x($|[^a-z0-9])|^[^a-z0-9]*x[^a-z0-9]*$)',
  'a b, unlighthouse, nuxtseo.com': '((^|[^a-z0-9])a[^a-z0-9]+b($|[^a-z0-9])|^[^a-z0-9]*a[^a-z0-9]*b[^a-z0-9]*$|u[^a-z0-9]*n[^a-z0-9]*l[^a-z0-9]*i[^a-z0-9]*g[^a-z0-9]*h[^a-z0-9]*t[^a-z0-9]*h[^a-z0-9]*o[^a-z0-9]*u[^a-z0-9]*s[^a-z0-9]*e|n[^a-z0-9]*u[^a-z0-9]*x[^a-z0-9]*t[^a-z0-9]*s[^a-z0-9]*e[^a-z0-9]*o[^a-z0-9]*c[^a-z0-9]*o[^a-z0-9]*m|n[^a-z0-9]*u[^a-z0-9]*x[^a-z0-9]*t[^a-z0-9]*s[^a-z0-9]*e[^a-z0-9]*o)',
  'nuxt seo': '(n[^a-z0-9]*u[^a-z0-9]*x[^a-z0-9]*t[^a-z0-9]*s[^a-z0-9]*e[^a-z0-9]*o)',
  'Harlan Wilton, hw': '(h[^a-z0-9]*a[^a-z0-9]*r[^a-z0-9]*l[^a-z0-9]*a[^a-z0-9]*n[^a-z0-9]*w[^a-z0-9]*i[^a-z0-9]*l[^a-z0-9]*t[^a-z0-9]*o[^a-z0-9]*n|(^|[^a-z0-9])hw($|[^a-z0-9])|^[^a-z0-9]*h[^a-z0-9]*w[^a-z0-9]*$)',
  'ab1': '((^|[^a-z0-9])ab1($|[^a-z0-9])|^[^a-z0-9]*a[^a-z0-9]*b[^a-z0-9]*1[^a-z0-9]*$)',
  'a&b, x.io': '((^|[^a-z0-9])a[^a-z0-9]+b($|[^a-z0-9])|^[^a-z0-9]*a[^a-z0-9]*b[^a-z0-9]*$|(^|[^a-z0-9])x[^a-z0-9]+io($|[^a-z0-9])|^[^a-z0-9]*x[^a-z0-9]*i[^a-z0-9]*o[^a-z0-9]*$|(^|[^a-z0-9])x($|[^a-z0-9])|^[^a-z0-9]*x[^a-z0-9]*$)',
  'a b c, ab, n.u': '((^|[^a-z0-9])a[^a-z0-9]+b[^a-z0-9]+c($|[^a-z0-9])|^[^a-z0-9]*a[^a-z0-9]*b[^a-z0-9]*c[^a-z0-9]*$|(^|[^a-z0-9])ab($|[^a-z0-9])|^[^a-z0-9]*a[^a-z0-9]*b[^a-z0-9]*$|(^|[^a-z0-9])n[^a-z0-9]+u($|[^a-z0-9])|^[^a-z0-9]*n[^a-z0-9]*u[^a-z0-9]*$|(^|[^a-z0-9])n($|[^a-z0-9])|^[^a-z0-9]*n[^a-z0-9]*$)',
  'nuxt seo, ul, x.ai': '(n[^a-z0-9]*u[^a-z0-9]*x[^a-z0-9]*t[^a-z0-9]*s[^a-z0-9]*e[^a-z0-9]*o|(^|[^a-z0-9])ul($|[^a-z0-9])|^[^a-z0-9]*u[^a-z0-9]*l[^a-z0-9]*$|(^|[^a-z0-9])x[^a-z0-9]+ai($|[^a-z0-9])|^[^a-z0-9]*x[^a-z0-9]*a[^a-z0-9]*i[^a-z0-9]*$|(^|[^a-z0-9])x($|[^a-z0-9])|^[^a-z0-9]*x[^a-z0-9]*$)',
  'nuxtseo.com, unlighthouse.dev, harlanwilton.com': '(n[^a-z0-9]*u[^a-z0-9]*x[^a-z0-9]*t[^a-z0-9]*s[^a-z0-9]*e[^a-z0-9]*o[^a-z0-9]*c[^a-z0-9]*o[^a-z0-9]*m|n[^a-z0-9]*u[^a-z0-9]*x[^a-z0-9]*t[^a-z0-9]*s[^a-z0-9]*e[^a-z0-9]*o|u[^a-z0-9]*n[^a-z0-9]*l[^a-z0-9]*i[^a-z0-9]*g[^a-z0-9]*h[^a-z0-9]*t[^a-z0-9]*h[^a-z0-9]*o[^a-z0-9]*u[^a-z0-9]*s[^a-z0-9]*e[^a-z0-9]*d[^a-z0-9]*e[^a-z0-9]*v|u[^a-z0-9]*n[^a-z0-9]*l[^a-z0-9]*i[^a-z0-9]*g[^a-z0-9]*h[^a-z0-9]*t[^a-z0-9]*h[^a-z0-9]*o[^a-z0-9]*u[^a-z0-9]*s[^a-z0-9]*e|h[^a-z0-9]*a[^a-z0-9]*r[^a-z0-9]*l[^a-z0-9]*a[^a-z0-9]*n[^a-z0-9]*w[^a-z0-9]*i[^a-z0-9]*l[^a-z0-9]*t[^a-z0-9]*o[^a-z0-9]*n[^a-z0-9]*c[^a-z0-9]*o[^a-z0-9]*m|h[^a-z0-9]*a[^a-z0-9]*r[^a-z0-9]*l[^a-z0-9]*a[^a-z0-9]*n[^a-z0-9]*w[^a-z0-9]*i[^a-z0-9]*l[^a-z0-9]*t[^a-z0-9]*o[^a-z0-9]*n)',
  // These two keep an escape or a non-ASCII term, so SQL answers them.
  'c++': '((^|[^a-z0-9])c\\+\\+($|[^a-z0-9])|^[^a-z0-9]*c[^a-z0-9]*$)',
  'crème': '((^|[^a-z0-9])crème($|[^a-z0-9])|c[^a-z0-9]*r[^a-z0-9]*m[^a-z0-9]*e)',
}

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

describe('brand alternation short term shapes', () => {
  it('reads a short term as bounded tokens or as the whole query', () => {
    expect(parsePackQueryRegex(BRAND.ul!)).toEqual({ _tag: 'Alternation', alternatives: [{ _tag: 'Bounded', literal: 'ul' }, { _tag: 'Whole', folded: 'ul' }] })
    expect(parsePackQueryRegex(BRAND['H&M']!)).toEqual({ _tag: 'Alternation', alternatives: [{ _tag: 'BoundedTokens', tokens: ['h', 'm'] }, { _tag: 'Whole', folded: 'hm' }] })
    expect(parsePackQueryRegex(BRAND['x.ai']!)).toEqual({
      _tag: 'Alternation',
      alternatives: [
        { _tag: 'BoundedTokens', tokens: ['x', 'ai'] },
        { _tag: 'Whole', folded: 'xai' },
        { _tag: 'Bounded', literal: 'x' },
        { _tag: 'Whole', folded: 'x' },
      ],
    })
    expect(parsePackQueryRegex(BRAND['a b, unlighthouse, nuxtseo.com']!)).toEqual({
      _tag: 'Alternation',
      alternatives: [
        { _tag: 'BoundedTokens', tokens: ['a', 'b'] },
        { _tag: 'Whole', folded: 'ab' },
        { _tag: 'Folded', folded: 'unlighthouse' },
        { _tag: 'Folded', folded: 'nuxtseocom' },
        { _tag: 'Folded', folded: 'nuxtseo' },
      ],
    })
    expect(packRegexFilter({ column: 'query', op: 'notRegex', value: BRAND['nuxt seo, ul, x.ai']! })).toMatchObject({ operator: 'notMatchesPackRegex', regex: { _tag: 'Alternation' } })
    // A page search sends only the literal.
    expect(packRegexFilter({ column: 'page', op: 'regex', value: BRAND.ul! })).toBeNull()
  })

  it('declines a brand pattern with an escape or a non-ASCII term', () => {
    expect(parsePackQueryRegex(BRAND['c++']!)).toBeNull()
    expect(parsePackQueryRegex(BRAND['crème']!)).toBeNull()
    expect(parsePackQueryRegex(String.raw`((^|[^a-z0-9])x\.ai($|[^a-z0-9]))`)).toBeNull()
  })

  it('declines a whole query or bounded tokens outside the producer shapes', () => {
    for (const pattern of [
      '(^[^a-z0-9]*a[^a-z0-9]*)',
      '(^[^a-z0-9]*$)',
      '(^[^a-z0-9]*a-b[^a-z0-9]*$)',
      '(^[^a-z0-9]*ab[^a-z0-9]*$)',
      '(^[^a-z0-9]*A[^a-z0-9]*$)',
      '((^|[^a-z0-9])a[^a-z0-9]+($|[^a-z0-9]))',
      '((^|[^a-z0-9])a-b[^a-z0-9]+c($|[^a-z0-9]))',
      '((^|[^a-z0-9])a[^a-z0-9]+b)',
      '((^|[^a-z0-9])a[^a-z0-9]+B($|[^a-z0-9]))',
      '((^|[^a-z0-9])a[^a-z0-9]+b-c($|[^a-z0-9]))',
    ])
      expect(parsePackQueryRegex(pattern), pattern).toBeNull()
  })

  it('caps the alternation at 16 distinct alternatives and 1,024 parsed characters', () => {
    expect(parsePackQueryRegex(`(${Array.from({ length: 16 }, (_, i) => `^[^a-z0-9]*${String.fromCharCode(97 + i)}[^a-z0-9]*$`).join('|')})`)).toMatchObject({ alternatives: { length: 16 } })
    expect(parsePackQueryRegex(`(${Array.from({ length: 17 }, (_, i) => `^[^a-z0-9]*${String.fromCharCode(97 + i)}[^a-z0-9]*$`).join('|')})`)).toBeNull()
    expect(parsePackQueryRegex(`((^|[^a-z0-9])${'a'.repeat(1000)}[^a-z0-9]+${'b'.repeat(23)}($|[^a-z0-9]))`)).toMatchObject({ _tag: 'Alternation' })
    expect(parsePackQueryRegex(`((^|[^a-z0-9])${'a'.repeat(1000)}[^a-z0-9]+${'b'.repeat(24)}($|[^a-z0-9]))`)).toBeNull()
    // A folded term spends 11 pattern characters per letter, so the pattern cap is wider than 1,024.
    const folded = `(${'abcdefghij'.repeat(10).split('').join('[^a-z0-9]*')})`
    expect(folded.length).toBeGreaterThan(1024)
    expect(parsePackQueryRegex(folded)).toMatchObject({ _tag: 'Alternation' })
  })

  it('matches a short term as whole tokens or as the whole query in any spelling', () => {
    const cases: Array<[string, Array<[string, boolean]>]> = [
      ['ab', [['ab', true], ['AB test', true], ['the ab', true], ['x-ab-y', true], ['abc', false], ['xab', false], ['ab1', false], ['éabé', false], ['a b', true], ['a.b.', true], ['a b test', false], ['xab ab', true]]],
      ['H&M', [['h&m jeans', true], ['H & M sale', true], ['hm', true], ['h-m', true], ['buy h m now', true], ['ohm meter', false], ['xh m', false], ['h mx', false], ['hm sale', false]]],
      ['ul', [['ul', true], ['U.L.', true], ['UL listed', true], ['u l', true], ['u l listed', false], ['full stack', false], ['ulx', false]]],
      ['x.ai', [['x.ai pricing', true], ['x ai', true], ['xai', true], ['X', true], ['x', true], ['twitter x', true], ['max ai', false], ['xai grok', false], ['x-ai', true]]],
    ]
    for (const [terms, values] of cases) {
      const regex = parsePackQueryRegex(BRAND[terms]!)!
      for (const [value, expected] of values)
        expect(matchPackQueryRegex(value, regex), `${terms} ${value}`).toBe(expected)
    }
  })

  it('folds Latin diacritics on ASCII brand alternations without ReDoS', () => {
    const cafe = parsePackQueryRegex('(c[^a-z0-9]*a[^a-z0-9]*f[^a-z0-9]*e)')!
    const lodz = parsePackQueryRegex('(l[^a-z0-9]*o[^a-z0-9]*d[^a-z0-9]*z)')!
    const par = parsePackQueryRegex('((^|[^a-z0-9])par($|[^a-z0-9])|^[^a-z0-9]*p[^a-z0-9]*a[^a-z0-9]*r[^a-z0-9]*$)')!

    expect(matchPackQueryRegex('café pricing', cafe)).toBe(true)
    expect(matchPackQueryRegex('CAFÉ menu', cafe)).toBe(true)
    expect(matchPackQueryRegex('łódź guide', lodz)).toBe(true)
    expect(matchPackQueryRegex('ŁÓDŹ hotel', lodz)).toBe(true)
    // Folding 'séparé' to 'separe' keeps 'par' inside a word instead of falsely matching.
    expect(matchPackQueryRegex('séparé', par)).toBe(false)
    expect(matchPackQueryRegex('par guide', par)).toBe(true)
    // Non-ASCII brand pattern stays declined to SQL (no folding).
    expect(parsePackQueryRegex('((^|[^a-z0-9])crème($|[^a-z0-9]))')).toBeNull()

    const stress = 'é'.repeat(40)
    const start = performance.now()
    expect(matchPackQueryRegex(stress, par)).toBe(false)
    expect(performance.now() - start).toBeLessThan(10)
  })

  it('declines a value that DuckDB and R2 SQL lower differently', () => {
    // Non-folded literal still declines when DuckDB ('i') and R2 SQL ('i\u0307') split.
    expect(matchPackQueryRegex('İab', parsePackQueryRegex('iab')!)).toBeUndefined()
    // Folded brand alternation strips the dot above İ so 'İab' folds to 'iab' and does not match bounded 'ab'.
    expect(matchPackQueryRegex('İab', parsePackQueryRegex(BRAND.ab!)!)).toBe(false)
    // DuckDB lowers `İ` to `i`, R2 SQL to `i` plus U+0307. Both fold to `ix`.
    expect(matchPackQueryRegex('İ.X', parsePackQueryRegex('(^[^a-z0-9]*i[^a-z0-9]*x[^a-z0-9]*$)')!)).toBe(true)
    expect(matchPackQueryRegex('\u212Ax', parsePackQueryRegex(BRAND['x.ai']!)!)).toBeUndefined()
  })
})

describe('brand alternation parity with DuckDB', () => {
  afterAll(resetNodeDuckDB)

  // A seeded generator over characters that separate, join, fold, or lower into the brand alphabet.
  function values(count: number): string[] {
    const alphabet = ['a', 'b', 'c', '1', '2', 'n', 'u', 'x', 't', 's', 'e', 'o', 'r', 'l', 'i', 'A', 'B', 'N', 'S', 'X', 'U', 'L', ' ', '-', '.', '&', '\'', '/', '\n', 'é', 'ó', 'ł', 'ź', 'đ', 'ø', 'ı', 'Ł', 'İ', '\u0307', '_', '9', 'z', '😀']
    // mulberry32, so the run is the same every time.
    let seed = 7
    const next = () => {
      seed = (seed + 0x6D2B79F5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return (t ^ (t >>> 14)) >>> 0
    }
    const out: string[] = []
    for (let i = 0; i < count; i++) {
      let value = ''
      const length = next() % 14
      for (let j = 0; j < length; j++)
        value += alphabet[next() % alphabet.length]
      out.push(value)
    }
    return [...new Set([...out, 'nuxtseo', 'Nuxt SEO', 'café pricing', 'łódź guide', 'séparé', 'éabé', 'ab', 'ab test', 'abc', 'xab', 'a b', 'hw', 'hwx', 'ab1', 'a & b', 'a&b c', 'xa b', 'x io', 'x.io', 'a b c', 'a.b.c', 'a b cx', 'n u', 'ul', 'U.L.', 'full', 'x.ai', 'x ai', 'xai', 'max ai', 'x'])]
  }

  // Mixed alternatives with punctuation the brand producer never emits, to cover the parser's literal branch.
  const mixedPatterns = [
    `(at&t|o'r|a/b-c|${'abc'.split('').join('[^a-z0-9]*')}|(^|[^a-z0-9])a-b($|[^a-z0-9]))`,
    `((^|[^a-z0-9])o'r($|[^a-z0-9])|x y|1${'[^a-z0-9]*'}2)`,
    '(a|b|1)',
  ]

  it('matches every generated value exactly as DuckDB folded regexp_matches', async () => {
    const db = createNodeDuckDBHandle()
    const generated = values(4000)
    await db.query('CREATE OR REPLACE TABLE v (value VARCHAR)')
    for (let i = 0; i < generated.length; i += 500) {
      const chunk = generated.slice(i, i + 500)
      await db.query(`INSERT INTO v VALUES ${chunk.map(() => '(?)').join(', ')}`, chunk)
    }
    const patterns = [...Object.entries(BRAND).filter(([terms]) => terms !== 'c++' && terms !== 'crème').map(([, pattern]) => pattern), ...mixedPatterns]
    let compared = 0
    for (const pattern of patterns) {
      const regex = parsePackQueryRegex(pattern)!
      expect(regex, pattern).not.toBeNull()
      const rows = await db.query('SELECT value, regexp_matches(translate(strip_accents(lower(value)), \'đħıłŀøŧ\', \'dhillot\'), ?) AS matched FROM v', [pattern])
      expect(rows.length).toBe(generated.length)
      for (const row of rows) {
        const actual = matchPackQueryRegex(String(row.value), regex)
        // `undefined` declines to SQL, which is always exact.
        if (actual !== undefined) {
          expect(actual, `${pattern} ${JSON.stringify(row.value)}`).toBe(row.matched)
          compared++
        }
      }
    }
    expect(compared).toBeGreaterThan(patterns.length * 3000)
  })
})
