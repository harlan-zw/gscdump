import { z } from 'zod'
import { searchTypeSchema } from '../schemas'
import { defineResponseObject } from './http-core'
import { SEARCH_TYPE } from './input-words'

const isoDateSchema = z.iso.date()

export const analyticsSqlDateRangeV1Schema = z.strictObject({
  start: isoDateSchema,
  end: isoDateSchema,
})

export const analyticsSqlRequestV1Schema = z.strictObject({
  sql: z.string().trim().min(1).max(16_384).describe('Read-only DuckDB SELECT or WITH query over this Site\'s tables. analytics.sql.schema lists them.'),
  searchType: searchTypeSchema.optional().describe(`${SEARCH_TYPE} The Bing tables ignore it.`),
  startDate: isoDateSchema.optional().describe('First day to read (YYYY-MM-DD). Must be paired with endDate. Without both, the query reads the whole history, even with a date filter in the SQL.'),
  endDate: isoDateSchema.optional().describe('Last day to read (YYYY-MM-DD). Must be paired with startDate.'),
  limit: z.number().int().min(1).max(10_000).optional().describe('Maximum rows to return (1 to 10000, default 1000). It also cuts a larger LIMIT in the SQL.'),
}).superRefine((value, ctx) => {
  if (Boolean(value.startDate) !== Boolean(value.endDate)) {
    ctx.addIssue({
      code: 'custom',
      path: ['startDate'],
      message: 'Provide both startDate and endDate together.',
    })
  }
  if (value.startDate && value.endDate && value.startDate > value.endDate) {
    ctx.addIssue({
      code: 'custom',
      path: ['endDate'],
      message: 'endDate must be on or after startDate.',
    })
  }
})

export const analyticsSqlColumnV1Schema = z.strictObject({
  name: z.string().min(1),
  type: z.string().min(1),
})

const analyticsSqlMetaShape = {
  rowCount: z.number().int().nonnegative(),
  truncated: z.boolean(),
  queryMs: z.number().nonnegative(),
  engine: z.literal('duckdb'),
  searchType: searchTypeSchema,
  requestedRange: analyticsSqlDateRangeV1Schema.nullable(),
  tables: z.array(z.string().min(1)),
  warnings: z.array(z.string()),
  importedDates: z.array(isoDateSchema).optional(),
}

export const analyticsSqlMetaV1Schema = z.strictObject(analyticsSqlMetaShape)

const analyticsSqlDataShape = {
  columns: z.array(analyticsSqlColumnV1Schema),
  rows: z.array(z.record(z.string(), z.unknown())),
  meta: analyticsSqlMetaV1Schema,
}

export const analyticsSqlDataV1Schema = z.strictObject(analyticsSqlDataShape)

export const analyticsSqlDataV1Schemas = defineResponseObject(analyticsSqlDataShape)

export const analyticsSqlSchemaQueryV1Schema = z.strictObject({
  searchType: searchTypeSchema.optional().describe('Search type to show dates and row counts for (default: web).'),
})

export const analyticsSqlSchemaColumnV1Schema = z.strictObject({
  name: z.string().min(1),
  type: z.string().min(1),
  description: z.string().optional(),
})

export const analyticsSqlSchemaTableV1Schema = z.strictObject({
  name: z.string().min(1),
  source: z.enum(['gsc', 'bing', 'generative-ai']),
  available: z.boolean(),
  grain: z.string().min(1),
  dateRange: analyticsSqlDateRangeV1Schema.nullable(),
  rowCount: z.number().int().nonnegative().nullable(),
  columns: z.array(analyticsSqlSchemaColumnV1Schema),
})

export const analyticsSqlSchemaMacroV1Schema = z.strictObject({
  name: z.string().min(1),
  signature: z.string().min(1),
  description: z.string().min(1),
})

const analyticsSqlSchemaDataShape = {
  tables: z.array(analyticsSqlSchemaTableV1Schema),
  macros: z.array(analyticsSqlSchemaMacroV1Schema),
  notes: z.array(z.string()),
}

export const analyticsSqlSchemaDataV1Schema = z.strictObject(analyticsSqlSchemaDataShape)

export const analyticsSqlSchemaDataV1Schemas = defineResponseObject(analyticsSqlSchemaDataShape)

export type AnalyticsSqlDateRangeV1 = z.infer<typeof analyticsSqlDateRangeV1Schema>
export type AnalyticsSqlRequestV1 = z.input<typeof analyticsSqlRequestV1Schema>
export type AnalyticsSqlParsedRequestV1 = z.output<typeof analyticsSqlRequestV1Schema>
export type AnalyticsSqlColumnV1 = z.infer<typeof analyticsSqlColumnV1Schema>
export type AnalyticsSqlMetaV1 = z.infer<typeof analyticsSqlMetaV1Schema>
export type AnalyticsSqlDataV1 = z.infer<typeof analyticsSqlDataV1Schemas.client>
export type AnalyticsSqlSchemaQueryV1 = z.input<typeof analyticsSqlSchemaQueryV1Schema>
export type AnalyticsSqlSchemaTableV1 = z.infer<typeof analyticsSqlSchemaTableV1Schema>
export type AnalyticsSqlSchemaMacroV1 = z.infer<typeof analyticsSqlSchemaMacroV1Schema>
export type AnalyticsSqlSchemaDataV1 = z.infer<typeof analyticsSqlSchemaDataV1Schemas.client>
