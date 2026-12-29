import { defineSiteRead } from '../define-site-read'
import { submissionOutcomesQueryV1Schema, submissionOutcomesV1Schemas } from '../submissions'

export const listSiteSubmissionOutcomes = defineSiteRead({
  id: 'partner.sites.indexing.submissions.outcomes.list',
  path: '/sites/{siteId}/indexing/submissions/outcomes',
  scope: 'indexing:read',
  introduced: '7.17.0',
  query: submissionOutcomesQueryV1Schema,
  response: submissionOutcomesV1Schemas,
  reads: 'site.indexing',
  docs: {
    summary: 'List Submission outcomes',
    description: 'Returns each URL an engine received in the last `days` days, newest first: IndexNow `accepted` or `pending` (HTTP 202), or Google `accepted`. Each URL carries its newest received Submission and Google\'s latest stored URL Inspection compared with the time the engine received it. Queued, retrying, failed, and rejected Submissions do not appear. It reads stored inspections only and spends no URL Inspections. It shows order in time, never cause, and a receipt proves receipt only.',
    tags: ['Indexing'],
    example: {
      query: { days: 30, limit: 25, offset: 0 },
      data: { window: { days: 30, from: '2026-10-19T00:00:00.000Z', to: '2026-11-18T00:00:00.000Z' }, outcomes: [{ url: 'https://example.com/new', submission: { channel: 'indexnow', receiptId: 'in_01', state: 'accepted', trigger: 'automatic', submittedAt: '2026-11-10T00:00:00.000Z' }, google: { _tag: 'inspected-after', inspectedAt: '2026-11-12T00:00:00.000Z', verdict: 'PASS', coverageState: 'indexed', lastCrawledAt: '2026-11-11T00:00:00.000Z' } }], pagination: { total: 1, limit: 25, offset: 0, hasMore: false } },
    },
  },
})
