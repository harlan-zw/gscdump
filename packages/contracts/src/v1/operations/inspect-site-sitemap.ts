import { defineSiteRead } from '../define-site-read'
import { sitemapEvidenceV1Schemas, sitemapInspectQueryV1Schema } from '../sitemap-evidence'

export const inspectSiteSitemap = defineSiteRead({
  id: 'partner.sites.sitemaps.inspect',
  path: '/sites/{siteId}/sitemaps/inspect',
  scope: 'sitemaps:read',
  introduced: '5.9.0',
  query: sitemapInspectQueryV1Schema,
  response: sitemapEvidenceV1Schemas,
  reads: 'site.sitemaps',
  docs: {
    summary: 'Inspect a Sitemap',
    description: 'Reads provider evidence for one exact Sitemap URL. Google uses a live read. Bing uses its dated stored read. Missing means the provider did not list that exact Sitemap at Capture time. Unavailable never means missing. This operation submits nothing.',
    tags: ['Sitemaps'],
    example: {
      query: { searchEngine: 'google', url: 'https://example.com/sitemap-old.xml' },
      data: {
        searchEngine: 'google',
        sitemapUrl: 'https://example.com/sitemap-old.xml',
        capture: { _tag: 'captured', source: 'live', capturedAt: '2026-10-08T02:00:00.000Z' },
        state: { _tag: 'listed', lastSubmitted: null, lastDownloaded: null, isPending: true, errors: 0, warnings: 0, urlCount: null },
      },
    },
  },
})
