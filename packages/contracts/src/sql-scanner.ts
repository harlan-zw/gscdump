/**
 * The one SQL scanner of the packages and the hosted service. It imports nothing.
 *
 * It follows the tokenizer of DuckDB 2.0.1 state by state
 * (`src/parser/peg/tokenizer/base_tokenizer.cpp`), because a check that sees
 * other tokens than the engine can be passed. Each rule below that looks odd is
 * a rule of the engine. `test/sql-scanner.test.ts` compares both on real and
 * random text: run it after a DuckDB upgrade, and change this file when it fails.
 *
 * One difference is on purpose. Before it reads tokens, DuckDB turns some Unicode
 * spaces into spaces, in a separate pass that has other rules for quotes. Here
 * such a character is a token of its own, `unicode-space`. Use
 * `replaceUnicodeSpaces` first. The guard refuses text that still has one, so
 * the engine's pass has nothing left to change outside a string, name or comment.
 */

export type SqlTokenKind = 'word' | 'name' | 'string' | 'number' | 'operator' | 'comment' | 'unicode-space'

export interface SqlToken {
  /** `word` is a keyword or a bare name. `name` is a name in double quotes or backticks. */
  kind: SqlTokenKind
  start: number
  end: number
  /** `word` and `name`: the name in lower case, without quotes. Other kinds: the text itself. */
  value: string
  /** False when the text ends before the token does. */
  closed: boolean
}

/** The Unicode spaces that DuckDB reads as a space. Every other character above U+007F is a letter to it. */
function isUnicodeSpace(code: number): boolean {
  return code === 0xA0 || (code >= 0x2000 && code <= 0x200B) || code === 0x202F || code === 0x205F
    || code === 0x2060 || code === 0x3000 || code === 0xFEFF
}

function isSpace(code: number): boolean {
  return code === 0x20 || (code >= 0x09 && code <= 0x0D)
}

function isDigit(code: number): boolean {
  return code >= 0x30 && code <= 0x39
}

function isExponent(code: number): boolean {
  return code === 0x45 || code === 0x65
}

/** Punctuation ends a bare name. A control character does not, and DuckDB counts it as a letter. */
function isPunctuation(code: number): boolean {
  return (code >= 0x21 && code <= 0x2F) || (code >= 0x3A && code <= 0x40)
    || (code >= 0x5B && code <= 0x60 && code !== 0x5F) || (code >= 0x7B && code <= 0x7E)
}

function isWordPart(code: number): boolean {
  return code === 0x24 || !(isPunctuation(code) || isSpace(code) || isUnicodeSpace(code))
}

function isDollarTagPart(code: number): boolean {
  return isDigit(code) || code === 0x5F || (code >= 0x41 && code <= 0x5A) || (code >= 0x61 && code <= 0x7A)
    || (code > 0x7F && !isUnicodeSpace(code))
}

/** DuckDB compares names without case for ASCII letters only. */
function lowerAscii(text: string): string {
  return text.replace(/[A-Z]+/g, letters => letters.toLowerCase())
}

function quotedEnd(sql: string, open: number, quote: string, backslashEscapes: boolean): { end: number, closed: boolean } {
  let i = open + 1
  while (i < sql.length) {
    if (backslashEscapes && sql[i] === '\\') {
      i += 2
      continue
    }
    if (sql[i] === quote) {
      if (sql[i + 1] !== quote)
        return { end: i + 1, closed: true }
      i += 2
      continue
    }
    i++
  }
  return { end: sql.length, closed: false }
}

function blockCommentEnd(sql: string, start: number): { end: number, closed: boolean } {
  let depth = 1
  let i = start + 2
  while (i < sql.length) {
    if (sql[i] === '/' && sql[i + 1] === '*') {
      depth++
      i += 2
    }
    else if (sql[i] === '*' && sql[i + 1] === '/') {
      i += 2
      if (--depth === 0)
        return { end: i, closed: true }
    }
    else {
      i++
    }
  }
  return { end: sql.length, closed: false }
}

/** `$$` and `$tag$` open a string. `$1` and `$name` are parameters. */
function dollarTag(sql: string, start: number): string | null {
  if (isDigit(sql.charCodeAt(start + 1)))
    return null
  let i = start + 1
  while (i < sql.length && isDollarTagPart(sql.charCodeAt(i)))
    i++
  return sql[i] === '$' ? sql.slice(start, i + 1) : null
}

/** A number gives back an exponent that has no digits, so `1e'…'` is `1` and then an escape string. */
function numberEnd(sql: string, start: number): number {
  let i = start + 1
  for (; i < sql.length; i++) {
    const code = sql.charCodeAt(i)
    const before = sql.charCodeAt(i - 1)
    if (isDigit(code) || code === 0x2E)
      continue
    if (code === 0x5F && isDigit(before) && isDigit(sql.charCodeAt(i + 1)))
      continue
    if (isExponent(code) && !isExponent(before) && (isDigit(sql.charCodeAt(start)) || isDigit(before)))
      continue
    if ((code === 0x2B || code === 0x2D) && isExponent(before))
      continue
    while (!isDigit(sql.charCodeAt(i - 1)) && sql[i - 1] !== '.')
      i--
    return i
  }
  return i
}

/** Every token of the text, comments included. Only ASCII spaces are left out. */
export function scanSql(sql: string): SqlToken[] {
  const tokens: SqlToken[] = []
  const push = (kind: SqlTokenKind, start: number, end: number, closed = true): number => {
    const text = sql.slice(start, end)
    const value = kind === 'word'
      ? lowerAscii(text)
      : kind === 'name'
        ? lowerAscii(text.slice(1, closed ? -1 : undefined).replaceAll(text[0]! + text[0]!, text[0]!))
        : text
    tokens.push({ kind, start, end, value, closed })
    return end
  }

  let i = 0
  while (i < sql.length) {
    const code = sql.charCodeAt(i)
    const char = sql[i]!
    const next = sql[i + 1]
    if (isSpace(code)) {
      i++
    }
    else if (isUnicodeSpace(code)) {
      i = push('unicode-space', i, i + 1)
    }
    else if (char === '\'') {
      const { end, closed } = quotedEnd(sql, i, '\'', false)
      i = push('string', i, end, closed)
    }
    else if (char === '"' || char === '`') {
      const { end, closed } = quotedEnd(sql, i, char, false)
      i = push('name', i, end, closed)
    }
    else if (char === '$') {
      const tag = dollarTag(sql, i)
      if (tag) {
        const close = sql.indexOf(tag, i + tag.length)
        i = push('string', i, close === -1 ? sql.length : close + tag.length, close !== -1)
      }
      else {
        i = push('operator', i, i + 1)
      }
    }
    else if (char === '-' && next === '-') {
      let end = i + 2
      while (end < sql.length && sql[end] !== '\n' && sql[end] !== '\r')
        end++
      i = push('comment', i, end)
    }
    else if (char === '/' && next === '*') {
      const { end, closed } = blockCommentEnd(sql, i)
      i = push('comment', i, end, closed)
    }
    else if (isDigit(code) || (char === '.' && isDigit(sql.charCodeAt(i + 1)))) {
      i = push('number', i, numberEnd(sql, i))
    }
    else if (next === '\'' && /[benx]/i.test(char)) {
      const { end, closed } = quotedEnd(sql, i + 1, '\'', isExponent(code))
      i = push('string', i, end, closed)
    }
    else if (isPunctuation(code)) {
      i = push('operator', i, i + 1)
    }
    else {
      let end = i + 1
      while (end < sql.length && isWordPart(sql.charCodeAt(end)))
        end++
      i = push('word', i, end)
    }
  }
  return tokens
}

/**
 * Rewrites the code of a statement and leaves the rest alone. `rest` gets each
 * comment, string and quoted name. Never call this on text that a guard has
 * already passed: check the result.
 */
export function mapSqlCode(
  sql: string,
  code: (text: string) => string,
  rest: (text: string, token: SqlToken) => string = text => text,
): string {
  let out = ''
  let codeStart = 0
  const flush = (end: number): void => {
    if (end > codeStart)
      out += code(sql.slice(codeStart, end))
  }
  for (const token of scanSql(sql)) {
    if (token.kind !== 'comment' && token.kind !== 'string' && token.kind !== 'name')
      continue
    flush(token.start)
    out += rest(sql.slice(token.start, token.end), token)
    codeStart = token.end
  }
  flush(sql.length)
  return out
}

/** Text from a web page often has non-breaking or zero-width spaces between its words. */
export function replaceUnicodeSpaces(sql: string): string {
  let out = ''
  let from = 0
  for (const token of scanSql(sql)) {
    if (token.kind !== 'unicode-space')
      continue
    out += `${sql.slice(from, token.start)} `
    from = token.end
  }
  return out + sql.slice(from)
}

/** The text without its last semicolons, and without the spaces and comments after them. */
export function trimStatementEnd(sql: string): string {
  let end = sql.length
  for (const token of scanSql(sql).reverse()) {
    if (token.kind === 'comment')
      continue
    if (token.value !== ';' || token.kind !== 'operator')
      break
    end = token.start
  }
  return sql.slice(0, end).trim()
}
