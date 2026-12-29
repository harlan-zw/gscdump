import { z } from 'zod'
import { gscdumpTopAssociationResponseSchema } from '../../schemas'
import { defineSiteRead } from '../define-site-read'
import { windowShape } from '../operation-parts'

const topAssociationQuery = z.strictObject({
  type: z.enum(['topPage', 'topKeyword']).describe('Use topPage for the Page with the most clicks for a search query, or topKeyword for the search query with the most clicks for a Page.'),
  identifier: z.string().min(1).describe('With topPage, the exact search query. With topKeyword, the full URL of the Page. A path such as /docs finds nothing.'),
  ...windowShape,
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
      query: { type: 'topKeyword', identifier: 'https://example.com/docs', startDate: '2026-06-01', endDate: '2026-06-28' },
      data: { value: 'example docs' },
    },
  },
})
