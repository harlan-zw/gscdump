import { watchedUrlsResponseSchema } from '../../indexing-coverage'
import { defineSiteRead } from '../define-site-read'

export const listSiteWatchedUrls = defineSiteRead({
  id: 'partner.sites.indexing.watched.list',
  path: '/sites/{siteId}/indexing/watched',
  scope: 'indexing:read',
  introduced: '4.6.0',
  query: null,
  response: watchedUrlsResponseSchema.shape,
  reads: 'site.indexing',
  docs: {
    summary: 'List Watched URLs',
    description: 'Returns the Site\'s Watched URLs. gscdump inspects each one every 7 days, before other scheduled URLs, and never backs off. Each Checkpoint is one scheduled URL Inspection, newest first, with the parsed coverage state and Google\'s coverage text.',
    tags: ['Indexing'],
    example: {
      data: {
        watched: [{
          url: 'https://example.com/guide',
          addedAt: '2026-09-30T00:00:00.000Z',
          dueAt: '2026-10-07T01:00:00.000Z',
          checkpoints: [{
            checkedAt: '2026-09-30T01:00:00.000Z',
            coverageState: 'unknown_to_google',
            googleCoverageState: 'URL is unknown to Google',
            verdict: 'NEUTRAL',
            lastCrawlTime: null,
          }],
        }],
        limit: 50,
        cadenceDays: 7,
        meta: { siteUrl: 'sc-domain:example.com' },
      },
    },
  },
})
