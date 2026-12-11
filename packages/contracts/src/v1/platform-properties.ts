import { z } from 'zod'
import { searchTypeSchema } from '../schemas'
import { GENERATIVE_AI_SEARCH_TYPES } from '../search-types'
import { generativeAiReportDataV1Schema } from './generative-ai'

export const platformPropertyIdV1Schema = z.string().startsWith('sc-creator-profile:').min('sc-creator-profile:'.length + 1).max(2048)
export const platformPropertyBindingIdV1Schema = z.uuid()

export const platformPropertyCandidateV1Schema = z.strictObject({
  property: platformPropertyIdV1Schema,
  platform: z.string().optional(),
  handle: z.string().optional(),
})

export const sitePlatformPropertyV1Schema = platformPropertyCandidateV1Schema.extend({
  bindingId: platformPropertyBindingIdV1Schema,
  enabled: z.boolean(),
})

export const attachPlatformPropertyV1Schema = platformPropertyCandidateV1Schema.pick({ property: true })
export const updatePlatformPropertyV1Schema = z.strictObject({ enabled: z.boolean() })

const dateRange = {
  startDate: z.iso.date(),
  endDate: z.iso.date(),
}
const orderedDates = (range: { startDate: string, endDate: string }): boolean => range.startDate <= range.endDate
const orderedDateMessage = { path: ['endDate'], message: 'End date must be on or after start date.' }
const capture = z.strictObject(dateRange).refine(orderedDates, orderedDateMessage)
const searchWindow = { ...dateRange, searchType: searchTypeSchema }
const generativeAiSearchType = z.enum(GENERATIVE_AI_SEARCH_TYPES)

export const platformPropertyCoverageV1Schema = z.strictObject({
  enabled: z.boolean(),
  coverage: z.array(z.strictObject({
    table: z.enum(['dates', 'generative_ai_dates']),
    searchType: searchTypeSchema,
    captures: z.array(capture),
    history: z.strictObject({ ...dateRange, daysChecked: z.number().int().nonnegative() }).refine(orderedDates, orderedDateMessage).optional(),
  })),
})

export const platformPropertyPerformanceQueryV1Schema = z.strictObject({
  ...searchWindow,
  scope: z.enum(['all', 'generativeAi']),
}).refine(orderedDates, orderedDateMessage).refine(
  value => value.scope === 'all' || generativeAiSearchType.safeParse(value.searchType).success,
  { path: ['searchType'], message: 'Generative AI supports Web, Web Multimodal, and Discover.' },
)

export const platformPropertyPerformanceV1Schema = generativeAiReportDataV1Schema.pick({ source: true, rows: true })

export const platformPropertySqlInputV1Schema = z.strictObject({
  ...searchWindow,
  sql: z.string().trim().min(1).max(16_384),
}).refine(orderedDates, orderedDateMessage)

export const platformPropertySqlResultV1Schema = z.strictObject({
  rows: z.array(z.record(z.string(), z.unknown())),
  meta: z.strictObject({ warnings: z.array(z.string()), truncated: z.boolean() }),
})
