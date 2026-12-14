import {
  assertSafeSql,
  BING_SQL_TABLES,
  capSql,
  GSC_POSITION_MACRO_SQL,
  normalizeEngineDialect,
} from 'gscdump/sql'
import { describe, expect, it } from 'vitest'

describe('gscdump/sql top-level subpath', () => {
  it('normalizes dialect, validates safety, and caps a query over GSC and Bing tables', () => {
    const raw = 'SELECT d.date, d.clicks, b.clicks AS bing_clicks FROM dates d LEFT JOIN bing_traffic b USING (date) WHERE d.date >= CURRENT_DATE - 7;'
    const normalized = normalizeEngineDialect(raw)
    expect(assertSafeSql(normalized)).toEqual({ ok: true })
    expect(capSql(normalized, 25)).toContain('LIMIT 25')
    expect(BING_SQL_TABLES.map(t => t.name)).toEqual(['bing_traffic', 'bing_pages', 'bing_keywords', 'bing_crawl'])
    expect(GSC_POSITION_MACRO_SQL).toContain('gsc_position(sum_position, impressions)')
  })
})
