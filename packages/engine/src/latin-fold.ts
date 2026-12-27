/**
 * Shared Latin diacritic folding for ASCII brand matching across JavaScript
 * (analyzer row path, columnar read pack) and DuckDB SQL (analyzer SQL path,
 * browser DuckDB-WASM archetype compiler, server-tail archetype compiler).
 *
 * Non-ASCII brand patterns stay exact: callers check `isAsciiPattern` before
 * folding so explicitly accented terms like `Crème` never match unaccented
 * queries like `creme`.
 */

import type { ArchetypeFacet } from '@gscdump/contracts/archetypes'

/** Lowercase non-NFD Latin letters mapped to their ASCII base letters in SQL `translate()`. */
export const LATIN_DIACRITIC_SQL_FROM = 'đħıłŀøŧ'
/** ASCII replacements matching {@link LATIN_DIACRITIC_SQL_FROM} character for character. */
export const LATIN_DIACRITIC_SQL_TO = 'dhillot'

const NON_NFD_LATIN_MAP: Record<string, string> = {
  đ: 'd',
  ħ: 'h',
  ı: 'i',
  ł: 'l',
  ŀ: 'l',
  ø: 'o',
  ŧ: 't',
}

// Match only non-ASCII Latin letters before NFD decomposition so non-Latin
// scripts (Japanese kana, Cyrillic `ё`/`й`, Persian/Arabic) stay intact.
const NON_ASCII_LATIN_RE = /(?![A-Za-z])\p{Script=Latin}/gu
const COMBINING_DIACRITICS_RE = /[\u0300-\u036F]/g
const NON_NFD_LATIN_RE = /[đħıłŀøŧ]/g

/** True when `pattern` contains only ASCII code points (`0x00..0x7F`). */
export function isAsciiPattern(pattern: string): boolean {
  for (let i = 0; i < pattern.length; i++) {
    if (pattern.charCodeAt(i) > 0x7F)
      return false
  }
  return true
}

/**
 * Lowercase and fold Latin diacritics to ASCII base letters in O(n) linear
 * time while preserving non-Latin scripts (Japanese, Persian, Cyrillic, etc.)
 * intact.
 */
export function foldLatinDiacritics(value: string): string {
  let hasNonAscii = false
  for (let i = 0; i < value.length; i++) {
    if (value.charCodeAt(i) >= 0x80) {
      hasNonAscii = true
      break
    }
  }
  if (!hasNonAscii)
    return value.toLowerCase()
  return value
    .toLowerCase()
    .replace(NON_ASCII_LATIN_RE, ch => ch.normalize('NFD'))
    .replace(COMBINING_DIACRITICS_RE, '')
    .replace(NON_NFD_LATIN_RE, ch => NON_NFD_LATIN_MAP[ch] ?? ch)
}

/**
 * DuckDB SQL expression matching {@link foldLatinDiacritics} for ASCII regex
 * evaluation.
 */
export function foldLatinDiacriticsSql(columnExpr: string): string {
  return `translate(strip_accents(lower(${columnExpr})), '${LATIN_DIACRITIC_SQL_FROM}', '${LATIN_DIACRITIC_SQL_TO}')`
}

/**
 * True when `pattern` is wrapped in a single balanced outer `(...)` group,
 * matching brand alternation shapes (`(alt1|alt2|...)`) while excluding plain
 * literals (`cafe`), operator exclusions (`(^|\s|-)(site):\S`), and adjacent
 * groups (`(a)(b)`).
 */
function isSingleParenthesizedGroup(pattern: string): boolean {
  if (pattern.length < 3 || pattern[0] !== '(' || pattern[pattern.length - 1] !== ')')
    return false
  let depth = 0
  let inClass = false
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!
    if (ch === '\\') {
      i++
      continue
    }
    if (inClass) {
      if (ch === ']')
        inClass = false
      continue
    }
    if (ch === '[') {
      inClass = true
      continue
    }
    if (ch === '(') {
      depth++
    }
    else if (ch === ')') {
      depth--
      if (depth < 0)
        return false
      if (depth === 0 && i < pattern.length - 1)
        return false
    }
  }
  return depth === 0 && !inClass
}

/**
 * Whether an archetype regex facet should fold Latin diacritics on the target
 * column before matching.
 *
 * Non-ASCII patterns never fold. Explicit `foldDiacritics: false` opts out;
 * explicit `foldDiacritics: true` opts in for ASCII patterns. Otherwise, ASCII
 * parenthesized brand patterns on `query` or `queryCanonical` fold by default.
 */
export function shouldFoldFacetDiacritics(
  facet: Pick<ArchetypeFacet, 'column' | 'op' | 'value' | 'foldDiacritics'>,
): boolean {
  if (facet.op !== 'regex' && facet.op !== 'notRegex')
    return false
  if (facet.foldDiacritics === false)
    return false
  if (!isAsciiPattern(facet.value))
    return false
  if (facet.foldDiacritics === true)
    return true
  return (facet.column === 'query' || facet.column === 'queryCanonical')
    && isSingleParenthesizedGroup(facet.value)
}
