import { z } from 'zod'
import { gscdumpAnalysisBundleResponseSchema, gscdumpAnalysisPresetSchema } from '../../schemas'
import { defineSiteRead } from '../define-site-read'
import { analysisBaseQueryShape } from '../operation-parts'

const analysisBundleQuery = z.strictObject({
  ...analysisBaseQueryShape,
  presets: z.union([
    z.array(gscdumpAnalysisPresetSchema).min(1).max(8),
    z.string().min(1),
  ]).describe('1 to 8 analyses to run in one call, as a list or separated by commas. The other inputs apply to all of them.'),
}).superRefine((value, ctx) => {
  const presets = typeof value.presets === 'string'
    ? value.presets.split(',').map(preset => preset.trim()).filter(Boolean)
    : value.presets
  if (presets.length < 1 || presets.length > 8 || presets.some(preset => !gscdumpAnalysisPresetSchema.safeParse(preset).success)) {
    ctx.addIssue({ code: 'custom', path: ['presets'], message: 'presets must contain 1 to 8 supported presets' })
  }
  if (presets.some(preset => preset === 'brand-only' || preset === 'non-brand') && !value.brandTerms?.trim()) {
    ctx.addIssue({ code: 'custom', path: ['brandTerms'], message: 'brandTerms is required for brand/non-brand presets' })
  }
  if (presets.some(preset => preset === 'movers-rising' || preset === 'movers-declining' || preset === 'decay')
    && (!value.prevStartDate || !value.prevEndDate)) {
    ctx.addIssue({ code: 'custom', path: ['prevStartDate'], message: 'Comparison presets require both previous-period dates' })
  }
})

export const getSiteAnalysisBundle = defineSiteRead({
  id: 'partner.sites.analysis.bundle.get',
  path: '/sites/{siteId}/analysis/bundle',
  scope: 'analytics:execute',
  introduced: '1.0.0',
  query: analysisBundleQuery,
  response: gscdumpAnalysisBundleResponseSchema.shape,
  reads: 'site.analytics',
  docs: {
    summary: 'Run an analysis bundle',
    description: 'Runs several validated presets against one shared analytics pool.',
    tags: ['Analysis'],
    example: {
      query: { presets: ['opportunity'], startDate: '2026-06-01', endDate: '2026-06-30' },
      data: {
        bundle: {},
        meta: { siteUrl: 'sc-domain:example.com', params: { startDate: '2026-06-01', endDate: '2026-06-30' } },
      },
    },
  },
})
