import type { SiteReadData } from '../define-site-read'
import { z } from 'zod'
import { defineSiteRead } from '../define-site-read'
import { dateRangeQuery, siteDataMeta } from '../operation-parts'

const ctrOutlier = z.strictObject({
  query: z.string(),
  clicks: z.number(),
  impressions: z.number(),
  ctr: z.number(),
  position: z.number(),
  expectedCtr: z.number(),
  ctrDiff: z.number(),
})

export const getCtrCurve = defineSiteRead({
  id: 'partner.sites.ctr.curve.get',
  path: '/sites/{siteId}/ctr-curve',
  scope: 'analytics:read',
  introduced: '1.2.0',
  query: dateRangeQuery,
  response: {
    curve: z.array(z.strictObject({
      bucket: z.string(),
      avgCtr: z.number(),
      medianPosition: z.number(),
      keywordCount: z.number(),
      totalClicks: z.number(),
      totalImpressions: z.number(),
    })),
    overperforming: z.array(ctrOutlier),
    underperforming: z.array(ctrOutlier),
    meta: siteDataMeta,
  },
  reads: 'site.analytics',
  docs: {
    summary: 'Get CTR curve and outliers',
    description: 'Returns the position-bucketed CTR curve plus over/under-performing query outliers for the window.',
    tags: ['Analytics'],
    example: {
      query: { startDate: '2026-06-01', endDate: '2026-06-28' },
      data: { curve: [], overperforming: [], underperforming: [], meta: { siteUrl: 'sc-domain:example.com', syncStatus: 'synced' } },
    },
  },
})

export type CtrCurveV1 = SiteReadData<typeof getCtrCurve>
