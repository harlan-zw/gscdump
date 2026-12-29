import { analyticsCoverageQueryV1Schema, analyticsCoverageV1Schemas } from '../analytics-coverage'
import { defineSiteRead } from '../define-site-read'

export const getSiteAnalyticsCoverage = defineSiteRead({
  id: 'partner.sites.analytics.coverage.get',
  path: '/sites/{siteId}/analytics/coverage',
  scope: 'analytics:read',
  introduced: '5.5.0',
  query: analyticsCoverageQueryV1Schema,
  response: analyticsCoverageV1Schemas,
  reads: 'site.analytics',
  docs: {
    summary: 'Get recorded analytics coverage',
    description: 'Checks continuous recorded coverage for the current and comparison windows. Successful zero-row days count. Missing days prevent completeness.',
    tags: ['Analytics'],
    example: {
      query: { startDate: '2026-10-01', endDate: '2026-10-02', searchType: 'web' },
      data: { searchType: 'web', current: { startDate: '2026-10-01', endDate: '2026-10-02', complete: true }, comparison: null },
    },
  },
})
