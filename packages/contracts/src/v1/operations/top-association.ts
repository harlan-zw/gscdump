import { z } from 'zod'
import { gscdumpTopAssociationResponseSchema } from '../../schemas'
import { defineSiteRead } from '../define-site-read'
import { calendarDate } from '../operation-parts'

const topAssociationQuery = z.strictObject({
  type: z.enum(['topPage', 'topKeyword']),
  identifier: z.string().min(1),
  startDate: calendarDate,
  endDate: calendarDate,
})

export const getTopAssociation = defineSiteRead({
  id: 'partner.sites.top.association.get',
  path: '/sites/{siteId}/top-association',
  scope: 'analytics:read',
  introduced: '1.2.0',
  query: topAssociationQuery,
  response: gscdumpTopAssociationResponseSchema.shape,
  reads: 'site.analytics',
  docs: {
    summary: 'Get top association',
    description: 'Returns the single best-performing page for a keyword, or keyword for a page, over the window.',
    tags: ['Analytics'],
    example: {
      query: { type: 'topKeyword', identifier: '/docs', startDate: '2026-06-01', endDate: '2026-06-28' },
      data: { value: null },
    },
  },
})
