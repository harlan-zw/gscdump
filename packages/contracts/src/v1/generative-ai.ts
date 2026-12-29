import { z } from 'zod'
import { GENERATIVE_AI_DIMENSIONS, GENERATIVE_AI_FIRST_DATE, GENERATIVE_AI_SEARCH_TYPES, GENERATIVE_AI_TABLES } from '../search-types'

export { GENERATIVE_AI_DIMENSIONS, GENERATIVE_AI_FIRST_DATE, GENERATIVE_AI_SEARCH_TYPES } from '../search-types'

const searchType = z.enum(GENERATIVE_AI_SEARCH_TYPES)
const dimension = z.enum(GENERATIVE_AI_DIMENSIONS)

export const generativeAiReportQueryV1Schema = z.strictObject({
  startDate: z.iso.date().describe(`First day of the window, YYYY-MM-DD. Google has this report from ${GENERATIVE_AI_FIRST_DATE}.`),
  endDate: z.iso.date().describe('Last day of the window, YYYY-MM-DD. Google needs 2 to 3 days to finish a day, and an unfinished day has no rows.'),
  searchType: searchType.optional().describe('Search type: web, webMultimodal, or discover (default: web).'),
  dimension: dimension.optional().describe('Breakdown dimension: date, page, country, or device. Omit for one row with the totals. Discover does not support device.'),
  country: z.string().regex(/^[a-z]{3}(?:,[a-z]{3}){0,255}$/, 'Use up to 256 comma-separated country codes.').optional().describe('Comma-separated 3-letter country codes in lower case, such as usa,gbr.'),
  device: z.string().regex(/^(?:DESKTOP|MOBILE|TABLET)(?:,(?:DESKTOP|MOBILE|TABLET)){0,2}$/, 'Use comma-separated device types such as DESKTOP,MOBILE.').optional().describe('Comma-separated device filter: DESKTOP, MOBILE, or TABLET.'),
  page: z.url({ protocol: /^https?$/ }).refine((value) => {
    if (!URL.canParse(value))
      return false
    const url = new URL(value)
    return !url.username && !url.password && !url.hash
  }, 'Use a page URL without credentials or a fragment.').optional().describe('Exact Page URL on the Site host to filter by.'),
  limit: z.coerce.number<string | number>().int().min(1).max(25000).optional().describe('Maximum rows to return (1 to 25000, default 200).'),
}).refine(query => query.startDate <= query.endDate, {
  path: ['endDate'],
  message: 'End date must be on or after start date.',
}).refine(query => query.searchType !== 'discover' || query.dimension !== 'device', {
  path: ['dimension'],
  message: 'Discover reports do not support a device breakdown.',
}).refine(query => query.searchType !== 'discover' || !query.device, {
  path: ['device'],
  message: 'Discover reports do not support a device filter.',
})

export const generativeAiReportDataV1Schema = z.strictObject({
  source: z.literal('google'),
  searchType,
  startDate: z.iso.date(),
  endDate: z.iso.date(),
  dimension: dimension.optional(),
  responseAggregationType: z.enum(['auto', 'byPage', 'byProperty']).optional(),
  rows: z.array(z.strictObject({
    keys: z.array(z.string()),
    clicks: z.number().nonnegative(),
    impressions: z.number().nonnegative(),
    ctr: z.number().min(0).max(1),
  })),
})

export type GenerativeAiReportQueryV1 = z.output<typeof generativeAiReportQueryV1Schema>
export type GenerativeAiReportDataV1 = z.output<typeof generativeAiReportDataV1Schema>

const capturedDates = z.strictObject({
  startDate: z.iso.date(),
  endDate: z.iso.date(),
}).refine(range => range.startDate <= range.endDate, {
  path: ['endDate'],
  message: 'End date must be on or after start date.',
})

export const generativeAiCoverageQueryV1Schema = z.strictObject({
  searchType: searchType.default('web').describe('Search type: web, webMultimodal, or discover (default: web).'),
})

export const generativeAiCoverageDataV1Schema = z.strictObject({
  searchType,
  tables: z.array(z.strictObject({
    table: z.enum(GENERATIVE_AI_TABLES),
    captures: z.array(capturedDates),
  })),
})

export type GenerativeAiCoverageQueryV1 = z.output<typeof generativeAiCoverageQueryV1Schema>
export type GenerativeAiCoverageDataV1 = z.output<typeof generativeAiCoverageDataV1Schema>
