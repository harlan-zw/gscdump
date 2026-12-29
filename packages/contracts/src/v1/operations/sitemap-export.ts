import { gscdumpSitemapExportQuerySchema, gscdumpSitemapExportResponseSchema } from '../../schemas'
import { defineSiteRead } from '../define-site-read'

const sitemapExportQuery = gscdumpSitemapExportQuerySchema

export const getSitemapExport = defineSiteRead({
  id: 'partner.sites.sitemaps.export.get',
  path: '/sites/{siteId}/sitemaps/export',
  scope: 'sitemaps:read',
  introduced: '2.0.0',
  query: sitemapExportQuery,
  response: { producer: gscdumpSitemapExportResponseSchema, client: gscdumpSitemapExportResponseSchema },
  reads: 'site.sitemaps',
  docs: {
    summary: 'Get sitemap bulk export',
    description: 'Returns a generation-pinned expiring URL for the full NDJSON sitemap projection.',
    tags: ['Sitemaps'],
    example: {
      data: {
        generation: {
          id: 'site-01JZ',
          observedAt: 1753746000000,
          publishedAt: 1753746000100,
          completeness: { _tag: 'complete' },
          membershipHistoryAvailableFrom: 1753746000000,
          legacyImport: { _tag: 'none' },
        },
        export: { _tag: 'unavailable', reason: 'export_unavailable' },
      },
    },
  },
})
