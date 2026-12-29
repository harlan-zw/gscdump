import type { GoogleSearchConsoleClient } from 'gscdump'
import type { BuilderState } from 'gscdump/query'
import { describe, expect, it } from 'vitest'
import { createGscApiQuerySource } from '../src'

/** What a live read makes of the rows that Google returned. */
function readLive(rows: Record<string, unknown>[], state: BuilderState): Promise<Record<string, unknown>[]> {
  const client = {
    async* query() {
      yield rows
    },
  } as unknown as GoogleSearchConsoleClient
  return createGscApiQuerySource({ client, siteUrl: 'sc-domain:example.com' }).queryRows(state)
}

describe('live API row post-processing', () => {
  it('applies metric and top-level filters, and leaves dimension filters to Google', async () => {
    const rows = [
      { query: 'nuxt guide', page: '/guide', clicks: 8 },
      { query: 'vue guide', page: '/guide', clicks: 7 },
      { query: 'nuxt nested', page: '/docs/nuxt', clicks: 10 },
      { query: 'nuxt low', page: '/low', clicks: 2 },
    ]
    const state = {
      dimensions: ['query', 'page'],
      filter: {
        _filters: [
          { dimension: 'clicks', operator: 'metricGte', expression: '5' },
          { dimension: 'page', operator: 'topLevel', expression: '' },
        ],
        _nestedGroups: [{
          _filters: [
            { dimension: 'query', operator: 'includingRegex', expression: '(?i)^NUXT' },
            { dimension: 'query', operator: 'equals', expression: 'vue guide' },
          ],
          _groupType: 'or',
        }],
        _groupType: 'and',
      },
      orderBy: { column: 'clicks', dir: 'desc' },
    } as BuilderState

    expect((await readLive(rows, state)).map(row => row.query)).toEqual(['nuxt guide', 'vue guide'])
  })

  it('uses stable bounded selection for small result pages', async () => {
    const rows = Array.from({ length: 100 }, (_, index) => ({
      query: `q${index}`,
      clicks: (index * 17) % 11,
    }))
    const state = {
      dimensions: ['query'],
      orderBy: { column: 'clicks', dir: 'desc' },
      startRow: 4,
      rowLimit: 7,
    } satisfies BuilderState
    const expected = [...rows]
      .sort((a, b) => b.clicks - a.clicks || (a.query < b.query ? -1 : 1))
      .slice(state.startRow, state.startRow + state.rowLimit)

    expect(await readLive(rows, state)).toEqual(expected)
  })

  it('preserves full-sort behavior for malformed non-finite metrics', async () => {
    const rows = Array.from({ length: 30 }, (_, index) => ({ query: `q${index}`, clicks: index }))
    rows[0]!.clicks = Number.NaN
    const state = {
      dimensions: ['query'],
      orderBy: { column: 'clicks', dir: 'desc' },
      rowLimit: 5,
    } satisfies BuilderState
    const expected = [...rows]
      .sort((left, right) => left.clicks === right.clicks ? 0 : left.clicks > right.clicks ? -1 : 1)
      .slice(0, state.rowLimit)

    expect(await readLive(rows, state)).toEqual(expected)
  })
})

describe('live API row post-processing of tied order values', () => {
  // Each page re-fetches from Google, which may return tied rows in a new
  // order. Pages must still partition the result by row key.
  it('pages tied rows by dimension ascending whatever order Google returns', async () => {
    const rows = Array.from({ length: 40 }, (_, index) => ({
      query: `q${String(index).padStart(2, '0')}`,
      page: index % 2 ? '/b' : '/a',
      clicks: index < 30 ? 5 : 9,
    }))
    const pageKeys = async (input: typeof rows, startRow: number): Promise<string[]> => {
      const read = await readLive([...input], {
        dimensions: ['query', 'page'],
        orderBy: { column: 'clicks', dir: 'desc' },
        startRow,
        rowLimit: 10,
      })
      return read.map(row => `${row.query}|${row.page}`)
    }
    const keys = [
      ...await pageKeys(rows, 0),
      ...await pageKeys([...rows].reverse(), 10),
      ...await pageKeys(rows.slice(17).concat(rows.slice(0, 17)), 20),
      ...await pageKeys([...rows].reverse(), 30),
    ]

    expect(new Set(keys).size).toBe(rows.length)
    expect(keys.slice(10, 13)).toEqual(['q00|/a', 'q01|/b', 'q02|/a'])
  })
})
