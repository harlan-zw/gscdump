import { z } from 'zod'
import { defineSiteRead } from '../define-site-read'
import { siteDataMeta } from '../operation-parts'

const contentVelocityQuery = z.strictObject({
  days: z.coerce.number().int().min(1).max(365).optional().describe('Days to look back from today in UTC (1 to 365, default 90).'),
})

export const getContentVelocity = defineSiteRead({
  id: 'partner.sites.content.velocity.get',
  path: '/sites/{siteId}/content-velocity',
  scope: 'analytics:read',
  introduced: '1.2.0',
  query: contentVelocityQuery,
  response: {
    weekly: z.array(z.strictObject({
      week: z.string(),
      newKeywords: z.number().int().nonnegative(),
      totalKeywords: z.number().int().nonnegative(),
    })),
    summary: z.strictObject({
      totalNewKeywords: z.number().int().nonnegative(),
      avgPerWeek: z.number().nonnegative(),
      trend: z.enum(['stable', 'accelerating', 'decelerating']),
    }),
    meta: siteDataMeta,
  },
  reads: 'site.analytics',
  docs: {
    summary: 'Get content velocity',
    description: 'Returns the weekly new-keyword series over the requested window with a summary trend.',
    tags: ['Analytics'],
    example: {
      query: { days: 90 },
      data: { weekly: [], summary: { totalNewKeywords: 0, avgPerWeek: 0, trend: 'stable' }, meta: { siteUrl: 'sc-domain:example.com', syncStatus: 'synced' } },
    },
  },
})
