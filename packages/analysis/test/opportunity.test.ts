import { describe, expect, it } from 'vitest'
import { analyzeOpportunity, getExpectedCtr } from '../src/index'

describe('getExpectedCtr', () => {
  it('returns rank-based benchmarks for positions 1 through 10 and decays past page 1', () => {
    expect(getExpectedCtr(1)).toBe(0.30)
    expect(getExpectedCtr(3)).toBe(0.10)
    expect(getExpectedCtr(10)).toBe(0.015)
    expect(getExpectedCtr(15)).toBe(0.01)
    expect(getExpectedCtr(35)).toBe(0.005)
    expect(getExpectedCtr(55)).toBe(0.002)
    expect(getExpectedCtr(85)).toBe(0.002)
    expect(getExpectedCtr(Number.NaN)).toBe(0)
  })
})

describe('analyzeOpportunity expectedCtr vs potentialClicks', () => {
  it('exposes rank-based expectedCtr without changing Top-3 potentialClicks', () => {
    const results = analyzeOpportunity([
      { query: 'deep term', page: '/deep', clicks: 2, impressions: 1000, ctr: 0.002, position: 68 },
      { query: 'page two term', page: '/p2', clicks: 5, impressions: 1000, ctr: 0.005, position: 14 },
      { query: 'top rank term', page: '/top', clicks: 200, impressions: 1000, ctr: 0.2, position: 1 },
    ])

    const deep = results.find(row => row.keyword === 'deep term')!
    const pageTwo = results.find(row => row.keyword === 'page two term')!
    const top = results.find(row => row.keyword === 'top rank term')!

    expect(deep.expectedCtr).toBe(0.002)
    expect(deep.potentialClicks).toBe(100)
    expect(deep.factors.ctrGapScore).toBe(0)

    expect(pageTwo.expectedCtr).toBe(0.01)
    expect(pageTwo.potentialClicks).toBe(100)

    expect(top.expectedCtr).toBe(0.30)
    expect(top.potentialClicks).toBe(300)
  })
})
