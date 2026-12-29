import type { GscSearchType } from './search-types'
import { z } from 'zod'
import { siteHoldReasonSchema, userAllowanceNoticeDataSchema } from './entitlements'
import { coverageStatesPointSchema, indexingCaptureSchema } from './indexing-coverage'
import { legacyHistoryNoticeSchema } from './legacy-history'
import {
  accountNextActions,
  accountStatuses,
  analyticsNextActions,
  analyticsStatuses,
  GSCDUMP_ONBOARDING_CONTRACT_VERSION,
  indexingNextActions,
  indexingStatuses,
  lifecycleErrorCodes,
  propertyNextActions,
  propertyStatuses,
  querySourceModes,
  sitemapNextActions,
  sitemapStatuses,
} from './onboarding'
import { GENERATIVE_AI_TABLES, GSC_SEARCH_TYPES } from './search-types'
import {
  CANONICAL_WEBHOOK_EVENTS,
  WEBHOOK_CONTRACT_VERSION,
} from './webhook-constants'

const unknownRecord = z.record(z.string(), z.unknown())

/** Validates untrusted GSC Search Type input before Engine routing. */
export const searchTypeSchema = z.enum(GSC_SEARCH_TYPES)

/**
 * Per-slice capability facts, wire-schema-adjacent to {@link searchTypeSchema}.
 * Discover and Google News are surfaced from GSC without the query/position
 * dimensions Web exposes — Discover has no `query`/`position`/`device`/`country`
 * breakdown at all, and Google News only reports clicks/impressions.
 *
 * - `queries`: the slice exposes per-query rows.
 * - `dimensions`: the slice exposes country/device facets (Web-family only).
 *
 * Consumers use this to hide inapplicable metric columns and dimension filters
 * per type instead of re-encoding these domain facts locally.
 */
export const SEARCH_TYPE_CAPABILITIES: Record<GscSearchType, { queries: boolean, dimensions: boolean }> = {
  web: { queries: true, dimensions: true },
  webMultimodal: { queries: false, dimensions: true },
  image: { queries: true, dimensions: true },
  video: { queries: true, dimensions: true },
  news: { queries: true, dimensions: true },
  discover: { queries: false, dimensions: false },
  googleNews: { queries: false, dimensions: false },
}

/** Whether the slice exposes per-query rows (query/position breakdowns). */
export function searchTypeSupportsQueries(searchType: GscSearchType): boolean {
  return SEARCH_TYPE_CAPABILITIES[searchType].queries
}

/** Whether the slice exposes country/device facets (Web-family slices only). */
export function searchTypeSupportsDimensions(searchType: GscSearchType): boolean {
  return SEARCH_TYPE_CAPABILITIES[searchType].dimensions
}

export const builderStateSchema = z.object({
  searchType: searchTypeSchema.optional(),
}).loose()

export const gscComparisonFilterSchema = z.enum(['new', 'lost', 'improving', 'declining'])

/**
 * Order for a comparison read, applied to the joined rows before the row cap.
 * `clicksChange` is current clicks minus previous clicks, so `asc` keeps the
 * biggest losers and `desc` the biggest gainers, whatever their current clicks.
 * Without it, a comparison read caps rows in the current window's order.
 */
export const gscComparisonOrderBySchema = z.strictObject({
  column: z.enum(['clicksChange']),
  dir: z.enum(['asc', 'desc']),
})

export const gscApiRangeSchema = z.object({
  start: z.string(),
  end: z.string(),
})

export const countryRowSchema = z.object({
  country: z.string(),
  clicks: z.number(),
  impressions: z.number(),
  sum_position: z.number(),
}).loose()

export const countriesResponseSchema = z.object({
  rows: z.array(countryRowSchema),
  range: gscApiRangeSchema,
  generatedAt: z.string(),
  source: z.enum(['gsc-api', 'engine']),
}).loose()

export const searchAppearanceRowSchema = z.object({
  searchAppearance: z.string(),
  clicks: z.number(),
  impressions: z.number(),
  sum_position: z.number(),
}).loose()

export const searchAppearanceResponseSchema = z.object({
  rows: z.array(searchAppearanceRowSchema),
  range: gscApiRangeSchema,
  generatedAt: z.string(),
  source: z.enum(['gsc-api', 'engine']),
}).loose()

export const siteListItemSchema = z.object({
  id: z.string(),
  label: z.string(),
  hostname: z.string(),
  propertyType: z.enum(['domain', 'url-prefix']),
  readBackend: z.enum(['d1', 'r2']).optional(),
}).loose()

/** Adaptive recheck schedule shape — must match `ScheduleState` in types.ts. */
export const scheduleStateSchema = z.object({
  nextAt: z.number(),
  consecutiveUnchanged: z.number(),
  policyVersion: z.number(),
}).loose()

/**
 * `raw` extension on inspection records. JSON-encoded `string | null`
 * fields surface unchanged from D1; consumers parse on read. `.loose()`
 * preserves forward-compatibility for fields added without a contract bump.
 */
export const inspectionRecordRawSchema = z.object({
  schedule: scheduleStateSchema.optional(),
  nextCheckAfter: z.number().optional(),
  priority: z.enum(['high', 'medium', 'low', 'critical', 'elevated', 'normal', 'dormant']).optional(),
  sitemaps: z.string().nullable().optional(),
  referringUrls: z.string().nullable().optional(),
  crawlingUserAgent: z.string().nullable().optional(),
  mobileIssues: z.string().nullable().optional(),
  richResultsItems: z.string().nullable().optional(),
  inspectionResultLink: z.string().nullable().optional(),
}).loose()

export const inspectionHistoryRecordSchema = z.object({
  url: z.string(),
  inspectedAt: z.string(),
  indexStatus: z.string().optional(),
  lastCrawlTime: z.string().optional(),
  googleCanonical: z.string().optional(),
  userCanonical: z.string().optional(),
  coverageState: z.string().optional(),
  robotsTxtState: z.string().optional(),
  indexingState: z.string().optional(),
  pageFetchState: z.string().optional(),
  mobileUsabilityVerdict: z.string().optional(),
  richResultsVerdict: z.string().optional(),
  raw: inspectionRecordRawSchema.optional(),
}).loose()

export const inspectionHistoryResponseSchema = z.object({
  url: z.string().nullable(),
  records: z.array(inspectionHistoryRecordSchema),
}).loose()

export const inspectionIndexSchema = z.object({
  version: z.literal(1),
  records: z.record(z.string(), inspectionHistoryRecordSchema),
}).loose()

export const rollupEnvelopeSchema = z.object({
  version: z.literal(1),
  id: z.string(),
  builtAt: z.number(),
  windowDays: z.number().nullable(),
  payload: z.unknown(),
}).loose()

export const gscRowQueryMetaSchema = z.object({
  sourceName: z.string(),
  sourceKind: z.enum(['row', 'sql']),
  queryMs: z.number(),
  legacyHistory: legacyHistoryNoticeSchema.optional(),
  warnings: z.array(z.string()).optional(),
}).loose()

export const gscRowQueryResponseSchema = z.object({
  rows: z.array(unknownRecord),
  meta: gscRowQueryMetaSchema,
}).loose()

export const canonicalDifferenceKindSchema = z.enum([
  'none',
  'formatting',
  'path',
  'cross_domain',
])

export const indexingUrlRowSchema = z.object({
  url: z.string(),
  issueType: z.string().nullable().optional(),
  verdict: z.string().nullable(),
  coverageState: z.string().nullable(),
  indexingState: z.string().nullable(),
  robotsTxtState: z.string().nullable(),
  pageFetchState: z.string().nullable(),
  lastCrawlTime: z.string().nullable(),
  crawlingUserAgent: z.string().nullable(),
  userCanonical: z.string().nullable(),
  googleCanonical: z.string().nullable(),
  canonicalMismatchKind: canonicalDifferenceKindSchema,
  sitemaps: z.array(z.string()).nullable(),
  referringUrls: z.array(z.string()).nullable(),
  mobileVerdict: z.string().nullable(),
  mobileIssues: z.array(z.unknown()).nullable(),
  richResultsVerdict: z.string().nullable(),
  richResultsItems: z.array(z.unknown()).nullable(),
  inspectionResultLink: z.string().nullable(),
  firstCheckedAt: z.string(),
  lastCheckedAt: z.string(),
  checkCount: z.number(),
}).loose()

export const indexingUrlsResponseSchema = z.object({
  urls: z.array(indexingUrlRowSchema),
  pagination: z.object({
    total: z.number(),
    limit: z.number(),
    offset: z.number(),
    hasMore: z.boolean(),
  }).loose(),
  meta: z.object({
    siteUrl: z.string(),
    // Authoritative GSC property identifier (`sc-domain:host` or URL-prefix) for
    // Search Console deep-links. Optional for back-compat with older responses.
    gscPropertyUrl: z.string().optional(),
    status: z.string(),
    issue: z.string().nullable(),
  }).loose(),
}).loose()

export const GSCDUMP_INDEXING_TRANSITION_FIELDS = [
  'indexStatus',
  'coverageState',
  'robotsTxtState',
  'indexingState',
  'pageFetchState',
  'googleCanonical',
] as const

export const gscdumpIndexingTransitionFieldSchema = z.enum(GSCDUMP_INDEXING_TRANSITION_FIELDS)

export const indexingIssueSchema = z.object({
  type: z.string(),
  label: z.string(),
  severity: z.enum(['error', 'warning', 'info']),
  count: z.number(),
  description: z.string(),
  fix: z.string(),
}).loose()

const indexingStageCountSchema = z.number().int().nonnegative()

const indexingDiagnosticsStagesSchema = z.looseObject({
  inspected: indexingStageCountSchema,
  crawled: indexingStageCountSchema,
  indexable: indexingStageCountSchema,
  indexed: indexingStageCountSchema,
})

export const indexingDiagnosticsSchema = z.object({
  summary: z.object({
    totalUrls: z.number(),
    indexed: z.number(),
    indexedPercent: z.number(),
  }).loose(),
  issues: z.array(indexingIssueSchema),
  samples: z.record(z.string(), z.array(indexingUrlRowSchema)).optional(),
  // Optional so a client can still read a host deployed before this field.
  stages: indexingDiagnosticsStagesSchema.optional(),
  // Optional only so a client can still read a host deployed before this field.
  capture: indexingCaptureSchema.optional(),
  meta: z.object({ siteUrl: z.string() }).loose(),
}).loose()

export const indexingInspectRequestSchema = z.object({
  urls: z.array(z.string().url()).min(1).max(10),
})

export const indexingInspectResultSchema = z.object({
  url: z.string(),
  verdict: z.string().nullable(),
  coverageState: z.string().nullable(),
  indexingState: z.string().nullable(),
  robotsTxtState: z.string().nullable(),
  pageFetchState: z.string().nullable(),
  lastCrawlTime: z.string().nullable(),
  crawlingUserAgent: z.string().nullable(),
  userCanonical: z.string().nullable(),
  googleCanonical: z.string().nullable(),
  sitemaps: z.string().nullable(),
  referringUrls: z.string().nullable(),
  mobileVerdict: z.string().nullable(),
  mobileIssues: z.string().nullable(),
  richResultsVerdict: z.string().nullable(),
  richResultsItems: z.string().nullable(),
  inspectionResultLink: z.string().nullable(),
}).loose()

export const indexingInspectResponseSchema = z.object({
  siteId: z.string(),
  rateLimit: z.object({
    reserved: z.number(),
    remaining: z.number(),
    limit: z.number(),
  }).loose(),
  results: z.array(indexingInspectResultSchema),
  errors: z.array(z.object({ url: z.string(), error: z.string() }).loose()),
  skipped: z.array(z.object({ url: z.string(), reason: z.string() }).loose()),
}).loose()

export const indexingInspectRateLimitedSchema = z.object({
  error: z.literal('rate_limited'),
  message: z.string(),
  rateLimit: z.object({
    reserved: z.literal(0),
    remaining: z.literal(0),
    limit: z.number(),
  }).loose(),
  retryAfterSeconds: z.number(),
}).loose()

export const indexingInspectAnyResponseSchema = z.union([
  indexingInspectResponseSchema,
  indexingInspectRateLimitedSchema,
])

export const sitemapChangesTruncationReasonSchema = z.enum([
  'scan_limit',
  'added_limit',
  'removed_limit',
  'updated_limit',
  'history_unavailable',
])

export const sitemapChangesCompletenessSchema = z.discriminatedUnion('_tag', [
  z.object({
    _tag: z.literal('complete'),
    scannedUrls: z.number().int().nonnegative(),
  }).loose(),
  z.object({
    _tag: z.literal('truncated'),
    scannedUrls: z.number().int().nonnegative(),
    reasons: z.array(sitemapChangesTruncationReasonSchema).min(1),
    historyAvailableFrom: z.number().int().nonnegative().optional(),
    /** The scan hit its wall-clock budget. Reasons still name what the result lacks. */
    timed_out: z.literal(true).optional(),
    limits: z.object({
      scannedUrls: z.number().int().positive(),
      added: z.number().int().positive(),
      removed: z.number().int().positive(),
      updated: z.number().int().positive(),
    }).loose(),
  }).loose(),
])

export const sitemapChangesResponseSchema = z.object({
  added: z.array(z.object({
    url: z.string(),
    sitemap: z.string(),
    firstSeenAt: z.number(),
  }).loose()),
  removed: z.array(z.object({
    url: z.string(),
    sitemap: z.string(),
    removedAt: z.number(),
  }).loose()),
  summary: z.object({
    totalAdded: z.number(),
    totalRemoved: z.number(),
    totalUpdated: z.number(),
    period: z.object({ days: z.number() }),
  }).loose(),
  completeness: sitemapChangesCompletenessSchema,
}).loose()

export const sourceInfoResponseSchema = z.object({
  name: z.string(),
  kind: z.enum(['row', 'sql']),
  capabilities: z.object({ attachedTables: z.boolean().optional() }).loose(),
  supportedAnalyzerIds: z.array(z.string()),
  browserAttachEligible: z.boolean(),
  identityAttrs: unknownRecord.nullable().optional(),
}).loose()

export const whoamiResponseSchema = z.object({
  userId: z.string().nullable().optional(),
  plan: z.string().nullable().optional(),
  attrs: unknownRecord.optional(),
}).loose()

export const backfillRangeSchema = z.object({
  startDate: z.string(),
  endDate: z.string(),
}).loose()

export const backfillResponseSchema = z.object({
  ok: z.boolean().optional(),
  queued: z.boolean().optional(),
}).loose()

export const gscdumpTotalsSchema = z.object({
  clicks: z.number(),
  impressions: z.number(),
  ctr: z.number(),
  position: z.number(),
})

export const gscdumpMetaSchema = z.object({
  siteUrl: z.string(),
  syncStatus: z.string(),
  newestDateSynced: z.string().nullable(),
  oldestDateSynced: z.string().nullable(),
  // Older hosted responses populated this label; the current R2/live report
  // seam exposes explicit sync watermarks instead.
  dataDelay: z.string().optional(),
  dataEndDate: z.string().nullable().optional(),
  warnings: z.array(z.string()).optional(),
  legacyHistory: legacyHistoryNoticeSchema.optional(),
  enrichment: z.object({
    lastEnriched: z.number(),
    isDue: z.boolean(),
  }).optional(),
  backfill: z.object({
    percent: z.number(),
    daysRemaining: z.number().optional(),
  }).optional(),
}).loose()

export const gscdumpDataRowSchema = z.object({
  clicks: z.number(),
  impressions: z.number(),
  ctr: z.number(),
  position: z.number(),
}).loose()

export const gscdumpDataResponseSchema = z.object({
  rows: z.array(gscdumpDataRowSchema),
  totalCount: z.number(),
  totals: gscdumpTotalsSchema,
  meta: gscdumpMetaSchema,
})

export const gscdumpDataDetailResponseSchema = z.object({
  daily: z.array(z.object({
    date: z.string(),
    clicks: z.number(),
    impressions: z.number(),
    ctr: z.number(),
    position: z.number(),
  }).loose()),
  previousDaily: z.array(z.object({
    date: z.string(),
    clicks: z.number(),
    impressions: z.number(),
    ctr: z.number(),
    position: z.number(),
  }).loose()).optional(),
  totals: gscdumpTotalsSchema,
  previousTotals: gscdumpTotalsSchema.optional(),
  meta: gscdumpMetaSchema,
})

// The server takes its own access token with the refresh token, so it does not
// use these two. Released clients send them.
const unusedAccessToken = z.string().min(1).describe('Required, but not used: gscdump gets its own access token with refreshToken.')
const unusedTokenExpiry = z.number().optional().describe('Not used: gscdump gets the expiry with its own access token.')
const googleRefreshToken = z.string().min(1).describe('Google refresh token of the user, from the OAuth client of the partner. gscdump checks it with Google at once.')

export const registerPartnerUserSchema = z.object({
  userGoogleId: z.string().min(1).describe('Google account ID (sub) of the user. The refresh token must belong to it.'),
  userEmail: z.email().describe('Email address of the same Google account.'),
  userName: z.string().optional().describe('Name to show for the user.'),
  accessToken: unusedAccessToken,
  refreshToken: googleRefreshToken,
  tokenExpiresAt: unusedTokenExpiry,
})

export const updatePartnerUserTokensSchema = z.object({
  accessToken: unusedAccessToken,
  refreshToken: googleRefreshToken,
  tokenExpiresAt: unusedTokenExpiry,
})

export const gscdumpUserRegistrationSchema = z.object({
  userId: z.string(),
  apiKey: z.string().optional(),
  isNew: z.boolean().optional(),
  status: z.enum(['provisioning', 'ready']).optional(),
}).loose()

export const gscdumpUserStatusSchema = z.object({
  userId: z.string(),
  status: z.enum(['provisioning', 'ready', 'reauth_required']),
  databaseReady: z.boolean().optional(),
  needsReauth: z.boolean().optional(),
  reauthRequired: z.boolean().optional(),
  reauthReason: z.string().nullable().optional(),
  authFailureCount: z.number().optional(),
  nextAction: z.enum(['reconnect_google', 'none']).optional(),
  grantedScopes: z.string().nullable().optional(),
}).loose()

export const lifecycleProgressSchema = z.object({
  completed: z.number(),
  failed: z.number(),
  total: z.number(),
  percent: z.number(),
})

export const lifecycleErrorSchema = z.object({
  code: z.enum(lifecycleErrorCodes),
  message: z.string(),
  retryable: z.boolean(),
})

export const partnerLifecycleAccountSchema = z.object({
  status: z.enum(accountStatuses),
  grantedScopes: z.array(z.string()),
  missingScopes: z.array(z.string()),
  nextAction: z.enum(accountNextActions),
}).loose()

export const partnerLifecycleSiteSchema = z.object({
  siteId: z.string(),
  // Older hosts include integer aliases. The public Site ID identifies the Site.
  intId: z.number().nullable().optional(),
  // Team-scoped catalog identifier (`user_sites.catalog_site_id`, migration
  // 0032). Caller-supplied at registration or defaults to `intId`. See
  // `registerPartnerSiteSchema.catalogSiteId`.
  catalogSiteId: z.number().nullable().optional(),
  externalSiteId: z.string().nullable(),
  requestedUrl: z.string(),
  gscPropertyUrl: z.string().nullable(),
  permissionLevel: z.string().nullable(),
  property: z.object({
    status: z.enum(propertyStatuses),
    nextAction: z.enum(propertyNextActions),
  }).loose(),
  analytics: z.object({
    status: z.enum(analyticsStatuses),
    progress: lifecycleProgressSchema,
    queryable: z.boolean(),
    sourceMode: z.enum(querySourceModes),
    syncedRange: z.object({
      oldest: z.string().nullable(),
      newest: z.string().nullable(),
    }).loose(),
    nextAction: z.enum(analyticsNextActions),
  }).loose(),
  sitemaps: z.object({
    status: z.enum(sitemapStatuses),
    discoveredCount: z.number(),
    nextAction: z.enum(sitemapNextActions),
  }).loose(),
  indexing: z.object({
    status: z.enum(indexingStatuses),
    eligible: z.boolean(),
    reason: z.string().nullable(),
    progress: lifecycleProgressSchema,
    nextAction: z.enum(indexingNextActions),
  }).loose(),
  // A host older than contracts 4.7.0 sends no `hold`; read it as not held.
  hold: siteHoldReasonSchema.nullable().default(null),
  latestError: lifecycleErrorSchema.nullable(),
  lifecycleRevision: z.number(),
  updatedAt: z.string(),
}).loose()

export const partnerLifecycleResponseSchema = z.object({
  contractVersion: z.literal(GSCDUMP_ONBOARDING_CONTRACT_VERSION),
  userId: z.string(),
  partnerId: z.string().nullable(),
  // `users.current_team_id` — the team the user's dashboard is currently
  // scoped to. Additive field for partners that need to resolve a team-scoped
  // catalog (see teamCatalogRefSchema) without a separate round trip.
  currentTeamId: z.string().nullable(),
  account: partnerLifecycleAccountSchema,
  sites: z.array(partnerLifecycleSiteSchema),
}).loose()

export const gscdumpAvailableSiteSchema = z.object({
  siteUrl: z.string(),
  permissionLevel: z.string(),
  registered: z.boolean(),
  siteId: z.string().optional(),
  // Integer alias (`user_sites.int_id`) — the int JOIN key partners denormalize
  // into their own catalog namespaces. Present on registered sites.
  intId: z.number().nullable().optional(),
  syncStatus: z.enum(['idle', 'pending', 'syncing', 'partial', 'synced', 'error']).nullable().optional(),
  syncProgress: z.object({
    completed: z.number(),
    failed: z.number().optional(),
    total: z.number(),
    percent: z.number(),
  }).optional(),
  lastSyncAt: z.number().nullable().optional(),
  newestDateSynced: z.string().nullable().optional(),
  oldestDateSynced: z.string().nullable().optional(),
}).loose()

export const gscdumpUserSiteSchema = z.object({
  siteId: z.string(),
  siteUrl: z.string(),
  syncStatus: z.enum(['idle', 'pending', 'syncing', 'synced', 'error']),
  lastSyncAt: z.number().nullable(),
  newestDateSynced: z.string().nullable(),
  oldestDateSynced: z.string().nullable(),
}).loose()

export const gscdumpSiteRegistrationSchema = z.object({
  siteId: z.string(),
  // Integer alias (`user_sites.int_id`) — the int JOIN key partners denormalize
  // into their own catalog namespaces.
  intId: z.number().nullable().optional(),
  // Team-scoped catalog identifier (`user_sites.catalog_site_id`, migration
  // 0032). Echoes the supplied `catalogSiteId` or the `int_id` default.
  catalogSiteId: z.number().nullable().optional(),
  status: z.enum(['idle', 'pending', 'syncing', 'partial', 'synced', 'error']),
  message: z.string().optional(),
  existing: z.boolean().optional(),
  indexingEligible: z.boolean().optional(),
  indexingIneligibleReason: z.enum(['free_plan', 'missing_gsc_read_scope', 'insufficient_gsc_permission']).optional(),
  indexingPermissionLevel: z.string().nullable().optional(),
  grantedScopes: z.array(z.string()).optional(),
  site: partnerLifecycleSiteSchema.nullable().optional(),
}).loose()

export const registerPartnerSiteSchema = z.object({
  userId: z.string(),
  siteUrl: z.string().min(1).describe('Host to connect, as a URL such as https://www.example.com/. For a Site that you registered before, only externalSiteId changes.'),
  requestedUrl: z.string().optional().describe('Not used: siteUrl is required, and it wins.'),
  gscPropertyUrl: z.string().optional().describe('Search Console property to read, such as sc-domain:example.com. Omit it, and gscdump finds the property that fits siteUrl.'),
  externalSiteId: z.string().optional().describe('Your own ID for the Site. Lifecycle answers and webhooks carry it.'),
  externalSiteUrl: z.string().optional().describe('Used as externalSiteId when you do not send that one. It does nothing else.'),
  webhookUrl: z.url().optional().describe('Where to send the webhooks of this Site. Omit to use the URL of the partner. Without a partner, no webhook is sent.'),
  webhookEvents: z.array(z.enum(CANONICAL_WEBHOOK_EVENTS)).optional().describe('Events to send webhooks for. For a Site of the partner itself, it limits only site.analytics.ready, site.indexing.ready and some site.auth.failed webhooks: the others are always sent.'),
  teamId: z.string().optional().describe('Team to put the Site in.'),
  // GSC slices the partner wants to sync for this site. Server-side validation
  // (validateEnabledSearchTypes) always implies 'web'; missing field defaults
  // to ['web']. Invalid slices are rejected with 400.
  enabledSearchTypes: z.array(searchTypeSchema).optional().describe('Search types to sync. gscdump always adds web. Omit for web only.'),
  // Team-scoped catalog identifier (R2-FIXES E5). Optional — when supplied,
  // the server validates it is unique within the target team (409 on
  // conflict) and stores it on `user_sites.catalog_site_id`; when absent it
  // defaults to the site's global `int_id`. Distinct from `int_id`, which is
  // a GLOBAL atomic sequence and cannot be caller-supplied without colliding.
  catalogSiteId: z.number().int().positive().optional().describe('Your own number for the Site in the catalog of the Team. It must be free in that Team. Omit to get one.'),
})

export const bulkRegisterPartnerSitesSchema = z.object({
  userId: z.string().optional(),
  siteUrls: z.array(z.string().min(1)).optional(),
  sites: z.array(z.object({
    siteUrl: z.string().optional(),
    requestedUrl: z.string().optional(),
    gscPropertyUrl: z.string().optional(),
    externalSiteId: z.string().optional(),
    externalSiteUrl: z.string().optional(),
    webhookUrl: z.url().optional(),
    webhookEvents: z.array(z.enum(CANONICAL_WEBHOOK_EVENTS)).optional(),
    enabledSearchTypes: z.array(searchTypeSchema).optional(),
  }).loose()).optional(),
}).refine(value => (value.siteUrls?.length ?? 0) > 0 || (value.sites?.length ?? 0) > 0, {
  message: 'siteUrls or sites is required',
})

export const bulkRegisterPartnerSitesResponseSchema = z.object({
  results: z.array(z.object({
    siteUrl: z.string(),
    siteId: z.string().optional(),
    status: z.enum(['registered', 'already_exists', 'not_found', 'error']),
    error: z.string().optional(),
    site: unknownRecord.nullable().optional(),
    indexingEligible: z.boolean().optional(),
    indexingIneligibleReason: z.enum(['free_plan', 'missing_gsc_read_scope', 'insufficient_gsc_permission']).optional(),
    indexingPermissionLevel: z.string().nullable().optional(),
    grantedScopes: z.array(z.string()).optional(),
  }).loose()),
  summary: z.object({
    registered: z.number(),
    alreadyExists: z.number(),
    notFound: z.number(),
    errors: z.number(),
  }),
}).loose()

// GET /api/partner/teams/{teamId}/catalog response — the read-side counterpart
// to the Stage-3 injection endpoint (registerPartnerSiteSchema's neighbor,
// team_catalogs table). Deliberately omits `provisioningError`: that field can
// carry internal diagnostic detail (bucket names, stack-adjacent strings) and
// partners have no actionable use for it, so it's never returned here.
export const teamCatalogRefSchema = z.object({
  teamId: z.string(),
  catalogUri: z.string().nullable(),
  warehouse: z.string().nullable(),
  bucket: z.string().nullable(),
  namespace: z.string().nullable(),
  provisioningState: z.string().nullable(),
  keyEncoding: z.string().nullable(),
  catalogTablesReady: z.boolean(),
  readsEnabled: z.boolean(),
}).loose()

export const bindPartnerTeamCatalogSchema = z.object({
  catalogUri: z.string().min(1).describe('Iceberg catalog URI. It must be the one of this warehouse.'),
  warehouse: z.string().min(1).describe('Iceberg warehouse of this Team. The warehouse of another Team is refused.'),
  namespace: z.string().min(1).optional().describe('Iceberg namespace of the tables (default: gsc).'),
  bucket: z.string().min(1).optional().describe('Only a check: the call fails when it is not the bucket of the warehouse.'),
})

export const bindPartnerTeamCatalogResponseSchema = z.object({
  teamId: z.string(),
  status: z.literal('ready'),
  catalogUri: z.string().min(1),
  warehouse: z.string().min(1),
  bucket: z.string().min(1),
  namespace: z.string().min(1),
}).loose()

export const siteIntIdCrosswalkResponseSchema = z.object({
  crosswalk: z.record(z.string(), z.number().int().positive()),
  sites: z.array(z.object({
    siteId: z.string(),
    intId: z.number().int().positive(),
    siteUrl: z.string(),
  }).loose()),
}).loose()

export const dataQueryOptionsSchema = z.object({
  comparison: builderStateSchema.optional(),
  filter: gscComparisonFilterSchema.optional(),
  searchType: searchTypeSchema.optional(),
}).optional()

export const dataDetailOptionsSchema = z.object({
  comparison: builderStateSchema.optional(),
  searchType: searchTypeSchema.optional(),
}).optional()

export const gscdumpAnalysisPresetSchema = z.enum([
  'striking-distance',
  'opportunity',
  'decay',
  'zero-click',
  'non-brand',
  'brand-only',
  'movers-rising',
  'movers-declining',
])

export const gscdumpAnalysisBaseParamsSchema = z.object({
  startDate: z.string(),
  endDate: z.string(),
  prevStartDate: z.string().optional(),
  prevEndDate: z.string().optional(),
  brandTerms: z.string().optional(),
  limit: z.number().optional(),
  offset: z.number().optional(),
  search: z.string().optional(),
  minImpressions: z.number().optional(),
  minPosition: z.number().optional(),
  maxPosition: z.number().optional(),
  maxCtr: z.number().optional(),
  /** GSC slice the analysis is scoped to. Undefined = cross-type (web-only default). */
  searchType: searchTypeSchema.optional(),
})

export const gscdumpAnalysisParamsSchema = gscdumpAnalysisBaseParamsSchema.extend({
  preset: gscdumpAnalysisPresetSchema,
}).superRefine((value, ctx) => {
  if ((value.preset === 'brand-only' || value.preset === 'non-brand') && !value.brandTerms?.trim()) {
    ctx.addIssue({
      code: 'custom',
      path: ['brandTerms'],
      message: 'brandTerms is required for brand/non-brand presets',
    })
  }
})

export const gscdumpAnalysisMetaSchema = z.object({
  siteUrl: z.string(),
  params: z.object({
    brandTerms: z.array(z.string()).optional(),
    startDate: z.string().optional(),
    endDate: z.string().optional(),
    prevStartDate: z.string().optional(),
    prevEndDate: z.string().optional(),
  }),
  presetDescription: z.string().optional(),
}).loose()

export const gscdumpAnalysisResponseSchema = z.object({
  preset: gscdumpAnalysisPresetSchema,
  keywords: z.array(unknownRecord),
  totalCount: z.number(),
  summary: unknownRecord.nullable().optional(),
  meta: gscdumpAnalysisMetaSchema,
}).loose()

export const gscdumpAnalysisBundleResponseSchema = z.object({
  bundle: z.record(z.string(), z.object({
    keywords: z.array(unknownRecord),
    totalCount: z.number(),
    summary: unknownRecord.nullable().optional(),
    presetDescription: z.string(),
  })),
  meta: gscdumpAnalysisMetaSchema,
}).loose()

export const gscdumpSitemapGenerationSchema = z.object({
  id: z.string().min(1),
  observedAt: z.number().int().nonnegative(),
  publishedAt: z.number().int().nonnegative(),
  completeness: z.object({ _tag: z.literal('complete') }).strict(),
  membershipHistoryAvailableFrom: z.number().int().nonnegative().nullable(),
  legacyImport: z.discriminatedUnion('_tag', [
    z.object({ _tag: z.literal('none') }).strict(),
    z.object({
      _tag: z.literal('metadata_only'),
      importedAt: z.number().int().nonnegative(),
      recordCount: z.number().int().nonnegative(),
      source: z.literal('gsc_sitemaps'),
    }).strict(),
  ]),
}).strict()

// Whether a Sitemap counts toward its Site's next Generation (gscdump.com
// ADR-0015). A Dropped Sitemap answered HTTP 404 or 410 on every Sync for 3
// consecutive UTC days, so the Site's other Sitemaps publish without it. `since`
// is the epoch ms of the first 404 or 410 in that run. One good fetch counts the
// Sitemap again.
export const gscdumpSitemapFeedSchema = z.discriminatedUnion('_tag', [
  z.object({ _tag: z.literal('counted') }).strict(),
  z.object({
    _tag: z.literal('dropped'),
    status: z.union([z.literal(404), z.literal(410)]),
    since: z.number().int().nonnegative(),
  }).strict(),
])

export const gscdumpSitemapsResponseSchema = z.object({
  sitemaps: z.array(z.object({
    path: z.string(),
    urlCount: z.number(),
    errors: z.number(),
    warnings: z.number(),
    isIndex: z.boolean().optional(),
    contentHash: z.string().nullable().optional(),
    lastDownloaded: z.string().nullable().optional(),
    lastError: z.string().nullable().optional(),
    isPending: z.boolean().optional(),
    fetchedAt: z.number().nullable().optional(),
    // Declared in contracts 5.3.0. A host before gscdump.com#590 sends no
    // `feed`, and its absence says nothing about whether the Sitemap counts.
    feed: gscdumpSitemapFeedSchema.optional(),
  }).loose()),
  history: z.array(z.object({
    date: z.string(),
    errors: z.number(),
    warnings: z.number(),
    urlCount: z.number(),
    urlDelta: z.number(),
  }).loose()),
  perSitemapHistory: z.record(z.string(), z.array(z.object({
    date: z.string(),
    urlCount: z.number(),
    changed: z.boolean(),
    urlDelta: z.number(),
  }).loose())),
  meta: z.object({
    siteUrl: z.string(),
    gscPropertyUrl: z.string().optional(),
    syncStatus: z.string().nullable(),
    sitemapScope: z.object({
      excludedCount: z.number().int().nonnegative(),
      duplicateCount: z.number().int().nonnegative(),
    }),
  }).loose(),
  generation: z.lazy(() => gscdumpSitemapGenerationSchema).nullable(),
}).loose()

export const gscdumpSitemapChangesResponseSchema = z.object({
  added: z.array(z.object({ url: z.string(), sitemap: z.string(), firstSeenAt: z.number() }).loose()),
  removed: z.array(z.object({ url: z.string(), sitemap: z.string(), removedAt: z.number() }).loose()),
  updated: z.array(z.object({
    url: z.string(),
    sitemap: z.string(),
    previousLastmod: z.string().nullable(),
    lastmod: z.string().nullable(),
    observedAt: z.number(),
  }).loose()),
  summary: z.object({
    totalAdded: z.number(),
    totalRemoved: z.number(),
    totalUpdated: z.number(),
    period: z.object({ days: z.number() }),
  }).optional(),
  completeness: sitemapChangesCompletenessSchema,
  generation: z.lazy(() => gscdumpSitemapGenerationSchema).nullable(),
}).loose()

/** The most Sitemaps one indexing read can name in `feedpath` or `excludeFeedpath`. */
export const INDEXING_SITEMAP_FILTER_MAX_FEEDS = 50

const indexingSitemapFeedpathsSchema = z.union([
  z.string().min(1).max(2048),
  z.array(z.string().min(1).max(2048)).min(1).max(INDEXING_SITEMAP_FILTER_MAX_FEEDS),
])

/**
 * The Sitemap filter on the indexing summary, URL and diagnostics reads.
 *
 * Without a filter, a read counts each inspected URL that any live Sitemap
 * lists. `feedpath` counts only URLs that the named Sitemaps list.
 * `excludeFeedpath` counts only URLs that some other live Sitemap lists. Each
 * value is a Sitemap URL as `partner.sites.sitemaps.urls.get` reports its
 * `feedpath`, or a path on the Site's host. A filter can only remove URLs from a
 * read, so a filtered count never exceeds the unfiltered count.
 */
export const indexingSitemapFilterShape = {
  feedpath: indexingSitemapFeedpathsSchema.optional().describe('Only URLs that these Sitemaps list: 1 to 50 Sitemap URLs, or paths on the Site host. Not together with excludeFeedpath.'),
  excludeFeedpath: indexingSitemapFeedpathsSchema.optional().describe('Leave out these Sitemaps, and keep only URLs that some other Sitemap lists. 1 to 50 Sitemap URLs or paths. Not together with feedpath.'),
}

/** Refuse a read that names both `feedpath` and `excludeFeedpath`. */
export function refineIndexingSitemapFilter(
  value: { feedpath?: unknown, excludeFeedpath?: unknown },
  ctx: z.RefinementCtx,
): void {
  if (value.feedpath !== undefined && value.excludeFeedpath !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['excludeFeedpath'],
      message: 'Send feedpath or excludeFeedpath, not both.',
    })
  }
}

export const indexingUrlsParamsSchema = z.object({
  limit: z.number().optional(),
  offset: z.number().optional(),
  status: z.enum(['indexed', 'not_indexed', 'pending']).optional(),
  issue: z.string().optional(),
  search: z.string().optional(),
  // Opt out of the total COUNT(*) full-scan; only `0`/`false` are meaningful
  // (the endpoint treats any other value as "want count").
  count: z.union([z.literal(0), z.literal(false)]).optional(),
  ...indexingSitemapFilterShape,
}).superRefine(refineIndexingSitemapFilter).optional()

export const indexingDiagnosticsParamsSchema = z.object({
  sampleIssues: z.union([z.string(), z.array(z.string())]).optional(),
  sampleLimit: z.number().min(1).max(25).optional(),
  ...indexingSitemapFilterShape,
}).superRefine(refineIndexingSitemapFilter).optional()

export const gscdumpIndexingResponseSchema = z.object({
  trend: z.array(z.object({
    date: z.string(),
    totalUrls: z.number(),
    indexedCount: z.number().nullable(),
    notIndexedCount: z.number().nullable(),
    errorCount: z.number().nullable(),
    indexedPercent: z.number(),
    issues: z.object({
      blockedByRobots: z.number().nullable(),
      noindexDetected: z.number().nullable(),
      soft404: z.number().nullable(),
      redirect: z.number().nullable(),
      notFound: z.number().nullable(),
      serverError: z.number().nullable(),
    }).loose(),
    coverage: z.object({
      submittedIndexed: z.number().nullable(),
      crawledNotIndexed: z.number().nullable(),
      discoveredNotCrawled: z.number().nullable(),
    }).loose(),
    // One URL count per coverage state for this day. Optional only so a client
    // can still read a host deployed before this field.
    coverageStates: coverageStatesPointSchema.optional(),
    signals: z.object({
      mobilePass: z.number(),
      mobileFail: z.number(),
      richResultsPass: z.number(),
      richResultsFail: z.number(),
    }).loose(),
  }).loose()),
  summary: z.object({
    totalUrls: z.number(),
    indexed: z.number(),
    notIndexed: z.number(),
    pending: z.number(),
    indexedPercent: z.number(),
    oldestCheck: z.string().nullable(),
    newestCheck: z.string().nullable(),
    change7d: z.number().nullable(),
    change28d: z.number().nullable(),
    signals: z.object({
      mobilePass: z.number(),
      mobileFail: z.number(),
      mobileUnspecified: z.number(),
      richResultsPass: z.number(),
      richResultsFail: z.number(),
      richResultTypes: z.array(z.object({ type: z.string(), count: z.number() }).loose()),
      crawlingMobile: z.number(),
      crawlingDesktop: z.number(),
    }).loose(),
  }).loose(),
  meta: z.object({
    siteUrl: z.string(),
    syncStatus: z.string().nullable(),
    indexingStatus: z.enum(['pending', 'partial', 'complete']),
    indexingProgress: z.number(),
    sitemapTotal: z.number(),
    inspectedCount: z.number(),
    noSitemapsSubmitted: z.boolean(),
    sitemapsPending: z.boolean(),
    rollupBuiltAt: z.number().optional(),
  }).loose(),
  // When gscdump counted the verdicts in `summary`, and how old they are.
  // Optional only so a client can still read a host deployed before this field.
  capture: indexingCaptureSchema.optional(),
}).loose()

export const gscdumpIndexingUrlsResponseSchema = z.object({
  urls: z.array(indexingUrlRowSchema),
  pagination: z.object({
    total: z.number(),
    limit: z.number(),
    offset: z.number(),
    hasMore: z.boolean(),
  }),
  meta: z.object({
    siteUrl: z.string(),
    status: z.string(),
    issue: z.string().nullable(),
  }).loose(),
}).loose()

export const gscdumpIndexingDiagnosticsResponseSchema = z.object({
  summary: z.object({
    totalUrls: z.number(),
    indexed: z.number(),
    indexedPercent: z.number(),
  }).loose(),
  issues: z.array(indexingIssueSchema),
  samples: z.record(z.string(), z.array(indexingUrlRowSchema)).optional(),
  // Optional so a client can still read a host deployed before this field.
  stages: indexingDiagnosticsStagesSchema.optional(),
  // Optional only so a client can still read a host deployed before this field.
  capture: indexingCaptureSchema.optional(),
  meta: z.object({ siteUrl: z.string() }).loose(),
}).loose()

export const gscdumpUserSettingsSchema = z.object({
  browserAnalyzerEnabled: z.boolean(),
}).loose()

export const gscdumpPermissionRecoverySchema = z.object({
  success: z.boolean(),
  permissionLevel: z.string().nullable(),
  jobsQueued: z.number(),
  message: z.string(),
}).loose()

export const gscdumpUserMeResponseSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  email: z.string(),
  picture: z.string().optional(),
  setupComplete: z.boolean(),
  databaseReady: z.boolean(),
  accountStatus: z.enum(accountStatuses),
  accountNextAction: z.enum(accountNextActions),
  missingScopes: z.array(z.string()),
  browserAnalyzerEnabled: z.boolean(),
  stats: z.object({
    activeSessions: z.number(),
    totalApiCalls: z.number(),
    lastUsed: z.number().nullable(),
  }).nullable(),
}).loose()

export const gscdumpHealthResponseSchema = z.object({
  timestamp: z.number(),
  jobs: z.object({
    byStatus: z.record(z.string(), z.number()),
    byQueue: z.record(z.string(), z.number()),
    stuck: z.number(),
    oldCompleted: z.number(),
  }).loose(),
  failures: z.object({ lastHour: z.number() }).loose(),
  users: z.object({ needsReauth: z.number() }).loose(),
  throughput: z.object({ completedLastHour: z.number() }).loose(),
  totals: z.object({
    users: z.number(),
    sites: z.number(),
    byPlan: z.record(z.string(), z.number()),
  }).loose(),
}).loose()

const syncProgressPhaseCountsSchema = z.object({
  total: z.number(),
  done: z.number(),
  pending: z.number(),
  stuck: z.number(),
  failed: z.number(),
  percent: z.number(),
  rows: z.number(),
}).loose()

export const gscdumpSyncProgressResponseSchema = z.object({
  summary: z.object({
    total: z.number(),
    inInitial: z.number(),
    inBackfill: z.number(),
    complete: z.number(),
    stalled: z.number(),
    authBlocked: z.number(),
    totalRows: z.number(),
    avgInitialPercent: z.number(),
    avgBackfillPercent: z.number(),
  }).loose(),
  sites: z.array(z.object({
    id: z.string(),
    userId: z.number(),
    partnerId: z.string().nullable(),
    siteUrl: z.string(),
    syncStatus: z.string().nullable(),
    lastError: z.string().nullable(),
    createdAt: z.number(),
    oldestDateSynced: z.string().nullable(),
    newestDateSynced: z.string().nullable(),
    oldestDateAvailable: z.string().nullable(),
    userEmail: z.string().nullable(),
    partnerName: z.string().nullable(),
    needsReauth: z.boolean(),
    authFailureCount: z.number(),
    currentPhase: z.enum(['initial', 'backfill', 'complete']),
    isStalled: z.boolean(),
    stallDays: z.number(),
    needsContinuation: z.boolean(),
    missingDays: z.number(),
    initial: syncProgressPhaseCountsSchema,
    backfill: syncProgressPhaseCountsSchema.extend({
      processing: z.number(),
      daysTarget: z.number(),
      daysQueued: z.number(),
    }).loose(),
    tables: z.record(z.string(), z.object({ percent: z.number(), rows: z.number() }).loose()),
    overallPercent: z.number(),
    totalRows: z.number(),
    dateStatuses: z.array(z.object({
      date: z.string(),
      status: z.enum(['completed', 'queued', 'processing', 'failed']),
    }).loose()),
  }).loose()),
  pagination: z.object({ total: z.number(), limit: z.number(), offset: z.number(), hasMore: z.boolean() }).loose(),
  hasD1Stats: z.boolean(),
}).loose()

const syncJobsQueueCountsSchema = z.object({
  queued: z.number(),
  processing: z.number(),
}).loose()

export const gscdumpSyncJobsResponseSchema = z.object({
  jobs: z.array(z.object({
    id: z.number(),
    userSiteId: z.string().nullable(),
    tableName: z.string().optional(),
    tableTier: z.string().optional(),
    date: z.string().optional(),
    priority: z.string().optional(),
    status: z.enum(['queued', 'processing', 'completed', 'failed', 'scheduled']),
    siteUrl: z.string().nullable(),
    userEmail: z.string().nullable().optional(),
    rowsFetched: z.number().nullable(),
    rowsInserted: z.number().nullable(),
    error: z.string().nullable(),
    retryCount: z.number(),
    queuedAt: z.number(),
    startedAt: z.number().nullable(),
    completedAt: z.number().nullable(),
  }).loose()),
  summary: z.object({
    queued: z.number(),
    processing: z.number(),
    completed: z.number(),
    failed: z.number(),
  }).loose(),
  queues: z.record(z.string(), syncJobsQueueCountsSchema),
  tiers: z.object({
    critical: syncJobsQueueCountsSchema.optional(),
    standard: syncJobsQueueCountsSchema.optional(),
    extended: syncJobsQueueCountsSchema.optional(),
  }).loose().optional(),
}).loose()

export const gscdumpSiteReportResponseSchema = z.object({
  status: z.enum(['done', 'error']),
  cached: z.boolean(),
  result: z.unknown().optional(),
  error: z.string().optional(),
}).loose()

export const gscdumpTopAssociationParamsSchema = z.object({
  type: z.enum(['topPage', 'topKeyword']),
  identifier: z.string().min(1),
  startDate: z.string(),
  endDate: z.string(),
})

export const gscdumpTopAssociationResponseSchema = z.object({
  value: z.string().nullable(),
}).loose()

export const gscdumpAnalysisSourcesResponseSchema = z.object({
  siteId: z.string(),
  searchType: searchTypeSchema,
  range: z.object({ start: z.string(), end: z.string() }),
  snapshotVersion: z.string(),
  generatedAt: z.string(),
  tables: z.array(z.object({
    table: z.enum(['pages', 'queries', 'countries', 'page_queries', 'dates', 'search_appearance', 'search_appearance_pages', 'search_appearance_queries', 'search_appearance_page_queries', ...GENERATIVE_AI_TABLES]),
    mode: z.enum(['browser', 'server']),
    files: z.array(z.object({
      url: z.string(),
      bytes: z.number(),
      contentHash: z.string(),
      rowCount: z.number(),
    }).loose()),
    overlay: z.object({
      url: z.string(),
      bytes: z.number(),
      contentHash: z.string(),
      rowCount: z.number(),
    }).loose().optional(),
    totalBytes: z.number(),
    totalRows: z.number(),
  }).loose()),
  serverTail: z.object({
    engine: z.enum(['r2-sql', 'duckdb']),
    endpoint: z.string(),
  }).optional(),
  eligibilityCeiling: z.object({
    maxBytes: z.number(),
    maxRows: z.number(),
    maxFiles: z.number(),
  }),
}).loose()

export const queryDimSourceResponseSchema = z.object({
  file: z.object({
    url: z.string(),
    bytes: z.number(),
    contentHash: z.string(),
  }).loose().nullable(),
}).loose()

export const bulkFileResolutionResponseSchema = z.object({
  generatedAt: z.string(),
  siteCount: z.number(),
  maxSites: z.number(),
  results: z.record(z.string(), gscdumpAnalysisSourcesResponseSchema),
}).loose()

export const gscdumpKeywordSparklinesParamsSchema = z.object({
  keywords: z.array(z.string()).min(1).max(20),
  startDate: z.string(),
  endDate: z.string(),
  searchType: searchTypeSchema.optional(),
})

export const gscdumpKeywordSparklinesResponseSchema = z.object({
  sparklines: z.record(z.string(), z.array(z.number())),
}).loose()

export const gscdumpQueryTrendParamsSchema = z.object({
  startDate: z.string(),
  endDate: z.string(),
  prevStartDate: z.string().optional(),
  prevEndDate: z.string().optional(),
  searchType: searchTypeSchema.optional(),
})

export const gscdumpQueryTrendResponseSchema = z.object({
  daily: z.array(z.object({ date: z.string(), queryCount: z.number() }).loose()),
  total: z.number(),
  previousTotal: z.number().optional(),
  meta: z.object({ siteUrl: z.string(), syncStatus: z.string().nullable() }).loose(),
}).loose()

export const gscdumpPageTrendParamsSchema = z.object({
  startDate: z.string(),
  endDate: z.string(),
  prevStartDate: z.string().optional(),
  prevEndDate: z.string().optional(),
  searchType: searchTypeSchema.optional(),
})

export const gscdumpPageTrendResponseSchema = z.object({
  daily: z.array(z.object({ date: z.string(), pageCount: z.number() }).loose()),
  total: z.number(),
  previousTotal: z.number().optional(),
  meta: z.object({ siteUrl: z.string(), syncStatus: z.string().nullable() }).loose(),
}).loose()

export const gscdumpIndexPercentParamsSchema = z.object({
  invisibleLimit: z.number().optional(),
  invisibleOffset: z.number().optional(),
  orphanLimit: z.number().optional(),
}).optional()

export const gscdumpCanonicalMismatchesResponseSchema = z.object({
  mismatches: z.array(z.object({
    url: z.string(),
    userCanonical: z.string(),
    googleCanonical: z.string(),
    verdict: z.string().nullable(),
    coverageState: z.string().nullable(),
    lastCrawlTime: z.string().nullable(),
    lastCheckedAt: z.string().nullable(),
    kind: z.enum(['path', 'cross_domain']),
  }).loose()),
  totalCount: z.number(),
  consolidationTargets: z.array(z.object({
    google_canonical: z.string(),
    count: z.number(),
  }).loose()),
  trend: z.array(z.object({
    date: z.string(),
    count: z.number(),
  }).loose()),
  meta: z.object({
    siteUrl: z.string(),
    syncStatus: z.string().nullable(),
  }).loose(),
}).loose()

export const gscdumpIndexPercentResponseSchema = z.object({
  trend: z.array(z.object({
    date: z.string(),
    percent: z.number(),
    total: z.number(),
    visible: z.number(),
    added: z.number().nullable(),
    removed: z.number().nullable(),
  }).loose()),
  invisibleUrls: z.array(z.object({
    url: z.string(),
    firstSeen: z.string().optional(),
    lastmod: z.string().nullable(),
  }).loose()),
  invisibleCount: z.number(),
  orphanPages: z.array(z.object({
    url: z.string(),
    impressions: z.number().nullable(),
    clicks: z.number().nullable(),
  }).loose()),
  orphanCount: z.number(),
  sitemaps: z.array(z.object({
    path: z.string(),
    urlCount: z.number(),
    isIndex: z.boolean(),
  }).loose()),
  summary: z.object({
    currentPercent: z.number().nullable(),
    totalSitemapUrls: z.number(),
    visibleUrls: z.number(),
    change7d: z.number().nullable(),
    change28d: z.number().nullable(),
    dataDate: z.string(),
  }).loose(),
  meta: z.object({
    siteUrl: z.string(),
    syncStatus: z.string().nullable(),
    newestDateSynced: z.string().nullable(),
    visibilityState: z.string().optional(),
    visibilityMessage: z.string().optional(),
  }).loose(),
}).loose()

// What a partner delete did to the Search Console grant that the partner's own
// OAuth client issued. Google revokes per Cloud project, so gscdump keeps a grant
// whose project another client uses (gscdump.com ADR-0009). `not-revoked` names
// why the grant stayed at Google. `revoke-failed` carries the host's diagnostic.
export const gscdumpSearchConsoleGrantOutcomeSchema = z.discriminatedUnion('_tag', [
  z.object({ _tag: z.literal('revoked') }).strict(),
  z.object({ _tag: z.literal('already-invalid') }).strict(),
  z.object({
    _tag: z.literal('not-revoked'),
    reason: z.enum(['no-token', 'other-client', 'unknown-cloud-project', 'shared-cloud-project']),
  }).strict(),
  z.object({
    _tag: z.literal('revoke-failed'),
    reason: z.string().min(1),
  }).strict(),
])

export const gscdumpDeletePartnerUserResponseSchema = z.object({
  ok: z.literal(true),
  queued: z.literal(true),
  userId: z.number(),
  publicId: z.string(),
  // A host older than contracts 5.3.0 sends no `searchConsoleGrant`.
  searchConsoleGrant: gscdumpSearchConsoleGrantOutcomeSchema.optional(),
}).loose()

export const gscdumpTeamRoleSchema = z.enum(['admin', 'editor', 'viewer'])

export const gscdumpTeamRowSchema = z.object({
  id: z.string(),
  ownerId: z.number(),
  name: z.string(),
  personalTeam: z.boolean(),
  createdAt: z.number(),
  updatedAt: z.number(),
}).loose()

export const gscdumpTeamMemberRowSchema = z.object({
  userId: z.number().optional(),
  publicId: z.string(),
  name: z.string().nullable(),
  email: z.email(),
  picture: z.string().nullable(),
  role: gscdumpTeamRoleSchema,
  joinedAt: z.number(),
}).loose()

export const createPartnerTeamSchema = z.object({
  ownerUserId: z.string().describe('Public user ID (u_...) of the owner. The user must belong to the partner.'),
  name: z.string().min(2).max(60).describe('Name of the Team (2 to 60 characters).'),
  personalTeam: z.boolean().optional().describe('When true, returns the personal Team of the owner if there is one, and ignores name (default: false).'),
})

export const renamePartnerTeamSchema = z.object({
  name: z.string().min(2).max(60).describe('New name of the Team (2 to 60 characters). A personal Team keeps its name.'),
})

export const addPartnerTeamMemberSchema = z.object({
  userId: z.string().describe('Public user ID (u_...) of the new member. Not the owner, who is in the Team already.'),
  role: gscdumpTeamRoleSchema.describe('Role: admin manages the Team and its Sites, editor manages Sites, viewer only reads. A user who is a member already keeps the old role.'),
})

export const bindPartnerSiteTeamSchema = z.object({
  teamId: z.string().nullable().describe('UUID of the Team, as partner.teams.create returns it. A t_ ID fails with 409. null takes the Site out of its Team.'),
})

export const partnerTeamCreatedResponseSchema = z.object({ team: gscdumpTeamRowSchema }).loose()
export const partnerTeamRenamedResponseSchema = z.object({ ok: z.literal(true), name: z.string() }).loose()
export const partnerTeamDeletedResponseSchema = z.object({ ok: z.literal(true) }).loose()
export const partnerTeamMembersResponseSchema = z.object({ members: z.array(gscdumpTeamMemberRowSchema) }).loose()
export const partnerTeamMemberAddedResponseSchema = z.object({
  ok: z.literal(true),
  role: gscdumpTeamRoleSchema,
  alreadyExisted: z.boolean().optional(),
}).loose()
export const partnerTeamMemberRoleResponseSchema = z.object({ ok: z.literal(true), role: gscdumpTeamRoleSchema }).loose()
export const partnerTeamMemberRemovedResponseSchema = z.object({ ok: z.literal(true) }).loose()
export const partnerSiteTeamBindingResponseSchema = z.object({ ok: z.literal(true), teamId: z.string().nullable() }).loose()

export const gscVerificationMethodSchema = z.enum(['META', 'FILE', 'DNS_TXT', 'DNS_CNAME', 'ANALYTICS', 'TAG_MANAGER'])
export const gscVerificationSiteSchema = z.object({
  type: z.enum(['SITE', 'INET_DOMAIN']),
  identifier: z.string().min(1),
})
export const gscVerificationDnsRecordSchema = z.object({
  type: z.enum(['TXT', 'CNAME']),
  host: z.string().min(1),
  value: z.string().min(1),
})
export const gscVerificationRequestSchema = z.object({
  userId: z.string().optional(),
  siteUrl: z.string().min(1),
  method: gscVerificationMethodSchema.optional(),
})
export const gscVerificationTokenResponseSchema = z.object({
  siteUrl: z.string().min(1),
  site: gscVerificationSiteSchema,
  method: gscVerificationMethodSchema,
  token: z.string(),
  metaContent: z.string().nullable(),
  dnsRecord: gscVerificationDnsRecordSchema.nullable(),
}).loose()
export const gscAddAndVerifyResponseSchema = z.object({
  siteUrl: z.string().min(1),
  site: gscVerificationSiteSchema,
  method: gscVerificationMethodSchema,
  verified: z.literal(true),
  owners: z.array(z.string()),
}).loose()

export const partnerRealtimeEventSchema = z.discriminatedUnion('event', [
  z.object({ event: z.literal('sync.progress'), siteId: z.string(), siteUrl: z.string(), table: z.string(), date: z.string(), progress: z.number() }).loose(),
  z.object({ event: z.literal('sync.complete'), userId: z.number(), siteId: z.string(), siteUrl: z.string(), table: z.string(), date: z.string(), rowsFetched: z.number(), rowsInserted: z.number(), timestamp: z.number() }).loose(),
  z.object({ event: z.literal('sync.job_complete'), userId: z.number(), siteId: z.string(), siteUrl: z.string(), table: z.string(), date: z.string(), rowsFetched: z.number(), rowsInserted: z.number(), syncStatus: z.string(), timestamp: z.number() }).loose(),
  z.object({ event: z.literal('sync.site_complete'), userId: z.number(), siteId: z.string(), siteUrl: z.string(), syncStatus: z.string(), timestamp: z.number() }).loose(),
  z.object({ event: z.literal('sync.failed'), userId: z.number(), siteId: z.string(), siteUrl: z.string(), table: z.string(), date: z.string(), error: z.string(), timestamp: z.number() }).loose(),
  z.object({ event: z.literal('job.failed'), siteId: z.string(), siteUrl: z.string(), table: z.string(), date: z.string(), error: z.string(), timestamp: z.number() }).loose(),
  z.object({ event: z.literal('site.added'), userId: z.number(), siteId: z.string(), siteUrl: z.string() }).loose(),
  z.object({ event: z.literal('site.removed'), userId: z.number(), siteId: z.string(), siteUrl: z.string() }).loose(),
  z.object({ event: z.literal('auth.failed'), userId: z.number(), siteId: z.string(), siteUrl: z.string(), error: z.string(), timestamp: z.number() }).loose(),
  z.object({ event: z.literal('auth.needs_reauth'), userId: z.number(), failureCount: z.number(), timestamp: z.number() }).loose(),
  z.object({ event: z.literal('enrichment.complete'), siteId: z.string(), userId: z.number(), timestamp: z.number() }).loose(),
  z.object({ event: z.literal('sitemap.progress'), userId: z.number(), siteId: z.string(), siteUrl: z.string(), discovered: z.number(), total: z.number(), progress: z.number() }).loose(),
  z.object({ event: z.literal('sitemap.complete'), userId: z.number(), siteId: z.string(), siteUrl: z.string(), discoveredCount: z.number(), timestamp: z.number() }).loose(),
  z.object({ event: z.literal('indexing.progress'), userId: z.number(), siteId: z.string(), siteUrl: z.string(), checked: z.number(), total: z.number(), progress: z.number() }).loose(),
  z.object({ event: z.literal('indexing.complete'), userId: z.number(), siteId: z.string(), siteUrl: z.string(), totalUrls: z.number(), indexedCount: z.number(), timestamp: z.number() }).loose(),
])

export const canonicalWebhookEventTypeSchema = z.enum(CANONICAL_WEBHOOK_EVENTS)

export const partnerWebhookDataSchema = unknownRecord

/** The envelope of every webhook. A receiver reads an event that its installed contract does not know with it. */
export const webhookEnvelopeBaseSchema = z.looseObject({
  contractVersion: z.literal(WEBHOOK_CONTRACT_VERSION),
  deliveryId: z.string().min(1),
  event: z.string().min(1),
  partnerId: z.string().min(1),
  userId: z.string().nullable(),
  siteId: z.string().optional(),
  externalUserId: z.string().nullable().optional(),
  externalSiteId: z.string().nullable().optional(),
  lifecycleRevision: z.number().int(),
  occurredAt: z.iso.datetime(),
  data: partnerWebhookDataSchema,
})

export const partnerWebhookEnvelopeSchema = webhookEnvelopeBaseSchema.extend({
  event: canonicalWebhookEventTypeSchema,
}).superRefine((envelope, context) => {
  // An event with a typed payload must carry it, so `CanonicalWebhookEnvelope`
  // holds for every envelope this schema accepts.
  if (envelope.event !== 'user.allowance.notice')
    return
  const data = userAllowanceNoticeDataSchema.safeParse(envelope.data)
  for (const issue of data.error?.issues ?? [])
    context.addIssue({ code: 'custom', message: issue.message, path: ['data', ...issue.path] })
})

export const analyticsEndpointSchemas = {
  analyticsWhoami: { response: whoamiResponseSchema },
  analyticsSites: { response: z.array(siteListItemSchema) },
  analyticsCountries: { response: countriesResponseSchema },
  analyticsSearchAppearance: { response: searchAppearanceResponseSchema },
  analyticsInspectionHistory: { response: inspectionHistoryResponseSchema },
  analyticsInspections: { response: inspectionIndexSchema },
  analyticsRollup: { response: rollupEnvelopeSchema },
  analyticsBackfill: { body: backfillRangeSchema, response: backfillResponseSchema },
  analyticsIndexingUrls: { response: indexingUrlsResponseSchema },
  analyticsIndexingDiagnostics: { query: indexingDiagnosticsParamsSchema, response: indexingDiagnosticsSchema },
  analyticsIndexingInspect: { body: indexingInspectRequestSchema, response: indexingInspectAnyResponseSchema },
  analyticsAnalysisSources: { response: gscdumpAnalysisSourcesResponseSchema },
  analyticsQueryDimSource: { response: queryDimSourceResponseSchema },
  analyticsBulkSources: { response: bulkFileResolutionResponseSchema },
  analyticsSourceInfo: { response: sourceInfoResponseSchema },
} as const

/**
 * Body for the public v1 sitemap action operation. One endpoint, four actions:
 * `submit`/`delete` operate on a specific sitemap URL (feedpath required),
 * `refresh` re-fetches the GSC sitemap index and records health.
 */
export const partnerSitemapActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('submit').describe('Send this Sitemap to Google.'),
    sitemapUrl: z.string().min(1).describe('Full URL of the Sitemap.'),
  }),
  z.object({
    action: z.literal('delete').describe('Remove this Sitemap from Search Console.'),
    sitemapUrl: z.string().min(1).describe('Full URL of the Sitemap.'),
  }),
  z.object({ action: z.literal('refresh').describe('Read the Sitemap list of Google again, and send nothing.') }),
  z.object({ action: z.literal('auto-discover').describe('Find a Sitemap on the Site, and send it to Google too.') }),
])

export const partnerSitemapActionResponseSchema = z.discriminatedUnion('action', [
  z.object({
    success: z.boolean(),
    action: z.enum(['submitted', 'deleted']),
    sitemapUrl: z.string().min(1),
    sitemapCount: z.number().int().nonnegative(),
  }).loose(),
  z.object({
    success: z.literal(true),
    action: z.literal('refreshed'),
    sitemapCount: z.number().int().nonnegative(),
    changed: z.boolean(),
  }).loose(),
  z.object({
    success: z.boolean(),
    action: z.literal('auto-discover'),
    discovered: z.string().nullable(),
    submitError: z.string().nullable().optional(),
    sitemapCount: z.number().int().nonnegative(),
  }).loose(),
])

const storedSitemapRead = z.string().min(1).optional().describe('Which stored read of the Sitemaps to use, as generationId in an earlier answer. Omit for the newest one.')

export const gscdumpSitemapMembershipParamsSchema = z.object({
  urls: z.array(z.string().min(1).max(2048)).max(500).describe('Up to 500 full URLs to look up. They must be the same as in the Sitemap to the letter, so a final slash counts.'),
  generationId: storedSitemapRead,
}).strict()

export const gscdumpSitemapMembershipEvidenceSchema = z.discriminatedUnion('_tag', [
  z.object({
    _tag: z.literal('present'),
    url: z.string(),
    feedpath: z.string(),
    lastmod: z.string().nullable(),
    firstSeenAt: z.number().int().nonnegative(),
    lastSeenAt: z.number().int().nonnegative(),
  }).strict(),
  z.object({
    _tag: z.literal('absent'),
    url: z.string(),
    observedAt: z.number().int().nonnegative(),
  }).strict(),
  z.object({
    _tag: z.literal('unknown'),
    url: z.string(),
    reason: z.enum([
      'no_generation',
      'generation_not_found',
      'generation_incomplete',
      'history_pruned',
      'invalid_url',
    ]),
  }).strict(),
])

export const gscdumpSitemapMembershipResponseSchema = z.object({
  generation: gscdumpSitemapGenerationSchema.nullable(),
  evidence: z.array(gscdumpSitemapMembershipEvidenceSchema),
  meta: z.object({
    requested: z.number().int().nonnegative(),
    checked: z.number().int().nonnegative(),
    matched: z.number().int().nonnegative(),
  }).strict(),
}).strict()

const oneSitemap = z.string().min(1).optional().describe('Only URLs of this Sitemap, as its full URL. Omit for all Sitemaps.')

export const gscdumpSitemapUrlsQuerySchema = z.object({
  generationId: storedSitemapRead,
  feedpath: oneSitemap,
  cursor: z.string().min(1).optional().describe('The nextCursor of the page before. Keep generationId and feedpath as they were.'),
  limit: z.coerce.number().int().min(1).max(10_000).optional().describe('Maximum URLs to return (1 to 10000, default 500).'),
}).strict()

export const gscdumpSitemapUrlsResponseSchema = z.object({
  generation: gscdumpSitemapGenerationSchema,
  items: z.array(z.object({
    url: z.string(),
    feedpath: z.string(),
    lastmod: z.string().nullable(),
    firstSeenAt: z.number().int().nonnegative(),
    lastSeenAt: z.number().int().nonnegative(),
  }).strict()),
  page: z.object({
    nextCursor: z.string().nullable(),
    limit: z.number().int().positive(),
  }).strict(),
}).strict()

export const gscdumpSitemapExportQuerySchema = z.object({
  generationId: storedSitemapRead,
  feedpath: oneSitemap,
}).strict()

export const gscdumpSitemapExportResponseSchema = z.object({
  generation: gscdumpSitemapGenerationSchema,
  export: z.discriminatedUnion('_tag', [
    z.object({
      _tag: z.literal('url'),
      url: z.url(),
      expiresAt: z.number().int().nonnegative(),
      contentType: z.literal('application/x-ndjson'),
      contentEncoding: z.enum(['identity', 'gzip']),
    }).strict(),
    z.object({
      _tag: z.literal('unavailable'),
      reason: z.enum(['generation_not_found', 'export_unavailable']),
    }).strict(),
  ]),
}).strict()

export const partnerControlEndpointSchemas = {
  appUser: { response: gscdumpUserMeResponseSchema },
  appHealth: { response: gscdumpHealthResponseSchema },
  appSyncProgress: { response: gscdumpSyncProgressResponseSchema },
  appSyncJobs: { response: gscdumpSyncJobsResponseSchema },
  registerUser: { body: registerPartnerUserSchema, response: gscdumpUserRegistrationSchema },
  updateUserTokens: { body: updatePartnerUserTokensSchema, response: z.object({ userId: z.string(), updated: z.boolean(), sites: z.array(gscdumpAvailableSiteSchema) }).loose() },
  getUserStatus: { response: gscdumpUserStatusSchema },
  getUserLifecycle: { response: partnerLifecycleResponseSchema },
  getUserSites: { response: z.object({ sites: z.array(gscdumpUserSiteSchema) }).loose() },
  getAvailableSites: { response: z.object({ sites: z.array(gscdumpAvailableSiteSchema) }).loose() },
  registerSite: { body: registerPartnerSiteSchema, response: gscdumpSiteRegistrationSchema },
  bulkRegisterSites: { body: bulkRegisterPartnerSitesSchema, response: bulkRegisterPartnerSitesResponseSchema },
  deleteUser: { response: gscdumpDeletePartnerUserResponseSchema },
  getAnalysisSources: { response: gscdumpAnalysisSourcesResponseSchema },
  getData: { state: builderStateSchema, options: dataQueryOptionsSchema, response: gscdumpDataResponseSchema },
  getDataDetail: { state: builderStateSchema, options: dataDetailOptionsSchema, response: gscdumpDataDetailResponseSchema },
  getIndexing: { response: gscdumpIndexingResponseSchema },
  getIndexingUrls: { query: indexingUrlsParamsSchema, response: gscdumpIndexingUrlsResponseSchema },
  getIndexingDiagnostics: { query: indexingDiagnosticsParamsSchema, response: gscdumpIndexingDiagnosticsResponseSchema },
  requestIndexingInspect: { body: indexingInspectRequestSchema, response: indexingInspectAnyResponseSchema },
  getUserSettings: { response: gscdumpUserSettingsSchema },
  patchUserSettings: { body: gscdumpUserSettingsSchema.partial(), response: gscdumpUserSettingsSchema },
  recoverPermission: { response: gscdumpPermissionRecoverySchema },
  getTopAssociation: { query: gscdumpTopAssociationParamsSchema, response: gscdumpTopAssociationResponseSchema },
  getKeywordSparklines: { body: gscdumpKeywordSparklinesParamsSchema, response: gscdumpKeywordSparklinesResponseSchema },
  getQueryTrend: { query: gscdumpQueryTrendParamsSchema, response: gscdumpQueryTrendResponseSchema },
  getPageTrend: { query: gscdumpPageTrendParamsSchema, response: gscdumpPageTrendResponseSchema },
  getCanonicalMismatches: { response: gscdumpCanonicalMismatchesResponseSchema },
  getIndexPercent: { query: gscdumpIndexPercentParamsSchema, response: gscdumpIndexPercentResponseSchema },
  getSiteReport: { response: gscdumpSiteReportResponseSchema },
  createTeam: { body: createPartnerTeamSchema, response: partnerTeamCreatedResponseSchema },
  renameTeam: { body: renamePartnerTeamSchema, response: partnerTeamRenamedResponseSchema },
  deleteTeam: { response: partnerTeamDeletedResponseSchema },
  listTeamMembers: { response: partnerTeamMembersResponseSchema },
  addTeamMember: { body: addPartnerTeamMemberSchema, response: partnerTeamMemberAddedResponseSchema },
  updateTeamMemberRole: { body: z.object({ role: gscdumpTeamRoleSchema }), response: partnerTeamMemberRoleResponseSchema },
  removeTeamMember: { response: partnerTeamMemberRemovedResponseSchema },
  bindSiteToTeam: { body: bindPartnerSiteTeamSchema, response: partnerSiteTeamBindingResponseSchema },
  getTeamCatalog: { response: teamCatalogRefSchema },
  bindTeamCatalog: { body: bindPartnerTeamCatalogSchema, response: bindPartnerTeamCatalogResponseSchema },
  getUserSiteIntIdCrosswalk: { response: siteIntIdCrosswalkResponseSchema },
  requestSiteVerificationToken: { body: gscVerificationRequestSchema, response: gscVerificationTokenResponseSchema },
  addAndVerifySite: { body: gscVerificationRequestSchema, response: gscAddAndVerifyResponseSchema },
  realtimeEvent: { message: partnerRealtimeEventSchema },
  webhook: { message: partnerWebhookEnvelopeSchema },
} as const

export const partnerEndpointSchemas = {
  ...analyticsEndpointSchemas,
  ...partnerControlEndpointSchemas,
} as const
