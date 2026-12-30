import type { RealtimeV1Schemas } from './realtime'
import { z } from 'zod'
import { siteHoldReasonSchema } from '../entitlements'
import { legacyHistoryNoticeSchema } from '../legacy-history'
import {
  accountNextActions,
  accountStatuses,
  analyticsNextActions,
  analyticsStatuses,
  indexingNextActions,
  indexingStatuses,
  lifecycleErrorCodes,
  propertyNextActions,
  propertyStatuses,
  querySourceModes,
  sitemapNextActions,
  sitemapStatuses,
} from '../onboarding'
import { GSC_SEARCH_TYPES } from '../search-types'
import { siteDataStatesV1Schemas } from '../site-data-state'
import { siteVersionIdentityResponseSchema } from '../site-version'
import { defineAnswerMeta, defineResponseObject, defineSuccessResponse } from './http-core'
import { createRealtimeV1Schemas } from './realtime'
import { GSCDUMP_HTTP_V1_VERSION } from './version'

export interface NormalizedFilterV1 {
  _filters: Array<{
    dimension: string
    operator: string
    expression: string
    expression2?: string
  }>
  _nestedGroups?: NormalizedFilterV1[]
  _groupType?: 'and' | 'or'
  /** Type-level marker the `gscdump/query` operators emit; `{}` at runtime and ignored. */
  _constraints?: object
}

export const GSCDUMP_V1_ANALYTICS_DIMENSIONS = [
  'page',
  'query',
  'brandedClassification',
  'queryCanonical',
  'country',
  'device',
  'date',
  'searchAppearance',
  'hour',
] as const

// The nested producer/client pair is intentionally inferred from one field definition.
// eslint-disable-next-line ts/explicit-function-return-type
function lifecycleResponseSchemas(ids: RealtimeV1Schemas) {
  const progress = defineResponseObject({
    completed: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
    percent: z.number().min(0).max(100),
  })
  const latestError = defineResponseObject({
    code: z.enum(lifecycleErrorCodes),
    message: z.string(),
    retryable: z.boolean(),
  })
  const account = defineResponseObject({
    status: z.enum(accountStatuses),
    grantedScopes: z.array(z.string()),
    missingScopes: z.array(z.string()),
    nextAction: z.enum(accountNextActions),
  })
  const property = defineResponseObject({
    status: z.enum(propertyStatuses),
    nextAction: z.enum(propertyNextActions),
  })
  const syncedRange = defineResponseObject({
    oldest: z.iso.date().nullable(),
    newest: z.iso.date().nullable(),
  })
  const analytics = defineResponseObject(
    {
      status: z.enum(analyticsStatuses),
      progress: progress.producer,
      queryable: z.boolean(),
      sourceMode: z.enum(querySourceModes),
      syncedRange: syncedRange.producer,
      nextAction: z.enum(analyticsNextActions),
    },
    {
      status: z.enum(analyticsStatuses),
      progress: progress.client,
      queryable: z.boolean(),
      sourceMode: z.enum(querySourceModes),
      syncedRange: syncedRange.client,
      nextAction: z.enum(analyticsNextActions),
    },
  )
  const sitemaps = defineResponseObject({
    status: z.enum(sitemapStatuses),
    discoveredCount: z.number().int().nonnegative(),
    nextAction: z.enum(sitemapNextActions),
  })
  const indexing = defineResponseObject(
    {
      status: z.enum(indexingStatuses),
      eligible: z.boolean(),
      reason: z.string().nullable(),
      progress: progress.producer,
      nextAction: z.enum(indexingNextActions),
    },
    {
      status: z.enum(indexingStatuses),
      eligible: z.boolean(),
      reason: z.string().nullable(),
      progress: progress.client,
      nextAction: z.enum(indexingNextActions),
    },
  )
  const site = defineResponseObject(
    {
      siteId: ids.publicSiteId,
      externalSiteId: z.string().nullable(),
      requestedUrl: z.string().min(1),
      gscPropertyUrl: z.string().nullable(),
      permissionLevel: z.string().nullable(),
      property: property.producer,
      analytics: analytics.producer,
      sitemaps: sitemaps.producer,
      indexing: indexing.producer,
      hold: siteHoldReasonSchema.nullable(),
      registration: siteVersionIdentityResponseSchema.optional(),
      dataStates: siteDataStatesV1Schemas.producer.optional(),
      latestError: latestError.producer.nullable(),
      updatedAt: z.iso.datetime(),
    },
    {
      siteId: ids.publicSiteId,
      externalSiteId: z.string().nullable(),
      requestedUrl: z.string().min(1),
      gscPropertyUrl: z.string().nullable(),
      permissionLevel: z.string().nullable(),
      property: property.client,
      analytics: analytics.client,
      sitemaps: sitemaps.client,
      indexing: indexing.client,
      // A host older than contracts 4.7.0 sends no `hold`; read it as not held.
      hold: siteHoldReasonSchema.nullable().default(null),
      // The registration `partner.sites.registered_host.identity.get` answers.
      // Absent when the host sends none: an older host, a user key, or a Site
      // whose identity read would refuse. Read the identity operation then.
      registration: siteVersionIdentityResponseSchema.optional(),
      // Absent from a host that predates Site data states. Read the older
      // fields through `resolveSiteDataStates` in `@gscdump/sdk/lifecycle` then.
      dataStates: siteDataStatesV1Schemas.client.optional(),
      latestError: latestError.client.nullable(),
      updatedAt: z.iso.datetime(),
    },
  )
  return defineResponseObject(
    {
      userId: ids.publicUserId,
      partnerId: ids.publicPartnerId.nullable(),
      currentTeamId: ids.publicTeamId.nullable(),
      account: account.producer,
      sites: z.array(site.producer),
    },
    {
      userId: ids.publicUserId,
      partnerId: ids.publicPartnerId.nullable(),
      currentTeamId: ids.publicTeamId.nullable(),
      account: account.client,
      sites: z.array(site.client),
    },
  )
}

// The exact inferred return keeps query definitions tied to their runtime schemas.
// eslint-disable-next-line ts/explicit-function-return-type
export function createGscdumpV1BrowserSchemas(
  realtimeSchemas: RealtimeV1Schemas = createRealtimeV1Schemas(),
) {
  const partnerResponseMeta = defineResponseObject({
    requestId: realtimeSchemas.publicRequestId,
    surface: z.literal('partner'),
    version: z.literal(GSCDUMP_HTTP_V1_VERSION),
  })
  const lifecycleResponse = defineSuccessResponse(
    lifecycleResponseSchemas(realtimeSchemas),
    partnerResponseMeta,
  )
  const keywordEnrichmentRequest = z.strictObject({
    keywords: z.array(z.string().min(1)).min(1).max(500),
  })
  const keywordEnrichmentResponse = defineSuccessResponse(defineResponseObject({
    metrics: z.record(z.string(), z.object({
      difficulty: z.number().nullable(),
      searchVolume: z.number().nullable(),
      cpc: z.number().nullable(),
    }).loose()),
  }), partnerResponseMeta)

  const dimensions = GSCDUMP_V1_ANALYTICS_DIMENSIONS
  const metrics = ['clicks', 'impressions', 'ctr', 'position'] as const
  const filterDimension = z.enum([...dimensions, ...metrics, 'searchType'])
  const singleExpressionFilterOperators = [
    'equals',
    'notEquals',
    'contains',
    'notContains',
    'includingRegex',
    'excludingRegex',
    'gte',
    'gt',
    'lte',
    'lt',
    'metricGte',
    'metricGt',
    'metricLte',
    'metricLt',
    'topLevel',
  ] as const
  const leafDimension = filterDimension.describe('Dimension, metric, or searchType to compare.')
  const normalizedFilterLeaf = z.union([
    z.strictObject({
      dimension: leafDimension,
      operator: z.enum(singleExpressionFilterOperators).describe('How to compare. Use a metric operator, such as metricGte, for a metric.'),
      expression: z.string().describe('Value to compare with, as text.'),
    }),
    z.strictObject({
      dimension: leafDimension,
      operator: z.enum(['between', 'metricBetween']).describe('A range that includes both ends. Use metricBetween for a metric.'),
      expression: z.string().describe('Lower end of the range, as text.'),
      expression2: z.string().describe('Upper end of the range, as text.'),
    }),
  ])
  // `_constraints` is the marker every `gscdump/query` operator emits, so a
  // builder filter passes as it is. It carries no query meaning.
  const filterConstraints = z.strictObject({}).optional().describe('Not used. The query builder adds it.')
  const groupType = z.enum(['and', 'or']).optional().describe('How to join the conditions of this group: and (default), or or. An or group takes dimension conditions only.')
  // Both generics: with only the output named, zod leaves the input `unknown`,
  // and the SDK would type-check any value as a rows filter.
  const normalizedFilter: z.ZodType<NormalizedFilterV1, NormalizedFilterV1> = z.lazy(() => z.union([
    z.strictObject({
      _filters: z.array(normalizedFilterLeaf).min(1).describe('Conditions of this group.'),
      _nestedGroups: z.array(normalizedFilter).optional().describe('Groups inside this group.'),
      _groupType: groupType,
      _constraints: filterConstraints,
    }),
    z.strictObject({
      _filters: z.array(normalizedFilterLeaf).max(0).describe('Conditions of this group.'),
      _nestedGroups: z.array(normalizedFilter).min(1).describe('Groups inside this group.'),
      _groupType: groupType,
      _constraints: filterConstraints,
    }),
  ]))
  const analyticsRowsRequest = z.strictObject({
    source: z.literal('live').optional(),
    dimensions: z.array(z.enum(dimensions)).min(1),
    metrics: z.array(z.enum(metrics)).optional(),
    filter: normalizedFilter.optional(),
    prefilter: normalizedFilter.optional(),
    orderBy: z.strictObject({
      column: z.enum([...metrics, 'date']),
      dir: z.enum(['asc', 'desc']),
    }).optional(),
    rowLimit: z.number().int().positive().max(25_000).optional(),
    startRow: z.number().int().nonnegative().optional(),
    dataState: z.enum(['final', 'all', 'hourly_all']).optional(),
    aggregationType: z.enum(['auto', 'byPage', 'byProperty', 'byNewsShowcasePanel']).optional(),
    searchType: z.enum(GSC_SEARCH_TYPES).optional(),
  })
  const analyticsRowData = defineResponseObject({
    rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))),
  })
  const analyticsMeta = defineAnswerMeta({
    requestId: realtimeSchemas.publicRequestId,
    surface: z.literal('analytics'),
    version: z.literal(GSCDUMP_HTTP_V1_VERSION),
    sourceName: z.string().min(1),
    sourceKind: z.enum(['row', 'sql']),
    queryMs: z.number().nonnegative(),
    legacyHistory: legacyHistoryNoticeSchema.optional(),
    warnings: z.array(z.string()).optional(),
  })

  return {
    analyticsRowsRequest,
    analyticsRowsResponse: defineSuccessResponse(analyticsRowData, analyticsMeta),
    keywordEnrichmentRequest,
    keywordEnrichmentResponse,
    lifecycleResponse,
    ticketRequest: realtimeSchemas.ticketRequest,
    ticketResponse: realtimeSchemas.ticketResponseClient,
  }
}
