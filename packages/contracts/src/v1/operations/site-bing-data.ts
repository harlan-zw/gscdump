import { bingDataQueryV1Schema, bingDataV1Schemas } from '../bing-data'
import { defineSiteRead } from '../define-site-read'

export const getSiteBingData = defineSiteRead({
  id: 'partner.sites.bing.data.get',
  path: '/sites/{siteId}/bing/data',
  scope: 'analytics:read',
  introduced: '1.6.0',
  query: bingDataQueryV1Schema,
  response: bingDataV1Schemas,
  reads: 'site.analytics',
  docs: {
    summary: 'Read Bing search data',
    description: 'Reads a bounded provider-date range from the latest successful dataset. Ranked rows are not complete Site totals.',
    tags: ['Analytics'],
    example: {
      query: { dataset: 'traffic', startDate: '2026-08-01', endDate: '2026-08-31', limit: 100, offset: 0 },
      data: { searchEngine: 'bing', siteUrl: 'https://example.com/', dataset: 'traffic', semantics: 'site-totals', sync: { _tag: 'missing' }, rows: [], pagination: { total: 0, limit: 100, offset: 0, hasMore: false } },
    },
  },
})
