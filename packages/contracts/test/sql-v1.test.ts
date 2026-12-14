import {
  analyticsSqlMetaV1Schema,
  analyticsSqlRequestV1Schema,
  createGscdumpV1Protocol,
} from '@gscdump/contracts/v1/http'
import { createGscdumpV1Paths } from '@gscdump/contracts/v1/paths'
import { describe, expect, it } from 'vitest'

describe('analytics SQL v1 contracts', () => {
  it('validates sql request bounds, date pairing, and ordering', () => {
    expect(analyticsSqlRequestV1Schema.parse({
      sql: '  SELECT * FROM dates LIMIT 5  ',
      searchType: 'web',
      startDate: '2026-11-01',
      endDate: '2026-11-14',
      limit: 500,
    })).toEqual({
      sql: 'SELECT * FROM dates LIMIT 5',
      searchType: 'web',
      startDate: '2026-11-01',
      endDate: '2026-11-14',
      limit: 500,
    })

    expect(analyticsSqlRequestV1Schema.safeParse({ sql: '   ' }).success).toBe(false)
    expect(analyticsSqlRequestV1Schema.safeParse({ sql: 'SELECT 1', startDate: '2026-11-01' }).success).toBe(false)
    expect(analyticsSqlRequestV1Schema.safeParse({ sql: 'SELECT 1', startDate: '2026-11-14', endDate: '2026-11-01' }).success).toBe(false)
    expect(analyticsSqlRequestV1Schema.safeParse({ sql: 'SELECT 1', limit: 10_001 }).success).toBe(false)
    expect(analyticsSqlRequestV1Schema.safeParse({ sql: 'SELECT 1', extra: true }).success).toBe(false)
  })

  it('accepts optional importedDates on analytics SQL response meta', () => {
    const baseMeta = {
      rowCount: 1,
      truncated: false,
      queryMs: 12,
      engine: 'duckdb' as const,
      searchType: 'web' as const,
      requestedRange: null,
      tables: ['dates'],
      warnings: [],
    }
    expect(analyticsSqlMetaV1Schema.parse({ ...baseMeta, importedDates: ['2026-11-01'] }).importedDates).toEqual(['2026-11-01'])
    expect(analyticsSqlMetaV1Schema.safeParse({ ...baseMeta, importedDates: ['not-a-date'] }).success).toBe(false)
  })

  it('registers analytics.sql.query and analytics.sql.schema with analytics:execute scope', () => {
    const protocol = createGscdumpV1Protocol()
    const paths = createGscdumpV1Paths()

    expect(paths.path('analytics.sql.query', { siteId: 's_01' })).toBe('/api/analytics/v1/sites/s_01/sql')
    expect(paths.path('analytics.sql.schema', { siteId: 's_01' })).toBe('/api/analytics/v1/sites/s_01/sql/schema')
    expect(protocol.surfaces.analytics.operations.queryAnalyticsSql.auth).toMatchObject({
      credentials: ['user_key', 'partner_key'],
      scopes: ['analytics:execute'],
    })
    expect(protocol.surfaces.analytics.operations.getAnalyticsSqlSchema.auth).toMatchObject({
      credentials: ['user_key', 'partner_key'],
      scopes: ['analytics:execute'],
    })
  })
})
