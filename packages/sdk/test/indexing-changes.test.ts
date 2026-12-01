import { describe, expect, it } from 'vitest'
import { foldIndexChanges, indexChangesWindow, summarizeSiteIndexChanges } from '../src/indexing'

const now = new Date('2026-11-30T15:00:00Z')
const window = indexChangesWindow(now)

function transition(fromValue: string | null, toValue: string | null, changedBefore: string, url = 'https://example.com/a', field = 'indexStatus') {
  return { url, field, fromValue, toValue, changedAfter: '2026-10-01T00:00:00Z', changedBefore }
}

describe('indexChangesWindow', () => {
  it('spans 28 UTC days ending on the UTC day of now', () => {
    expect(window).toEqual({ windowDays: 28, from: '2026-11-03', through: '2026-11-30' })
  })

  it('takes another length', () => {
    expect(indexChangesWindow(now, 7)).toEqual({ windowDays: 7, from: '2026-11-24', through: '2026-11-30' })
  })
})

describe('foldIndexChanges', () => {
  it('counts URLs crossing PASS per Site and day, and ignores the rest', () => {
    const rows = foldIndexChanges([
      {
        siteId: 's_b',
        transitions: [
          transition('PASS', 'NEUTRAL', '2026-11-20T09:00:00Z'),
          transition('NEUTRAL', 'FAIL', '2026-11-20T09:00:00Z'),
          transition(null, 'PASS', '2026-11-20T09:00:00Z'),
          transition('PASS', 'FAIL', '2026-11-20T09:00:00Z', undefined, 'coverageState'),
          transition('PASS', 'FAIL', '2026-10-01T00:00:00Z'),
        ],
      },
      {
        siteId: 's_a',
        transitions: [
          transition('FAIL', 'PASS', '2026-11-21T10:00:00Z'),
          transition('PASS', 'FAIL', '2026-11-20T10:00:00Z'),
        ],
      },
    ], window)

    expect(rows).toEqual([
      { siteId: 's_a', day: '2026-11-20', dropped: 1, indexed: 0 },
      { siteId: 's_b', day: '2026-11-20', dropped: 1, indexed: 0 },
      { siteId: 's_a', day: '2026-11-21', dropped: 0, indexed: 1 },
    ])
  })
})

describe('summarizeSiteIndexChanges', () => {
  it('totals the window and lists the newest changes first', () => {
    const summary = summarizeSiteIndexChanges([
      transition('PASS', 'NEUTRAL', '2026-11-20T09:00:00Z', 'https://example.com/old'),
      transition('NEUTRAL', 'PASS', '2026-11-25T09:00:00Z', 'https://example.com/back'),
      transition('PASS', 'FAIL', '2026-11-28T09:00:00Z', 'https://example.com/new'),
      transition('NEUTRAL', 'FAIL', '2026-11-29T09:00:00Z', 'https://example.com/ignored'),
    ], window, { truncated: false, recentLimit: 2 })

    expect(summary).toEqual({
      windowDays: 28,
      through: '2026-11-30',
      dropped: 2,
      indexed: 1,
      days: [
        { day: '2026-11-20', dropped: 1, indexed: 0 },
        { day: '2026-11-25', dropped: 0, indexed: 1 },
        { day: '2026-11-28', dropped: 1, indexed: 0 },
      ],
      recent: [
        { url: 'https://example.com/new', day: '2026-11-28', direction: 'dropped', verdict: 'FAIL' },
        { url: 'https://example.com/back', day: '2026-11-25', direction: 'indexed', verdict: 'PASS' },
      ],
      truncated: false,
    })
  })

  it('keeps the truncation the read reported', () => {
    expect(summarizeSiteIndexChanges([], window, { truncated: true }).truncated).toBe(true)
  })
})
