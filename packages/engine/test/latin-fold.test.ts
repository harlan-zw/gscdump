import { describe, expect, it } from 'vitest'
import {
  foldLatinDiacritics,
  foldLatinDiacriticsSql,
  isAsciiPattern,
  shouldFoldFacetDiacritics,
} from '../src/latin-fold'

describe('latin diacritic folding', () => {
  it.each([
    ['café pricing', 'cafe pricing'],
    ['CAFÉ menu', 'cafe menu'],
    ['łódź guide', 'lodz guide'],
    ['ŁÓDŹ hotel', 'lodz hotel'],
    ['séparé', 'separe'],
    ['crème brûlée', 'creme brulee'],
    ['écrème', 'ecreme'],
    ['đħıłŀøŧ', 'dhillot'],
    ['ĐĦİŁĿØŦ', 'dhillot'],
    ['İstanbul', 'istanbul'],
    ['e\u0301', 'e'],
    ['東京', '東京'],
    ['がっこう', 'がっこう'],
    ['Москва', 'москва'],
    ['ёлка', 'ёлка'],
    ['йогурт', 'йогурт'],
    ['تهران', 'تهران'],
    ['آبی', 'آبی'],
  ])('folds %j to %j while keeping non-Latin scripts intact', (input, expected) => {
    expect(foldLatinDiacritics(input)).toBe(expected)
  })

  it('builds the matching DuckDB SQL expression', () => {
    expect(foldLatinDiacriticsSql('query')).toBe('translate(strip_accents(lower(query)), \'đħıłŀøŧ\', \'dhillot\')')
  })

  it('detects ASCII vs non-ASCII patterns', () => {
    expect(isAsciiPattern('(c[^a-z0-9]*a[^a-z0-9]*f[^a-z0-9]*e)')).toBe(true)
    expect(isAsciiPattern('((^|[^a-z0-9])crème($|[^a-z0-9]))')).toBe(false)
  })

  it('decides facet diacritic folding for brand vs non-brand regex shapes', () => {
    expect(shouldFoldFacetDiacritics({ column: 'query', op: 'regex', value: '(cafe)' })).toBe(true)
    expect(shouldFoldFacetDiacritics({ column: 'queryCanonical', op: 'notRegex', value: '((^|[^a-z0-9])par($|[^a-z0-9]))' })).toBe(true)
    // Non-ASCII brand patterns stay exact even if foldDiacritics is requested.
    expect(shouldFoldFacetDiacritics({ column: 'query', op: 'regex', value: '(crème)' })).toBe(false)
    expect(shouldFoldFacetDiacritics({ column: 'query', op: 'regex', value: '(crème)', foldDiacritics: true })).toBe(false)
    // Non-brand shapes (plain search literals, operator exclusions, page filters, adjacent groups) do not fold by default.
    expect(shouldFoldFacetDiacritics({ column: 'query', op: 'regex', value: 'cafe' })).toBe(false)
    expect(shouldFoldFacetDiacritics({ column: 'query', op: 'notRegex', value: String.raw`(^|\s|-)(site|inurl):\S` })).toBe(false)
    expect(shouldFoldFacetDiacritics({ column: 'query', op: 'regex', value: '(foo)(bar)' })).toBe(false)
    expect(shouldFoldFacetDiacritics({ column: 'page', op: 'regex', value: '(cafe)' })).toBe(false)
    // Explicit opt-in / opt-out works for ASCII patterns.
    expect(shouldFoldFacetDiacritics({ column: 'query', op: 'regex', value: 'cafe', foldDiacritics: true })).toBe(true)
    expect(shouldFoldFacetDiacritics({ column: 'query', op: 'regex', value: '(cafe)', foldDiacritics: false })).toBe(false)
  })
})
