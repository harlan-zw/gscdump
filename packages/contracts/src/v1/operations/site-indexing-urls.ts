import { z } from 'zod'
import { indexingSitemapFilterShape, indexingUrlsResponseSchema, refineIndexingSitemapFilter } from '../../schemas'
import { defineSiteRead } from '../define-site-read'
import { pageOf500 } from '../operation-parts'

const indexingUrlsQuery = z.strictObject({
  ...pageOf500,
  status: z.enum(['indexed', 'not_indexed', 'pending']).optional().describe('Verdict filter: indexed (PASS), not_indexed (FAIL, PARTIAL, or NEUTRAL), or pending (no verdict yet).'),
  issue: z.string().optional().describe('Only URLs with this issue type, as partner.sites.indexing.diagnostics.get names it. An unknown name filters nothing: all URLs come back, marked with that name.'),
  search: z.string().optional().describe('Only URLs that contain this text. Upper and lower case are different.'),
  count: z.union([
    z.literal(0),
    z.literal(false),
    z.literal('0'),
    z.literal('false'),
  ]).optional().describe('Pass 0 or false to skip the exact count, which is faster. pagination.total is then not the real total, so use hasMore.'),
  ...indexingSitemapFilterShape,
}).superRefine(refineIndexingSitemapFilter)

export const listSiteIndexingUrls = defineSiteRead({
  id: 'partner.sites.indexing.urls.list',
  path: '/sites/{siteId}/indexing/urls',
  scope: 'indexing:read',
  introduced: '1.0.0',
  query: indexingUrlsQuery,
  response: indexingUrlsResponseSchema.shape,
  reads: 'site.indexing',
  docs: {
    summary: 'List indexed URLs',
    description: 'Returns the filtered URL-inspection index with pagination metadata.',
    tags: ['Indexing'],
    example: {
      query: { limit: 100, offset: 0 },
      data: {
        urls: [],
        pagination: { total: 0, limit: 100, offset: 0, hasMore: false },
        meta: { siteUrl: 'sc-domain:example.com', status: 'all', issue: null },
      },
    },
  },
})
