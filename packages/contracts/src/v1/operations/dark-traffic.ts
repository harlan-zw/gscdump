import { z } from 'zod'
import { defineSiteRead } from '../define-site-read'
import { dateRangeQuery, siteDataMeta } from '../operation-parts'

export const getDarkTraffic = defineSiteRead({
  id: 'partner.sites.dark.traffic.get',
  path: '/sites/{siteId}/dark-traffic',
  scope: 'analytics:read',
  introduced: '1.2.0',
  query: dateRangeQuery,
  response: {
    summary: z.strictObject({
      totalClicks: z.number(),
      attributedClicks: z.number(),
      darkClicks: z.number(),
      darkPercent: z.number(),
      totalImpressions: z.number(),
      attributedImpressions: z.number(),
    }),
    pages: z.array(z.strictObject({
      url: z.string(),
      totalClicks: z.number(),
      attributedClicks: z.number(),
      darkClicks: z.number(),
      darkPercent: z.number(),
      keywordCount: z.number(),
    })),
    meta: siteDataMeta,
  },
  reads: 'site.analytics',
  docs: {
    summary: 'Get dark traffic breakdown',
    description: 'Returns clicks not attributable to any tracked keyword, in total and per page, for the window.',
    tags: ['Analytics'],
    example: {
      query: { startDate: '2026-06-01', endDate: '2026-06-28' },
      data: { summary: { totalClicks: 0, attributedClicks: 0, darkClicks: 0, darkPercent: 0, totalImpressions: 0, attributedImpressions: 0 }, pages: [], meta: { siteUrl: 'sc-domain:example.com', syncStatus: 'synced' } },
    },
  },
})
