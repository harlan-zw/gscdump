import { z } from 'zod'
import { gscdumpIndexingDiagnosticsResponseSchema, indexingSitemapFilterShape, refineIndexingSitemapFilter } from '../../schemas'
import { defineSiteRead } from '../define-site-read'
import { defineResponseObject } from '../http-core'
import { integerQuery } from '../operation-parts'

const indexingDiagnosticsQuery = z.strictObject({
  sampleIssues: z.union([z.string(), z.array(z.string())]).optional(),
  sampleLimit: integerQuery(z.number().int().min(1).max(25), /^(?:[1-9]|1\d|2[0-5])$/).optional(),
  ...indexingSitemapFilterShape,
}).superRefine(refineIndexingSitemapFilter)

const indexingDiagnosticsStages = defineResponseObject(gscdumpIndexingDiagnosticsResponseSchema.shape.stages.unwrap().shape)

export const getSiteIndexingDiagnostics = defineSiteRead({
  id: 'partner.sites.indexing.diagnostics.get',
  path: '/sites/{siteId}/indexing/diagnostics',
  scope: 'indexing:read',
  introduced: '1.0.0',
  query: indexingDiagnosticsQuery,
  response: defineResponseObject({
    ...gscdumpIndexingDiagnosticsResponseSchema.shape,
    stages: indexingDiagnosticsStages.producer.optional(),
  }, {
    ...gscdumpIndexingDiagnosticsResponseSchema.shape,
    stages: indexingDiagnosticsStages.client.optional(),
  }),
  reads: 'site.indexing',
  docs: {
    summary: 'Get indexing diagnostics',
    description: 'Returns indexing issue groups and optional URL samples.',
    tags: ['Indexing'],
    example: {
      query: {},
      data: {
        summary: { totalUrls: 0, indexed: 0, indexedPercent: 0 },
        issues: [],
        meta: { siteUrl: 'sc-domain:example.com' },
      },
    },
  },
})
