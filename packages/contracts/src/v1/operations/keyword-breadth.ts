import { z } from 'zod'
import { defineSiteRead } from '../define-site-read'
import { dateRangeQuery, siteDataMeta } from '../operation-parts'

const keywordBreadthPage = z.strictObject({
  url: z.string(),
  keywordCount: z.number(),
  clicks: z.number(),
  impressions: z.number(),
})

export const getKeywordBreadth = defineSiteRead({
  id: 'partner.sites.keyword.breadth.get',
  path: '/sites/{siteId}/keyword-breadth',
  scope: 'analytics:read',
  introduced: '1.2.0',
  query: dateRangeQuery,
  response: {
    distribution: z.array(z.strictObject({ bucket: z.string(), pageCount: z.number() })),
    fragilePages: z.array(keywordBreadthPage),
    authorityPages: z.array(keywordBreadthPage),
    summary: z.strictObject({
      totalPages: z.number(),
      avgKeywordsPerPage: z.number(),
      fragileCount: z.number(),
      authorityCount: z.number(),
    }),
    meta: siteDataMeta,
  },
  reads: 'site.analytics',
  docs: {
    summary: 'Get keyword breadth',
    description: 'Returns the pages-per-keyword-count distribution with fragile and authority page lists for the window.',
    tags: ['Analytics'],
    example: {
      query: { startDate: '2026-06-01', endDate: '2026-06-28' },
      data: { distribution: [], fragilePages: [], authorityPages: [], summary: { totalPages: 0, avgKeywordsPerPage: 0, fragileCount: 0, authorityCount: 0 }, meta: { siteUrl: 'sc-domain:example.com', syncStatus: 'synced' } },
    },
  },
})
