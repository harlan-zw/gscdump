/**
 * Regex facet shapes that the columnar pack matches without a regex engine.
 *
 * SQL compiles a facet to `regexp_matches(LOWER(column), pattern)`. The pack
 * never runs a caller pattern through `RegExp`, so a generic
 * regex facet still reads through SQL. These shapes are recognised by hand
 * and matched with a linear scan:
 *
 * 1. Literal: printable ASCII with no metacharacter and no backslash, as the
 *    NuxtSEO search box sends plain text. The match is a substring test on the
 *    lowered value.
 * 2. Operator token: `(^|\s|-)(alt1|alt2|...):\S` with lowercase ASCII
 *    alternatives, as the NuxtSEO operator exclusion sends it.
 * 3. Brand alternation: `(alt1|alt2|...)`, as NuxtSEO `brandQueryPattern`
 *    builds the Branded and Non-branded filters. Each alternative is a literal,
 *    a folded term (`a[^a-z0-9]*b[^a-z0-9]*c`), a bounded term
 *    (`(^|[^a-z0-9])literal($|[^a-z0-9])`), bounded tokens
 *    (`(^|[^a-z0-9])h[^a-z0-9]+m($|[^a-z0-9])`), or a whole query
 *    (`^[^a-z0-9]*h[^a-z0-9]*p[^a-z0-9]*$`). A folded term matches when its
 *    letters appear in order with only non alphanumeric characters between
 *    them, which is a substring test on the value's `[a-z0-9]` characters.
 *    A whole query matches when those characters are the term. Bounded tokens
 *    match when the value's `[a-z0-9]` runs hold the tokens in a row.
 *
 * A `query` facet can use every shape. A `page` facet can use only the
 * literal, as the NuxtSEO page search sends it. SQL matches the stored `url`
 * value, so the pack answers a `page` facet only when its page values are the
 * stored values byte for byte (`verbatimPages` in `./pack`).
 *
 * Two SQL engines can answer a facet. DuckDB runs RE2,
 * where `\s` is `[\t\n\f\r ]`, and `LOWER` with the simple case mapping. The
 * DuckDB tests measure both. R2 SQL runs DataFusion, and its behaviour is only
 * modelled here, not measured. So the pack stays conservative:
 *
 * - A value with U+212A KELVIN SIGN declines every regex read.
 * - A value with U+0130 is matched under both lowerings (`i`, and `i` plus
 *   U+0307), and declines when they differ.
 * - A value with a Unicode space outside RE2 `\s` is matched under both `\s`
 *   classes, and declines when they differ.
 * - A literal with any backslash escape reads through SQL.
 *
 * A declined value makes the caller decline the read, so SQL answers it. These
 * R2 SQL probes would lift the limits: `SELECT lower('İK')`,
 * `regexp_like('a'||chr(160)||'site:x', '(^|\s|-)(site):\S')`, and
 * `regexp_like('axb', 'a\.b')`.
 */

import type { ArchetypeFacet } from '@gscdump/contracts/archetypes'
import { foldLatinDiacritics, shouldFoldFacetDiacritics } from '../latin-fold'

export type BrandAlternative
  = | { _tag: 'Literal', literal: string }
    | { _tag: 'Folded', folded: string }
    | { _tag: 'Bounded', literal: string }
    | { _tag: 'BoundedTokens', tokens: readonly string[] }
    | { _tag: 'Whole', folded: string }

export type PackQueryRegex
  = | { _tag: 'Literal', literal: string }
    | { _tag: 'OperatorToken', tokens: ReadonlySet<string> }
    | { _tag: 'Alternation', alternatives: readonly BrandAlternative[] }

export interface PackRegexFilter {
  dimension: 'query' | 'page'
  operator: 'matchesPackRegex' | 'notMatchesPackRegex'
  regex: PackQueryRegex
  /** Override whether Latin diacritics are folded before matching. Defaults to true for `Alternation`. */
  foldDiacritics?: boolean
}

const MAX_PATTERN_LENGTH = 1024
/** Each regex facet scans the whole dictionary, so a read with more reads through SQL. */
export const MAX_PACK_REGEX_FACETS = 4
const MAX_TOKENS = 64
const MAX_TOKEN_LENGTH = 32
// The characters the NuxtSEO search box escapes. Each is a RE2 metacharacter.
const METACHARACTERS = new Set(['.', '*', '+', '?', '^', '$', '{', '}', '(', ')', '|', '[', ']', '\\'])
const TOKEN_PREFIX = '(^|\\s|-)('
const TOKEN_SUFFIX = '):\\S'
// Each distinct alternative scans every dictionary value. NuxtSEO sends at most 12 (3 saved Brand Terms, 4 variants each).
const MAX_ALTERNATIVES = 16
// A folded term spends 11 pattern characters per letter, so three saved Brand Terms pass 1,024 characters.
// The match cost depends on the parsed text, so the alternation caps that instead. Three 80 character
// Brand Terms with four variants each parse to 960 characters.
const MAX_ALTERNATION_PATTERN_LENGTH = 16_384
const MAX_ALTERNATION_TEXT_LENGTH = 1024
const BOUNDED_PREFIX = '(^|[^a-z0-9])'
const BOUNDED_SUFFIX = '($|[^a-z0-9])'
const FOLD_SEPARATOR = '[^a-z0-9]*'
const TOKEN_SEPARATOR = '[^a-z0-9]+'
const WHOLE_PREFIX = '^[^a-z0-9]*'

function isLowerAsciiLetter(code: number): boolean {
  return code >= 0x61 && code <= 0x7A
}

// RE2 and Rust regex `[a-z0-9]`. Lowering maps nothing else into it except U+0130 and U+212A.
function isBrandCharacter(code: number): boolean {
  return isLowerAsciiLetter(code) || (code >= 0x30 && code <= 0x39)
}

/**
 * Printable ASCII other than a metacharacter. R2 SQL handling of a backslash
 * or a control character in an inlined literal is unmeasured, and DuckDB
 * rejects an inlined NUL, so those read through SQL.
 */
function isLiteralCharacter(char: string): boolean {
  const code = char.charCodeAt(0)
  return code >= 0x20 && code <= 0x7E && !METACHARACTERS.has(char)
}

function parseLiteral(pattern: string): string | null {
  for (let i = 0; i < pattern.length; i++) {
    if (!isLiteralCharacter(pattern[i]!))
      return null
  }
  return pattern
}

function parseOperatorTokens(pattern: string): ReadonlySet<string> | null {
  if (!pattern.startsWith(TOKEN_PREFIX) || !pattern.endsWith(TOKEN_SUFFIX))
    return null
  const alternatives = pattern.slice(TOKEN_PREFIX.length, pattern.length - TOKEN_SUFFIX.length).split('|')
  if (alternatives.length > MAX_TOKENS)
    return null
  for (const token of alternatives) {
    if (token.length === 0 || token.length > MAX_TOKEN_LENGTH)
      return null
    for (let i = 0; i < token.length; i++) {
      if (!isLowerAsciiLetter(token.charCodeAt(i)))
        return null
    }
  }
  return new Set(alternatives)
}

/**
 * One alternative of a brand alternation from `start`, or `null`. A literal
 * run stops at a metacharacter, so `|`, `(`, and `)` end it.
 */
function parseBrandAlternative(pattern: string, start: number): { alternative: BrandAlternative, end: number } | null {
  if (pattern.startsWith(BOUNDED_PREFIX, start))
    return parseBounded(pattern, start + BOUNDED_PREFIX.length)
  if (pattern.startsWith(WHOLE_PREFIX, start))
    return parseWhole(pattern, start + WHOLE_PREFIX.length)
  let end = start
  while (end < pattern.length && isLiteralCharacter(pattern[end]!))
    end++
  if (end === start)
    return null
  if (!pattern.startsWith(FOLD_SEPARATOR, end))
    return { alternative: { _tag: 'Literal', literal: pattern.slice(start, end) }, end }
  // A folded term: one `[a-z0-9]` character between separators.
  if (end - start !== 1 || !isBrandCharacter(pattern.charCodeAt(start)))
    return null
  let folded = pattern[start]!
  while (pattern.startsWith(FOLD_SEPARATOR, end)) {
    const code = pattern.charCodeAt(end + FOLD_SEPARATOR.length)
    if (!isBrandCharacter(code))
      return null
    folded += pattern[end + FOLD_SEPARATOR.length]!
    end += FOLD_SEPARATOR.length + 1
  }
  if (end < pattern.length && isLiteralCharacter(pattern[end]!))
    return null
  return { alternative: { _tag: 'Folded', folded }, end }
}

/** A run of `[a-z0-9]` characters from `start`, or an empty string. */
function brandRun(pattern: string, start: number): string {
  let end = start
  while (end < pattern.length && isBrandCharacter(pattern.charCodeAt(end)))
    end++
  return pattern.slice(start, end)
}

/**
 * A bounded term after its prefix: one literal, or `[a-z0-9]` tokens joined
 * by `[^a-z0-9]+`, then the bounded suffix.
 */
function parseBounded(pattern: string, start: number): { alternative: BrandAlternative, end: number } | null {
  let end = start
  while (end < pattern.length && isLiteralCharacter(pattern[end]!))
    end++
  const literal = pattern.slice(start, end)
  if (literal.length === 0)
    return null
  if (pattern.startsWith(BOUNDED_SUFFIX, end))
    return { alternative: { _tag: 'Bounded', literal }, end: end + BOUNDED_SUFFIX.length }
  if (!pattern.startsWith(TOKEN_SEPARATOR, end) || brandRun(literal, 0) !== literal)
    return null
  const tokens = [literal]
  while (pattern.startsWith(TOKEN_SEPARATOR, end)) {
    const token = brandRun(pattern, end + TOKEN_SEPARATOR.length)
    if (token.length === 0)
      return null
    tokens.push(token)
    end += TOKEN_SEPARATOR.length + token.length
  }
  if (!pattern.startsWith(BOUNDED_SUFFIX, end))
    return null
  return { alternative: { _tag: 'BoundedTokens', tokens }, end: end + BOUNDED_SUFFIX.length }
}

/** A whole query after its prefix: `[a-z0-9]` characters between separators, then `[^a-z0-9]*$`. */
function parseWhole(pattern: string, start: number): { alternative: BrandAlternative, end: number } | null {
  let end = start
  let folded = ''
  for (;;) {
    if (end >= pattern.length || !isBrandCharacter(pattern.charCodeAt(end)))
      return null
    folded += pattern[end]!
    end++
    if (!pattern.startsWith(FOLD_SEPARATOR, end))
      return null
    end += FOLD_SEPARATOR.length
    if (pattern[end] === '$')
      return { alternative: { _tag: 'Whole', folded }, end: end + 1 }
  }
}

function alternativeText(alternative: BrandAlternative): string {
  switch (alternative._tag) {
    case 'Folded':
    case 'Whole':
      return alternative.folded
    case 'BoundedTokens':
      return alternative.tokens.join(' ')
    default:
      return alternative.literal
  }
}

/** The distinct alternatives, or `null`. NuxtSEO repeats a folded term when two variants fold alike. */
function parseBrandAlternation(pattern: string): readonly BrandAlternative[] | null {
  if (pattern.length > MAX_ALTERNATION_PATTERN_LENGTH || !pattern.startsWith('(') || !pattern.endsWith(')'))
    return null
  // The budget counts distinct alternatives, because only those are matched. The pattern cap bounds the parse.
  const alternatives = new Map<string, BrandAlternative>()
  let textLength = 0
  let position = 1
  for (;;) {
    const parsed = parseBrandAlternative(pattern, position)
    if (!parsed)
      return null
    const key = `${parsed.alternative._tag}:${alternativeText(parsed.alternative)}`
    if (!alternatives.has(key)) {
      textLength += alternativeText(parsed.alternative).length
      if (alternatives.size === MAX_ALTERNATIVES || textLength > MAX_ALTERNATION_TEXT_LENGTH)
        return null
      alternatives.set(key, parsed.alternative)
    }
    position = parsed.end
    if (position === pattern.length - 1)
      return [...alternatives.values()]
    if (pattern[position] !== '|')
      return null
    position++
  }
}

/** The shape of a regex facet pattern, or `null` when the pack must not answer it. */
export function parsePackQueryRegex(pattern: string): PackQueryRegex | null {
  if (pattern.length <= MAX_PATTERN_LENGTH) {
    const literal = parseLiteral(pattern)
    if (literal !== null)
      return { _tag: 'Literal', literal }
    const tokens = parseOperatorTokens(pattern)
    if (tokens)
      return { _tag: 'OperatorToken', tokens }
  }
  const alternatives = parseBrandAlternation(pattern)
  return alternatives ? { _tag: 'Alternation', alternatives } : null
}

/** The pack filter for a regex facet, or `null` when the facet must read through SQL. */
export function packRegexFilter(facet: ArchetypeFacet): PackRegexFilter | null {
  if ((facet.column !== 'query' && facet.column !== 'page') || (facet.op !== 'regex' && facet.op !== 'notRegex'))
    return null
  const regex = parsePackQueryRegex(facet.value)
  // A page search sends only the literal.
  if (!regex || (facet.column === 'page' && regex._tag !== 'Literal'))
    return null
  const foldDiacritics = shouldFoldFacetDiacritics(facet)
  const defaultFold = regex._tag === 'Alternation'
  return {
    dimension: facet.column,
    operator: facet.op === 'regex' ? 'matchesPackRegex' : 'notMatchesPackRegex',
    regex,
    ...(foldDiacritics !== defaultFold ? { foldDiacritics } : {}),
  }
}

const DOTTED_CAPITAL_I = 0x130
const KELVIN_SIGN = 0x212A

// RE2 `\s`.
function isRe2Space(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0A || code === 0x0C || code === 0x0D
}

// Rust regex `\s`: Unicode White_Space. Every member is in the BMP.
function isRustSpace(code: number): boolean {
  return (code >= 0x09 && code <= 0x0D) || code === 0x20 || code === 0x85 || code === 0xA0 || code === 0x1680
    || (code >= 0x2000 && code <= 0x200A) || code === 0x2028 || code === 0x2029 || code === 0x202F || code === 0x205F || code === 0x3000
}

/**
 * A dictionary value lowered once for every regex facet of a read.
 *
 * Both shapes compare only ASCII characters, whitespace, and the hyphen. Only
 * A to Z, U+0130, and U+212A lower into ASCII in either engine, and no
 * character lowers into or out of whitespace (the DuckDB lowering test proves
 * both). Every other character stays as it is: its lowered form is non-ASCII
 * and not whitespace in both engines, so it matches and splits the same way.
 */
export type PreparedPackQueryValue
  = | { _tag: 'Unsupported' }
    | { _tag: 'Prepared', duckdb: string, r2Sql: string, folded: string, rustOnlySpace: boolean }

const UNSUPPORTED: PreparedPackQueryValue = { _tag: 'Unsupported' }

/** Lower a value for `matchPreparedPackQueryRegex` in one pass. */
export function preparePackQueryValue(value: string): PreparedPackQueryValue {
  let first = -1
  let hasNonAscii = false
  let dottedCapitalI = false
  let rustOnlySpace = false
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code < 0x80) {
      if (first === -1 && code >= 0x41 && code <= 0x5A)
        first = i
      // U+000B is in Rust `\s` and not in RE2 `\s`.
      else if (code === 0x0B)
        rustOnlySpace = true
      continue
    }
    hasNonAscii = true
    if (code === KELVIN_SIGN)
      return UNSUPPORTED
    if (code === DOTTED_CAPITAL_I) {
      dottedCapitalI = true
      if (first === -1)
        first = i
    }
    else if (isRustSpace(code)) {
      rustOnlySpace = true
    }
  }
  if (first === -1) {
    const folded = hasNonAscii ? foldLatinDiacritics(value) : value
    return { _tag: 'Prepared', duckdb: value, r2Sql: value, folded, rustOnlySpace }
  }
  const duckdb: string[] = [value.slice(0, first)]
  const r2Sql: string[] | undefined = dottedCapitalI ? [value.slice(0, first)] : undefined
  for (let i = first; i < value.length; i++) {
    const code = value.charCodeAt(i)
    const lowered = code >= 0x41 && code <= 0x5A ? String.fromCharCode(code + 0x20) : value[i]!
    if (code === DOTTED_CAPITAL_I) {
      duckdb.push('i')
      r2Sql!.push('i̇')
      continue
    }
    duckdb.push(lowered)
    r2Sql?.push(lowered)
  }
  const duckdbValue = duckdb.join('')
  const folded = hasNonAscii ? foldLatinDiacritics(value) : duckdbValue
  return { _tag: 'Prepared', duckdb: duckdbValue, r2Sql: r2Sql ? r2Sql.join('') : duckdbValue, folded, rustOnlySpace }
}

/**
 * `(^|\s|-)(tokens):\S` over a lowered value in one pass.
 *
 * A token is lowercase ASCII and must follow the start, whitespace, or a
 * hyphen. So only the whole run of lowercase ASCII letters before a colon can
 * be the token. The backward scan stops at the previous colon, so each
 * character is read at most twice.
 */
function matchesOperatorToken(lowered: string, tokens: ReadonlySet<string>, isSpace: (code: number) => boolean): boolean {
  for (let colon = lowered.indexOf(':'); colon !== -1; colon = lowered.indexOf(':', colon + 1)) {
    let start = colon
    while (start > 0 && isLowerAsciiLetter(lowered.charCodeAt(start - 1)))
      start--
    if (start === colon || colon - start > MAX_TOKEN_LENGTH)
      continue
    if (start > 0) {
      const before = lowered.charCodeAt(start - 1)
      if (before !== 0x2D && !isSpace(before))
        continue
    }
    // `\S` needs one more character. A surrogate is never whitespace.
    if (colon + 1 >= lowered.length || isSpace(lowered.charCodeAt(colon + 1)))
      continue
    if (tokens.has(lowered.slice(start, colon)))
      return true
  }
  return false
}

// The value's `[a-z0-9]` characters in order. A folded term matches where its letters are adjacent here.
function brandCharacters(lowered: string): string {
  let out = ''
  for (let i = 0; i < lowered.length; i++) {
    if (isBrandCharacter(lowered.charCodeAt(i)))
      out += lowered[i]
  }
  return out
}

// `(^|[^a-z0-9])literal($|[^a-z0-9])`. A surrogate is never `[a-z0-9]`, as its code point is not.
function matchesBounded(lowered: string, literal: string): boolean {
  for (let at = lowered.indexOf(literal); at !== -1; at = lowered.indexOf(literal, at + 1)) {
    const after = at + literal.length
    if ((at === 0 || !isBrandCharacter(lowered.charCodeAt(at - 1))) && (after === lowered.length || !isBrandCharacter(lowered.charCodeAt(after))))
      return true
  }
  return false
}

// The value's `[a-z0-9]` runs, the tokens a bounded term matches against.
function brandTokens(lowered: string): string[] {
  const tokens: string[] = []
  let token = ''
  for (let i = 0; i < lowered.length; i++) {
    if (isBrandCharacter(lowered.charCodeAt(i))) {
      token += lowered[i]
    }
    else if (token) {
      tokens.push(token)
      token = ''
    }
  }
  if (token)
    tokens.push(token)
  return tokens
}

// `(^|[^a-z0-9])t1[^a-z0-9]+t2($|[^a-z0-9])`: the term tokens are whole value tokens in a row.
function containsTokens(valueTokens: readonly string[], tokens: readonly string[]): boolean {
  for (let at = 0; at + tokens.length <= valueTokens.length; at++) {
    if (tokens.every((token, offset) => valueTokens[at + offset] === token))
      return true
  }
  return false
}

function matchesAlternation(lowered: string, alternatives: readonly BrandAlternative[]): boolean {
  let folded: string | undefined
  let tokens: string[] | undefined
  for (const alternative of alternatives) {
    switch (alternative._tag) {
      case 'Literal':
        if (lowered.includes(alternative.literal))
          return true
        break
      case 'Bounded':
        if (matchesBounded(lowered, alternative.literal))
          return true
        break
      case 'Folded':
        folded ??= brandCharacters(lowered)
        if (folded.includes(alternative.folded))
          return true
        break
      case 'Whole':
        folded ??= brandCharacters(lowered)
        if (folded === alternative.folded)
          return true
        break
      case 'BoundedTokens':
        tokens ??= brandTokens(lowered)
        if (containsTokens(tokens, alternative.tokens))
          return true
        break
    }
  }
  return false
}

function matchesLowered(lowered: string, regex: PackQueryRegex, isSpace: (code: number) => boolean): boolean {
  switch (regex._tag) {
    case 'Literal':
      return lowered.includes(regex.literal)
    case 'OperatorToken':
      return matchesOperatorToken(lowered, regex.tokens, isSpace)
    case 'Alternation':
      return matchesAlternation(lowered, regex.alternatives)
  }
}

/**
 * Whether `regexp_matches(LOWER(value), pattern)` (or the folded Latin
 * diacritic variant for ASCII brand alternations) is true for the parsed
 * pattern.
 *
 * Returns `undefined` when DuckDB and R2 SQL could answer differently, so the
 * caller must decline the read.
 */
export function matchPreparedPackQueryRegex(
  value: PreparedPackQueryValue,
  regex: PackQueryRegex,
  foldDiacritics = regex._tag === 'Alternation',
): boolean | undefined {
  if (value._tag === 'Unsupported')
    return undefined
  const splitsSpace = regex._tag === 'OperatorToken' && value.rustOnlySpace
  if (foldDiacritics) {
    const duckdb = matchesLowered(value.folded, regex, isRe2Space)
    if (!splitsSpace)
      return duckdb
    return matchesLowered(value.folded, regex, isRustSpace) === duckdb ? duckdb : undefined
  }
  const duckdb = matchesLowered(value.duckdb, regex, isRe2Space)
  if (value.r2Sql === value.duckdb && !splitsSpace)
    return duckdb
  return matchesLowered(value.r2Sql, regex, splitsSpace ? isRustSpace : isRe2Space) === duckdb ? duckdb : undefined
}

/** `matchPreparedPackQueryRegex` for one value and one pattern. */
export function matchPackQueryRegex(
  value: string,
  regex: PackQueryRegex,
  foldDiacritics = regex._tag === 'Alternation',
): boolean | undefined {
  return matchPreparedPackQueryRegex(preparePackQueryValue(value), regex, foldDiacritics)
}
