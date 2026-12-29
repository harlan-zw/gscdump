import type { HttpV1ErrorCode } from './http-core'
import type { RealtimeV1Schemas } from './realtime'
import { z } from 'zod'
import { searchTypeSchema } from '../schemas'
import { defineAnswerMeta, defineResponseObject } from './http-core'
import { createRealtimeV1Schemas } from './realtime'
import { GSCDUMP_HTTP_V1_VERSION } from './version'

// What more than one operation needs. A schema that only one operation has
// belongs in the file of that operation.

export const realtimeSchemas = createRealtimeV1Schemas()

export const requestHeaders = z.strictObject({
  'x-request-id': realtimeSchemas.publicRequestId.optional(),
})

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

export const analysisBaseQueryShape = {
  startDate: z.string().min(1),
  endDate: z.string().min(1),
  prevStartDate: z.string().min(1).optional(),
  prevEndDate: z.string().min(1).optional(),
  brandTerms: z.string().optional(),
  limit: integerQuery(z.number().int().min(1).max(1000), /^(?:[1-9]|[1-9]\d|[1-9]\d{2}|1000)$/).optional(),
  offset: integerQuery(z.number().int().min(0), /^(?:0|[1-9]\d*)$/).optional(),
  search: z.string().optional(),
  minImpressions: numericQuery.optional(),
  minPosition: numericQuery.optional(),
  maxPosition: numericQuery.optional(),
  maxCtr: numericQuery.optional(),
  searchType: searchTypeSchema.optional(),
}

export const pagination = defineResponseObject({
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
  hasMore: z.boolean(),
})

export const trendQuery = z.strictObject({
  startDate: calendarDate,
  endDate: calendarDate,
  searchType: searchTypeSchema.optional(),
  prevStartDate: calendarDate.optional(),
  prevEndDate: calendarDate.optional(),
})

export const dateRangeQuery = z.strictObject({
  startDate: calendarDate,
  endDate: calendarDate,
})

/** The state of the Site behind an analysis. */
export const siteDataMeta = z.object({
  siteUrl: z.string().nullable(),
  syncStatus: z.string().nullable(),
})
