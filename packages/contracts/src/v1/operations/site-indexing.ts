import { z } from 'zod'
import { gscdumpIndexingResponseSchema, indexingSitemapFilterShape, refineIndexingSitemapFilter } from '../../schemas'
import { defineSiteRead } from '../define-site-read'
import { integerQuery } from '../operation-parts'

const indexingSummaryQuery = z.strictObject({
  days: integerQuery(z.number().int().min(1).max(90), /^(?:[1-9]|[1-8]\d|90)$/).optional().describe('Trend days to return, newest last (1 to 90, default 28). It does not change the summary.'),
  ...indexingSitemapFilterShape,
}).superRefine(refineIndexingSitemapFilter)

export const getSiteIndexing = defineSiteRead({
  id: 'partner.sites.indexing.get',
  path: '/sites/{siteId}/indexing',
  scope: 'indexing:read',
  introduced: '1.0.0',
  query: indexingSummaryQuery,
  response: gscdumpIndexingResponseSchema.shape,
  reads: 'site.indexing',
  docs: {
    summary: 'Get site indexing summary',
    description: 'Returns indexing coverage, trend, and inspection signal totals. A Sitemap filter returns no trend or changes.',
    tags: ['Indexing'],
    example: {
      query: { days: 28 },
      data: {
        trend: [],
        summary: {
          totalUrls: 0,
          indexed: 0,
          notIndexed: 0,
          pending: 0,
          indexedPercent: 0,
          oldestCheck: null,
          newestCheck: null,
          change7d: null,
          change28d: null,
          signals: {
            mobilePass: 0,
            mobileFail: 0,
            mobileUnspecified: 0,
            richResultsPass: 0,
            richResultsFail: 0,
            richResultTypes: [],
            crawlingMobile: 0,
            crawlingDesktop: 0,
          },
        },
        meta: {
          siteUrl: 'sc-domain:example.com',
          syncStatus: 'synced',
          indexingStatus: 'complete',
          indexingProgress: 100,
          sitemapTotal: 0,
          inspectedCount: 0,
          noSitemapsSubmitted: false,
          sitemapsPending: false,
        },
      },
    },
  },
})
