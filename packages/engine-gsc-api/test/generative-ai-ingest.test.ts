import type { GoogleSearchConsoleClient } from 'gscdump/client'
import { GenerativeAiRowLimitError, readGscGenerativeAiDate } from '@gscdump/engine-gsc-api'
import { describe, expect, it, vi } from 'vitest'

const date = '2026-11-07'
const siteUrl = 'sc-creator-profile:youtube.com/channel/UCExample'

describe('generative AI ingestion', () => {
  it('reads every page and keeps distinct platform URLs without inventing position', async () => {
    const first = 'https://www.youtube.com/watch?v=first'
    const second = 'https://www.youtube.com/watch?v=second'
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ keys: [first, date], clicks: 2, impressions: 10 }] })
      .mockResolvedValueOnce({ rows: [{ keys: [second, date], clicks: 1, impressions: 15 }] })
      .mockResolvedValueOnce({})
    const client = { searchAnalytics: { query } } as unknown as GoogleSearchConsoleClient

    await expect(readGscGenerativeAiDate({ client, siteUrl, searchType: 'web', date, table: 'generative_ai_pages' }))
      .resolves
      .toEqual([
        { date, url: first, clicks: 2, impressions: 10 },
        { date, url: second, clicks: 1, impressions: 15 },
      ])
    expect(query.mock.calls.map(([id, body]) => [id, body.type, body.scope, body.startRow, body.dimensions])).toEqual([
      [siteUrl, 'web', 'generativeAi', 0, ['page', 'date']],
      [siteUrl, 'web', 'generativeAi', 1, ['page', 'date']],
      [siteUrl, 'web', 'generativeAi', 2, ['page', 'date']],
    ])
  })

  it('rejects an unsupported Discover breakdown before starting Google work', async () => {
    const query = vi.fn()
    const client = { searchAnalytics: { query } } as unknown as GoogleSearchConsoleClient
    await expect(readGscGenerativeAiDate({ client, siteUrl, searchType: 'discover', date, table: 'generative_ai_devices' }))
      .rejects
      .toThrow(/discover/)
    expect(query).not.toHaveBeenCalled()
  })

  it('rejects a page assigned to the wrong date instead of writing it to the requested partition', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ keys: ['2026-11-08'], clicks: 2, impressions: 10 }] })
    const client = { searchAnalytics: { query } } as unknown as GoogleSearchConsoleClient
    await expect(readGscGenerativeAiDate({ client, siteUrl, searchType: 'web', date, table: 'generative_ai_dates' }))
      .rejects
      .toThrow(/2026-11-07/)
  })

  it('distinguishes a day over the row limit from a completed capture', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ keys: [date], clicks: 1, impressions: 5 }] })
    const client = { searchAnalytics: { query } } as unknown as GoogleSearchConsoleClient
    await expect(readGscGenerativeAiDate({ client, siteUrl, searchType: 'web', date, table: 'generative_ai_dates', maxRows: 1 }))
      .rejects
      .toBeInstanceOf(GenerativeAiRowLimitError)
  })
})
