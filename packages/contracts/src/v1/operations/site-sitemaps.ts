import { gscdumpSitemapsResponseSchema } from '../../schemas'
import { defineSiteRead } from '../define-site-read'

export const getSiteSitemaps = defineSiteRead({
  id: 'partner.sites.sitemaps.get',
  path: '/sites/{siteId}/sitemaps',
  scope: 'sitemaps:read',
  introduced: '1.0.0',
  query: null,
  response: gscdumpSitemapsResponseSchema.shape,
  reads: 'site.sitemaps',
  docs: {
    summary: 'Get sitemap snapshot',
    description: 'Returns registered sitemaps and their aggregate and per-sitemap history. Each Sitemap\'s `feed` says whether it counts toward the next Generation. A Sitemap that answered 404 or 410 for 3 UTC days is `dropped`.',
    tags: ['Sitemaps'],
    example: {
      data: {
        sitemaps: [],
        history: [],
        perSitemapHistory: {},
        generation: null,
        meta: {
          siteUrl: 'sc-domain:example.com',
          gscPropertyUrl: 'sc-domain:example.com',
          syncStatus: 'synced',
          sitemapScope: { excludedCount: 0, duplicateCount: 0 },
        },
      },
    },
  },
})
