import type { Auth, GoogleSearchConsoleClient } from 'gscdump/client'
import type { Period, ResolvedAnalyticsRange } from 'gscdump/dates'
import type { Site } from 'gscdump/sites'
import { agentFeedbackContextSchema, OPEN_ITEMS_MAX, OPEN_MAX_DAYS, OPEN_TARGET_MAX_CHARS, OPEN_TARGETS_MAX, redactAgentFeedbackText } from '@gscdump/contracts'
import { MS_PER_DAY, toIsoDate } from 'gscdump/dates'
import { SearchTypes } from 'gscdump/query'
import { z } from 'zod'

export type { Auth, GoogleSearchConsoleClient, Period, ResolvedAnalyticsRange, Site }

// Zod schemas for MCP tool inputs

export const periodSchema = z.object({
  start: z.string().describe('Start date (YYYY-MM-DD)'),
  end: z.string().describe('End date (YYYY-MM-DD)'),
}).describe('Date range for the query')

export const siteUrlSchema = z.string().describe('Site, for example example.com. Scheme, www and case do not matter. The tool resolves it to the Search Console property.')

export const queryOptionsSchema = z.object({
  type: z.enum(SearchTypes).optional().describe('Data type'),
  dataState: z.enum(['final', 'all']).optional().describe('Data state: final (settled) or all (includes fresh)'),
  aggregationType: z.enum(['byPage', 'byProperty']).optional().describe('Aggregation: byPage or byProperty'),
}).optional()

// Handler context - what each handler receives
export interface HandlerContext {
  auth: Auth | null
  client: GoogleSearchConsoleClient
}

export interface MetricsRow {
  clicks: number
  impressions: number
  ctr: number
  position: number
  [key: string]: unknown
}

// Common input schemas
export const listSitesInput = z.object({})

export const listSitemapsInput = z.object({
  siteUrl: siteUrlSchema,
})

export const fetchAnalyticsInput = z.object({
  siteUrl: siteUrlSchema,
  period: periodSchema,
  comparePrevious: z.boolean().optional().describe('Include previous period comparison'),
  options: queryOptionsSchema,
})

export const fetchPageInput = z.object({
  siteUrl: siteUrlSchema,
  period: periodSchema,
  url: z.string().describe('Page URL to fetch details for'),
})

export const fetchKeywordInput = z.object({
  siteUrl: siteUrlSchema,
  period: periodSchema,
  keyword: z.string().describe('Keyword to fetch details for'),
})

export const inspectUrlInput = z.object({
  siteUrl: siteUrlSchema,
  inspectionUrl: z.string().describe('URL to inspect'),
})

export const requestIndexingInput = z.object({
  url: z.string().describe('URL to request indexing for'),
  type: z.enum(['URL_UPDATED', 'URL_DELETED']).optional().describe('Notification type'),
})

export const getIndexingStatusInput = z.object({
  url: z.string().describe('URL to get indexing status for'),
})

export const customQueryInput = z.object({
  siteUrl: siteUrlSchema,
  period: periodSchema,
  dimensions: z.array(z.enum(['date', 'query', 'page', 'country', 'device', 'searchAppearance'])).describe('Dimensions to group by'),
  rowLimit: z.number().optional().describe('Max rows (default 25000)'),
  options: queryOptionsSchema,
})

// Sitemap management inputs
export const sitemapInput = z.object({
  siteUrl: siteUrlSchema,
  feedpath: z.string().describe('Sitemap URL (e.g., https://example.com/sitemap.xml)'),
})

// Batch operation inputs
export const batchRequestIndexingInput = z.object({
  urls: z.array(z.string()).describe('URLs to request indexing for'),
  type: z.enum(['URL_UPDATED', 'URL_DELETED']).optional().describe('Notification type'),
  delayMs: z.number().optional().describe('Delay between requests in ms (default 100)'),
})

export const batchInspectUrlsInput = z.object({
  siteUrl: siteUrlSchema,
  urls: z.array(z.string()).describe('URLs to inspect'),
  delayMs: z.number().optional().describe('Delay between requests in ms (default 200)'),
})

// Reports
export const listReportsInput = z.object({})

export const runReportInput = z.object({
  siteUrl: siteUrlSchema,
  id: z.string().describe('Report ID supported by the live Google API. See list-reports.'),
  period: z.string().optional().describe('Window: 7d|28d|30d|90d|180d|365d|mtd|qtd|ytd|last-quarter|custom (default per report). Windows end on the newest final GSC date.'),
  comparison: z.string().optional().describe('Comparison: none|prev-period|yoy (default per report). yoy compares with the same weekdays 52 weeks earlier.'),
  start: z.string().optional().describe('Custom window start (YYYY-MM-DD). Implies period=custom.'),
  end: z.string().optional().describe('Custom window end (YYYY-MM-DD). Implies period=custom.'),
  prevStart: z.string().optional().describe('Override comparison-window start. Pass with prevEnd.'),
  prevEnd: z.string().optional().describe('Override comparison-window end. Pass with prevStart.'),
  maxFindings: z.number().optional().describe('Cap findings per section (per-report default ~5).'),
  minClicksChange: z.number().optional().describe('Minimum absolute click change for movers findings.'),
  target: z.string().optional().describe('Page URL or query for triage. This Report requires the local Store.'),
  targetKind: z.enum(['page', 'query']).optional().describe('Target kind for triage. Defaults to page.'),
  topic: z.string().optional().describe('Required for pre-publish: topic or URL slug to check.'),
  brandTerms: z.string().optional().describe('Brand report: comma-separated brand terms. Required without brandPattern.'),
  brandPattern: z.string().optional().describe('Brand report: a regex over the lowercased query, in the syntax RE2 and JavaScript share. When set, it decides brand and brandTerms is ignored.'),
})

function safeFeedbackMetadata(max: number): z.ZodString {
  return z.string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^\P{Cc}*$/u, 'must be a single line without control characters')
    .refine(value => redactAgentFeedbackText(value) === value, 'Use metadata without credentials, URLs, or email addresses.')
}

export const runSqlInput = z.object({
  sql: z.string().optional().describe('Read-only DuckDB SQL query (SELECT or WITH) over local Store views. Omit when schemaOnly is true.'),
  schemaOnly: z.boolean().optional().describe('When true, list local Store views, columns, date ranges, and macros without running a query.'),
  siteUrl: siteUrlSchema.optional(),
  searchType: z.enum(SearchTypes).optional().describe('Limit views to one search type. Omit to include all synced search types.'),
  limit: z.number().int().min(1).max(1000).optional().describe('Maximum rows to return (default 100, max 1000).'),
})

export type RunSqlInput = z.infer<typeof runSqlInput>

export const openInput = z.object({
  targets: z.array(z.string().trim().min(1).max(OPEN_TARGET_MAX_CHARS)).min(1).max(OPEN_ITEMS_MAX).describe(`1 to ${OPEN_TARGETS_MAX} targets (or up to ${OPEN_ITEMS_MAX} paths/URLs when "at" is set): "sites", "example.com", "example.com:clicks|daily|pages|queries|indexing|sitemaps|bing|tables[,k=v]", or a full Page URL "https://example.com/path".`),
  at: z.string().trim().min(1).max(OPEN_TARGET_MAX_CHARS).optional().describe('Optional list target such as "example.com:indexing" to look up exact paths/URLs supplied in targets.'),
  days: z.number().int().min(1).max(OPEN_MAX_DAYS).optional().describe(`Default window length in days (1 to ${OPEN_MAX_DAYS}, default 28).`),
  startDate: z.iso.date().optional().describe('Default inclusive start date (YYYY-MM-DD), paired with endDate.'),
  endDate: z.iso.date().optional().describe('Default inclusive end date (YYYY-MM-DD), paired with startDate.'),
  searchType: z.enum(SearchTypes).optional().describe('Search Console search type (default web).'),
})

export type OpenToolInput = z.infer<typeof openInput>

export const submitFeedbackInput = z.object({
  requestId: agentFeedbackContextSchema.shape.requestId.describe('Optional request ID from the failed tool call (1 to 128 characters).'),
  parentRequestId: agentFeedbackContextSchema.shape.parentRequestId.describe('Optional parent request ID for nested workflows (1 to 128 characters).'),
  workflowId: agentFeedbackContextSchema.shape.workflowId.describe('Optional correlation ID for the workflow (1 to 128 characters).'),
  origin: agentFeedbackContextSchema.shape.origin.describe('Optional hostname origin label without scheme or path (1 to 253 characters).'),
  product: agentFeedbackContextSchema.shape.product.describe('Optional product identifier (1 to 64 characters, for example gscdump).'),
  surface: agentFeedbackContextSchema.shape.surface.describe('Optional integration surface: cli, mcp, api, skill, or browser.'),
  skillDigest: agentFeedbackContextSchema.shape.skillDigest.describe('Optional 64-character lowercase hex SHA-256 digest of the active skill.'),
  skillVersion: agentFeedbackContextSchema.shape.skillVersion.describe('Optional version string of the active skill (1 to 64 characters).'),
  operation: safeFeedbackMetadata(200).describe('MCP tool, command, or operation name where the issue occurred (1 to 200 characters, single line without credentials, URLs, or email addresses).'),
  comment: z.string().trim().min(1).max(2000).describe('Sanitized description with expected behavior, actual behavior, and workaround (1 to 2000 characters).'),
  agent: safeFeedbackMetadata(100).describe('Name of the calling agent or client (1 to 100 characters, single line without credentials, URLs, or email addresses).'),
  intent: z.enum(['bug', 'improvement']).default('bug').describe('Report category: bug or improvement (default: bug).'),
})

export type SubmitFeedbackInput = z.infer<typeof submitFeedbackInput>

// Helper to convert zod period to gscdump Period
export function toPeriod(input: z.infer<typeof periodSchema>): Period {
  return { start: input.start, end: input.end }
}

// Helper to create ResolvedAnalyticsRange
export function toAnalyticsRange(period: Period, comparePrevious?: boolean): ResolvedAnalyticsRange {
  if (!comparePrevious)
    return { period }

  const start = new Date(period.start as string)
  const end = new Date(period.end as string)
  const days = Math.ceil((end.getTime() - start.getTime()) / MS_PER_DAY)

  const prevEnd = new Date(start.getTime() - MS_PER_DAY)
  const prevStart = new Date(prevEnd.getTime() - days * MS_PER_DAY)

  return {
    period,
    prevPeriod: {
      start: toIsoDate(prevStart),
      end: toIsoDate(prevEnd),
    },
  }
}
