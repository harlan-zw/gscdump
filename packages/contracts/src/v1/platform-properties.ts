import { z } from 'zod'
import { searchTypeSchema } from '../schemas'
import { GENERATIVE_AI_SEARCH_TYPES } from '../search-types'
import { generativeAiReportDataV1Schema } from './generative-ai'
import { FIRST_DAY, LAST_DAY } from './input-words'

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

export const attachPlatformPropertyV1Schema = z.strictObject({
  property: platformPropertyIdV1Schema.describe('Exact platform property ID from partner.sites.platform_properties.available.list (starts with sc-creator-profile:).'),
})
export const updatePlatformPropertyV1Schema = z.strictObject({
  enabled: z.boolean().describe('Pass false to pause the daily capture. With true, a paused property needs the Site owner: the call fails with a path where they approve it.'),
})

const dateRange = {
  startDate: z.iso.date(),
  endDate: z.iso.date(),
}
const orderedDates = (range: { startDate: string, endDate: string }): boolean => range.startDate <= range.endDate
const orderedDateMessage = { path: ['endDate'], message: 'End date must be on or after start date.' }
const capture = z.strictObject(dateRange).refine(orderedDates, orderedDateMessage)
const searchWindow = {
  startDate: dateRange.startDate.describe(FIRST_DAY),
  endDate: dateRange.endDate.describe(LAST_DAY),
  searchType: searchTypeSchema.describe('Search type to read. For generative AI, choose web, webMultimodal, or discover.'),
}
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
  scope: z.enum(['all', 'generativeAi']).describe('Use all for overall Search Console discovery, or generativeAi for AI Overviews and AI Mode.'),
}).refine(orderedDates, orderedDateMessage).refine(
  value => value.scope === 'all' || generativeAiSearchType.safeParse(value.searchType).success,
  { path: ['searchType'], message: 'Generative AI supports Web, Web Multimodal, and Discover.' },
)

export const platformPropertyPerformanceV1Schema = generativeAiReportDataV1Schema.pick({ source: true, rows: true })

export const platformPropertySqlInputV1Schema = z.strictObject({
  ...searchWindow,
  sql: z.string().trim().min(1).max(16_384).describe('Read-only DuckDB SELECT or WITH query over the tables dates and generative_ai_dates. Returns at most 1000 rows.'),
}).refine(orderedDates, orderedDateMessage)

export const platformPropertySqlResultV1Schema = z.strictObject({
  rows: z.array(z.record(z.string(), z.unknown())),
  meta: z.strictObject({ warnings: z.array(z.string()), truncated: z.boolean() }),
})
