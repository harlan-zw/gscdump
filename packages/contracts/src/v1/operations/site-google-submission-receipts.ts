import { z } from 'zod'
import { defineSiteRead } from '../define-site-read'
import { googleSubmissionReceiptV1Schemas } from '../google-indexing'
import { defineResponseObject } from '../http-core'
import { pagination } from '../operation-parts'
import { googleReceiptListQueryV1Schema } from '../submissions'

export const listSiteGoogleSubmissionReceipts = defineSiteRead({
  id: 'partner.sites.indexing.google.submissions.list',
  path: '/sites/{siteId}/indexing/google/submissions',
  scope: 'indexing:read',
  introduced: '5.1.0',
  query: googleReceiptListQueryV1Schema,
  response: defineResponseObject({ submissionReceipts: z.array(googleSubmissionReceiptV1Schemas.producer), pagination: pagination.producer }, { submissionReceipts: z.array(googleSubmissionReceiptV1Schemas.client), pagination: pagination.client }),
  reads: 'site.indexing',
  docs: {
    summary: 'List Google Indexing API Submission Receipts',
    description: 'Returns Google Indexing API Submission Receipts for this Site, newest first.',
    tags: ['Indexing'],
    example: {
      query: { limit: 25, offset: 0 },
      data: { submissionReceipts: [], pagination: { total: 0, limit: 25, offset: 0, hasMore: false } },
    },
  },
})
