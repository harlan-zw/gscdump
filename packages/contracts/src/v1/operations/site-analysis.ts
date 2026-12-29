import { z } from 'zod'
import { gscdumpAnalysisPresetSchema, gscdumpAnalysisResponseSchema } from '../../schemas'
import { defineSiteRead } from '../define-site-read'
import { analysisBaseQueryShape } from '../operation-parts'

const analysisQuery = z.strictObject({
  ...analysisBaseQueryShape,
  preset: gscdumpAnalysisPresetSchema.describe('Analysis to run. The brand presets need brandTerms. The movers presets and decay need prevStartDate and prevEndDate.'),
}).superRefine((value, ctx) => {
  if ((value.preset === 'brand-only' || value.preset === 'non-brand') && !value.brandTerms?.trim()) {
    ctx.addIssue({ code: 'custom', path: ['brandTerms'], message: 'brandTerms is required for brand/non-brand presets' })
  }
})

export const getSiteAnalysis = defineSiteRead({
  id: 'partner.sites.analysis.get',
  path: '/sites/{siteId}/analysis',
  scope: 'analytics:execute',
  introduced: '1.0.0',
  query: analysisQuery,
  response: gscdumpAnalysisResponseSchema.shape,
  reads: 'site.analytics',
  docs: {
    summary: 'Run an analysis preset',
    description: 'Runs one validated analysis preset for an analytics window.',
    tags: ['Analysis'],
    example: {
      query: { preset: 'opportunity', startDate: '2026-06-01', endDate: '2026-06-30' },
      data: {
        preset: 'opportunity',
        keywords: [],
        totalCount: 0,
        meta: { siteUrl: 'sc-domain:example.com', params: { startDate: '2026-06-01', endDate: '2026-06-30' } },
      },
    },
  },
})
