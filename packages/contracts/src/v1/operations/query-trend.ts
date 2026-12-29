import { gscdumpQueryTrendResponseSchema } from '../../schemas'
import { defineSiteRead } from '../define-site-read'
import { trendQuery } from '../operation-parts'

export const getQueryTrend = defineSiteRead({
  id: 'partner.sites.query.trend.get',
  path: '/sites/{siteId}/query-trend',
  scope: 'analytics:read',
  introduced: '1.1.0',
  query: trendQuery,
  response: gscdumpQueryTrendResponseSchema.shape,
  reads: 'site.analytics',
  docs: {
    summary: 'Get unique-query trend',
    description: 'Returns the daily unique-query count series for a window, with an optional previous-period total for comparison.',
    tags: ['Analytics'],
    example: {
      query: { startDate: '2026-06-01', endDate: '2026-06-28' },
      data: { daily: [], total: 0, meta: { siteUrl: 'sc-domain:example.com', syncStatus: 'synced' } },
    },
  },
})
