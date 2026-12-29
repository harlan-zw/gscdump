import { bingDataTotalsQueryV1Schema, bingDataTotalsV1Schemas } from '../bing-data'
import { defineSiteRead } from '../define-site-read'

export const getSiteBingDataTotals = defineSiteRead({
  id: 'partner.sites.bing.data.totals.get',
  path: '/sites/{siteId}/bing/data/totals',
  scope: 'analytics:read',
  introduced: '7.19.0',
  query: bingDataTotalsQueryV1Schema,
  response: bingDataTotalsV1Schemas,
  reads: 'site.analytics',
  docs: {
    summary: 'Read ranked Bing keyword or Page totals',
    description: 'Sums each keyword or Page across a bounded provider-date range from the latest successful dataset. Supports optional sorting (`clicks`, `impressions`, `ctr`, `position`), substring search, regex facets, and a paired comparison window. `pagination.total` counts matching distinct keywords or Pages, and `totals` sums every matching row in the range. Ranked rows are not complete Site totals.',
    tags: ['Analytics'],
    example: {
      query: { dataset: 'keywords', startDate: '2026-08-01', endDate: '2026-08-31', limit: 10, offset: 0 },
      data: { searchEngine: 'bing', siteUrl: 'https://example.com/', dataset: 'keywords', semantics: 'ranked-keyword-totals', sync: { _tag: 'missing' }, totals: { clicks: 0, impressions: 0 }, rows: [], pagination: { total: 0, limit: 10, offset: 0, hasMore: false } },
    },
  },
})
