/**
 * Linear-time Thompson NFA regular expression matcher for Bing totals facets.
 *
 * Evaluates patterns in O(states * input.length) time with zero backtracking,
 * preventing ReDoS in Cloudflare Workers. Supports the RE2 subset used by
 * Query Segments and Brand Terms; rejects backreferences and lookarounds.
 */

export class InvalidBingFacetRegexError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidBingFacetRegexError'
  }
}

export interface LinearRegex {
  test: (input: string) => boolean
}

const MAX_STATES = 8192
const MAX_REQUEST_STATES = 16384
const MAX_REPEAT_COUNT = 64
const MAX_PATTERN_LENGTH = 2000

export interface LinearRegexBudget {
  remainingStates: number
}

export function createLinearRegexBudget(maxStates = MAX_REQUEST_STATES): LinearRegexBudget {
  return { remainingStates: maxStates }
}

type CharMatcher = (code: number) => boolean

type State
  = | { kind: 'match' }
    | { kind: 'char', match: CharMatcher, next: number }
    | { kind: 'split', out1: number, out2: number }
    | { kind: 'anchor', type: '^' | '$' | 'b' | 'B', next: number }

interface Fragment {
  start: number
  outs: Array<(target: number) => void>
  repeatable?: boolean
}

function isAsciiWord(code: number): boolean {
  return (code >= 48 && code <= 57) // 0-9
    || (code >= 65 && code <= 90) // A-Z
    || (code >= 97 && code <= 122) // a-z
    || code === 95 // _
}

function isLineTerminator(code: number): boolean {
  return code === 10 || code === 13 || code === 0x2028 || code === 0x2029
}

function isWhitespace(code: number): boolean {
  return code === 32
    || (code >= 9 && code <= 13)
    || code === 0x00A0
    || code === 0x1680
    || (code >= 0x2000 && code <= 0x200A)
    || code === 0x2028
    || code === 0x2029
    || code === 0x202F
    || code === 0x205F
    || code === 0x3000
    || code === 0xFEFF
}

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57
}

/**
 * ECMA-262 22.2.2.8.2 Canonicalize(ch) for case-insensitive non-unicode RegExp.
 * Folds per code unit using single-character uppercase mapping, preserving the
 * rule that non-ASCII characters never fold into ASCII.
 */
function canonicalizeCode(code: number): number {
  if (code < 128)
    return code >= 97 && code <= 122 ? code - 32 : code
  const upper = String.fromCharCode(code).toUpperCase()
  if (upper.length !== 1)
    return code
  const upperCode = upper.charCodeAt(0)
  return upperCode < 128 ? code : upperCode
}

function isHexDigit(ch: string | undefined): boolean {
  if (!ch)
    return false
  const code = ch.charCodeAt(0)
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 70) || (code >= 97 && code <= 102)
}

function isAsciiAlphaNum(code: number): boolean {
  return (code >= 48 && code <= 57)
    || (code >= 65 && code <= 90)
    || (code >= 97 && code <= 122)
}

function escapeClassMatcher(ch: string): CharMatcher | null {
  switch (ch) {
    case 'd': return isDigit
    case 'D': return code => !isDigit(code)
    case 'w': return isAsciiWord
    case 'W': return code => !isAsciiWord(code)
    case 's': return isWhitespace
    case 'S': return code => !isWhitespace(code)
    default: return null
  }
}

function literalMatcher(codePoint: number): CharMatcher {
  const target = canonicalizeCode(codePoint)
  return code => canonicalizeCode(code) === target
}

function lowerEquivalentCode(code: number, canonical: number): number {
  if (code < 128)
    return code >= 65 && code <= 90 ? code + 32 : code
  const lower = String.fromCharCode(code).toLowerCase()
  if (lower.length !== 1)
    return code
  const lowerCode = lower.charCodeAt(0)
  return canonicalizeCode(lowerCode) === canonical ? lowerCode : code
}

function rangeMatcher(lo: number, hi: number): CharMatcher {
  // Zero-allocation range check with case folding across ranges of any width.
  return (code) => {
    if (code >= lo && code <= hi)
      return true
    const canon = canonicalizeCode(code)
    if (canon >= lo && canon <= hi)
      return true
    const lower = lowerEquivalentCode(code, canon)
    return lower >= lo && lower <= hi
  }
}

class NfaCompiler {
  private readonly pattern: string
  private readonly budget: LinearRegexBudget
  private pos = 0
  readonly states: State[] = []

  constructor(pattern: string, budget: LinearRegexBudget) {
    this.pattern = pattern
    this.budget = budget
  }

  private chargeBudget(cost = 1): void {
    if (this.budget.remainingStates < cost)
      throw new InvalidBingFacetRegexError('Regex pattern exceeds complexity limit.')
    this.budget.remainingStates -= cost
  }

  private addState(state: State): number {
    if (this.states.length >= MAX_STATES)
      throw new InvalidBingFacetRegexError('Regex pattern exceeds complexity limit.')
    this.chargeBudget(1)
    return this.states.push(state) - 1
  }

  private patch(outs: Array<(target: number) => void>, target: number): void {
    for (const set of outs)
      set(target)
  }

  private concat(a: Fragment, b: Fragment): Fragment {
    this.patch(a.outs, b.start)
    return { start: a.start, outs: b.outs }
  }

  private alternate(a: Fragment, b: Fragment): Fragment {
    const idx = this.addState({ kind: 'split', out1: a.start, out2: b.start })
    return { start: idx, outs: [...a.outs, ...b.outs] }
  }

  private emptyFragment(): Fragment {
    const state: State = { kind: 'split', out1: -1, out2: -1 }
    const idx = this.addState(state)
    return {
      start: idx,
      outs: [(target) => {
        state.out1 = target
        state.out2 = target
      }],
    }
  }

  private peek(): string | undefined {
    return this.pattern[this.pos]
  }

  private next(): string {
    const ch = this.pattern[this.pos++]
    if (ch === undefined)
      throw new InvalidBingFacetRegexError('Unexpected end of regex pattern.')
    return ch
  }

  compile(): number {
    const expr = this.parseAlternation()
    if (this.pos !== this.pattern.length)
      throw new InvalidBingFacetRegexError('Unexpected closing parenthesis in regex pattern.')
    const matchState = this.addState({ kind: 'match' })
    this.patch(expr.outs, matchState)
    return expr.start
  }

  private parseAlternation(): Fragment {
    let left = this.parseSequence()
    while (this.peek() === '|') {
      this.pos++
      const right = this.parseSequence()
      left = this.alternate(left, right)
    }
    return left
  }

  private parseSequence(): Fragment {
    const parts: Fragment[] = []
    while (this.pos < this.pattern.length) {
      const ch = this.peek()
      if (ch === ')' || ch === '|')
        break
      parts.push(this.parseQuantified())
    }
    if (!parts.length)
      return this.emptyFragment()
    return parts.reduce((acc, part) => this.concat(acc, part))
  }

  private parseQuantified(): Fragment {
    const atomStart = this.pos
    const atom = this.parseAtom()
    const atomEnd = this.pos

    const ch = this.peek()
    if (ch === '*' || ch === '+' || ch === '?') {
      if (atom.repeatable === false)
        throw new InvalidBingFacetRegexError('Nothing to repeat in regex pattern.')
      this.pos++
      if (this.peek() === '?')
        this.pos++
      const result = this.applySimpleQuantifier(atom, ch)
      if (this.peek() === '{' && this.tryParseBracedQuantifier())
        throw new InvalidBingFacetRegexError('Stacked quantifiers are not supported in Bing facet regexes.')
      return result
    }
    if (ch === '{') {
      const bounds = this.tryParseBracedQuantifier()
      if (bounds) {
        if (atom.repeatable === false)
          throw new InvalidBingFacetRegexError('Nothing to repeat in regex pattern.')
        if (this.peek() === '?')
          this.pos++
        const result = this.applyRangeQuantifier(atom, atomStart, atomEnd, bounds.min, bounds.max)
        if (this.peek() === '{' && this.tryParseBracedQuantifier())
          throw new InvalidBingFacetRegexError('Stacked quantifiers are not supported in Bing facet regexes.')
        return result
      }
    }
    return atom
  }

  private patchOut2(state: Extract<State, { kind: 'split' }>): (target: number) => void {
    return (target) => {
      state.out2 = target
    }
  }

  private patchNext(state: Extract<State, { kind: 'char' | 'anchor' }>): (target: number) => void {
    return (target) => {
      state.next = target
    }
  }

  private applySimpleQuantifier(atom: Fragment, op: '*' | '+' | '?'): Fragment {
    if (op === '?') {
      const state: State = { kind: 'split', out1: atom.start, out2: -1 }
      const idx = this.addState(state)
      return { start: idx, outs: [...atom.outs, this.patchOut2(state)] }
    }
    if (op === '*') {
      const state: State = { kind: 'split', out1: atom.start, out2: -1 }
      const idx = this.addState(state)
      this.patch(atom.outs, idx)
      return { start: idx, outs: [this.patchOut2(state)] }
    }
    const state: State = { kind: 'split', out1: atom.start, out2: -1 }
    const idx = this.addState(state)
    this.patch(atom.outs, idx)
    return { start: atom.start, outs: [this.patchOut2(state)] }
  }

  private cloneAtom(atomStart: number, atomEnd: number): Fragment {
    const saved = this.pos
    this.pos = atomStart
    const frag = this.parseAtom()
    if (this.pos !== atomEnd)
      throw new InvalidBingFacetRegexError('Malformed quantified regex group.')
    this.pos = saved
    return frag
  }

  private applyRangeQuantifier(
    first: Fragment,
    atomStart: number,
    atomEnd: number,
    min: number,
    max: number | null,
  ): Fragment {
    if (min > MAX_REPEAT_COUNT || (max !== null && max > MAX_REPEAT_COUNT))
      throw new InvalidBingFacetRegexError(`Regex quantifier exceeds maximum repeat count (${MAX_REPEAT_COUNT}).`)
    if (max !== null && max < min)
      throw new InvalidBingFacetRegexError('Regex quantifier bounds are out of order.')

    const parts: Fragment[] = []
    for (let i = 0; i < min; i++)
      parts.push(i === 0 ? first : this.cloneAtom(atomStart, atomEnd))

    if (max === null) {
      const starBase = min === 0 ? first : this.cloneAtom(atomStart, atomEnd)
      parts.push(this.applySimpleQuantifier(starBase, '*'))
    }
    else {
      for (let i = min; i < max; i++) {
        const optBase = i === 0 ? first : this.cloneAtom(atomStart, atomEnd)
        parts.push(this.applySimpleQuantifier(optBase, '?'))
      }
    }

    if (!parts.length)
      return this.emptyFragment()
    return parts.reduce((acc, part) => this.concat(acc, part))
  }

  private tryParseBracedQuantifier(): { min: number, max: number | null } | null {
    const saved = this.pos
    this.pos++ // skip '{'
    const minStr = this.readDigits()
    if (!minStr) {
      this.pos = saved
      return null
    }
    const min = Number(minStr)
    if (this.peek() === '}') {
      this.pos++
      return { min, max: min }
    }
    if (this.peek() === ',') {
      this.pos++
      if (this.peek() === '}') {
        this.pos++
        return { min, max: null }
      }
      const maxStr = this.readDigits()
      if (maxStr && this.peek() === '}') {
        this.pos++
        return { min, max: Number(maxStr) }
      }
    }
    this.pos = saved
    return null
  }

  private readDigits(): string {
    const start = this.pos
    while (this.pos < this.pattern.length) {
      const code = this.pattern.charCodeAt(this.pos)
      if (!isDigit(code))
        break
      this.pos++
    }
    return this.pattern.slice(start, this.pos)
  }

  private parseAtom(): Fragment {
    const ch = this.next()
    if (ch === '^' || ch === '$') {
      const state: State = { kind: 'anchor', type: ch, next: -1 }
      const idx = this.addState(state)
      return { start: idx, outs: [this.patchNext(state)], repeatable: false }
    }
    if (ch === '.') {
      const state: State = { kind: 'char', match: code => !isLineTerminator(code), next: -1 }
      const idx = this.addState(state)
      return { start: idx, outs: [this.patchNext(state)] }
    }
    if (ch === '(') {
      if (this.peek() === '?') {
        if (this.pattern.slice(this.pos, this.pos + 2) === '?:')
          this.pos += 2
        else
          throw new InvalidBingFacetRegexError('Lookarounds and inline flags are not supported in Bing facet regexes.')
      }
      const inner = this.parseAlternation()
      if (this.peek() !== ')')
        throw new InvalidBingFacetRegexError('Unclosed group in regex pattern.')
      this.pos++
      return { start: inner.start, outs: inner.outs }
    }
    if (ch === '[')
      return this.parseCharClass()
    if (ch === '\\')
      return this.parseEscape()
    if (ch === '*' || ch === '+' || ch === '?')
      throw new InvalidBingFacetRegexError('Nothing to repeat in regex pattern.')

    const state: State = { kind: 'char', match: literalMatcher(ch.charCodeAt(0)), next: -1 }
    const idx = this.addState(state)
    return { start: idx, outs: [this.patchNext(state)] }
  }

  private readHexCode(digits: number): number {
    let raw = ''
    for (let i = 0; i < digits; i++) {
      const ch = this.peek()
      if (!isHexDigit(ch))
        throw new InvalidBingFacetRegexError('Malformed hex or unicode escape in Bing facet regex.')
      raw += this.next()
    }
    return Number.parseInt(raw, 16)
  }

  private parseEscapedChar(esc: string): { matcher: CharMatcher, singleCode?: number } {
    const cls = escapeClassMatcher(esc)
    if (cls)
      return { matcher: cls }
    if (esc === 't')
      return { matcher: literalMatcher(9), singleCode: 9 }
    if (esc === 'n')
      return { matcher: literalMatcher(10), singleCode: 10 }
    if (esc === 'r')
      return { matcher: literalMatcher(13), singleCode: 13 }
    if (esc === 'f')
      return { matcher: literalMatcher(12), singleCode: 12 }
    if (esc === 'v')
      return { matcher: literalMatcher(11), singleCode: 11 }
    if (esc === '0') {
      const nextCh = this.peek()
      if (nextCh && nextCh >= '0' && nextCh <= '7')
        throw new InvalidBingFacetRegexError('Octal escapes are not supported in Bing facet regexes.')
      return { matcher: literalMatcher(0), singleCode: 0 }
    }
    if (esc === 'x') {
      const code = this.readHexCode(2)
      return { matcher: literalMatcher(code), singleCode: code }
    }
    if (esc === 'u') {
      if (this.peek() === '{')
        throw new InvalidBingFacetRegexError('Unicode code point escapes are not supported in Bing facet regexes.')
      const code = this.readHexCode(4)
      return { matcher: literalMatcher(code), singleCode: code }
    }
    if (esc >= '1' && esc <= '9')
      throw new InvalidBingFacetRegexError('Backreferences are not supported in Bing facet regexes.')
    if (isAsciiAlphaNum(esc.charCodeAt(0)))
      throw new InvalidBingFacetRegexError(`Unsupported escape \\${esc} in Bing facet regex.`)
    const code = esc.charCodeAt(0)
    return { matcher: literalMatcher(code), singleCode: code }
  }

  private parseEscape(): Fragment {
    const esc = this.next()
    if (esc === 'b' || esc === 'B') {
      const state: State = { kind: 'anchor', type: esc, next: -1 }
      const idx = this.addState(state)
      return { start: idx, outs: [this.patchNext(state)], repeatable: false }
    }
    const { matcher } = this.parseEscapedChar(esc)
    const state: State = { kind: 'char', match: matcher, next: -1 }
    const idx = this.addState(state)
    return { start: idx, outs: [this.patchNext(state)] }
  }

  private parseCharClass(): Fragment {
    let negated = false
    if (this.peek() === '^') {
      negated = true
      this.pos++
    }
    const matchers: CharMatcher[] = []
    let first = true
    while (this.pos < this.pattern.length) {
      if (!first && this.peek() === ']') {
        this.pos++
        const combined: CharMatcher = (code) => {
          const matched = matchers.some(fn => fn(code))
          return negated ? !matched : matched
        }
        const state: State = { kind: 'char', match: combined, next: -1 }
        const idx = this.addState(state)
        return { start: idx, outs: [this.patchNext(state)] }
      }
      first = false
      this.chargeBudget(1)
      const item = this.parseClassItem()
      if (item.singleCode !== undefined && this.peek() === '-' && this.pattern[this.pos + 1] !== ']') {
        this.pos++ // skip '-'
        const end = this.parseClassItem()
        if (end.singleCode === undefined)
          throw new InvalidBingFacetRegexError('Invalid range in character class.')
        if (item.singleCode > end.singleCode)
          throw new InvalidBingFacetRegexError('Range out of order in character class.')
        matchers.push(rangeMatcher(item.singleCode, end.singleCode))
      }
      else {
        matchers.push(item.matcher)
      }
    }
    throw new InvalidBingFacetRegexError('Unclosed character class in regex pattern.')
  }

  private parseClassItem(): { matcher: CharMatcher, singleCode?: number } {
    const ch = this.next()
    if (ch === '\\') {
      const esc = this.next()
      if (esc === 'b')
        return { matcher: literalMatcher(8), singleCode: 8 }
      return this.parseEscapedChar(esc)
    }
    const code = ch.charCodeAt(0)
    return { matcher: literalMatcher(code), singleCode: code }
  }
}

/** Compile a linear-time case-insensitive regex matcher. */
export function compileLinearRegex(pattern: string, budget: LinearRegexBudget = createLinearRegexBudget(MAX_STATES)): LinearRegex {
  if (pattern.length > MAX_PATTERN_LENGTH)
    throw new InvalidBingFacetRegexError(`Regex pattern exceeds maximum length (${MAX_PATTERN_LENGTH}).`)
  const compiler = new NfaCompiler(pattern, budget)
  const start = compiler.compile()
  const states = compiler.states

  function addClosure(set: Set<number>, stateId: number, text: string, pos: number): boolean {
    const stack = [stateId]
    while (stack.length) {
      const id = stack.pop()!
      if (id < 0 || set.has(id))
        continue
      const st = states[id]!
      if (st.kind === 'match')
        return true
      if (st.kind === 'split') {
        set.add(id)
        stack.push(st.out2, st.out1)
        continue
      }
      if (st.kind === 'anchor') {
        let ok = false
        if (st.type === '^') {
          ok = pos === 0
        }
        else if (st.type === '$') {
          ok = pos === text.length
        }
        else {
          const prevWord = pos > 0 && isAsciiWord(text.charCodeAt(pos - 1))
          const currWord = pos < text.length && isAsciiWord(text.charCodeAt(pos))
          ok = st.type === 'b' ? prevWord !== currWord : prevWord === currWord
        }
        if (ok) {
          set.add(id)
          stack.push(st.next)
        }
        continue
      }
      set.add(id)
    }
    return false
  }

  return {
    test(input: string): boolean {
      let current = new Set<number>()
      if (addClosure(current, start, input, 0))
        return true

      for (let i = 0; i < input.length; i++) {
        const code = input.charCodeAt(i)
        const next = new Set<number>()
        for (const id of current) {
          const st = states[id]!
          if (st.kind === 'char' && st.match(code)) {
            if (addClosure(next, st.next, input, i + 1))
              return true
          }
        }
        // Unanchored match: any position may start a match.
        if (addClosure(next, start, input, i + 1))
          return true
        current = next
      }
      return false
    },
  }
}
