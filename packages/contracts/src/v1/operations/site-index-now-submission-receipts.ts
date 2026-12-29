import { z } from 'zod'
import { defineSiteRead } from '../define-site-read'
import { defineResponseObject } from '../http-core'
import { indexNowSubmissionReceiptV1Schemas } from '../indexnow'
import { pagination } from '../operation-parts'
import { indexNowReceiptListQueryV1Schema } from '../submissions'

export const listSiteIndexNowSubmissionReceipts = defineSiteRead({
  id: 'partner.sites.indexing.indexnow.submissions.list',
  path: '/sites/{siteId}/indexing/indexnow/submissions',
  scope: 'indexing:read',
  introduced: '1.7.0',
  query: indexNowReceiptListQueryV1Schema,
  response: defineResponseObject({ submissionReceipts: z.array(indexNowSubmissionReceiptV1Schemas.producer), pagination: pagination.producer }, { submissionReceipts: z.array(indexNowSubmissionReceiptV1Schemas.client), pagination: pagination.client }),
  reads: 'site.indexing',
  docs: {
    summary: 'List IndexNow Submission Receipts',
    description: 'Returns Submission Receipts for this Site, newest first. `trigger` is `manual` when the caller chose the URLs and `automatic` when automatic sending chose them from sitemap changes. Filter by `state`, `trigger`, `since`, and an exact `url`. Acceptance does not prove indexing.',
    tags: ['Indexing'],
    example: {
      query: { limit: 25, offset: 0 },
      data: { submissionReceipts: [], pagination: { total: 0, limit: 25, offset: 0, hasMore: false } },
    },
  },
})
