import { gscdumpSitemapUrlsQuerySchema, gscdumpSitemapUrlsResponseSchema } from '../../schemas'
import { defineSiteRead } from '../define-site-read'

const sitemapUrlsQuery = gscdumpSitemapUrlsQuerySchema

export const listSitemapUrls = defineSiteRead({
  id: 'partner.sites.sitemaps.urls.get',
  path: '/sites/{siteId}/sitemaps/urls',
  scope: 'sitemaps:read',
  introduced: '2.0.0',
  query: sitemapUrlsQuery,
  response: { producer: gscdumpSitemapUrlsResponseSchema, client: gscdumpSitemapUrlsResponseSchema },
  reads: 'site.sitemaps',
  docs: {
    summary: 'List sitemap URLs',
    description: 'Returns an exact generation-pinned cursor page of sitemap membership and lastmod evidence.',
    tags: ['Sitemaps'],
    example: {
      query: { limit: 500 },
      data: {
        generation: {
          id: 'site-01JZ',
          observedAt: 1753746000000,
          publishedAt: 1753746000100,
          completeness: { _tag: 'complete' },
          membershipHistoryAvailableFrom: 1753746000000,
          legacyImport: { _tag: 'none' },
        },
        items: [],
        page: { nextCursor: null, limit: 500 },
      },
    },
  },
})
