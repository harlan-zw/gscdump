import {
  BING_ICEBERG_DATASETS,
  bingCrawlDataset,
  bingKeywordsDataset,
  bingPagesDataset,
  bingTrafficDataset,
} from '@gscdump/lakehouse/bing'
import { describe, expect, it } from 'vitest'

describe('@gscdump/lakehouse/bing', () => {
  it('derives int site_id + month(date) partition specs and exact schemas for all 4 Bing tables', () => {
    for (const dataset of Object.values(BING_ICEBERG_DATASETS)) {
      expect(dataset.tableSpec.namespace).toBe('bing')
      expect(dataset.tableSpec.columns[0]).toEqual({
        name: 'site_id',
        type: 'INT',
        required: true,
        fieldId: 1,
      })
      expect(dataset.icebergPartitionSpec().fields).toEqual([
        { 'source-id': 1, 'field-id': 1000, 'name': 'site_id', 'transform': 'identity' },
        { 'source-id': 2, 'field-id': 1001, 'name': 'date_month', 'transform': 'month' },
      ])
    }

    expect(bingTrafficDataset.tableSpec.columns.map(c => [c.name, c.type, c.required])).toEqual([
      ['site_id', 'INT', true],
      ['date', 'DATE', true],
      ['clicks', 'LONG', true],
      ['impressions', 'LONG', true],
      ['observed_at', 'STRING', true],
    ])
    expect(bingPagesDataset.tableSpec.columns.map(c => [c.name, c.type, c.required])).toEqual([
      ['site_id', 'INT', true],
      ['date', 'DATE', true],
      ['url', 'STRING', true],
      ['clicks', 'LONG', true],
      ['impressions', 'LONG', true],
      ['avg_click_position', 'DOUBLE', false],
      ['avg_impression_position', 'DOUBLE', false],
      ['observed_at', 'STRING', true],
    ])
    expect(bingKeywordsDataset.tableSpec.columns.map(c => [c.name, c.type, c.required])).toEqual([
      ['site_id', 'INT', true],
      ['date', 'DATE', true],
      ['query', 'STRING', true],
      ['query_canonical', 'STRING', true],
      ['clicks', 'LONG', true],
      ['impressions', 'LONG', true],
      ['avg_click_position', 'DOUBLE', false],
      ['avg_impression_position', 'DOUBLE', false],
      ['observed_at', 'STRING', true],
    ])
    expect(bingCrawlDataset.tableSpec.columns.map(c => [c.name, c.type, c.required])).toEqual([
      ['site_id', 'INT', true],
      ['date', 'DATE', true],
      ['crawled_pages', 'INT', true],
      ['in_index', 'INT', true],
      ['in_links', 'INT', true],
      ['crawl_errors', 'INT', true],
      ['blocked_by_robots_txt', 'INT', true],
      ['contains_malware', 'INT', true],
      ['code_2xx', 'INT', true],
      ['code_301', 'INT', true],
      ['code_302', 'INT', true],
      ['code_4xx', 'INT', true],
      ['code_5xx', 'INT', true],
      ['all_other_codes', 'INT', true],
      ['connection_timeout', 'INT', false],
      ['dns_failures', 'INT', false],
      ['observed_at', 'STRING', true],
    ])
  })

  it('dedupes by naturalKey and rejects rows with invalid site_id via prepareRows', () => {
    const prepared = bingKeywordsDataset.prepareRows([
      { site_id: 42, date: '2026-11-10', query: 'nuxt seo', query_canonical: 'nuxt seo', clicks: 1, impressions: 10, observed_at: '2026-11-11T00:00:00Z' },
      { site_id: 42, date: '2026-11-10', query: 'nuxt seo', query_canonical: 'nuxt seo', clicks: 5, impressions: 25, observed_at: '2026-11-11T00:00:00Z' },
      { site_id: 'not-an-int', date: '2026-11-10', query: 'bad', query_canonical: 'bad', clicks: 0, impressions: 0, observed_at: '2026-11-11T00:00:00Z' },
    ])
    expect(prepared.skipped).toBe(1)
    expect(prepared.records).toHaveLength(1)
    expect(prepared.records[0]).toMatchObject({ site_id: 42, query: 'nuxt seo', clicks: 5n, impressions: 25n })
  })
})
