import { defineSiteRead } from '../define-site-read'
import { sitemapSubmissionV1Schemas } from '../sitemap-submission'

export const getSiteSitemapSubmission = defineSiteRead({
  id: 'partner.sites.sitemaps.submission.get',
  path: '/sites/{siteId}/sitemaps/submission',
  scope: 'sitemaps:read',
  introduced: '4.8.0',
  query: null,
  response: sitemapSubmissionV1Schemas,
  reads: 'site.sitemaps',
  docs: {
    summary: 'Get Sitemap submission',
    description: 'Returns the Sitemap gscdump would submit to Google for the Site and whether the stored grant can submit it. gscdump picks a Sitemap it found on the Site\'s own host, under the linked property, and reads its own record of the granted scopes and the property permission. It makes no Google call.',
    tags: ['Sitemaps'],
    example: {
      data: {
        searchEngine: 'google',
        gscPropertyUrl: 'sc-domain:example.com',
        callerCanAct: true,
        state: { _tag: 'ready', sitemapUrl: 'https://example.com/sitemap.xml', writeAccess: 'granted' },
      },
    },
  },
})
