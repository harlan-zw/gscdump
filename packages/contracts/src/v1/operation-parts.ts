import type { HttpV1ErrorCode } from './http-core'
import type { RealtimeV1Schemas } from './realtime'
import { z } from 'zod'
import { searchTypeSchema } from '../schemas'
import { defineAnswerMeta, defineResponseObject } from './http-core'
import { FIRST_DAY, LAST_DAY, OFFSET, SEARCH_TYPE } from './input-words'
import { createRealtimeV1Schemas } from './realtime'
import { GSCDUMP_HTTP_V1_VERSION } from './version'

// What more than one operation needs. A schema that only one operation has
// belongs in the file of that operation.

export const realtimeSchemas = createRealtimeV1Schemas()

/** Gives every field of a request its words, without making another schema. */
export function describeInputs<TShape extends z.ZodRawShape>(request: z.ZodObject<TShape>, words: { [TName in keyof TShape]: string }): void {
  for (const [name, description] of Object.entries(words))
    z.globalRegistry.add(request.shape[name] as z.ZodType, { description })
}

export const requestHeaders = z.strictObject({
  'x-request-id': realtimeSchemas.publicRequestId.optional().describe('Your own ID for this request (req_...). The answer returns it. Omit it to get a new one.'),
})

export const siteIdInput = realtimeSchemas.publicSiteId.describe('Public Site ID (s_...). A Site URL does not work here.')
export const userIdInput = realtimeSchemas.publicUserId.describe('Public user ID (u_...). A user key works only for its own user.')
export const siteParams = z.strictObject({ siteId: siteIdInput })
export const userParams = z.strictObject({ userId: userIdInput })

export const partnerResponseMeta = defineAnswerMeta({
  requestId: realtimeSchemas.publicRequestId,
  surface: z.literal('partner'),
  version: z.literal(GSCDUMP_HTTP_V1_VERSION),
})

export const partnerSiteErrors = [
  'invalid_request',
  'unauthorized',
  'forbidden',
  'site_not_found',
  'rate_limited',
  'internal_error',
  'contract_violation',
] as const

// The inferred enum tuple keeps each operation's error DTO closed to its own codes.
// eslint-disable-next-line ts/explicit-function-return-type
export function errorEnvelopeSchemas<const TCodes extends readonly [HttpV1ErrorCode, ...HttpV1ErrorCode[]]>(
  codes: TCodes,
  publicRequestId: RealtimeV1Schemas['publicRequestId'],
) {
  const errorDetails = z.record(z.string(), z.json())
  const producer = z.strictObject({
    code: z.enum(codes),
    message: z.string().min(1),
    requestId: publicRequestId,
    retryable: z.boolean(),
    details: errorDetails,
  })
  const client = z.looseObject({
    code: z.enum(codes),
    message: z.string().min(1),
    requestId: publicRequestId,
    retryable: z.boolean(),
    details: errorDetails,
  })
  return defineResponseObject({ error: producer }, { error: client })
}

/** A whole number of a query, as a number or as the text that a URL holds. */
export function integerQuery(number: z.ZodNumber, wirePattern: RegExp): z.ZodType<number | string> {
  return z.union([
    number,
    z.string().regex(wirePattern),
  ])
}

export const numericQuery = z.union([
  z.number(),
  z.string().regex(/^-?(?:\d+(?:\.\d+)?|\.\d+)$/),
])

export const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD')

export const searchTypeInput = searchTypeSchema.optional().describe(SEARCH_TYPE)

/** The page of a list that has at most 500 rows. */
export const pageOf500 = {
  limit: integerQuery(z.number().int().min(1).max(500), /^(?:[1-9]|[1-9]\d|[1-4]\d{2}|500)$/).optional().describe('Maximum rows to return (1 to 500, default 100).'),
  offset: integerQuery(z.number().int().min(0), /^(?:0|[1-9]\d*)$/).optional().describe(OFFSET),
}

export const analysisBaseQueryShape = {
  startDate: z.string().min(1).describe(FIRST_DAY),
  endDate: z.string().min(1).describe(LAST_DAY),
  prevStartDate: z.string().min(1).optional().describe('First day of the comparison window, YYYY-MM-DD. The presets movers-rising, movers-declining and decay require it. The others ignore it.'),
  prevEndDate: z.string().min(1).optional().describe('Last day of the comparison window, YYYY-MM-DD. The presets movers-rising, movers-declining and decay require it. The others ignore it.'),
  brandTerms: z.string().optional().describe('Comma-separated brand terms. The presets non-brand and brand-only require them. The others ignore them.'),
  limit: integerQuery(z.number().int().min(1).max(1000), /^(?:[1-9]|[1-9]\d|[1-9]\d{2}|1000)$/).optional().describe('Maximum rows for each preset (1 to 1000, default 100).'),
  offset: pageOf500.offset,
  search: z.string().optional().describe('Only search queries that contain this text. Upper and lower case are the same.'),
  minImpressions: numericQuery.optional().describe('Fewest impressions of a search query. Only striking-distance (default 10), opportunity (default 50) and zero-click (default 100) use it.'),
  minPosition: numericQuery.optional().describe('Best average position to include (default 4). Only striking-distance uses it.'),
  maxPosition: numericQuery.optional().describe('Worst average position to include (default 20). Only striking-distance uses it. The preset zero-click always stops at 10.'),
  maxCtr: numericQuery.optional().describe('Highest CTR to include, as a fraction from 0 to 1, so 0.05 is 5%. Only striking-distance (default 0.05) and zero-click (default 0.01) use it.'),
  searchType: searchTypeInput,
}

export const pagination = defineResponseObject({
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
  hasMore: z.boolean(),
})

/** The first and the last day of a window that a call must name. */
export const windowShape = {
  startDate: calendarDate.describe(FIRST_DAY),
  endDate: calendarDate.describe(LAST_DAY),
}

export const trendQuery = z.strictObject({
  ...windowShape,
  searchType: searchTypeInput,
  prevStartDate: calendarDate.optional().describe('First day of the comparison window, YYYY-MM-DD, for previousTotal. Without prevEndDate it does nothing.'),
  prevEndDate: calendarDate.optional().describe('Last day of the comparison window, YYYY-MM-DD, for previousTotal. Without prevStartDate it does nothing.'),
})

export const dateRangeQuery = z.strictObject(windowShape)

/** The state of the Site behind an analysis. */
export const siteDataMeta = z.object({
  siteUrl: z.string().nullable(),
  syncStatus: z.string().nullable(),
})
