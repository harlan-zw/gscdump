import { z } from 'zod'
import { indexingSitemapFilterShape, indexingUrlsResponseSchema, refineIndexingSitemapFilter } from '../../schemas'
import { defineSiteRead } from '../define-site-read'
import { integerQuery } from '../operation-parts'

const indexingUrlsQuery = z.strictObject({
  limit: integerQuery(z.number().int().min(1).max(500), /^(?:[1-9]|[1-9]\d|[1-4]\d{2}|500)$/).optional(),
  offset: integerQuery(z.number().int().min(0), /^(?:0|[1-9]\d*)$/).optional(),
  status: z.enum(['indexed', 'not_indexed', 'pending']).optional(),
  issue: z.string().optional(),
  search: z.string().optional(),
  count: z.union([
    z.literal(0),
    z.literal(false),
    z.literal('0'),
    z.literal('false'),
  ]).optional(),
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
