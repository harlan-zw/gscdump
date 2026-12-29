import type { SiteReadData } from '../define-site-read'
import { z } from 'zod'
import { defineSiteRead } from '../define-site-read'
import { dateRangeQuery, siteDataMeta } from '../operation-parts'

const deviceGapMetrics = z.strictObject({
  clicks: z.number(),
  impressions: z.number(),
  ctr: z.number(),
  position: z.number(),
})

export const getDeviceGap = defineSiteRead({
  id: 'partner.sites.device.gap.get',
  path: '/sites/{siteId}/device-gap',
  scope: 'analytics:read',
  introduced: '1.2.0',
  query: dateRangeQuery,
  response: {
    daily: z.array(z.strictObject({
      date: z.string(),
      desktop: deviceGapMetrics,
      mobile: deviceGapMetrics,
      gaps: z.strictObject({ ctrGap: z.number(), positionGap: z.number() }),
    })),
    summary: z.strictObject({
      avgCtrGap: z.number(),
      avgPositionGap: z.number(),
      ctrGapTrend: z.enum(['stable', 'improving', 'worsening']),
      positionGapTrend: z.enum(['stable', 'improving', 'worsening']),
    }).nullable(),
    meta: siteDataMeta,
  },
  reads: 'site.analytics',
  docs: {
    summary: 'Get desktop/mobile gap',
    description: 'Returns per-day desktop vs mobile CTR/position metrics with gap trends for the window.',
    tags: ['Analytics'],
    example: {
      query: { startDate: '2026-06-01', endDate: '2026-06-28' },
      data: { daily: [], summary: null, meta: { siteUrl: 'sc-domain:example.com', syncStatus: 'synced' } },
    },
  },
})

export type DeviceGapV1 = SiteReadData<typeof getDeviceGap>
