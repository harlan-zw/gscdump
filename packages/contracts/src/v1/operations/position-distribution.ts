import type { SiteReadData } from '../define-site-read'
import { z } from 'zod'
import { defineSiteRead } from '../define-site-read'
import { dateRangeQuery, siteDataMeta } from '../operation-parts'

export const getPositionDistribution = defineSiteRead({
  id: 'partner.sites.position.distribution.get',
  path: '/sites/{siteId}/position-distribution',
  scope: 'analytics:read',
  introduced: '1.2.0',
  query: dateRangeQuery,
  response: {
    distribution: z.array(z.strictObject({
      date: z.string(),
      pos_1_3: z.number(),
      pos_4_10: z.number(),
      pos_11_20: z.number(),
      pos_20_plus: z.number(),
      total: z.number(),
    })),
    meta: siteDataMeta,
  },
  reads: 'site.analytics',
  docs: {
    summary: 'Get position distribution',
    description: 'Returns the per-day keyword counts bucketed by average position for the window.',
    tags: ['Analytics'],
    example: {
      query: { startDate: '2026-06-01', endDate: '2026-06-28' },
      data: { distribution: [], meta: { siteUrl: 'sc-domain:example.com', syncStatus: 'synced' } },
    },
  },
})

export type PositionDistributionV1 = SiteReadData<typeof getPositionDistribution>
