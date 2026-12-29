import { z } from 'zod'
import { gscdumpSitemapChangesResponseSchema, sitemapChangesTruncationReasonSchema } from '../../schemas'
import { defineSiteRead } from '../define-site-read'
import { defineResponseObject } from '../http-core'
import { integerQuery } from '../operation-parts'

const sitemapChangesQuery = z.strictObject({
  days: integerQuery(z.number().int().min(1).max(90), /^(?:[1-9]|[1-8]\d|90)$/).optional().describe('Days to look back from now (1 to 90, default 28).'),
})

const completeSitemapChangesShape = {
  _tag: z.literal('complete'),
  scannedUrls: z.number().int().nonnegative(),
}

const truncatedSitemapChangesShape = {
  _tag: z.literal('truncated'),
  scannedUrls: z.number().int().nonnegative(),
  reasons: z.array(sitemapChangesTruncationReasonSchema).min(1),
  historyAvailableFrom: z.number().int().nonnegative().optional(),
  timed_out: z.literal(true).optional(),
  limits: z.strictObject({
    scannedUrls: z.number().int().positive(),
    added: z.number().int().positive(),
    removed: z.number().int().positive(),
    updated: z.number().int().positive(),
  }),
}

export const getSiteSitemapChanges = defineSiteRead({
  id: 'partner.sites.sitemaps.changes.get',
  path: '/sites/{siteId}/sitemaps/changes',
  scope: 'sitemaps:read',
  introduced: '1.0.0',
  query: sitemapChangesQuery,
  response: defineResponseObject({
    ...gscdumpSitemapChangesResponseSchema.shape,
    summary: gscdumpSitemapChangesResponseSchema.shape.summary.unwrap(),
    completeness: z.discriminatedUnion('_tag', [
      z.strictObject(completeSitemapChangesShape),
      z.strictObject(truncatedSitemapChangesShape),
    ]),
  }, {
    ...gscdumpSitemapChangesResponseSchema.shape,
    summary: gscdumpSitemapChangesResponseSchema.shape.summary.unwrap(),
    completeness: z.discriminatedUnion('_tag', [
      z.looseObject(completeSitemapChangesShape),
      z.looseObject({
        ...truncatedSitemapChangesShape,
        limits: z.looseObject(truncatedSitemapChangesShape.limits.shape),
      }),
    ]),
  }),
  reads: 'site.sitemaps',
  docs: {
    summary: 'Get sitemap URL changes',
    description: 'Returns recently added and removed sitemap URLs for the requested window.',
    tags: ['Sitemaps'],
    example: {
      query: { days: 28 },
      data: {
        added: [],
        removed: [],
        updated: [],
        generation: null,
        summary: { totalAdded: 0, totalRemoved: 0, totalUpdated: 0, period: { days: 28 } },
        completeness: { _tag: 'complete', scannedUrls: 0 },
      },
    },
  },
})
