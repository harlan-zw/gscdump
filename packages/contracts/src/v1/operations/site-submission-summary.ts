import { defineSiteRead } from '../define-site-read'
import { submissionSummaryQueryV1Schema, submissionSummaryV1Schemas } from '../submissions'

export const getSiteSubmissionSummary = defineSiteRead({
  id: 'partner.sites.indexing.submissions.summary.get',
  path: '/sites/{siteId}/indexing/submissions/summary',
  scope: 'indexing:read',
  introduced: '7.17.0',
  query: submissionSummaryQueryV1Schema,
  response: submissionSummaryV1Schemas,
  reads: 'site.indexing',
  docs: {
    summary: 'Summarize Submissions',
    description: 'Counts the Site\'s IndexNow and Google Indexing API Submissions created in the last `days` days, by state and, for IndexNow, by trigger. IndexNow counts URL sends; a URL in two Submissions counts twice. A Submission Receipt proves receipt only, never indexing.',
    tags: ['Indexing'],
    example: {
      query: { days: 30 },
      data: { window: { days: 30, from: '2026-10-19T00:00:00.000Z', to: '2026-11-18T00:00:00.000Z' }, indexNow: { submissions: 2, urls: 12, urlsByState: { queued: 0, accepted: 11, pending: 0, rejected: 0, retrying: 0, failed: 1 }, urlsByTrigger: { manual: 1, automatic: 11 } }, google: { submissions: 1, byState: { accepted: 1, rejected: 0, failed: 0 } } },
    },
  },
})
