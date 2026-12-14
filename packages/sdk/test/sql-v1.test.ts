import { createGscdumpV1Client } from '@gscdump/sdk/v1'
import { describe, expect, it, vi } from 'vitest'

describe('@gscdump/sdk v1 analytics SQL client', () => {
  it('calls POST /analytics/v1/sites/{siteId}/sql and validates the response', async () => {
    const fetchMock = vi.fn(async () => Response.json({
      data: {
        columns: [
          { name: 'date', type: 'DATE' },
          { name: 'clicks', type: 'INTEGER' },
        ],
        rows: [{ date: '2026-11-22', clicks: 42 }],
        meta: {
          rowCount: 1,
          truncated: false,
          queryMs: 14,
          engine: 'duckdb',
          searchType: 'web',
          requestedRange: { start: '2026-11-01', end: '2026-11-22' },
          tables: ['dates'],
          warnings: [],
        },
      },
      meta: { requestId: 'req_01', surface: 'analytics', version: '1.0' },
    }))

    const client = createGscdumpV1Client({
      credential: 'gsd_user_test',
      fetch: fetchMock as unknown as typeof fetch,
    })

    const result = await client.queryAnalyticsSql({
      params: { siteId: 's_01' },
      body: {
        sql: 'SELECT date, clicks FROM dates',
        searchType: 'web',
        startDate: '2026-11-01',
        endDate: '2026-11-22',
        limit: 100,
      },
    })

    expect(result.data.rows).toEqual([{ date: '2026-11-22', clicks: 42 }])
    expect(result.data.meta.engine).toBe('duckdb')
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit]
    expect(url).toBe('https://gscdump.com/api/analytics/v1/sites/s_01/sql')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({
      sql: 'SELECT date, clicks FROM dates',
      searchType: 'web',
      startDate: '2026-11-01',
      endDate: '2026-11-22',
      limit: 100,
    })
  })

  it('calls GET /analytics/v1/sites/{siteId}/sql/schema with searchType query', async () => {
    const fetchMock = vi.fn(async () => Response.json({
      data: {
        tables: [{
          name: 'bing_pages',
          source: 'bing',
          available: true,
          grain: 'Weekly ranked grain per (date, url).',
          dateRange: { start: '2026-10-01', end: '2026-11-22' },
          rowCount: 150,
          columns: [{ name: 'url', type: 'VARCHAR' }],
        }],
        macros: [{
          name: 'gsc_position',
          signature: 'gsc_position(sum_position, impressions)',
          description: 'Impression-weighted average position.',
        }],
        notes: ['Never sum bing_pages into Site totals.'],
      },
      meta: { requestId: 'req_02', surface: 'analytics', version: '1.0' },
    }))

    const client = createGscdumpV1Client({
      credential: 'gsd_user_test',
      fetch: fetchMock as unknown as typeof fetch,
    })

    const result = await client.getAnalyticsSqlSchema({
      params: { siteId: 's_01' },
      query: { searchType: 'web' },
    })

    expect(result.data.tables[0]?.name).toBe('bing_pages')
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit]
    expect(url).toBe('https://gscdump.com/api/analytics/v1/sites/s_01/sql/schema?searchType=web')
    expect(init.method).toBe('GET')
  })

  it('rejects unpaired startDate before sending a request', async () => {
    const fetchMock = vi.fn()
    const client = createGscdumpV1Client({
      credential: 'gsd_user_test',
      fetch: fetchMock as unknown as typeof fetch,
    })

    await expect(client.queryAnalyticsSql({
      params: { siteId: 's_01' },
      body: { sql: 'SELECT 1', startDate: '2026-11-01' },
    })).rejects.toMatchObject({ code: 'request_validation' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
