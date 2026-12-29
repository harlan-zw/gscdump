import { z } from 'zod'
import { legacyHistoryNoticeSchema } from '../legacy-history'
import { defineResponseObject } from './http-core'
import { COMPARISON } from './input-words'

export const runReportV1RequestSchema = z.strictObject({
  reportId: z.enum(['health', 'risks', 'opportunities', 'movers', 'growth', 'triage', 'brand', 'pre-publish']).describe('Report to run. triage needs target and targetKind, and pre-publish needs topic.'),
  period: z.enum(['last-7d', 'last-28d', 'last-30d', 'last-90d', 'last-180d', 'last-365d', 'mtd', 'qtd', 'ytd', 'last-quarter', 'custom']).optional().describe('Window preset, or custom with start and end. Omit for the default of the Report. When start and end are there, they win.'),
  comparison: z.enum(['none', 'prev-period', 'yoy']).optional().describe(`${COMPARISON} Omit for the default of the Report. The Reports risks and movers cannot run with none.`),
  start: z.iso.date().optional().describe('First day, YYYY-MM-DD. Must be paired with end.'),
  end: z.iso.date().optional().describe('Last day, YYYY-MM-DD. Must be paired with start.'),
  target: z.string().min(1).max(2048).optional().describe('Page URL or search query for triage. The other Reports ignore it.'),
  targetKind: z.enum(['page', 'query']).optional().describe('Says if target is a page or a query, for triage. The other Reports ignore it.'),
  brandTerms: z.string().min(1).max(2000).optional().describe('Comma-separated brand terms for the brand Report. Omit to use the saved brand terms of the Site. The other Reports ignore them.'),
  topic: z.string().min(1).max(2000).optional().describe('Topic or search query to check existing coverage for, for pre-publish. The other Reports ignore it.'),
  maxFindings: z.number().int().min(1).max(1000).optional().describe('Maximum findings in each Section (1 to 1000). Defaults to 10 for triage and pre-publish, and 5 for the others.'),
  minClicksChange: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional().describe('Smallest change in clicks to include (default 5). Only for movers: the others refuse it.'),
  force: z.boolean().default(false).describe('When true, ignore the stored run and compute the Report again (default: false).'),
}).superRefine((value, context) => {
  if (Boolean(value.start) !== Boolean(value.end) || (value.period === 'custom' && !value.start))
    context.addIssue({ code: 'custom', path: ['start'], message: 'Custom windows require both start and end.' })
  if (value.start && value.end && value.start > value.end)
    context.addIssue({ code: 'custom', path: ['end'], message: 'The end must be on or after the start.' })
  if (value.reportId === 'triage' && (!value.target || !value.targetKind))
    context.addIssue({ code: 'custom', path: ['target'], message: 'Triage requires target and targetKind.' })
  if (value.reportId === 'pre-publish' && !value.topic)
    context.addIssue({ code: 'custom', path: ['topic'], message: 'Pre-publish requires topic.' })
  if (value.reportId !== 'movers' && value.minClicksChange !== undefined)
    context.addIssue({ code: 'custom', path: ['minClicksChange'], message: 'minClicksChange applies to movers.' })
})

const range = z.strictObject({ start: z.iso.date(), end: z.iso.date() })
const finding = z.strictObject({
  entity: z.strictObject({ kind: z.enum(['page', 'query']), value: z.string() }),
  metrics: z.record(z.string(), z.number().finite()),
  delta: z.strictObject({ metric: z.string(), prior: z.number().finite(), current: z.number().finite(), pct: z.number().finite() }).optional(),
  why: z.string().optional(),
})
const section = z.strictObject({
  id: z.string(),
  title: z.string(),
  summary: z.strictObject({ delta: z.number().finite().optional(), direction: z.enum(['up', 'down', 'flat']).optional(), magnitudeLabel: z.string().optional() }),
  coverage: z.enum(['full', 'partial']),
  truncated: z.strictObject({ kept: z.number().int().nonnegative(), total: z.number().int().nonnegative() }).optional(),
  dataUnavailable: z.literal(true).optional(),
  findings: z.array(finding),
})

/** Evidence only. Advice and severity are intentionally outside the hosted data contract. */
export const runReportV1DataSchemas = defineResponseObject({
  site: z.string().min(1),
  generatedAt: z.iso.datetime(),
  cached: z.boolean(),
  window: range.extend({ days: z.number().int().positive(), comparison: range.optional() }),
  meta: z.strictObject({
    legacyHistory: legacyHistoryNoticeSchema.optional(),
    warnings: z.array(z.string()).optional(),
    durationMs: z.number().nonnegative(),
    rowsScanned: z.number().nonnegative(),
    degraded: z.boolean(),
    steps: z.array(z.strictObject({ key: z.string(), type: z.string(), status: z.enum(['pending', 'running', 'done', 'skipped', 'error']), error: z.string().optional(), coverage: z.discriminatedUnion('kind', [z.strictObject({ kind: z.literal('complete') }), z.strictObject({ kind: z.literal('truncated'), fetched: z.number().int().nonnegative() })]).optional() })),
  }),
  sections: z.array(section),
})

export type RunReportV1Request = z.input<typeof runReportV1RequestSchema>
export type RunReportV1Data = z.infer<typeof runReportV1DataSchemas.client>
