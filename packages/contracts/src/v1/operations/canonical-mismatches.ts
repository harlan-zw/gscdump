import { gscdumpCanonicalMismatchesResponseSchema } from '../../schemas'
import { defineSiteRead } from '../define-site-read'

export const getCanonicalMismatches = defineSiteRead({
  id: 'partner.sites.canonical.mismatches.get',
  path: '/sites/{siteId}/canonical-mismatches',
  scope: 'indexing:read',
  introduced: '1.1.0',
  query: null,
  response: gscdumpCanonicalMismatchesResponseSchema.shape,
  reads: 'site.indexing',
  docs: {
    summary: 'List canonical mismatches',
    description: 'Returns sitemap-scoped URLs whose Google-chosen canonical diverges from the declared canonical, with consolidation targets and trend.',
    tags: ['Indexing'],
    example: {
      data: { mismatches: [], totalCount: 0, consolidationTargets: [], trend: [], meta: { siteUrl: 'sc-domain:example.com', syncStatus: 'synced' } },
    },
  },
})
