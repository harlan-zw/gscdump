import { z } from 'zod'
import { defineResponseObject } from './http-core'

const windowQuery = {
  startDate: z.iso.date(),
  endDate: z.iso.date(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
}
function withinWindow(value: { startDate: string, endDate: string }): boolean {
  return value.endDate >= value.startDate
    && Date.parse(value.endDate) - Date.parse(value.startDate) <= 366 * 86_400_000
}
const windowError = { message: 'The date range must be ordered and span at most 366 days.', path: ['endDate'] }

export const bingDataQueryV1Schema = z.strictObject({
  dataset: z.enum(['traffic', 'pages', 'keywords', 'crawl']),
  ...windowQuery,
}).refine(withinWindow, windowError)

export const bingTotalsSortSchema = z.enum(['clicks', 'impressions', 'ctr', 'position'])
export const bingTotalsDirectionSchema = z.enum(['asc', 'desc'])
export const bingTotalsFacetSchema = z.strictObject({
  op: z.enum(['regex', 'notRegex']),
  value: z.string().min(1).max(2000),
})
export type BingTotalsSort = z.infer<typeof bingTotalsSortSchema>
export type BingTotalsDirection = z.infer<typeof bingTotalsDirectionSchema>
export type BingTotalsFacet = z.infer<typeof bingTotalsFacetSchema>

const BING_TOTALS_MAX_FACETS = 10

function isValidRegex(pattern: string): boolean {
  try {
    // eslint-disable-next-line no-new
    new RegExp(pattern, 'i')
    return true
  }
  catch {
    return false
  }
}

export function parseBingTotalsFacets(raw: string): BingTotalsFacet[] | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  }
  catch {
    return null
  }
  const result = z.array(bingTotalsFacetSchema).max(BING_TOTALS_MAX_FACETS).safeParse(parsed)
  if (!result.success)
    return null
  if (!result.data.every(facet => isValidRegex(facet.value)))
    return null
  return result.data
}

export function encodeBingTotalsFacets(facets: readonly BingTotalsFacet[]): string {
  return JSON.stringify(facets)
}

/** One keyword or Page per row, summed across the date range, optionally filtered, sorted, and compared. */
export const bingDataTotalsQueryV1Schema = z.strictObject({
  dataset: z.enum(['pages', 'keywords']),
  ...windowQuery,
  sort: bingTotalsSortSchema.optional(),
  direction: bingTotalsDirectionSchema.optional(),
  search: z.string().trim().min(1).max(200).optional(),
  facets: z.string().min(2).max(8000).refine(value => parseBingTotalsFacets(value) !== null, {
    message: 'Facets must be a JSON array of up to 10 valid regex filters.',
  }).optional(),
  compareStartDate: z.iso.date().optional(),
  compareEndDate: z.iso.date().optional(),
})
  .refine(withinWindow, windowError)
  .refine(
    value => (value.compareStartDate === undefined) === (value.compareEndDate === undefined),
    { message: 'compareStartDate and compareEndDate must be provided together.', path: ['compareEndDate'] },
  )
  .refine(
    value => !value.compareStartDate || !value.compareEndDate || withinWindow({ startDate: value.compareStartDate, endDate: value.compareEndDate }),
    { message: 'The comparison date range must be ordered and span at most 366 days.', path: ['compareEndDate'] },
  )

const observed = {
  observedAt: z.iso.datetime(),
  providerStartDate: z.iso.date().nullable(),
  providerEndDate: z.iso.date().nullable(),
}
const missing = defineResponseObject({ _tag: z.literal('missing') })
const ready = defineResponseObject({ _tag: z.literal('ready'), ...observed })
const unavailable = defineResponseObject({
  _tag: z.literal('unavailable'),
  ...observed,
  observedAt: z.iso.datetime().nullable(),
  lastAttemptAt: z.iso.datetime(),
  reason: z.string().min(1),
})
const sync = {
  producer: z.discriminatedUnion('_tag', [missing.producer, ready.producer, unavailable.producer]),
  client: z.discriminatedUnion('_tag', [missing.client, ready.client, unavailable.client]),
}
const pagination = defineResponseObject({
  total: z.number().int().nonnegative(),
  limit: z.number().int().min(1).max(500),
  offset: z.number().int().nonnegative(),
  hasMore: z.boolean(),
})
const traffic = defineResponseObject({ date: z.iso.date(), clicks: z.number().nonnegative(), impressions: z.number().nonnegative() })
const positions = { averageClickPosition: z.number().nonnegative().nullable(), averageImpressionPosition: z.number().nonnegative().nullable() }
const pages = defineResponseObject({ ...traffic.producer.shape, page: z.url(), ...positions })
const keywords = defineResponseObject({ ...traffic.producer.shape, keyword: z.string(), ...positions })
const count = z.number().int().nonnegative()
const crawl = defineResponseObject({
  date: z.iso.date(),
  crawledPages: count,
  inIndex: count,
  inLinks: count,
  crawlErrors: count,
  blockedByRobotsTxt: count,
  containsMalware: count,
  code2xx: count,
  code301: count,
  code302: count,
  code4xx: count,
  code5xx: count,
  allOtherCodes: count,
  connectionTimeout: count.nullable(),
  dnsFailures: count.nullable(),
})
function dataset<const D extends string, const S extends string, R extends z.ZodRawShape>(
  name: D,
  semantics: S,
  rows: ReturnType<typeof defineResponseObject<R>>,
): ReturnType<typeof defineResponseObject<{
  searchEngine: z.ZodLiteral<'bing'>
  siteUrl: z.ZodURL
  dataset: z.ZodLiteral<D>
  semantics: z.ZodLiteral<S>
  sync: typeof sync.producer
  rows: z.ZodArray<z.ZodObject<R>>
  pagination: typeof pagination.producer
}>> {
  const common = { searchEngine: z.literal('bing'), siteUrl: z.url(), dataset: z.literal(name), semantics: z.literal(semantics) }
  return defineResponseObject({ ...common, sync: sync.producer, rows: z.array(rows.producer), pagination: pagination.producer }, { ...common, sync: sync.client, rows: z.array(rows.client), pagination: pagination.client })
}
const datasets = [dataset('traffic', 'site-totals', traffic), dataset('pages', 'ranked-pages', pages), dataset('keywords', 'ranked-keywords', keywords), dataset('crawl', 'crawl-statistics', crawl)] as const
export const bingDataV1Schemas = {
  producer: z.discriminatedUnion('dataset', [datasets[0].producer, datasets[1].producer, datasets[2].producer, datasets[3].producer]),
  client: z.discriminatedUnion('dataset', [datasets[0].client, datasets[1].client, datasets[2].client, datasets[3].client]),
}
export type BingDataV1 = z.infer<typeof bingDataV1Schemas.producer>
export type BingDataQueryV1 = z.infer<typeof bingDataQueryV1Schema>

const metrics = { clicks: z.number().nonnegative(), impressions: z.number().nonnegative() }
const prevMetrics = {
  prevClicks: z.number().nonnegative().optional(),
  prevImpressions: z.number().nonnegative().optional(),
  prevAverageClickPosition: z.number().nonnegative().nullable().optional(),
  prevAverageImpressionPosition: z.number().nonnegative().nullable().optional(),
}
/** Clicks and impressions summed over every row in the date range, not only the rows on this page. */
const windowTotals = defineResponseObject(metrics)
const pageTotals = defineResponseObject({ page: z.url(), ...metrics, ...positions, ...prevMetrics })
const keywordTotals = defineResponseObject({ keyword: z.string(), ...metrics, ...positions, ...prevMetrics })
function totalsDataset<const D extends string, const S extends string, R extends z.ZodRawShape>(
  name: D,
  semantics: S,
  rows: ReturnType<typeof defineResponseObject<R>>,
): ReturnType<typeof defineResponseObject<{
  searchEngine: z.ZodLiteral<'bing'>
  siteUrl: z.ZodURL
  dataset: z.ZodLiteral<D>
  semantics: z.ZodLiteral<S>
  sync: typeof sync.producer
  totals: typeof windowTotals.producer
  prevTotals: z.ZodOptional<typeof windowTotals.producer>
  rows: z.ZodArray<z.ZodObject<R>>
  pagination: typeof pagination.producer
}>> {
  const common = { searchEngine: z.literal('bing'), siteUrl: z.url(), dataset: z.literal(name), semantics: z.literal(semantics) }
  return defineResponseObject(
    { ...common, sync: sync.producer, totals: windowTotals.producer, prevTotals: windowTotals.producer.optional(), rows: z.array(rows.producer), pagination: pagination.producer },
    { ...common, sync: sync.client, totals: windowTotals.client, prevTotals: windowTotals.client.optional(), rows: z.array(rows.client), pagination: pagination.client },
  )
}
const totalsDatasets = [totalsDataset('pages', 'ranked-page-totals', pageTotals), totalsDataset('keywords', 'ranked-keyword-totals', keywordTotals)] as const
/**
 * One row per keyword or Page, summed across the date range. `pagination.total`
 * counts the distinct keywords or Pages. Bing reports ranked rows, so these
 * totals are not complete Site totals.
 */
export const bingDataTotalsV1Schemas = {
  producer: z.discriminatedUnion('dataset', [totalsDatasets[0].producer, totalsDatasets[1].producer]),
  client: z.discriminatedUnion('dataset', [totalsDatasets[0].client, totalsDatasets[1].client]),
}
export type BingDataTotalsV1 = z.infer<typeof bingDataTotalsV1Schemas.producer>
export type BingDataTotalsQueryV1 = z.infer<typeof bingDataTotalsQueryV1Schema>
