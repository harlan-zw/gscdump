import type { HttpV1ProtocolOperation } from './http-core'
import { z } from 'zod'
import { siteHoldReasonSchema } from '../entitlements'
import {
  watchedUrlsChangeRequestSchema,
  watchedUrlsChangeResponseSchema,
} from '../indexing-coverage'
import {
  addPartnerTeamMemberSchema,
  bindPartnerSiteTeamSchema,
  bindPartnerTeamCatalogResponseSchema,
  bindPartnerTeamCatalogSchema,
  builderStateSchema,
  createPartnerTeamSchema,
  gscComparisonFilterSchema,
  gscComparisonOrderBySchema,
  gscdumpAvailableSiteSchema,
  gscdumpDataDetailResponseSchema,
  gscdumpDataResponseSchema,
  gscdumpDeletePartnerUserResponseSchema,
  gscdumpIndexPercentResponseSchema,
  gscdumpKeywordSparklinesResponseSchema,
  gscdumpSitemapMembershipParamsSchema,
  gscdumpSitemapMembershipResponseSchema,
  gscdumpSiteRegistrationSchema,
  gscdumpTeamRoleSchema,
  gscdumpUserRegistrationSchema,
  partnerSitemapActionResponseSchema,
  partnerSitemapActionSchema,
  partnerSiteTeamBindingResponseSchema,
  partnerTeamCreatedResponseSchema,
  partnerTeamDeletedResponseSchema,
  partnerTeamMemberAddedResponseSchema,
  partnerTeamMemberRemovedResponseSchema,
  partnerTeamMemberRoleResponseSchema,
  partnerTeamMembersResponseSchema,
  partnerTeamRenamedResponseSchema,
  registerPartnerSiteSchema,
  registerPartnerUserSchema,
  renamePartnerTeamSchema,
  siteIntIdCrosswalkResponseSchema,
  teamCatalogRefSchema,
  updatePartnerUserTokensSchema,
} from '../schemas'
import {
  siteVersionBeginRequestSchema,
  siteVersionCandidateRequestSchema,
  siteVersionCandidateSchema,
  siteVersionIdentityResponseSchema,
  siteVersionPreviewRequestSchema,
  siteVersionPreviewSchema,
} from '../site-version'
import { userIntegrationActivityV1Schemas } from './agent-usage'
import {
  annotationIdV1Schema,
  createSiteAnnotationV1Schema,
  siteAnnotationDeleteV1Schemas,
  siteAnnotationMutationV1Schemas,
  updateSiteAnnotationV1Schema,
} from './annotations'
import { bingConnectionV1Schemas } from './bing'
import {
  bingAuthorizationConfirmRequestV1Schema,
  bingAuthorizationConfirmResultV1Schemas,
  bingAuthorizationRequestV1Schema,
  bingAuthorizationV1Schemas,
  bingLinkResultV1Schemas,
  bingSitemapSubmitRequestV1Schema,
  bingSitemapSubmitResultV1Schemas,
  bingSitesQueryV1Schema,
  bingSitesV1Schemas,
} from './bing-sites'
import {
  createGscdumpV1BrowserSchemas,
  GSCDUMP_V1_ANALYTICS_DIMENSIONS,
} from './browser'
import { fleetSummaryV1DataSchemas, fleetSummaryV1RequestSchema } from './fleet'
import { generativeAiCoverageDataV1Schema, generativeAiCoverageQueryV1Schema, generativeAiReportDataV1Schema, generativeAiReportQueryV1Schema } from './generative-ai'
import { googleSubmissionReceiptV1Schemas, googleSubmitV1Schema, indexingApiGrantUpdateV1Schema, indexingApiGrantV1Schemas, siteIndexingApiGrantV1Schemas } from './google-indexing'
import {
  defineAnswerMeta,
  defineHttpOperation,
  defineHttpSurface,
  defineResponseObject,
  defineSuccessResponse,
  HTTP_V1_ERROR_CODES,
} from './http-core'
import { indexNowAutomaticSendingUpdateV1Schema, indexNowConfigureV1Schema, indexNowSubmissionReceiptV1Schemas, indexNowSubmitV1Schema, indexNowSwitchHostV1Schema } from './indexnow'
import { indexNowSitesQueryV1Schema, indexNowSitesV1Schemas } from './indexnow-sites'
import { OFFSET, SEARCH_TYPE } from './input-words'
import {
  describeInputs,
  errorEnvelopeSchemas,
  partnerResponseMeta,
  partnerSiteErrors,
  realtimeSchemas,
  requestHeaders,
  searchTypeInput,
  siteParams,
  userIdInput,
  userParams,
  windowShape,
} from './operation-parts'
import { siteReads } from './operations/index.generated'
import {
  attachPlatformPropertyV1Schema,
  platformPropertyBindingIdV1Schema,
  platformPropertyCandidateV1Schema,
  platformPropertyCoverageV1Schema,
  platformPropertyPerformanceQueryV1Schema,
  platformPropertyPerformanceV1Schema,
  platformPropertySqlInputV1Schema,
  platformPropertySqlResultV1Schema,
  sitePlatformPropertyV1Schema,
  updatePlatformPropertyV1Schema,
} from './platform-properties'
import {
  GSCDUMP_REALTIME_ACK_POLICY,
  GSCDUMP_REALTIME_CLOSE_CODES,
  GSCDUMP_REALTIME_CONNECTION_POLICY,
  GSCDUMP_REALTIME_LIMITS,
  GSCDUMP_REALTIME_MAX_CONNECTION_SECONDS,
  GSCDUMP_REALTIME_PING,
  GSCDUMP_REALTIME_PONG,
  GSCDUMP_REALTIME_PROTOCOL_VERSION,
  GSCDUMP_REALTIME_REPLAY_POLICY,
  GSCDUMP_REALTIME_SUBPROTOCOL,
  GSCDUMP_REALTIME_TICKET_AUDIENCE,
  GSCDUMP_REALTIME_TICKET_ISSUER,
  GSCDUMP_REALTIME_TICKET_POLICY,
  GSCDUMP_REALTIME_TICKET_PREFIX,
  GSCDUMP_REALTIME_TICKET_TTL_SECONDS,
  REALTIME_V1_EVENT_SEMANTICS,
} from './realtime'
import { recordExportFileV1Schema, recordExportManifestV1Schemas, recordExportParquetV1Response } from './record-export'
import { runReportV1DataSchemas, runReportV1RequestSchema } from './report'
import { GSCDUMP_V1_ROUTE_SURFACES } from './route-surfaces'
import { sitemapSubmitResultV1Schemas } from './sitemap-submission'
import {
  analyticsSqlDataV1Schemas,
  analyticsSqlRequestV1Schema,
  analyticsSqlSchemaDataV1Schemas,
  analyticsSqlSchemaQueryV1Schema,
} from './sql'
import { GSCDUMP_HTTP_V1_VERSION } from './version'

// The exact inferred return is the source for all exported schema-derived DTO types.
// eslint-disable-next-line ts/explicit-function-return-type
export function createGscdumpV1Protocol() {
  const browserSchemas = createGscdumpV1BrowserSchemas(realtimeSchemas)
  const surfaceSchema = z.enum(['partner', 'analytics', 'realtime'])
  // `teams` carries two identifiers: `id` (raw uuid primary key) and
  // `public_id` (the `t_…` form). The partner HTTP handlers resolve teams by
  // `id`, and `partner.teams.create` returns that uuid as `team.id`, so the id
  // a partner is handed is the uuid — never the `t_` form. Admitting only
  // `publicTeamId` here made every `{teamId}` partner operation unreachable:
  // the SDK validates the request before sending, so callers got
  // `<op>: invalid request params` with no HTTP status at all.
  //
  // Both forms are accepted until the surface is migrated onto public ids
  // (create returning `publicId`, handlers resolving it, partners backfilled).
  // The two shapes are disjoint, so accepting both is unambiguous.
  const partnerTeamPathId = z.union([realtimeSchemas.publicTeamId, z.uuid()])
  const teamParams = z.strictObject({ teamId: partnerTeamPathId.describe('ID of the Team: the UUID that partner.teams.create returns as team.id, or its t_ ID.') })
  const responseMeta = defineAnswerMeta({
    requestId: realtimeSchemas.publicRequestId,
    surface: surfaceSchema,
    version: z.literal(GSCDUMP_HTTP_V1_VERSION),
  })
  const userIntegrationActivityResponse = defineSuccessResponse(userIntegrationActivityV1Schemas, partnerResponseMeta)
  const recordExportManifestResponse = defineSuccessResponse(recordExportManifestV1Schemas, partnerResponseMeta)
  const runReportResponse = defineSuccessResponse(runReportV1DataSchemas, responseMeta)
  const fleetSummaryResponse = defineSuccessResponse(fleetSummaryV1DataSchemas, responseMeta)
  const analyticsSqlResponse = defineSuccessResponse(analyticsSqlDataV1Schemas, responseMeta)
  const analyticsSqlSchemaResponse = defineSuccessResponse(analyticsSqlSchemaDataV1Schemas, responseMeta)
  const realtimeResponseMeta = defineResponseObject({
    requestId: realtimeSchemas.publicRequestId,
    surface: z.literal('realtime'),
    version: z.literal(GSCDUMP_HTTP_V1_VERSION),
  })
  const requestMetadata = z.strictObject({
    requestId: realtimeSchemas.publicRequestId,
    surface: surfaceSchema,
    version: z.literal(GSCDUMP_HTTP_V1_VERSION),
  })

  const errorEnvelope = errorEnvelopeSchemas(HTTP_V1_ERROR_CODES, realtimeSchemas.publicRequestId)

  const {
    analyticsRowsRequest,
    analyticsRowsResponse,
    lifecycleResponse,
  } = browserSchemas
  // The browser entry makes this request and must stay small, so its words are here.
  describeInputs(analyticsRowsRequest, {
    source: 'Pass live to ask Google now. Omit to read the record of the Site.',
    dimensions: 'Dimensions to group rows by.',
    metrics: 'Metrics to return. Omit for all four.',
    filter: 'Which rows to return, in the form that gscdump/query writes. Without a date range, the read covers all synced days.',
    prefilter: 'Metric conditions on stored rows before they are added up. Rows that fail are missing from the sums. A live read refuses it.',
    orderBy: 'Order of the rows. Defaults to clicks, highest first.',
    rowLimit: 'Maximum rows to return (1 to 25000). Defaults to 100, or to 1000 for a live read.',
    startRow: OFFSET,
    dataState: 'Days that Google may answer with: final, all (unfinished days too), or hourly_all (needs the dimension hour). Only a live read uses it.',
    aggregationType: 'How Google adds up rows. Only a live read uses it.',
    searchType: SEARCH_TYPE,
  })
  describeInputs(analyticsRowsRequest.shape.orderBy.unwrap(), {
    column: 'Metric or date to order by.',
    dir: 'Sort direction.',
  })
  const dimensions = GSCDUMP_V1_ANALYTICS_DIMENSIONS
  const analyticsMeta = {
    producer: analyticsRowsResponse.producer.shape.meta,
    client: analyticsRowsResponse.client.shape.meta,
  }

  // Reports preserve the richer hosted read model (totals, comparisons and
  // sync metadata) that cannot be reconstructed from the raw rows operation.
  // The request envelope is closed while BuilderState remains intentionally
  // extensible, matching the query package's versioned grammar.
  const analyticsReportState = builderStateSchema.extend({
    dimensions: z.array(z.enum(dimensions)).min(1).describe('Dimensions to group rows by. The list Report refuses date, and the detail Report needs it.'),
    searchType: searchTypeInput,
  })
  const reportState = 'The query, in the form that gscdump/query writes: dimensions, filter, orderBy, rowLimit, startRow, searchType. The filter must hold a date range. All four metrics always come back.'
  const reportComparison = 'The same query over an earlier window, as a whole query. It is not a name such as prev-period.'
  const analyticsListReportState = analyticsReportState.refine(
    state => !state.dimensions.includes('date'),
    { message: 'List reports do not accept the date dimension.', path: ['dimensions'] },
  )
  const analyticsDetailReportState = analyticsReportState.refine(
    state => state.dimensions.includes('date'),
    { message: 'Detail reports require the date dimension.', path: ['dimensions'] },
  )
  const analyticsReportRequest = z.strictObject({
    state: analyticsListReportState.describe(reportState),
    comparison: analyticsListReportState.optional().describe(reportComparison),
    filter: gscComparisonFilterSchema.optional().describe('Only rows that are new or lost by impressions, or improving or declining by clicks, against comparison. Without comparison it does nothing.'),
    comparisonOrderBy: gscComparisonOrderBySchema.extend({
      column: gscComparisonOrderBySchema.shape.column.describe('Order by clicksChange: the clicks now minus the clicks before.'),
      dir: gscComparisonOrderBySchema.shape.dir.describe('Use asc for the largest losses first, or desc for the largest gains.'),
    }).optional().describe('Order rows by their change before rowLimit cuts them. Needs comparison.'),
  }).refine(
    request => request.comparisonOrderBy === undefined || request.comparison !== undefined,
    { message: 'comparisonOrderBy requires a comparison window.', path: ['comparisonOrderBy'] },
  )
  const analyticsReportDetailRequest = z.strictObject({
    state: analyticsDetailReportState.describe(reportState),
    comparison: analyticsDetailReportState.optional().describe(reportComparison),
  })
  const analyticsReportData = defineResponseObject(gscdumpDataResponseSchema.shape)
  const analyticsReportDetailData = defineResponseObject(gscdumpDataDetailResponseSchema.shape)
  const analyticsReportResponse = defineSuccessResponse(analyticsReportData, analyticsMeta)
  const analyticsReportDetailResponse = defineSuccessResponse(analyticsReportDetailData, analyticsMeta)
  const availableSitesQuery = z.strictObject({
    refresh: z.union([
      z.literal(true),
      z.literal(1),
      z.literal('true'),
      z.literal('1'),
    ]).optional().describe('Pass 1 or true to read the list from Google now. Omit it for the stored list: 0 and false are refused.'),
  })
  // A partner names the Team a new Site lands in, so a workspace member's
  // Site joins the workspace Team instead of that member's personal Team.
  const registerSiteRequest = registerPartnerSiteSchema
    .omit({ userId: true, teamId: true })
    .extend({ teamId: partnerTeamPathId.optional().describe('Team to put the Site in (t_... or UUID). Only a partner key can choose: with a user key, the Site goes to the current Team of the user.') })
    .strict()
  const indexNowConnectionResponse = siteReads.getSiteIndexNowConnection.responses[200]
  const bingConnectionResponse = defineSuccessResponse(bingConnectionV1Schemas, partnerResponseMeta)
  const indexNowSubmissionResponse = defineSuccessResponse(defineResponseObject({ submissionReceipt: indexNowSubmissionReceiptV1Schemas.producer }, { submissionReceipt: indexNowSubmissionReceiptV1Schemas.client }), partnerResponseMeta)
  const indexingApiGrantResponse = defineSuccessResponse(indexingApiGrantV1Schemas, partnerResponseMeta)
  const siteIndexingApiGrantResponse = defineSuccessResponse(siteIndexingApiGrantV1Schemas, partnerResponseMeta)
  const googleSubmissionResponse = defineSuccessResponse(defineResponseObject({ submissionReceipt: googleSubmissionReceiptV1Schemas.producer }, { submissionReceipt: googleSubmissionReceiptV1Schemas.client }), partnerResponseMeta)
  const bingSitesResponse = defineSuccessResponse(bingSitesV1Schemas, partnerResponseMeta)
  const indexNowSitesResponse = defineSuccessResponse(indexNowSitesV1Schemas, partnerResponseMeta)
  const bingLinkResponse = defineSuccessResponse(bingLinkResultV1Schemas, partnerResponseMeta)
  const bingAuthorizationResponse = defineSuccessResponse(bingAuthorizationV1Schemas, partnerResponseMeta)
  const bingAuthorizationConfirmResponse = defineSuccessResponse(bingAuthorizationConfirmResultV1Schemas, partnerResponseMeta)
  const bingSitemapSubmitResponse = defineSuccessResponse(bingSitemapSubmitResultV1Schemas, partnerResponseMeta)
  const sitemapSubmitResponse = defineSuccessResponse(sitemapSubmitResultV1Schemas, partnerResponseMeta)
  const availableSitesResponse = defineSuccessResponse(defineResponseObject({ sites: z.array(gscdumpAvailableSiteSchema) }), partnerResponseMeta)
  const siteRegistrationResponse = defineSuccessResponse(defineResponseObject(gscdumpSiteRegistrationSchema.shape), partnerResponseMeta)
  const siteDeletionResponse = defineSuccessResponse(defineResponseObject({
    deleted: z.literal(true),
    siteId: realtimeSchemas.publicSiteId,
    siteUrl: z.string().min(1),
  }), partnerResponseMeta)
  const userRegistrationResponse = defineSuccessResponse(defineResponseObject(gscdumpUserRegistrationSchema.shape), partnerResponseMeta)
  const userTokenUpdateResponse = defineSuccessResponse(defineResponseObject({
    userId: realtimeSchemas.publicUserId,
    updated: z.boolean(),
    sites: z.array(gscdumpAvailableSiteSchema),
  }), partnerResponseMeta)
  // API keys a partner issues on a user's behalf. They are separate from the
  // partner's own per-user credential, so a user can revoke one without
  // breaking the partner. The raw key appears only in the create response.
  const partnerUserApiKeyLabel = z.string().min(1).max(64)
  const partnerUserApiKeyId = z.string().regex(/^ak_[\w-]+$/)
  const partnerUserApiKeyParams = userParams.extend({
    keyId: partnerUserApiKeyId.describe('ID of the API key (ak_...), from partner.users.api_keys.list. Not the key itself.'),
  })
  const createUserApiKeyRequest = z.strictObject({
    label: z.string().trim().min(1).max(64).describe('Name for the key, so that a person can tell it from others (1 to 64 characters).'),
  })
  const partnerUserApiKeyCreatedAt = z.number().int().nonnegative()
  const createUserApiKeyResponse = defineSuccessResponse(defineResponseObject({
    keyId: partnerUserApiKeyId,
    apiKey: z.string().regex(/^gsd_user_[\w-]+$/),
    preview: z.string().min(1),
    label: partnerUserApiKeyLabel,
    createdAt: partnerUserApiKeyCreatedAt,
  }), partnerResponseMeta)
  const partnerUserApiKey = defineResponseObject({
    keyId: partnerUserApiKeyId,
    preview: z.string().min(1),
    label: partnerUserApiKeyLabel,
    createdAt: partnerUserApiKeyCreatedAt,
    lastUsedAt: z.number().int().nonnegative().nullable(),
  })
  const listUserApiKeysResponse = defineSuccessResponse(defineResponseObject(
    { keys: z.array(partnerUserApiKey.producer) },
    { keys: z.array(partnerUserApiKey.client) },
  ), partnerResponseMeta)
  const revokeUserApiKeyResponse = defineSuccessResponse(defineResponseObject({
    ok: z.literal(true),
    keyId: partnerUserApiKeyId,
  }), partnerResponseMeta)
  // The Meters that apply to a user's Sites in one partner's usage pool. An
  // exempt partner's Sites count against no Meter, so `exempt` carries none.
  const entitlementCount = z.number().int().nonnegative()
  const entitlementUsage = defineResponseObject({ used: entitlementCount, allowance: entitlementCount })
  const preservedRowsUsage = defineResponseObject({ used: entitlementCount.nullable(), allowance: entitlementCount })
  const urlInspectionsUsage = defineResponseObject({
    used: entitlementCount,
    allowance: entitlementCount.nullable(),
    resetsAt: z.iso.date(),
  })
  const entitlementMeters = defineResponseObject({
    sites: entitlementUsage.producer,
    preservedRows: preservedRowsUsage.producer,
    urlInspections: urlInspectionsUsage.producer,
  }, {
    sites: entitlementUsage.client,
    preservedRows: preservedRowsUsage.client,
    urlInspections: urlInspectionsUsage.client,
  })
  const heldSite = defineResponseObject({ siteId: realtimeSchemas.publicSiteId, hold: siteHoldReasonSchema })
  const exemptEntitlements = defineResponseObject({ mode: z.literal('exempt') })
  const meteredEntitlementsShape = {
    mode: z.literal('metered'),
    phase: z.enum(['beta', 'billing']),
    sizeLimitRowsPerDay: z.number().int().positive(),
  }
  const meteredEntitlements = defineResponseObject({
    ...meteredEntitlementsShape,
    meters: entitlementMeters.producer,
    heldSites: z.array(heldSite.producer),
  }, {
    ...meteredEntitlementsShape,
    meters: entitlementMeters.client,
    heldSites: z.array(heldSite.client),
  })
  const userEntitlementsResponse = defineSuccessResponse({
    producer: z.discriminatedUnion('mode', [exemptEntitlements.producer, meteredEntitlements.producer]),
    client: z.discriminatedUnion('mode', [exemptEntitlements.client, meteredEntitlements.client]),
  }, partnerResponseMeta)
  const keywordSparklinesRequest = z.strictObject({
    keywords: z.array(z.string().trim().min(1)).min(1).max(20).describe('1 to 20 exact search queries, as Google writes them (lower case).'),
    ...windowShape,
    searchType: searchTypeInput,
  })
  const indexingInspectRequest = z.strictObject({
    urls: z.array(z.string().url()).min(1).max(10).describe('1 to 10 Page URLs on the Site host. Each one uses a URL Inspection. One URL with a fragment (#) refuses the whole call.'),
  })
  const keywordSparklinesResponse = defineSuccessResponse(defineResponseObject(gscdumpKeywordSparklinesResponseSchema.shape), partnerResponseMeta)
  const permissionRecoveryResponse = defineSuccessResponse(defineResponseObject({
    success: z.boolean(),
    permissionLevel: z.string().nullable(),
    jobsQueued: z.number().int().nonnegative(),
    message: z.string().min(1),
  }), partnerResponseMeta)
  // `ParsedIndexingResult` (gscdump/api/inspection.ts): url + nullable-string facts.
  const inspectionFact = z.string().nullable()
  const inspectionResult = z.object({
    url: z.string(),
    verdict: inspectionFact,
    coverageState: inspectionFact,
    indexingState: inspectionFact,
    robotsTxtState: inspectionFact,
    pageFetchState: inspectionFact,
    lastCrawlTime: inspectionFact,
    crawlingUserAgent: inspectionFact,
    userCanonical: inspectionFact,
    googleCanonical: inspectionFact,
    sitemaps: inspectionFact,
    referringUrls: inspectionFact,
    mobileVerdict: inspectionFact,
    mobileIssues: inspectionFact,
    richResultsVerdict: inspectionFact,
    richResultsItems: inspectionFact,
    ampVerdict: inspectionFact,
    ampUrl: inspectionFact,
    ampIndexingState: inspectionFact,
    ampIndexStatusVerdict: inspectionFact,
    ampRobotsTxtState: inspectionFact,
    ampPageFetchState: inspectionFact,
    ampLastCrawlTime: inspectionFact,
    ampIssues: inspectionFact,
    inspectionResultLink: inspectionFact,
  })
  const indexingInspectionResponse = defineSuccessResponse(defineResponseObject({
    siteId: realtimeSchemas.publicSiteId,
    rateLimit: z.strictObject({
      reserved: z.number().int().nonnegative(),
      remaining: z.number().int().nonnegative(),
      limit: z.number().int().positive(),
    }),
    results: z.array(inspectionResult),
    errors: z.array(z.strictObject({ url: z.string(), error: z.string() })),
    skipped: z.array(z.strictObject({ url: z.string(), reason: z.enum(['domain_mismatch', 'rate_limited']) })),
  }), partnerResponseMeta)
  const watchedUrlsChangeResponse = defineSuccessResponse(defineResponseObject(watchedUrlsChangeResponseSchema.shape), partnerResponseMeta)
  const indexPercentQuery = z.strictObject({
    invisibleLimit: z.coerce.number().int().min(1).max(500).optional().describe('Maximum sitemap URLs without impressions to return (1 to 500, default 100).'),
    invisibleOffset: z.coerce.number().int().min(0).max(1_000_000).optional().describe('Zero-based offset for paging invisible sitemap URLs (0 to 1000000, default 0).'),
    orphanLimit: z.coerce.number().int().min(1).max(500).optional().describe('Maximum ranking Pages absent from sitemaps to return, ordered by impressions descending (1 to 500, default 100).'),
  })
  const indexPercentResponse = defineSuccessResponse(defineResponseObject(gscdumpIndexPercentResponseSchema.shape), partnerResponseMeta)

  // ── 1.3.0 promotions (2026-07-22 full train, tranches C+D) ──────────────────
  // Tranche C (sitemap actions + membership) reuses the wire schemas the
  // private handlers already self-validate against. Tranche D (partner team +
  // user plumbing) does the same wherever a named schema exists; the
  // verification-token/add-and-verify/cross-source/keyword-enrich shapes have
  // no schemas.ts counterpart so they're authored fresh here, matching the
  // decided FINAL spec exactly.
  const sitemapActionRequest = partnerSitemapActionSchema
  const sitemapActionResponse = defineSuccessResponse(
    { producer: partnerSitemapActionResponseSchema, client: partnerSitemapActionResponseSchema },
    partnerResponseMeta,
  )
  const sitemapMembershipRequest = gscdumpSitemapMembershipParamsSchema.strict()
  const sitemapMembershipResponse = defineSuccessResponse(defineResponseObject(gscdumpSitemapMembershipResponseSchema.shape), partnerResponseMeta)

  const createTeamRequest = createPartnerTeamSchema.strict()
  const teamCreatedResponse = defineSuccessResponse(defineResponseObject(partnerTeamCreatedResponseSchema.shape), partnerResponseMeta)
  const renameTeamRequest = renamePartnerTeamSchema.strict()
  const teamRenamedResponse = defineSuccessResponse(defineResponseObject(partnerTeamRenamedResponseSchema.shape), partnerResponseMeta)
  const teamDeletedResponse = defineSuccessResponse(defineResponseObject(partnerTeamDeletedResponseSchema.shape), partnerResponseMeta)
  const teamMembersResponse = defineSuccessResponse(defineResponseObject(partnerTeamMembersResponseSchema.shape), partnerResponseMeta)
  const addTeamMemberRequest = addPartnerTeamMemberSchema.strict()
  const teamMemberAddedResponse = defineSuccessResponse(defineResponseObject(partnerTeamMemberAddedResponseSchema.shape), partnerResponseMeta)
  const updateTeamMemberRoleRequest = z.strictObject({
    role: gscdumpTeamRoleSchema.describe('New role: admin manages the Team and its Sites, editor manages Sites, viewer only reads.'),
  })
  const teamMemberRoleResponse = defineSuccessResponse(defineResponseObject(partnerTeamMemberRoleResponseSchema.shape), partnerResponseMeta)
  const teamMemberRemovedResponse = defineSuccessResponse(defineResponseObject(partnerTeamMemberRemovedResponseSchema.shape), partnerResponseMeta)
  const bindSiteTeamRequest = bindPartnerSiteTeamSchema.strict()
  const siteTeamBindingResponse = defineSuccessResponse(defineResponseObject(partnerSiteTeamBindingResponseSchema.shape), partnerResponseMeta)
  const teamCatalogResponse = defineSuccessResponse(defineResponseObject(teamCatalogRefSchema.shape), partnerResponseMeta)
  const bindTeamCatalogRequest = bindPartnerTeamCatalogSchema.strict()
  const teamCatalogBindResponse = defineSuccessResponse(defineResponseObject(bindPartnerTeamCatalogResponseSchema.shape), partnerResponseMeta)
  const siteIntIdCrosswalkResponse = defineSuccessResponse(defineResponseObject(siteIntIdCrosswalkResponseSchema.shape), partnerResponseMeta)
  const deletePartnerUserResponse = defineSuccessResponse(defineResponseObject(gscdumpDeletePartnerUserResponseSchema.shape), partnerResponseMeta)

  // No schemas.ts equivalent yet — token minting/verification and the
  // cross-source/keyword-enrich shapes are authored fresh from the FINAL spec.
  const verificationMethodSchema = z.enum(['META', 'FILE', 'DNS_TXT', 'DNS_CNAME', 'ANALYTICS', 'TAG_MANAGER'])
  const verificationTokenRequest = z.strictObject({
    siteUrl: z.string().min(1).describe('Search Console property: sc-domain:example.com, or a URL such as https://example.com/.'),
    method: verificationMethodSchema.optional().describe('How to prove ownership. Defaults to DNS_TXT for a domain property and META for a URL. A domain property accepts only DNS: the others turn into DNS_TXT.'),
  })
  const verificationSiteShape = z.object({ type: z.string(), identifier: z.string() }).loose()
  const verificationTokenResponse = defineSuccessResponse(defineResponseObject({
    siteUrl: z.string(),
    site: verificationSiteShape,
    method: z.string(),
    token: z.string(),
    metaContent: z.string().nullable(),
    dnsRecord: z.object({
      type: z.enum(['TXT', 'CNAME']),
      host: z.string(),
      value: z.string(),
    }).nullable(),
  }), partnerResponseMeta)
  const addAndVerifySiteRequest = verificationTokenRequest
  const addAndVerifySiteResponse = defineSuccessResponse(defineResponseObject({
    siteUrl: z.string(),
    site: verificationSiteShape,
    method: z.string(),
    verified: z.literal(true),
    owners: z.array(z.string()).optional(),
  }), partnerResponseMeta)

  const responseStreamHead = defineResponseObject({
    streamId: realtimeSchemas.streamId,
    sequence: realtimeSchemas.sequence,
  })
  const headData = defineResponseObject(
    { head: responseStreamHead.producer },
    { head: responseStreamHead.client },
  )
  const headResponse = defineSuccessResponse(headData, realtimeResponseMeta)
  const ticketDataProducerShape = {
    socketUrl: z.url().refine(value => value.startsWith('wss://'), 'socketUrl must use wss.'),
    protocol: z.literal(GSCDUMP_REALTIME_SUBPROTOCOL),
    protocolVersion: z.literal(GSCDUMP_REALTIME_PROTOCOL_VERSION),
    ticket: z.string().max(GSCDUMP_REALTIME_TICKET_POLICY.maxBytes).regex(/^gscdump\.ticket\.v1\.[\w-]+\.[\w-]+$/),
    expiresAt: z.iso.datetime(),
    head: responseStreamHead.producer,
    maxConnectionSeconds: z.literal(GSCDUMP_REALTIME_MAX_CONNECTION_SECONDS),
  }
  const ticketResponse = {
    producer: z.strictObject({
      data: z.strictObject(ticketDataProducerShape),
      meta: realtimeResponseMeta.producer,
    }),
    client: realtimeSchemas.ticketResponseClient,
  }

  const partnerUserLifecycleErrors = [
    'invalid_request',
    'unauthorized',
    'forbidden',
    'user_not_found',
    'rate_limited',
    'internal_error',
    'contract_violation',
  ] as const
  const generativeAiReportErrors = [...partnerSiteErrors, 'service_unavailable'] as const
  const profileHeaders = requestHeaders.extend({
    'x-gscdump-site-team': partnerTeamPathId.describe('ID of the Team that the Site is in now (t_... or UUID). For another Team the call gives 404, so you cannot act on a Site that moved.'),
  })
  const profileExample = { bindingId: '11111111-1111-4111-8111-111111111111', property: 'sc-creator-profile:x.com/example', platform: 'x', enabled: true }
  const profileSiteExample = { params: { siteId: 's_01' }, headers: { 'x-gscdump-site-team': 't_01' } }
  const profileBindingExample = { ...profileSiteExample, params: { ...profileSiteExample.params, bindingId: profileExample.bindingId } }
  const profileMetaExample = { requestId: 'req_01', surface: 'partner', version: '1.0' }
  const profileDateExample = { startDate: '2026-11-01', endDate: '2026-11-30' }
  const profileBindingParams = siteParams.extend({ bindingId: platformPropertyBindingIdV1Schema.describe('Binding ID (UUID) from partner.sites.platform_properties.list. It is not the platform property ID.') })
  const profileErrors = [...partnerSiteErrors, 'conflict', 'service_unavailable'] as const
  const profileBase = {
    visibility: 'public',
    errors: profileErrors,
    errorResponse: errorEnvelopeSchemas(profileErrors, realtimeSchemas.publicRequestId),
    lifecycle: { introduced: '8.5.0' },
  } as const
  const profileRead = {
    ...profileBase,
    semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
    auth: {
      credentials: ['user_key', 'partner_key'],
      scopes: ['analytics:read'],
      ownership: [{ credential: 'user_key', rule: 'authorized_site' }, { credential: 'partner_key', rule: 'authorized_site' }],
    },
    resources: { reads: [{ type: 'site.analytics', idFrom: 'params.siteId' }], changes: [] },
  } as const
  const profileOwnerAuth = {
    credentials: ['user_key'],
    ownership: [{ credential: 'user_key', rule: 'authorized_site' }],
  } as const
  const profileGrantRead = {
    ...profileRead,
    auth: { ...profileOwnerAuth, scopes: ['analytics:read'] },
  } as const
  const profileWrite = {
    ...profileBase,
    semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
    auth: { ...profileRead.auth, scopes: ['sites:write'] },
    resources: { reads: [{ type: 'site.registration', idFrom: 'params.siteId' }], changes: [{ type: 'site.analytics', idFrom: 'params.siteId' }] },
  } as const
  const profileGrantWrite = {
    ...profileWrite,
    auth: { ...profileOwnerAuth, scopes: ['sites:write'] },
  } as const
  const profileCandidateData = defineResponseObject(platformPropertyCandidateV1Schema.shape)
  const profileData = defineResponseObject(sitePlatformPropertyV1Schema.shape)
  const profileListResponse = defineSuccessResponse({ producer: z.array(profileData.producer), client: z.array(profileData.client) }, partnerResponseMeta)
  const profileCandidatesResponse = defineSuccessResponse({ producer: z.array(profileCandidateData.producer), client: z.array(profileCandidateData.client) }, partnerResponseMeta)
  const profileResponse = defineSuccessResponse(profileData, partnerResponseMeta)
  const profileDetachResponse = defineSuccessResponse(defineResponseObject({ detached: z.literal(true) }), partnerResponseMeta)
  const profileCoverageResponse = defineSuccessResponse(defineResponseObject(platformPropertyCoverageV1Schema.shape), partnerResponseMeta)
  const profilePerformanceResponse = defineSuccessResponse(defineResponseObject(platformPropertyPerformanceV1Schema.shape), partnerResponseMeta)
  const profileSqlResponse = defineSuccessResponse(defineResponseObject(platformPropertySqlResultV1Schema.shape), partnerResponseMeta)
  const recordExportErrors = [...partnerSiteErrors, 'conflict', 'service_unavailable'] as const
  const recordExportRead = {
    visibility: 'public',
    semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
    auth: {
      credentials: ['user_key', 'partner_key'],
      scopes: ['analytics:read', 'indexing:read', 'sitemaps:read'],
      ownership: [
        { credential: 'user_key', rule: 'authorized_site' },
        { credential: 'partner_key', rule: 'authorized_site' },
      ],
    },
    errors: recordExportErrors,
    errorResponse: errorEnvelopeSchemas(recordExportErrors, realtimeSchemas.publicRequestId),
    resources: {
      reads: [
        { type: 'site.analytics', idFrom: 'params.siteId' },
        { type: 'site.indexing', idFrom: 'params.siteId' },
        { type: 'site.sitemaps', idFrom: 'params.siteId' },
      ],
      changes: [],
    },
    lifecycle: { introduced: '7.27.0' },
  } as const
  const partnerSiteAnnotationCreateErrors = [...partnerSiteErrors, 'conflict'] as const
  const siteAnnotationMutationResponse = defineSuccessResponse(siteAnnotationMutationV1Schemas, partnerResponseMeta)
  const siteAnnotationDeleteResponse = defineSuccessResponse(siteAnnotationDeleteV1Schemas, partnerResponseMeta)
  const siteAnnotationParams = siteParams.extend({
    annotationId: annotationIdV1Schema.describe('ID of a custom annotation, from partner.sites.annotations.list.'),
  })
  const siteVersionErrors = [...partnerSiteErrors, 'conflict', 'service_unavailable'] as const
  const siteVersionIdentityResponse = defineSuccessResponse(
    { producer: siteVersionIdentityResponseSchema, client: siteVersionIdentityResponseSchema },
    partnerResponseMeta,
  )
  const siteVersionPreviewResponse = defineSuccessResponse(
    { producer: siteVersionPreviewSchema, client: siteVersionPreviewSchema },
    partnerResponseMeta,
  )
  const siteVersionCandidateResponse = defineSuccessResponse(
    { producer: siteVersionCandidateSchema, client: siteVersionCandidateSchema },
    partnerResponseMeta,
  )
  const siteVersionExampleIdentity = {
    siteId: 's_01',
    userId: 'u_01',
    teamId: 't_01',
    requestedUrl: 'https://example.com/',
    catalogSiteId: 17,
    warehouse: 'team_catalog',
    namespace: 'gsc',
    version: 0,
    revision: 1,
    catalogRevision: 1,
    dataVersion: 1,
  }
  const siteVersionExamplePreview = {
    _tag: 'eligible',
    identity: siteVersionExampleIdentity,
    requestedUrl: 'https://www.example.com/',
    window: { startDate: '2026-09-05', endDate: '2026-10-02' },
    requiredSlices: [{ table: 'dates', searchType: 'web' }],
    candidateNamespace: 'gsc_v1',
    candidateVersion: 1,
  }
  const siteVersionExampleCandidate = {
    version: 1,
    namespace: 'gsc_v1',
    requestedUrl: 'https://www.example.com/',
    window: siteVersionExamplePreview.window,
    requiredSlices: siteVersionExamplePreview.requiredSlices,
  }
  const siteVersionExampleMeta = { requestId: 'req_01', surface: 'partner', version: '1.0' }
  const partnerUserErrors = [
    'invalid_request',
    'unauthorized',
    'forbidden',
    'user_not_found',
    'rate_limited',
    'internal_error',
    'contract_violation',
  ] as const
  const partnerUserApiKeyCreateErrors = [...partnerUserErrors, 'api_key_limit_reached'] as const
  const partnerUserApiKeyRevokeErrors = [...partnerUserErrors, 'api_key_not_found'] as const
  const analyticsRowsErrors = [
    'invalid_request',
    'unauthorized',
    'forbidden',
    'site_not_found',
    'rate_limited',
    'internal_error',
    'contract_violation',
  ] as const
  const analyticsSqlErrors = [
    ...analyticsRowsErrors,
    'conflict',
    'service_unavailable',
  ] as const
  const analyticsFleetErrors = [
    'invalid_request',
    'unauthorized',
    'forbidden',
    'rate_limited',
    'service_unavailable',
    'internal_error',
    'contract_violation',
  ] as const
  const realtimeErrors = [
    'invalid_request',
    'unauthorized',
    'forbidden',
    'rate_limited',
    'realtime_unavailable',
    'internal_error',
    'contract_violation',
  ] as const

  const partner = defineHttpSurface({
    name: 'partner',
    ...GSCDUMP_V1_ROUTE_SURFACES.partner,
    operations: {
      ...siteReads,
      getUserLifecycle: defineHttpOperation({
        id: 'partner.users.lifecycle.get',
        method: 'GET',
        path: '/users/{userId}/lifecycle',
        visibility: 'public',
        semantics: {
          kind: 'query',
          sideEffects: 'none',
          idempotent: true,
          retry: 'idempotent',
          readConsistency: 'primary',
        },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['users:read'],
          ownership: [
            { credential: 'user_key', rule: 'self' },
            { credential: 'partner_key', rule: 'linked_user' },
          ],
        },
        request: {
          params: userParams,
          query: null,
          headers: requestHeaders,
          body: null,
        },
        responses: { 200: lifecycleResponse },
        errors: partnerUserLifecycleErrors,
        errorResponse: errorEnvelopeSchemas(
          partnerUserLifecycleErrors,
          realtimeSchemas.publicRequestId,
        ),
        resources: {
          reads: [
            { type: 'partner.user', idFrom: 'params.userId' },
            { type: 'user.sites', idFrom: 'params.userId' },
          ],
          changes: [],
        },
        spends: null,
        lifecycle: { introduced: '1.0.0' },
        docs: {
          summary: 'Get user lifecycle',
          description: 'Returns the authoritative lifecycle state for one visible user and their sites. A partner key read also carries the registered-host registration of each Site that gscdump can serve. Each Site can carry `dataStates`, the access, data, and work of each data set.',
          tags: ['Users'],
          examples: {
            request: { params: { userId: 'u_01' } },
            response: {
              data: {
                userId: 'u_01',
                partnerId: 'p_01',
                currentTeamId: null,
                account: {
                  status: 'ready',
                  grantedScopes: ['https://www.googleapis.com/auth/webmasters.readonly'],
                  missingScopes: [],
                  nextAction: 'none',
                },
                sites: [],
              },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      getUserEntitlements: defineHttpOperation({
        id: 'partner.users.entitlements.get',
        method: 'GET',
        path: '/users/{userId}/entitlements',
        visibility: 'public',
        semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['users:read'],
          ownership: [
            { credential: 'user_key', rule: 'self' },
            { credential: 'partner_key', rule: 'linked_user' },
          ],
        },
        request: {
          params: userParams,
          query: null,
          headers: requestHeaders,
          body: null,
        },
        responses: { 200: userEntitlementsResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [
            { type: 'partner.user', idFrom: 'params.userId' },
            { type: 'user.sites', idFrom: 'params.userId' },
          ],
          changes: [],
        },
        spends: null,
        lifecycle: { introduced: '4.7.0' },
        docs: {
          summary: 'Get user entitlements',
          description: 'Returns the Meters that apply to the user\'s partner Sites. If the partner is exempt, the response is `{ mode: "exempt" }` and no free allowance applies. If the partner is metered, the response gives the usage of the user\'s Billing owner against each free allowance, the size limit in query×page rows per day, and the held Sites the user can read. `urlInspections.allowance` is `null` when URL Inspections have no cap. `urlInspections.resetsAt` is the first UTC day of the next usage month.',
          tags: ['Users'],
          examples: {
            request: { params: { userId: 'u_01' } },
            response: {
              data: {
                mode: 'metered',
                phase: 'beta',
                meters: {
                  sites: { used: 2, allowance: 3 },
                  preservedRows: { used: 120_000, allowance: 250_000 },
                  urlInspections: { used: 310, allowance: 5_000, resetsAt: '2026-11-01' },
                },
                sizeLimitRowsPerDay: 2_500,
                heldSites: [{ siteId: 's_02', hold: 'size_limit' }],
              },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      listAvailableSites: defineHttpOperation({
        id: 'partner.users.sites.available.list',
        method: 'GET',
        path: '/users/{userId}/available-sites',
        visibility: 'public',
        semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['sites:read'],
          ownership: [
            { credential: 'user_key', rule: 'self' },
            { credential: 'partner_key', rule: 'linked_user' },
          ],
        },
        request: {
          params: userParams,
          query: availableSitesQuery,
          headers: requestHeaders,
          body: null,
        },
        responses: { 200: availableSitesResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [
            { type: 'partner.user', idFrom: 'params.userId' },
            { type: 'user.sites', idFrom: 'params.userId' },
          ],
          changes: [],
        },
        spends: null,
        lifecycle: { introduced: '1.0.0' },
        docs: {
          summary: 'List available Search Console properties',
          description: 'Lists the visible Google Search Console properties and their registration state.',
          tags: ['Sites'],
          examples: {
            request: { params: { userId: 'u_01' }, query: {} },
            response: { data: { sites: [] }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } },
          },
        },
      }),
      createSite: defineHttpOperation({
        id: 'partner.users.sites.create',
        method: 'POST',
        path: '/users/{userId}/sites',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['sites:write'],
          ownership: [
            { credential: 'user_key', rule: 'self' },
            { credential: 'partner_key', rule: 'linked_user' },
          ],
        },
        request: {
          params: userParams,
          query: null,
          headers: requestHeaders,
          body: registerSiteRequest,
        },
        responses: { 200: siteRegistrationResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [{ type: 'partner.user', idFrom: 'params.userId' }],
          changes: [{ type: 'site.registration', idFrom: 'params.userId' }],
        },
        spends: 'sites',
        repeat: 'same-state',
        lifecycle: { introduced: '1.0.0' },
        docs: {
          summary: 'Register a site',
          description: 'Registers one Search Console property for an authorized user. A partner may pass teamId to file the Site in a Team it owns; the user must own that Team or hold the register-sites ability there. Without teamId, the Site lands in the user\'s personal Team.',
          tags: ['Sites'],
          examples: {
            request: { params: { userId: 'u_01' }, body: { siteUrl: 'sc-domain:example.com' } },
            response: { data: { siteId: 's_01', status: 'pending' }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } },
          },
        },
      }),
      createUser: defineHttpOperation({
        id: 'partner.users.create',
        method: 'POST',
        path: '/users',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['partner_key'],
          scopes: ['users:write'],
          ownership: [{ credential: 'partner_key', rule: 'partner_tenant' }],
        },
        request: { params: null, query: null, headers: requestHeaders, body: registerPartnerUserSchema.strict() },
        responses: { 200: userRegistrationResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [], changes: [{ type: 'partner.user', idFrom: 'principal.id' }] },
        spends: null,
        lifecycle: { introduced: '1.0.0' },
        docs: {
          summary: 'Register a partner user',
          description: 'Creates or updates a user owned by the authenticated partner tenant.',
          tags: ['Users'],
          examples: {
            request: { body: { userGoogleId: 'google_01', userEmail: 'owner@example.com', accessToken: 'token', refreshToken: 'refresh' } },
            response: { data: { userId: 'u_01', status: 'provisioning' }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } },
          },
        },
      }),
      updateUserTokens: defineHttpOperation({
        id: 'partner.users.tokens.update',
        method: 'PATCH',
        path: '/users/{userId}/tokens',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['partner_key'],
          scopes: ['users:write'],
          ownership: [{ credential: 'partner_key', rule: 'linked_user' }],
        },
        request: {
          params: userParams,
          query: null,
          headers: requestHeaders,
          body: updatePartnerUserTokensSchema.strict(),
        },
        responses: { 200: userTokenUpdateResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [{ type: 'partner.user', idFrom: 'params.userId' }],
          changes: [{ type: 'partner.user', idFrom: 'params.userId' }],
        },
        spends: null,
        lifecycle: { introduced: '1.0.0' },
        docs: {
          summary: 'Update user OAuth tokens',
          description: 'Replaces the Google OAuth grant for a partner-linked user.',
          tags: ['Users'],
          examples: {
            request: { params: { userId: 'u_01' }, body: { accessToken: 'token', refreshToken: 'refresh' } },
            response: { data: { userId: 'u_01', updated: true, sites: [] }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } },
          },
        },
      }),
      createSiteAnnotation: defineHttpOperation({
        id: 'partner.sites.annotations.create',
        method: 'POST',
        path: '/sites/{siteId}/annotations',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: false, retry: 'never', readConsistency: null },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['sites:write'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: {
          params: siteParams,
          query: null,
          headers: requestHeaders,
          body: createSiteAnnotationV1Schema,
        },
        responses: { 200: siteAnnotationMutationResponse },
        errors: partnerSiteAnnotationCreateErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteAnnotationCreateErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [{ type: 'site.analytics', idFrom: 'params.siteId' }],
          changes: [{ type: 'site.analytics', idFrom: 'params.siteId' }],
        },
        spends: null,
        lifecycle: { introduced: '7.20.0' },
        docs: {
          summary: 'Create a custom Site annotation',
          description: 'Creates a custom chart annotation on a Site. Fails with 409 conflict when the Site reaches its annotation limit.',
          tags: ['Annotations'],
          examples: {
            request: {
              params: { siteId: 's_01' },
              body: {
                date: '2026-10-12',
                title: 'Site migration',
                note: 'Moved docs to /docs',
                url: 'https://example.com/changelog',
              },
            },
            response: {
              data: {
                annotation: {
                  id: 'ann_01',
                  siteId: 's_01',
                  date: '2026-10-12',
                  title: 'Site migration',
                  note: 'Moved docs to /docs',
                  url: 'https://example.com/changelog',
                  createdAt: 1791763200,
                  updatedAt: 1791763200,
                },
              },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      updateSiteAnnotation: defineHttpOperation({
        id: 'partner.sites.annotations.update',
        method: 'PATCH',
        path: '/sites/{siteId}/annotations/{annotationId}',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['sites:write'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: {
          params: siteAnnotationParams,
          query: null,
          headers: requestHeaders,
          body: updateSiteAnnotationV1Schema,
        },
        responses: { 200: siteAnnotationMutationResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [{ type: 'site.analytics', idFrom: 'params.siteId' }],
          changes: [{ type: 'site.analytics', idFrom: 'params.siteId' }],
        },
        spends: null,
        lifecycle: { introduced: '7.20.0' },
        docs: {
          summary: 'Update a custom Site annotation',
          description: 'Updates one or more fields on an existing custom Site annotation. Pass null for note or url to clear them.',
          tags: ['Annotations'],
          examples: {
            request: {
              params: { siteId: 's_01', annotationId: 'ann_01' },
              body: { title: 'Docs migration complete' },
            },
            response: {
              data: {
                annotation: {
                  id: 'ann_01',
                  siteId: 's_01',
                  date: '2026-10-12',
                  title: 'Docs migration complete',
                  note: 'Moved docs to /docs',
                  url: 'https://example.com/changelog',
                  createdAt: 1791763200,
                  updatedAt: 1791766800,
                },
              },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      deleteSiteAnnotation: defineHttpOperation({
        id: 'partner.sites.annotations.delete',
        method: 'DELETE',
        path: '/sites/{siteId}/annotations/{annotationId}',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['sites:write'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: {
          params: siteAnnotationParams,
          query: null,
          headers: requestHeaders,
          body: null,
        },
        responses: { 200: siteAnnotationDeleteResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [{ type: 'site.analytics', idFrom: 'params.siteId' }],
          changes: [{ type: 'site.analytics', idFrom: 'params.siteId' }],
        },
        spends: null,
        lifecycle: { introduced: '7.20.0' },
        docs: {
          summary: 'Delete a custom Site annotation',
          description: 'Deletes a custom annotation from a Site.',
          tags: ['Annotations'],
          examples: {
            request: { params: { siteId: 's_01', annotationId: 'ann_01' } },
            response: {
              data: { deleted: true, id: 'ann_01' },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      configureSiteIndexNowConnection: defineHttpOperation({
        id: 'partner.sites.indexing.indexnow.connection.configure',
        method: 'POST',
        path: '/sites/{siteId}/indexing/indexnow/connection',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: { credentials: ['user_key', 'partner_key'], scopes: ['indexing:write'], ownership: [{ credential: 'user_key', rule: 'authorized_site' }, { credential: 'partner_key', rule: 'authorized_site' }] },
        request: { params: siteParams, query: null, headers: requestHeaders, body: indexNowConfigureV1Schema },
        responses: { 200: indexNowConnectionResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.indexing', idFrom: 'params.siteId' }], changes: [{ type: 'site.indexing', idFrom: 'params.siteId' }] },
        spends: null,
        lifecycle: { introduced: '1.7.0' },
        docs: { summary: 'Configure IndexNow connection', description: 'Stores an IndexNow key and key file location for the Site.', tags: ['Indexing'], examples: { request: { params: { siteId: 's_01' }, body: { key: 'abc12345' } }, response: { data: { _tag: 'verification-required', host: 'example.com', keyLocation: 'https://example.com/abc12345.txt', reason: null, automaticSending: { _tag: 'off' } }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } } } },
      }),
      verifySiteIndexNowConnection: defineHttpOperation({
        id: 'partner.sites.indexing.indexnow.connection.verify',
        method: 'POST',
        path: '/sites/{siteId}/indexing/indexnow/connection/verify',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: { credentials: ['user_key', 'partner_key'], scopes: ['indexing:write'], ownership: [{ credential: 'user_key', rule: 'authorized_site' }, { credential: 'partner_key', rule: 'authorized_site' }] },
        request: { params: siteParams, query: null, headers: requestHeaders, body: null },
        responses: { 200: indexNowConnectionResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.indexing', idFrom: 'params.siteId' }], changes: [{ type: 'site.indexing', idFrom: 'params.siteId' }] },
        // Later: when Automatic sending is still on, a key that verifies again starts it again.
        spends: 'indexnow-urls',
        repeat: 'same-state',
        lifecycle: { introduced: '1.7.0' },
        docs: { summary: 'Verify IndexNow key file', description: 'Checks the key file on the exact Site host.', tags: ['Indexing'], examples: { request: { params: { siteId: 's_01' } }, response: { data: { _tag: 'connected', host: 'example.com', keyLocation: 'https://example.com/abc12345.txt', verifiedAt: '2026-09-30T00:00:00.000Z', automaticSending: { _tag: 'off' } }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } } } },
      }),
      switchSiteIndexNowHost: defineHttpOperation({
        id: 'partner.sites.indexing.indexnow.connection.switch_host',
        method: 'POST',
        path: '/sites/{siteId}/indexing/indexnow/connection/switch-host',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: { credentials: ['user_key', 'partner_key'], scopes: ['indexing:write'], ownership: [{ credential: 'user_key', rule: 'authorized_site' }, { credential: 'partner_key', rule: 'authorized_site' }] },
        request: { params: siteParams, query: null, headers: requestHeaders, body: indexNowSwitchHostV1Schema },
        responses: { 200: indexNowConnectionResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.indexing', idFrom: 'params.siteId' }], changes: [{ type: 'site.indexing', idFrom: 'params.siteId' }] },
        // Later: when Automatic sending is still on, a key that verifies again starts it again.
        spends: 'indexnow-urls',
        repeat: 'same-state',
        lifecycle: { introduced: '1.8.0' },
        docs: { summary: 'Switch IndexNow host', description: 'Moves the stored IndexNow connection to an allowed sibling host (apex or www.) on domain properties without rotating the stored key, then runs verification immediately.', tags: ['Indexing'], examples: { request: { params: { siteId: 's_01' }, body: { host: 'www.example.com' } }, response: { data: { _tag: 'connected', host: 'www.example.com', keyLocation: 'https://www.example.com/abc12345.txt', verifiedAt: '2026-09-30T00:00:00.000Z', automaticSending: { _tag: 'off' } }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } } } },
      }),
      submitSiteIndexNow: defineHttpOperation({
        id: 'partner.sites.indexing.indexnow.submissions.create',
        method: 'POST',
        path: '/sites/{siteId}/indexing/indexnow/submissions',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: { credentials: ['user_key', 'partner_key'], scopes: ['indexing:write'], ownership: [{ credential: 'user_key', rule: 'authorized_site' }, { credential: 'partner_key', rule: 'authorized_site' }] },
        request: { params: siteParams, query: null, headers: requestHeaders, body: indexNowSubmitV1Schema },
        responses: { 200: indexNowSubmissionResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.indexing', idFrom: 'params.siteId' }], changes: [{ type: 'site.indexing', idFrom: 'params.siteId' }] },
        spends: 'indexnow-urls',
        repeat: 'idempotency-key',
        lifecycle: { introduced: '1.7.0' },
        docs: { summary: 'Submit IndexNow change notifications', description: 'Queues change notifications and returns a Submission Receipt. Acceptance does not prove indexing.', tags: ['Indexing'], examples: { request: { params: { siteId: 's_01' }, body: { urls: ['https://example.com/page'], idempotencyKey: 'req_01' } }, response: { data: { submissionReceipt: { _tag: 'queued', id: 'in_01', trigger: 'manual', urls: ['https://example.com/page'], createdAt: '2026-09-30T00:00:00.000Z', updatedAt: '2026-09-30T00:00:00.000Z', attempts: 0, httpStatus: null, reason: null, retryAt: null } }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } } } },
      }),
      updateSiteIndexNowAutomaticSending: defineHttpOperation({
        id: 'partner.sites.indexing.indexnow.automatic_sending.update',
        method: 'PATCH',
        path: '/sites/{siteId}/indexing/indexnow/automatic-sending',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: { credentials: ['user_key', 'partner_key'], scopes: ['indexing:write'], ownership: [{ credential: 'user_key', rule: 'authorized_site' }, { credential: 'partner_key', rule: 'authorized_site' }] },
        request: { params: siteParams, query: null, headers: requestHeaders, body: indexNowAutomaticSendingUpdateV1Schema },
        responses: { 200: indexNowConnectionResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.indexing', idFrom: 'params.siteId' }], changes: [{ type: 'site.indexing', idFrom: 'params.siteId' }] },
        // Later: once on, gscdump sends new and changed URLs by itself.
        spends: 'indexnow-urls',
        repeat: 'same-state',
        lifecycle: { introduced: '7.16.0' },
        docs: { summary: 'Turn IndexNow automatic sending on or off', description: 'With automatic sending on and a verified key, gscdump sends new and changed sitemap URLs after each sitemap update. Only changes after the switch turns on or the key verifies count. Removed URLs are never sent. Automatic Submissions use at most 500 of the Site\'s 1,000 daily URLs. The Site needs a configured key first. Acceptance does not prove indexing.', tags: ['Indexing'], examples: { request: { params: { siteId: 's_01' }, body: { automaticSending: 'on' } }, response: { data: { _tag: 'connected', host: 'example.com', keyLocation: 'https://example.com/abc12345.txt', verifiedAt: '2026-09-30T00:00:00.000Z', automaticSending: { _tag: 'on', since: '2026-11-18T00:00:00.000Z', lastCheck: null } }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } } } },
      }),
      getUserIndexingApiGrant: defineHttpOperation({
        id: 'partner.users.indexing.google.grant.get',
        method: 'GET',
        path: '/users/{userId}/indexing/google/grant',
        visibility: 'public',
        semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
        auth: { credentials: ['partner_key'], scopes: ['indexing:read'], ownership: [{ credential: 'partner_key', rule: 'linked_user' }] },
        request: { params: userParams, query: null, headers: requestHeaders, body: null },
        responses: { 200: indexingApiGrantResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'partner.user', idFrom: 'params.userId' }], changes: [] },
        spends: null,
        lifecycle: { introduced: '5.1.0' },
        docs: { summary: 'Get Indexing API grant', description: 'Returns the user\'s Google Indexing API grant for the calling partner.', tags: ['Indexing'], examples: { request: { params: { userId: 'u_01' } }, response: { data: { _tag: 'missing' }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } } } },
      }),
      updateUserIndexingApiGrant: defineHttpOperation({
        id: 'partner.users.indexing.google.grant.update',
        method: 'PATCH',
        path: '/users/{userId}/indexing/google/grant',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: { credentials: ['partner_key'], scopes: ['indexing:write'], ownership: [{ credential: 'partner_key', rule: 'linked_user' }] },
        request: { params: userParams, query: null, headers: requestHeaders, body: indexingApiGrantUpdateV1Schema },
        responses: { 200: indexingApiGrantResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'partner.user', idFrom: 'params.userId' }], changes: [{ type: 'partner.user', idFrom: 'params.userId' }] },
        spends: null,
        lifecycle: { introduced: '5.1.0' },
        docs: { summary: 'Store Indexing API grant', description: 'Stores the Google Indexing API grant that the partner obtained with its dedicated Cloud project. A grant without the Indexing API scope is refused.', tags: ['Indexing'], examples: { request: { params: { userId: 'u_01' }, body: { refreshToken: 'refresh', scope: 'openid email https://www.googleapis.com/auth/indexing', googleEmail: 'owner@example.com' } }, response: { data: { _tag: 'granted', googleEmail: 'owner@example.com', grantedAt: '2026-10-01T00:00:00.000Z' }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } } } },
      }),
      revokeUserIndexingApiGrant: defineHttpOperation({
        id: 'partner.users.indexing.google.grant.revoke',
        method: 'DELETE',
        path: '/users/{userId}/indexing/google/grant',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: { credentials: ['partner_key'], scopes: ['indexing:write'], ownership: [{ credential: 'partner_key', rule: 'linked_user' }] },
        request: { params: userParams, query: null, headers: requestHeaders, body: null },
        responses: { 200: indexingApiGrantResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'partner.user', idFrom: 'params.userId' }], changes: [{ type: 'partner.user', idFrom: 'params.userId' }] },
        spends: null,
        lifecycle: { introduced: '5.1.0' },
        docs: { summary: 'Revoke Indexing API grant', description: 'Revokes the grant at Google, then deletes it.', tags: ['Indexing'], examples: { request: { params: { userId: 'u_01' } }, response: { data: { _tag: 'missing' }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } } } },
      }),
      // No defineSiteRead: only a partner key may call it.
      getSiteIndexingApiGrant: defineHttpOperation({
        id: 'partner.sites.indexing.google.grant.get',
        method: 'GET',
        path: '/sites/{siteId}/indexing/google/grant',
        visibility: 'public',
        semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
        auth: { credentials: ['partner_key'], scopes: ['indexing:read'], ownership: [{ credential: 'partner_key', rule: 'authorized_site' }] },
        request: { params: siteParams, query: null, headers: requestHeaders, body: null },
        responses: { 200: siteIndexingApiGrantResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.indexing', idFrom: 'params.siteId' }], changes: [] },
        spends: null,
        lifecycle: { introduced: '5.8.0' },
        docs: { summary: 'Get Site Indexing API grant', description: 'Returns the Indexing API grant a Google Submission for this Site uses, without naming its Google account.', tags: ['Indexing'], examples: { request: { params: { siteId: 's_01' } }, response: { data: { _tag: 'granted', grantedAt: '2026-10-01T00:00:00.000Z' }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } } } },
      }),
      createSiteGoogleSubmission: defineHttpOperation({
        id: 'partner.sites.indexing.google.submissions.create',
        method: 'POST',
        path: '/sites/{siteId}/indexing/google/submissions',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: { credentials: ['partner_key'], scopes: ['indexing:write'], ownership: [{ credential: 'partner_key', rule: 'authorized_site' }] },
        request: { params: siteParams, query: null, headers: requestHeaders, body: googleSubmitV1Schema },
        responses: { 200: googleSubmissionResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.indexing', idFrom: 'params.siteId' }], changes: [{ type: 'site.indexing', idFrom: 'params.siteId' }] },
        spends: 'google-submissions',
        repeat: 'idempotency-key',
        lifecycle: { introduced: '5.1.0' },
        docs: { summary: 'Submit a Google Indexing API notification', description: 'Sends one URL_UPDATED notification for one URL with the Site user\'s Indexing API grant and returns a Submission Receipt. Acceptance does not prove indexing.', tags: ['Indexing'], examples: { request: { params: { siteId: 's_01' }, body: { url: 'https://example.com/jobs/1', idempotencyKey: 'req_01' } }, response: { data: { submissionReceipt: { _tag: 'accepted', id: 'gi_01', url: 'https://example.com/jobs/1', createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z', attempts: 1, httpStatus: 200, reason: null } }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } } } },
      }),
      listUserBingSites: defineHttpOperation({
        id: 'partner.users.indexing.bing.sites.list',
        method: 'GET',
        path: '/users/{userId}/indexing/bing/sites',
        visibility: 'public',
        semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['indexing:read'],
          ownership: [
            { credential: 'user_key', rule: 'self' },
            { credential: 'partner_key', rule: 'linked_user' },
          ],
        },
        request: {
          params: userParams,
          query: bingSitesQueryV1Schema,
          headers: requestHeaders,
          body: null,
        },
        responses: { 200: bingSitesResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [
            { type: 'partner.user', idFrom: 'params.userId' },
            { type: 'user.sites', idFrom: 'params.userId' },
          ],
          changes: [],
        },
        spends: null,
        lifecycle: { introduced: '4.8.0' },
        docs: {
          summary: 'List Bing state for every Site',
          description: 'Returns the user\'s Bing grant and one tagged Bing state for each Site the user can see. A partner credential sees only its own Sites. `callerCanAct` says whether the caller may run the Operation the state names. Filter by `teamId` to read one Team.',
          tags: ['Indexing'],
          examples: {
            request: { params: { userId: 'u_01' }, query: { teamId: 't_01' } },
            response: {
              data: {
                searchEngine: 'bing',
                grant: { _tag: 'authorized', scopes: ['webmaster.manage'] },
                sites: [{
                  siteId: 's_01',
                  siteUrl: 'https://example.com/',
                  teamId: 't_01',
                  callerCanAct: true,
                  state: { _tag: 'linkable', reason: 'not-linked' },
                }],
              },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      listUserIndexNowSites: defineHttpOperation({
        id: 'partner.users.indexing.indexnow.sites.list',
        method: 'GET',
        path: '/users/{userId}/indexing/indexnow/sites',
        visibility: 'public',
        semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['indexing:read'],
          ownership: [
            { credential: 'user_key', rule: 'self' },
            { credential: 'partner_key', rule: 'linked_user' },
          ],
        },
        request: {
          params: userParams,
          query: indexNowSitesQueryV1Schema,
          headers: requestHeaders,
          body: null,
        },
        responses: { 200: indexNowSitesResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [
            { type: 'partner.user', idFrom: 'params.userId' },
            { type: 'user.sites', idFrom: 'params.userId' },
          ],
          changes: [],
        },
        spends: null,
        lifecycle: { introduced: '7.26.0' },
        docs: {
          summary: 'List IndexNow state for every Site',
          description: 'Returns each visible Site\'s IndexNow connection, latest Submission Receipt summary, 30-day accepted URL count, and weekly buckets.',
          tags: ['Indexing'],
          examples: {
            request: { params: { userId: 'u_01' }, query: { teamId: 't_01' } },
            response: {
              data: { sites: [] },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      linkSiteBing: defineHttpOperation({
        id: 'partner.sites.indexing.bing.link.create',
        method: 'POST',
        path: '/sites/{siteId}/indexing/bing/link',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['indexing:write'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: { params: siteParams, query: null, headers: requestHeaders, body: null },
        responses: { 200: bingLinkResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.indexing', idFrom: 'params.siteId' }], changes: [{ type: 'site.indexing', idFrom: 'params.siteId' }] },
        spends: null,
        lifecycle: { introduced: '4.8.0' },
        docs: {
          summary: 'Link a Site to Bing',
          description: 'Binds the Site with the Site owner\'s stored Bing grant, with no Microsoft redirect. Only the Site owner\'s user credential may link: any other caller gets `403 forbidden` with `details.reason` `site-owner-required`. Every expected outcome is a value: `linked` carries the new Site state, `grant-required` asks the owner to authorize Bing, and `failed` says whether a retry can help.',
          tags: ['Indexing'],
          examples: {
            request: { params: { siteId: 's_01' } },
            response: {
              data: { _tag: 'grant-required', reason: 'grant-missing' },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      createSiteBingAuthorization: defineHttpOperation({
        id: 'partner.sites.indexing.bing.authorization.create',
        method: 'POST',
        path: '/sites/{siteId}/indexing/bing/authorization',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['indexing:write'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: { params: siteParams, query: null, headers: requestHeaders, body: bingAuthorizationRequestV1Schema },
        responses: { 200: bingAuthorizationResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.indexing', idFrom: 'params.siteId' }], changes: [] },
        spends: null,
        lifecycle: { introduced: '4.8.0' },
        docs: {
          summary: 'Authorize Bing for a Site',
          description: 'Returns a Microsoft authorize URL valid until `expiresAt`. Send a gscdump.com path or allowed origin as `returnUrl`. Other origins get `400 invalid_request` with `return-url-not-allowed`. Use the Site owner\'s user credential. A server-held partner credential should send `browserChallenge`, the unpadded base64url SHA-256 of a fresh cryptographically random verifier saved in the starting browser\'s session for this authorization. The return URL must then use the partner\'s allowed origin, or the request fails with `partner-return-url-required`. The browser returns with `bing=confirm&handoff=<code>`. Confirm spends that handoff and saves the grant. Without a challenge, the callback completes directly and returns `bing=connected`, `bing=verification-required`, or `bing=error&reason=<reason>`. A later release will require the challenge. Since 8.1.0, the plain callback returns `account-mismatch` if the new grant would drop a linked Site.',
          tags: ['Indexing'],
          examples: {
            request: { params: { siteId: 's_01' }, body: { returnUrl: 'https://nuxtseo.com/pro/dashboard/integrations', browserChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM' } },
            response: {
              data: { authorizeUrl: 'https://www.bing.com/webmasters/oauth/authorize?client_id=gscdump&state=intent_01', expiresAt: '2026-09-30T00:10:00.000Z' },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      confirmSiteBingAuthorization: defineHttpOperation({
        id: 'partner.sites.indexing.bing.authorization.confirm',
        method: 'POST',
        path: '/sites/{siteId}/indexing/bing/authorization/confirm',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: false, retry: 'never', readConsistency: null },
        auth: {
          credentials: ['user_key'],
          scopes: ['indexing:write'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
          ],
        },
        request: { params: siteParams, query: null, headers: requestHeaders, body: bingAuthorizationConfirmRequestV1Schema },
        responses: { 200: bingAuthorizationConfirmResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.indexing', idFrom: 'params.siteId' }], changes: [{ type: 'site.indexing', idFrom: 'params.siteId' }, { type: 'user.sites', idFrom: 'principal.id' }] },
        spends: null,
        lifecycle: { introduced: '7.34.0' },
        docs: {
          summary: 'Confirm a partner Bing authorization',
          description: 'Send the returned `handoff` and the `browserVerifier` from the starting browser\'s session. Confirm only from the session the browser returned to. Delete its verifier when you send it. A handoff expires 5 minutes after the browser returns. `handoff-invalid` covers unknown, spent, expired, or mismatched handoffs. Only the Site owner\'s server-held partner credential can confirm. Other callers receive `403 forbidden` with `partner-credential-required`. `linked` includes the new Site state. `failed` says if a new authorization can help. Since 8.1.0, send `reportAccountMismatch: true` to get `account-mismatch` with `retryable: false` when the new grant would drop a linked Site. The existing grant stays active. Older clients receive `sites-forbidden` for this refusal. To switch accounts, the owner disconnects Bing first.',
          tags: ['Indexing'],
          examples: {
            request: { params: { siteId: 's_01' }, body: { handoff: 'h_3q2-7wYbQk9vX0n1aZ8cT5rU4sE6dF2gH1jK0lM9pO8', browserVerifier: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk' } },
            response: {
              data: { _tag: 'failed', reason: 'handoff-invalid', retryable: false },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      submitSiteBingSitemap: defineHttpOperation({
        id: 'partner.sites.indexing.bing.sitemaps.submit',
        method: 'POST',
        path: '/sites/{siteId}/indexing/bing/sitemaps',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['indexing:write'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: { params: siteParams, query: null, headers: requestHeaders, body: bingSitemapSubmitRequestV1Schema },
        responses: { 200: bingSitemapSubmitResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.indexing', idFrom: 'params.siteId' }], changes: [{ type: 'site.indexing', idFrom: 'params.siteId' }] },
        spends: null,
        lifecycle: { introduced: '4.8.0' },
        docs: {
          summary: 'Submit a Sitemap to Bing',
          description: 'Submits one Sitemap for a verified Site, then reads what Bing lists. Without `url`, gscdump submits the Sitemap it finds on the Site. Bing lags after a submit, so `sitemap` usually reads `awaiting-bing`. Every expected outcome is a value.',
          tags: ['Indexing'],
          examples: {
            request: { params: { siteId: 's_01' }, body: {} },
            response: {
              data: {
                _tag: 'submitted',
                sitemapUrl: 'https://example.com/sitemap.xml',
                sitemap: { _tag: 'awaiting-bing', checkedAt: '2026-09-30T00:00:00.000Z', lastSubmittedAt: '2026-09-30T00:00:00.000Z' },
              },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      // No defineSiteRead: it reads the sign-in of the Site too.
      getSiteBingConnection: defineHttpOperation({
        id: 'partner.sites.indexing.bing.connection.get',
        method: 'GET',
        path: '/sites/{siteId}/indexing/bing/connection',
        visibility: 'public',
        semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['indexing:read'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: {
          params: siteParams,
          query: null,
          headers: requestHeaders,
          body: null,
        },
        responses: { 200: bingConnectionResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [
            { type: 'site.auth', idFrom: 'params.siteId' },
            { type: 'site.indexing', idFrom: 'params.siteId' },
          ],
          changes: [],
        },
        spends: null,
        lifecycle: { introduced: '1.6.0' },
        docs: {
          summary: 'Get Bing connection',
          description: 'Returns the Bing connection state and any CNAME record required to verify the Site.',
          tags: ['Indexing'],
          examples: {
            request: { params: { siteId: 's_01' } },
            response: {
              data: { _tag: 'disconnected', searchEngine: 'bing' },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      verifySiteBingConnection: defineHttpOperation({
        id: 'partner.sites.indexing.bing.connection.verify',
        method: 'POST',
        path: '/sites/{siteId}/indexing/bing/connection/verify',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['sites:write'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: {
          params: siteParams,
          query: null,
          headers: requestHeaders,
          body: null,
        },
        responses: { 200: bingConnectionResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [{ type: 'site.auth', idFrom: 'params.siteId' }],
          changes: [
            { type: 'site.auth', idFrom: 'params.siteId' },
            { type: 'site.indexing', idFrom: 'params.siteId' },
          ],
        },
        spends: null,
        lifecycle: { introduced: '1.6.0' },
        docs: {
          summary: 'Check Bing Site verification',
          description: 'Asks Bing to verify the Site. If Bing confirms ownership, it enables the connection and queues initial sync work.',
          tags: ['Indexing'],
          examples: {
            request: { params: { siteId: 's_01' } },
            response: {
              data: {
                _tag: 'connected',
                searchEngine: 'bing',
                remoteSiteUrl: 'https://example.com/',
                verified: true,
                scopes: ['webmaster.read'],
                tokenExpiresAt: null,
                lastEvidenceAt: null,
              },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      submitSiteSitemap: defineHttpOperation({
        id: 'partner.sites.sitemaps.submission.create',
        method: 'POST',
        path: '/sites/{siteId}/sitemaps/submission',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['sitemaps:write'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: { params: siteParams, query: null, headers: requestHeaders, body: null },
        responses: { 200: sitemapSubmitResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.sitemaps', idFrom: 'params.siteId' }], changes: [{ type: 'site.sitemaps', idFrom: 'params.siteId' }] },
        spends: null,
        lifecycle: { introduced: '4.8.0' },
        docs: {
          summary: 'Submit a Sitemap to Google',
          description: 'Submits the Sitemap `partner.sites.sitemaps.submission.get` names, with the Site owner\'s stored grant. It reads Google\'s Sitemap list first, so a Sitemap submitted elsewhere reads `already-listed`. When gscdump has found none yet, it looks on the Site. It does not ask Google to submit when its own record shows the grant or permission cannot. Every expected outcome is a value.',
          tags: ['Sitemaps'],
          examples: {
            request: { params: { siteId: 's_01' } },
            response: {
              data: { _tag: 'submitted', sitemapUrl: 'https://example.com/sitemap.xml', sitemapCount: 1 },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      deleteSite: defineHttpOperation({
        id: 'partner.sites.delete',
        method: 'DELETE',
        path: '/sites/{siteId}',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['sites:write'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: {
          params: siteParams,
          query: null,
          headers: requestHeaders,
          body: null,
        },
        responses: { 200: siteDeletionResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [{ type: 'site.registration', idFrom: 'params.siteId' }],
          changes: [
            { type: 'site.registration', idFrom: 'params.siteId' },
            { type: 'site.lifecycle', idFrom: 'params.siteId' },
          ],
        },
        spends: null,
        lifecycle: { introduced: '1.0.0' },
        docs: {
          summary: 'Delete a site registration',
          description: 'Removes the site registration and queued work while retaining the user data store.',
          tags: ['Sites'],
          examples: {
            request: { params: { siteId: 's_01' } },
            response: { data: { deleted: true, siteId: 's_01', siteUrl: 'example.com' }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } },
          },
        },
      }),
      inspectSiteUrls: defineHttpOperation({
        id: 'partner.sites.indexing.inspect.create',
        method: 'POST',
        path: '/sites/{siteId}/indexing/inspect',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: false, retry: 'never', readConsistency: null },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['indexing:write'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: {
          params: siteParams,
          query: null,
          headers: requestHeaders,
          body: indexingInspectRequest,
        },
        responses: { 200: indexingInspectionResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [{ type: 'site.indexing', idFrom: 'params.siteId' }],
          changes: [{ type: 'site.indexing', idFrom: 'params.siteId' }],
        },
        spends: 'url-inspections',
        lifecycle: { introduced: '1.1.0' },
        docs: {
          summary: 'Inspect URLs on demand',
          description: 'Runs live URL inspections against the daily per-site quota; URLs outside the site domain and over-quota URLs are reported as skipped. Exhausted quota fails with rate_limited.',
          tags: ['Indexing'],
          examples: {
            request: { params: { siteId: 's_01' }, body: { urls: ['https://example.com/'] } },
            response: {
              data: { siteId: 's_01', rateLimit: { reserved: 1, remaining: 199, limit: 200 }, results: [], errors: [], skipped: [] },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      addSiteWatchedUrls: defineHttpOperation({
        id: 'partner.sites.indexing.watched.add',
        method: 'POST',
        path: '/sites/{siteId}/indexing/watched',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['indexing:write'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: {
          params: siteParams,
          query: null,
          headers: requestHeaders,
          body: watchedUrlsChangeRequestSchema,
        },
        responses: { 200: watchedUrlsChangeResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [{ type: 'site.indexing', idFrom: 'params.siteId' }],
          changes: [{ type: 'site.indexing', idFrom: 'params.siteId' }],
        },
        // Later: gscdump asks Google about a watched URL again and again.
        spends: 'url-inspections',
        repeat: 'same-state',
        lifecycle: { introduced: '4.6.0' },
        docs: {
          summary: 'Add Watched URLs',
          description: 'Adds URLs on the Site host to the Site\'s Watched URLs, up to 50 per Site. A new Watched URL is due for inspection at once. Each scheduled inspection spends the Site\'s daily URL Inspection budget and the URL Inspections meter. URLs off the Site host, fragment URLs, and URLs past the limit come back in `skipped`.',
          tags: ['Indexing'],
          examples: {
            request: { params: { siteId: 's_01' }, body: { urls: ['https://example.com/guide'] } },
            response: {
              data: { changed: ['https://example.com/guide'], unchanged: [], skipped: [], total: 1, limit: 50 },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      removeSiteWatchedUrls: defineHttpOperation({
        id: 'partner.sites.indexing.watched.remove',
        method: 'POST',
        path: '/sites/{siteId}/indexing/watched/remove',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['indexing:write'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: {
          params: siteParams,
          query: null,
          headers: requestHeaders,
          body: watchedUrlsChangeRequestSchema,
        },
        responses: { 200: watchedUrlsChangeResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [{ type: 'site.indexing', idFrom: 'params.siteId' }],
          changes: [{ type: 'site.indexing', idFrom: 'params.siteId' }],
        },
        spends: null,
        lifecycle: { introduced: '4.6.0' },
        docs: {
          summary: 'Remove Watched URLs',
          description: 'Removes URLs from the Site\'s Watched URLs and deletes their Checkpoints. The stored URL Inspection results stay. URLs that were not watched come back in `unchanged`.',
          tags: ['Indexing'],
          examples: {
            request: { params: { siteId: 's_01' }, body: { urls: ['https://example.com/guide'] } },
            response: {
              data: { changed: ['https://example.com/guide'], unchanged: [], skipped: [], total: 0, limit: 50 },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      recoverSitePermission: defineHttpOperation({
        id: 'partner.sites.permission.recover',
        method: 'POST',
        path: '/sites/{siteId}/permission/recover',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['sites:write'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: {
          params: siteParams,
          query: null,
          headers: requestHeaders,
          body: null,
        },
        responses: { 200: permissionRecoveryResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [{ type: 'site.auth', idFrom: 'params.siteId' }],
          changes: [
            { type: 'site.auth', idFrom: 'params.siteId' },
            { type: 'site.lifecycle', idFrom: 'params.siteId' },
          ],
        },
        spends: null,
        lifecycle: { introduced: '1.1.0' },
        docs: {
          summary: 'Re-check and recover site permission',
          description: 'Force-rechecks Google Search Console access for a permission-lost site; on recovery resets sync state and queues fresh sync jobs.',
          tags: ['Sites'],
          examples: {
            request: { params: { siteId: 's_01' } },
            response: {
              data: { success: true, permissionLevel: 'siteFullUser', jobsQueued: 3, message: 'Permission restored (siteFullUser). Queued 3 sync jobs.' },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      queryKeywordSparklines: defineHttpOperation({
        id: 'partner.sites.keyword.sparklines.query',
        method: 'POST',
        path: '/sites/{siteId}/keyword-sparklines',
        visibility: 'public',
        semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['analytics:read'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: {
          params: siteParams,
          query: null,
          headers: requestHeaders,
          body: keywordSparklinesRequest,
        },
        responses: { 200: keywordSparklinesResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.analytics', idFrom: 'params.siteId' }], changes: [] },
        spends: null,
        lifecycle: { introduced: '1.1.0' },
        docs: {
          summary: 'Query keyword sparklines',
          description: 'Returns per-keyword daily click series for up to 20 keywords over the requested window.',
          tags: ['Analytics'],
          examples: {
            request: { params: { siteId: 's_01' }, body: { keywords: ['nuxt seo'], startDate: '2026-06-01', endDate: '2026-06-28' } },
            response: {
              data: { sparklines: { 'nuxt seo': [0, 1, 2] } },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      // No defineSiteRead: it can answer service_unavailable.
      getSiteGenerativeAiReport: defineHttpOperation({
        id: 'partner.sites.generative_ai.get',
        method: 'GET',
        path: '/sites/{siteId}/generative-ai',
        visibility: 'public',
        semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['analytics:read'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: {
          params: siteParams,
          query: generativeAiReportQueryV1Schema,
          headers: requestHeaders,
          body: null,
        },
        responses: { 200: defineSuccessResponse(defineResponseObject(generativeAiReportDataV1Schema.shape), partnerResponseMeta) },
        errors: generativeAiReportErrors,
        errorResponse: errorEnvelopeSchemas(generativeAiReportErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.analytics', idFrom: 'params.siteId' }], changes: [] },
        spends: null,
        lifecycle: { introduced: '8.2.0' },
        docs: {
          summary: 'Get generative AI performance',
          description: 'Read clicks, impressions, and CTR from Google Search Console for this Site. Google provides data from May 18, 2026. Use comma-separated country codes and device types to filter the selected Search type. Discover supports country filters.',
          tags: ['Analytics'],
          examples: {
            request: {
              params: { siteId: 's_01' },
              query: { startDate: '2026-11-01', endDate: '2026-11-30', searchType: 'web', dimension: 'page', country: 'usa,gbr', device: 'DESKTOP,MOBILE' },
            },
            response: {
              data: {
                source: 'google',
                searchType: 'web',
                startDate: '2026-11-01',
                endDate: '2026-11-30',
                dimension: 'page',
                responseAggregationType: 'byPage',
                rows: [{ keys: ['https://example.com/guide'], clicks: 2, impressions: 50, ctr: 0.04 }],
              },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      // No defineSiteRead: it can answer service_unavailable.
      getSiteGenerativeAiCoverage: defineHttpOperation({
        id: 'partner.sites.generative_ai.coverage.get',
        method: 'GET',
        path: '/sites/{siteId}/generative-ai/coverage',
        visibility: 'public',
        semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['analytics:read'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: {
          params: siteParams,
          query: generativeAiCoverageQueryV1Schema,
          headers: requestHeaders,
          body: null,
        },
        responses: { 200: defineSuccessResponse(defineResponseObject(generativeAiCoverageDataV1Schema.shape), partnerResponseMeta) },
        errors: generativeAiReportErrors,
        errorResponse: errorEnvelopeSchemas(generativeAiReportErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.analytics', idFrom: 'params.siteId' }], changes: [] },
        spends: null,
        lifecycle: { introduced: '8.3.0' },
        docs: {
          summary: 'Get saved generative AI coverage',
          description: 'Read the inclusive dates captured for each generative AI table and search type. Captured dates can have zero rows.',
          tags: ['Analytics'],
          examples: {
            request: { params: { siteId: 's_01' }, query: { searchType: 'web' } },
            response: {
              data: { searchType: 'web', tables: [{ table: 'generative_ai_dates', captures: [{ startDate: '2026-11-01', endDate: '2026-11-30' }] }] },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      // No defineSiteRead: it takes the Team in a header.
      listSitePlatformProperties: defineHttpOperation({
        id: 'partner.sites.platform_properties.list',
        method: 'GET',
        path: '/sites/{siteId}/platform-properties',
        ...profileRead,
        request: { params: siteParams, query: null, headers: profileHeaders, body: null },
        responses: { 200: profileListResponse },
        spends: null,
        docs: {
          summary: 'List attached platform properties',
          description: 'Return platform properties shared with this Site.',
          tags: ['Analytics'],
          examples: {
            request: profileSiteExample,
            response: { data: [profileExample], meta: profileMetaExample },
          },
        },
      }),
      // No defineSiteRead: only a user key may call it, with the Team in a header.
      listAvailableSitePlatformProperties: defineHttpOperation({
        id: 'partner.sites.platform_properties.available.list',
        method: 'GET',
        path: '/sites/{siteId}/platform-properties/available',
        ...profileGrantRead,
        request: { params: siteParams, query: null, headers: profileHeaders, body: null },
        responses: { 200: profileCandidatesResponse },
        spends: null,
        docs: {
          summary: 'List available platform properties',
          description: 'Use the linked Google credential owner’s key to find eligible properties.',
          tags: ['Analytics'],
          examples: {
            request: profileSiteExample,
            response: { data: [{ property: profileExample.property, platform: profileExample.platform }], meta: profileMetaExample },
          },
        },
      }),
      attachSitePlatformProperty: defineHttpOperation({
        id: 'partner.sites.platform_properties.attach',
        method: 'POST',
        path: '/sites/{siteId}/platform-properties',
        ...profileGrantWrite,
        request: { params: siteParams, query: null, headers: profileHeaders, body: attachPlatformPropertyV1Schema },
        responses: { 200: profileResponse },
        spends: null,
        docs: {
          summary: 'Attach a platform property',
          description: 'Verify the exact Google property, share it with this Site, and start Sync.',
          tags: ['Analytics'],
          examples: {
            request: { ...profileSiteExample, body: { property: profileExample.property } },
            response: { data: profileExample, meta: profileMetaExample },
          },
        },
      }),
      updateSitePlatformProperty: defineHttpOperation({
        id: 'partner.sites.platform_properties.update',
        method: 'PATCH',
        path: '/sites/{siteId}/platform-properties/{bindingId}',
        ...profileWrite,
        request: { params: profileBindingParams, query: null, headers: profileHeaders, body: updatePlatformPropertyV1Schema },
        responses: { 200: profileResponse },
        spends: null,
        docs: {
          summary: 'Change platform property Sync',
          description: 'Pause collection or resume with the linked Google credential owner’s key.',
          tags: ['Analytics'],
          examples: {
            request: { ...profileBindingExample, body: { enabled: false } },
            response: { data: { ...profileExample, enabled: false }, meta: profileMetaExample },
          },
        },
      }),
      detachSitePlatformProperty: defineHttpOperation({
        id: 'partner.sites.platform_properties.detach',
        method: 'DELETE',
        path: '/sites/{siteId}/platform-properties/{bindingId}',
        ...profileWrite,
        request: { params: profileBindingParams, query: null, headers: profileHeaders, body: null },
        responses: { 200: profileDetachResponse },
        spends: null,
        docs: {
          summary: 'Detach a platform property',
          description: 'Revoke this Site’s access to the profile and stop its Sync.',
          tags: ['Analytics'],
          examples: {
            request: profileBindingExample,
            response: { data: { detached: true }, meta: profileMetaExample },
          },
        },
      }),
      // No defineSiteRead: it takes a binding in the path, and the Team in a header.
      getSitePlatformPropertyCoverage: defineHttpOperation({
        id: 'partner.sites.platform_properties.coverage.get',
        method: 'GET',
        path: '/sites/{siteId}/platform-properties/{bindingId}/coverage',
        ...profileRead,
        request: { params: profileBindingParams, query: null, headers: profileHeaders, body: null },
        responses: { 200: profileCoverageResponse },
        spends: null,
        docs: {
          summary: 'Get saved platform dates',
          description: 'Read checked history and saved dates for each Search type.',
          tags: ['Analytics'],
          examples: {
            request: profileBindingExample,
            response: { data: { enabled: true, coverage: [{ table: 'dates', searchType: 'web', captures: [profileDateExample] }] }, meta: profileMetaExample },
          },
        },
      }),
      // No defineSiteRead: it takes a binding in the path, and the Team in a header.
      getSitePlatformPropertyPerformance: defineHttpOperation({
        id: 'partner.sites.platform_properties.performance.get',
        method: 'GET',
        path: '/sites/{siteId}/platform-properties/{bindingId}/performance',
        ...profileGrantRead,
        request: { params: profileBindingParams, query: platformPropertyPerformanceQueryV1Schema, headers: profileHeaders, body: null },
        responses: { 200: profilePerformanceResponse },
        spends: null,
        docs: {
          summary: 'Get live platform performance',
          description: 'Read daily Google performance using the linked credential owner’s key.',
          tags: ['Analytics'],
          examples: {
            request: { ...profileBindingExample, query: { ...profileDateExample, searchType: 'web', scope: 'all' } },
            response: { data: { source: 'google', rows: [{ keys: [profileDateExample.startDate], clicks: 1, impressions: 20, ctr: 0.05 }] }, meta: profileMetaExample },
          },
        },
      }),
      querySitePlatformPropertySql: defineHttpOperation({
        id: 'partner.sites.platform_properties.sql.query',
        method: 'POST',
        path: '/sites/{siteId}/platform-properties/{bindingId}/sql',
        ...profileRead,
        auth: { ...profileRead.auth, scopes: ['analytics:execute'] },
        request: { params: profileBindingParams, query: null, headers: profileHeaders, body: platformPropertySqlInputV1Schema },
        responses: { 200: profileSqlResponse },
        spends: null,
        docs: {
          summary: 'Query saved platform dates',
          description: 'Run read-only SQL on the attached profile’s saved date tables.',
          tags: ['Analytics'],
          examples: {
            request: { ...profileBindingExample, body: { ...profileDateExample, searchType: 'web', sql: 'SELECT date, clicks, impressions FROM dates' } },
            response: { data: { rows: [{ date: profileDateExample.startDate, clicks: 1, impressions: 20 }], meta: { warnings: [], truncated: false } }, meta: profileMetaExample },
          },
        },
      }),
      // No defineSiteRead: it reads the Sitemaps too.
      getIndexPercent: defineHttpOperation({
        id: 'partner.sites.index.percent.get',
        method: 'GET',
        path: '/sites/{siteId}/index-percent',
        visibility: 'public',
        semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['indexing:read'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: {
          params: siteParams,
          query: indexPercentQuery,
          headers: requestHeaders,
          body: null,
        },
        responses: { 200: indexPercentResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [
            { type: 'site.indexing', idFrom: 'params.siteId' },
            { type: 'site.sitemaps', idFrom: 'params.siteId' },
          ],
          changes: [],
        },
        spends: null,
        lifecycle: { introduced: '1.2.0' },
        docs: {
          summary: 'Get sitemap index-percent',
          description: 'Returns the Sitemap visibility trend, invisible URLs, orphan pages, and per-Sitemap counts. A null currentPercent means no measurement. Older hosts can send zero with no Sitemap URLs.',
          tags: ['Indexing'],
          examples: {
            request: { params: { siteId: 's_01' }, query: { invisibleLimit: 100 } },
            response: {
              data: { trend: [], invisibleUrls: [], invisibleCount: 0, orphanPages: [], orphanCount: 0, sitemaps: [], summary: { currentPercent: null, totalSitemapUrls: 0, visibleUrls: 0, change7d: null, change28d: null, dataDate: '2026-06-28' }, meta: { siteUrl: 'sc-domain:example.com', syncStatus: 'synced', newestDateSynced: null } },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      createSitemapAction: defineHttpOperation({
        id: 'partner.sites.sitemaps.action.create',
        method: 'POST',
        path: '/sites/{siteId}/sitemaps/actions',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: false, retry: 'never', readConsistency: null },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['sitemaps:write'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: {
          params: siteParams,
          query: null,
          headers: requestHeaders,
          body: sitemapActionRequest,
        },
        responses: { 200: sitemapActionResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [{ type: 'site.sitemaps', idFrom: 'params.siteId' }],
          changes: [{ type: 'site.sitemaps', idFrom: 'params.siteId' }],
        },
        spends: null,
        lifecycle: { introduced: '1.3.0' },
        docs: {
          summary: 'Run a sitemap action',
          description: 'Submits, deletes, refreshes, or auto-discovers a site\'s sitemap; the response shape depends on the requested action.',
          tags: ['Sitemaps'],
          examples: {
            request: { params: { siteId: 's_01' }, body: { action: 'refresh' } },
            response: {
              data: { success: true, action: 'refreshed', sitemapCount: 0, changed: false },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      querySitemapMembership: defineHttpOperation({
        id: 'partner.sites.sitemaps.membership.query',
        method: 'POST',
        path: '/sites/{siteId}/sitemaps/membership',
        visibility: 'public',
        semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['sitemaps:read'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: {
          params: siteParams,
          query: null,
          headers: requestHeaders,
          body: sitemapMembershipRequest,
        },
        responses: { 200: sitemapMembershipResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.sitemaps', idFrom: 'params.siteId' }], changes: [] },
        spends: null,
        lifecycle: { introduced: '1.3.0' },
        docs: {
          summary: 'Query sitemap membership',
          description: 'Returns generation-pinned present, absent, or unknown evidence for each exact requested URL.',
          tags: ['Sitemaps'],
          examples: {
            request: { params: { siteId: 's_01' }, body: { urls: ['https://example.com/'] } },
            response: {
              data: { generation: null, evidence: [{ _tag: 'unknown', url: 'https://example.com/', reason: 'no_generation' }], meta: { requested: 1, checked: 0, matched: 0 } },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      // No defineSiteRead: it needs three scopes.
      getSiteRecordExport: defineHttpOperation({
        id: 'partner.sites.record_export.get',
        method: 'GET',
        path: '/sites/{siteId}/record-export',
        ...recordExportRead,
        request: { params: siteParams, query: null, headers: requestHeaders, body: null },
        responses: { 200: recordExportManifestResponse },
        spends: null,
        docs: {
          summary: 'Get a Site record export manifest',
          description: 'Lists downloadable Parquet files for the Site, with coverage and column descriptions.',
          tags: ['Record export'],
          examples: {
            request: { params: { siteId: 's_01' } },
            response: {
              data: { generatedAt: '2026-11-28T00:00:00Z', format: 'parquet', siteId: 's_01', siteUrl: 'https://example.com/', datasets: [] },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      // No defineSiteRead: it answers with a file.
      downloadSiteRecordExportFile: defineHttpOperation({
        id: 'partner.sites.record_export.file.get',
        method: 'GET',
        path: '/sites/{siteId}/record-export/{file}',
        ...recordExportRead,
        request: { params: siteParams.extend({ file: recordExportFileV1Schema.describe('File name from partner.sites.record_export.get, such as google_dates.parquet.') }), query: null, headers: requestHeaders, body: null },
        responses: { 200: recordExportParquetV1Response },
        spends: null,
        docs: {
          summary: 'Download a Site record export file',
          description: 'Streams one Parquet file listed in the Site record export manifest.',
          tags: ['Record export'],
          examples: { request: { params: { siteId: 's_01', file: 'google_dates.parquet' } }, response: null },
        },
      }),
      createTeam: defineHttpOperation({
        id: 'partner.teams.create',
        method: 'POST',
        path: '/teams',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: false, retry: 'never', readConsistency: null },
        auth: {
          credentials: ['partner_key'],
          scopes: ['teams:write'],
          ownership: [{ credential: 'partner_key', rule: 'partner_tenant' }],
        },
        request: { params: null, query: null, headers: requestHeaders, body: createTeamRequest },
        responses: { 200: teamCreatedResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [], changes: [{ type: 'partner.team', idFrom: 'principal.id' }] },
        spends: null,
        lifecycle: { introduced: '1.3.0' },
        docs: {
          summary: 'Create a team',
          description: 'Creates a team owned by a user linked to the authenticated partner tenant.',
          tags: ['Teams'],
          examples: {
            request: { body: { ownerUserId: 'u_01', name: 'Acme Team' } },
            response: {
              data: { team: { id: 't_01', ownerId: 1, name: 'Acme Team', personalTeam: false, createdAt: 0, updatedAt: 0 } },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      renameTeam: defineHttpOperation({
        id: 'partner.teams.rename',
        method: 'PATCH',
        path: '/teams/{teamId}',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['partner_key'],
          scopes: ['teams:write'],
          ownership: [{ credential: 'partner_key', rule: 'partner_tenant' }],
        },
        request: {
          params: teamParams,
          query: null,
          headers: requestHeaders,
          body: renameTeamRequest,
        },
        responses: { 200: teamRenamedResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [{ type: 'partner.team', idFrom: 'params.teamId' }],
          changes: [{ type: 'partner.team', idFrom: 'params.teamId' }],
        },
        spends: null,
        lifecycle: { introduced: '1.3.0' },
        docs: {
          summary: 'Rename a team',
          description: 'Renames a team owned by the authenticated partner tenant.',
          tags: ['Teams'],
          examples: {
            request: { params: { teamId: 't_01' }, body: { name: 'New name' } },
            response: { data: { ok: true, name: 'New name' }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } },
          },
        },
      }),
      deleteTeam: defineHttpOperation({
        id: 'partner.teams.delete',
        method: 'DELETE',
        path: '/teams/{teamId}',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['partner_key'],
          scopes: ['teams:write'],
          ownership: [{ credential: 'partner_key', rule: 'partner_tenant' }],
        },
        request: {
          params: teamParams,
          query: null,
          headers: requestHeaders,
          body: null,
        },
        responses: { 200: teamDeletedResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [{ type: 'partner.team', idFrom: 'params.teamId' }],
          changes: [{ type: 'partner.team', idFrom: 'params.teamId' }],
        },
        spends: null,
        lifecycle: { introduced: '1.3.0' },
        docs: {
          summary: 'Delete a team',
          description: 'Deletes a team owned by the authenticated partner tenant.',
          tags: ['Teams'],
          examples: {
            request: { params: { teamId: 't_01' } },
            response: { data: { ok: true }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } },
          },
        },
      }),
      listTeamMembers: defineHttpOperation({
        id: 'partner.teams.members.list',
        method: 'GET',
        path: '/teams/{teamId}/members',
        visibility: 'public',
        semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
        auth: {
          credentials: ['partner_key'],
          scopes: ['teams:read'],
          ownership: [{ credential: 'partner_key', rule: 'partner_tenant' }],
        },
        request: {
          params: teamParams,
          query: null,
          headers: requestHeaders,
          body: null,
        },
        responses: { 200: teamMembersResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'partner.team', idFrom: 'params.teamId' }], changes: [] },
        spends: null,
        lifecycle: { introduced: '1.3.0' },
        docs: {
          summary: 'List team members',
          description: 'Lists the members of a team owned by the authenticated partner tenant.',
          tags: ['Teams'],
          examples: {
            request: { params: { teamId: 't_01' } },
            response: { data: { members: [] }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } },
          },
        },
      }),
      addTeamMember: defineHttpOperation({
        id: 'partner.teams.members.add',
        method: 'POST',
        path: '/teams/{teamId}/members',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['partner_key'],
          scopes: ['teams:write'],
          ownership: [{ credential: 'partner_key', rule: 'partner_tenant' }],
        },
        request: {
          params: teamParams,
          query: null,
          headers: requestHeaders,
          body: addTeamMemberRequest,
        },
        responses: { 200: teamMemberAddedResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [{ type: 'partner.team', idFrom: 'params.teamId' }],
          changes: [{ type: 'partner.team', idFrom: 'params.teamId' }],
        },
        spends: null,
        lifecycle: { introduced: '1.3.0' },
        docs: {
          summary: 'Add a team member',
          description: 'Adds a user to a team owned by the authenticated partner tenant, or reports it was already a member.',
          tags: ['Teams'],
          examples: {
            request: { params: { teamId: 't_01' }, body: { userId: 'u_02', role: 'editor' } },
            response: { data: { ok: true, role: 'editor' }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } },
          },
        },
      }),
      updateTeamMemberRole: defineHttpOperation({
        id: 'partner.teams.members.role.update',
        method: 'PATCH',
        path: '/teams/{teamId}/members/{userId}',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['partner_key'],
          scopes: ['teams:write'],
          ownership: [{ credential: 'partner_key', rule: 'partner_tenant' }],
        },
        request: {
          params: teamParams.extend({ userId: userIdInput }),
          query: null,
          headers: requestHeaders,
          body: updateTeamMemberRoleRequest,
        },
        responses: { 200: teamMemberRoleResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [
            { type: 'partner.team', idFrom: 'params.teamId' },
            { type: 'partner.user', idFrom: 'params.userId' },
          ],
          changes: [
            { type: 'partner.team', idFrom: 'params.teamId' },
            { type: 'partner.user', idFrom: 'params.userId' },
          ],
        },
        spends: null,
        lifecycle: { introduced: '1.3.0' },
        docs: {
          summary: 'Update a team member role',
          description: 'Updates the role of an existing member of a team owned by the authenticated partner tenant.',
          tags: ['Teams'],
          examples: {
            request: { params: { teamId: 't_01', userId: 'u_02' }, body: { role: 'admin' } },
            response: { data: { ok: true, role: 'admin' }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } },
          },
        },
      }),
      removeTeamMember: defineHttpOperation({
        id: 'partner.teams.members.remove',
        method: 'DELETE',
        path: '/teams/{teamId}/members/{userId}',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['partner_key'],
          scopes: ['teams:write'],
          ownership: [{ credential: 'partner_key', rule: 'partner_tenant' }],
        },
        request: {
          params: teamParams.extend({ userId: userIdInput }),
          query: null,
          headers: requestHeaders,
          body: null,
        },
        responses: { 200: teamMemberRemovedResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [
            { type: 'partner.team', idFrom: 'params.teamId' },
            { type: 'partner.user', idFrom: 'params.userId' },
          ],
          changes: [
            { type: 'partner.team', idFrom: 'params.teamId' },
            { type: 'partner.user', idFrom: 'params.userId' },
          ],
        },
        spends: null,
        lifecycle: { introduced: '1.3.0' },
        docs: {
          summary: 'Remove a team member',
          description: 'Removes a member from a team owned by the authenticated partner tenant.',
          tags: ['Teams'],
          examples: {
            request: { params: { teamId: 't_01', userId: 'u_02' } },
            response: { data: { ok: true }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } },
          },
        },
      }),
      updateSiteTeam: defineHttpOperation({
        id: 'partner.sites.team.update',
        method: 'PATCH',
        path: '/sites/{siteId}/team',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['partner_key'],
          scopes: ['sites:write'],
          ownership: [{ credential: 'partner_key', rule: 'authorized_site' }],
        },
        request: {
          params: siteParams,
          query: null,
          headers: requestHeaders,
          body: bindSiteTeamRequest,
        },
        responses: { 200: siteTeamBindingResponse },
        errors: partnerSiteErrors,
        errorResponse: errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [{ type: 'site.registration', idFrom: 'params.siteId' }],
          changes: [{ type: 'site.registration', idFrom: 'params.siteId' }],
        },
        // The Site then counts for the Billing owner of the new Team.
        spends: 'sites',
        repeat: 'same-state',
        lifecycle: { introduced: '1.3.0' },
        docs: {
          summary: 'Bind a site to a team',
          description: 'Binds or unbinds (teamId: null) a partner-owned site to a partner-owned team.',
          tags: ['Teams'],
          examples: {
            request: { params: { siteId: 's_01' }, body: { teamId: '11111111-1111-4111-8111-111111111111' } },
            response: { data: { ok: true, teamId: '11111111-1111-4111-8111-111111111111' }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } },
          },
        },
      }),
      getTeamCatalog: defineHttpOperation({
        id: 'partner.teams.catalog.get',
        method: 'GET',
        path: '/teams/{teamId}/catalog',
        visibility: 'public',
        semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
        auth: {
          credentials: ['partner_key'],
          scopes: ['teams:read'],
          ownership: [{ credential: 'partner_key', rule: 'partner_tenant' }],
        },
        request: {
          params: teamParams,
          query: null,
          headers: requestHeaders,
          body: null,
        },
        responses: { 200: teamCatalogResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'partner.team', idFrom: 'params.teamId' }], changes: [] },
        spends: null,
        lifecycle: { introduced: '1.3.0' },
        docs: {
          summary: 'Get a team catalog',
          description: 'Returns the Iceberg catalog reference bound to a partner-owned team, if any.',
          tags: ['Teams'],
          examples: {
            request: { params: { teamId: 't_01' } },
            response: {
              data: { teamId: 't_01', catalogUri: null, warehouse: null, bucket: null, namespace: null, provisioningState: null, keyEncoding: null, catalogTablesReady: false, readsEnabled: false },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      bindTeamCatalog: defineHttpOperation({
        id: 'partner.teams.catalog.bind',
        method: 'POST',
        path: '/teams/{teamId}/catalog',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['partner_key'],
          scopes: ['teams:write'],
          ownership: [{ credential: 'partner_key', rule: 'partner_tenant' }],
        },
        request: {
          params: teamParams,
          query: null,
          headers: requestHeaders,
          body: bindTeamCatalogRequest,
        },
        responses: { 200: teamCatalogBindResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [{ type: 'partner.team', idFrom: 'params.teamId' }],
          changes: [{ type: 'partner.team', idFrom: 'params.teamId' }],
        },
        spends: null,
        lifecycle: { introduced: '1.3.0' },
        docs: {
          summary: 'Bind a team catalog',
          description: 'Binds an Iceberg catalog (URI, warehouse, and optional bucket/namespace) to a partner-owned team.',
          tags: ['Teams'],
          examples: {
            request: { params: { teamId: 't_01' }, body: { catalogUri: 'gs://bucket/catalog', warehouse: 'primary', namespace: 'ns1', bucket: 'bucket1' } },
            response: {
              data: { teamId: 't_01', status: 'ready', catalogUri: 'gs://bucket/catalog', warehouse: 'primary', bucket: 'bucket1', namespace: 'ns1' },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      getSiteIntIdCrosswalk: defineHttpOperation({
        id: 'partner.users.sites.crosswalk.get',
        method: 'GET',
        path: '/users/{userId}/sites/crosswalk',
        visibility: 'public',
        semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['sites:read'],
          ownership: [
            { credential: 'user_key', rule: 'self' },
            { credential: 'partner_key', rule: 'linked_user' },
          ],
        },
        request: {
          params: userParams,
          query: null,
          headers: requestHeaders,
          body: null,
        },
        responses: { 200: siteIntIdCrosswalkResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [
            { type: 'partner.user', idFrom: 'params.userId' },
            { type: 'user.sites', idFrom: 'params.userId' },
          ],
          changes: [],
        },
        spends: null,
        lifecycle: { introduced: '1.3.0' },
        docs: {
          summary: 'Get the site int-id crosswalk',
          description: 'Maps a user\'s public site IDs to their internal integer IDs, for partners that need the legacy numeric identifier.',
          tags: ['Sites'],
          examples: {
            request: { params: { userId: 'u_01' } },
            response: { data: { crosswalk: {}, sites: [] }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } },
          },
        },
      }),
      getUserIntegrationActivity: defineHttpOperation({
        id: 'partner.users.integration_activity.get',
        method: 'GET',
        path: '/users/{userId}/integration-activity',
        visibility: 'public',
        semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
        auth: { credentials: ['partner_key'], scopes: ['users:read'], ownership: [{ credential: 'partner_key', rule: 'linked_user' }] },
        request: { params: userParams, query: null, headers: requestHeaders, body: null },
        responses: { 200: userIntegrationActivityResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'partner.user', idFrom: 'params.userId' }], changes: [] },
        spends: null,
        lifecycle: { introduced: '7.12.0' },
        docs: { summary: 'Read partner integration activity', description: 'Reads retained activity attributed to credentials issued by this partner. Unknown counts remain null.', tags: ['Users'], examples: {
          request: { params: { userId: 'u_01' } },
          response: { data: { measuredAt: '2026-11-10T00:00:00.000Z', activities: [] }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } },
        } },
      }),
      deleteUser: defineHttpOperation({
        id: 'partner.users.delete',
        method: 'DELETE',
        path: '/users/{userId}',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['partner_key'],
          scopes: ['users:write'],
          ownership: [{ credential: 'partner_key', rule: 'linked_user' }],
        },
        request: {
          params: userParams,
          query: null,
          headers: requestHeaders,
          body: null,
        },
        responses: { 200: deletePartnerUserResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [{ type: 'partner.user', idFrom: 'params.userId' }],
          changes: [
            { type: 'partner.user', idFrom: 'params.userId' },
            { type: 'user.sites', idFrom: 'params.userId' },
          ],
        },
        spends: null,
        lifecycle: { introduced: '1.3.0' },
        docs: {
          summary: 'Delete a partner user',
          description: 'Queues removal of the calling partner\'s part of a linked user: its Sites, Usage pool, credential, and issued API keys. gscdump deletes the user only when nothing outside the partner holds them. `searchConsoleGrant` reports what happened to the Search Console grant that the partner\'s own OAuth client issued.',
          tags: ['Users'],
          examples: {
            request: { params: { userId: 'u_01' } },
            response: { data: { ok: true, queued: true, userId: 1, publicId: 'u_01', searchConsoleGrant: { _tag: 'revoked' } }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } },
          },
        },
      }),
      createVerificationToken: defineHttpOperation({
        id: 'partner.users.verification.token.create',
        method: 'POST',
        path: '/users/{userId}/verification-token',
        visibility: 'public',
        semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['sites:write'],
          ownership: [
            { credential: 'user_key', rule: 'self' },
            { credential: 'partner_key', rule: 'linked_user' },
          ],
        },
        request: {
          params: userParams,
          query: null,
          headers: requestHeaders,
          body: verificationTokenRequest,
        },
        responses: { 200: verificationTokenResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [
            { type: 'partner.user', idFrom: 'params.userId' },
            { type: 'user.sites', idFrom: 'params.userId' },
          ],
          changes: [],
        },
        spends: null,
        lifecycle: { introduced: '1.3.0' },
        docs: {
          summary: 'Create a site verification token',
          description: 'Mints a Search Console site-ownership verification token (meta tag or DNS record) for a not-yet-registered site.',
          tags: ['Sites'],
          examples: {
            request: { params: { userId: 'u_01' }, body: { siteUrl: 'https://example.com', method: 'DNS_TXT' } },
            response: {
              data: { siteUrl: 'https://example.com', site: { type: 'INET_DOMAIN', identifier: 'example.com' }, method: 'DNS_TXT', token: 'abc123', metaContent: null, dnsRecord: { type: 'TXT', host: '_gsc.example.com', value: 'abc123' } },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      addAndVerifySite: defineHttpOperation({
        id: 'partner.users.sites.verify.create',
        method: 'POST',
        path: '/users/{userId}/sites/verify',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['sites:write'],
          ownership: [
            { credential: 'user_key', rule: 'self' },
            { credential: 'partner_key', rule: 'linked_user' },
          ],
        },
        request: {
          params: userParams,
          query: null,
          headers: requestHeaders,
          body: addAndVerifySiteRequest,
        },
        responses: { 200: addAndVerifySiteResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [{ type: 'partner.user', idFrom: 'params.userId' }],
          changes: [{ type: 'user.sites', idFrom: 'params.userId' }],
        },
        spends: null,
        lifecycle: { introduced: '1.3.0' },
        docs: {
          summary: 'Add and verify a site',
          description: 'Verifies Search Console ownership of a site for a user via the given method and records the verified ownership.',
          tags: ['Sites'],
          examples: {
            request: { params: { userId: 'u_01' }, body: { siteUrl: 'https://example.com', method: 'DNS_TXT' } },
            response: {
              data: { siteUrl: 'https://example.com', site: { type: 'INET_DOMAIN', identifier: 'example.com' }, method: 'DNS_TXT', verified: true, owners: ['owner@example.com'] },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      createUserApiKey: defineHttpOperation({
        id: 'partner.users.api_keys.create',
        method: 'POST',
        path: '/users/{userId}/api-keys',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: false, retry: 'never', readConsistency: null },
        auth: {
          credentials: ['partner_key'],
          scopes: ['users:write'],
          ownership: [{ credential: 'partner_key', rule: 'linked_user' }],
        },
        request: {
          params: userParams,
          query: null,
          headers: requestHeaders,
          body: createUserApiKeyRequest,
        },
        responses: { 201: createUserApiKeyResponse },
        errors: partnerUserApiKeyCreateErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserApiKeyCreateErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [{ type: 'partner.user', idFrom: 'params.userId' }],
          changes: [{ type: 'partner.user', idFrom: 'params.userId' }],
        },
        spends: null,
        lifecycle: { introduced: '3.8.0' },
        docs: {
          summary: 'Create a user API key',
          description: 'Issues a new revocable API key for a partner-linked user. The raw key appears only in this response; store or show it once. Each partner may hold at most 10 API keys per user; a create beyond the limit fails with `409 api_key_limit_reached`.',
          tags: ['Users'],
          examples: {
            request: { params: { userId: 'u_01' }, body: { label: 'Laptop CLI' } },
            response: {
              data: { keyId: 'ak_01', apiKey: 'gsd_user_0123456789abcdef', preview: 'gsd_user_012345...cdef', label: 'Laptop CLI', createdAt: 1789516800 },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      listUserApiKeys: defineHttpOperation({
        id: 'partner.users.api_keys.list',
        method: 'GET',
        path: '/users/{userId}/api-keys',
        visibility: 'public',
        semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
        auth: {
          credentials: ['partner_key'],
          scopes: ['users:read'],
          ownership: [{ credential: 'partner_key', rule: 'linked_user' }],
        },
        request: {
          params: userParams,
          query: null,
          headers: requestHeaders,
          body: null,
        },
        responses: { 200: listUserApiKeysResponse },
        errors: partnerUserErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [{ type: 'partner.user', idFrom: 'params.userId' }],
          changes: [],
        },
        spends: null,
        lifecycle: { introduced: '3.8.0' },
        docs: {
          summary: 'List user API keys',
          description: 'Lists the active API keys the authenticated partner issued for a user. Keys issued by other partners or by the user are excluded. Raw keys are never returned.',
          tags: ['Users'],
          examples: {
            request: { params: { userId: 'u_01' } },
            response: {
              data: { keys: [{ keyId: 'ak_01', preview: 'gsd_user_012345...cdef', label: 'Laptop CLI', createdAt: 1789516800, lastUsedAt: null }] },
              meta: { requestId: 'req_01', surface: 'partner', version: '1.0' },
            },
          },
        },
      }),
      revokeUserApiKey: defineHttpOperation({
        id: 'partner.users.api_keys.revoke',
        method: 'DELETE',
        path: '/users/{userId}/api-keys/{keyId}',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: {
          credentials: ['partner_key'],
          scopes: ['users:write'],
          ownership: [{ credential: 'partner_key', rule: 'linked_user' }],
        },
        request: {
          params: partnerUserApiKeyParams,
          query: null,
          headers: requestHeaders,
          body: null,
        },
        responses: { 200: revokeUserApiKeyResponse },
        errors: partnerUserApiKeyRevokeErrors,
        errorResponse: errorEnvelopeSchemas(partnerUserApiKeyRevokeErrors, realtimeSchemas.publicRequestId),
        resources: {
          reads: [{ type: 'partner.user', idFrom: 'params.userId' }],
          changes: [{ type: 'partner.user', idFrom: 'params.userId' }],
        },
        spends: null,
        lifecycle: { introduced: '3.8.0' },
        docs: {
          summary: 'Revoke a user API key',
          description: 'Revokes an API key the authenticated partner issued for a user. The key stops working immediately. Revoking an already revoked key succeeds again. An unknown key, or a key issued by another partner or by the user, fails with `404 api_key_not_found`.',
          tags: ['Users'],
          examples: {
            request: { params: { userId: 'u_01', keyId: 'ak_01' } },
            response: { data: { ok: true, keyId: 'ak_01' }, meta: { requestId: 'req_01', surface: 'partner', version: '1.0' } },
          },
        },
      }),
      // No defineSiteRead: only a partner key may call it.
      getRegisteredHostIdentity: defineHttpOperation({
        id: 'partner.sites.registered_host.identity.get',
        method: 'GET',
        path: '/sites/{siteId}/registered-host',
        visibility: 'public',
        semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
        auth: { credentials: ['partner_key'], scopes: ['sites:read'], ownership: [{ credential: 'partner_key', rule: 'authorized_site' }] },
        request: { params: siteParams, query: null, headers: requestHeaders, body: null },
        responses: { 200: siteVersionIdentityResponse },
        errors: siteVersionErrors,
        errorResponse: errorEnvelopeSchemas(siteVersionErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.registration', idFrom: 'params.siteId' }], changes: [] },
        spends: null,
        lifecycle: { introduced: '5.6.0' },
        docs: { summary: 'Get registered host identity', description: 'Returns the authorized Site version and its effective Team Catalog binding.', tags: ['Sites'], examples: {
          request: { params: { siteId: 's_01' } },
          response: { data: { identity: siteVersionExampleIdentity, coverage: { _tag: 'legacy' } }, meta: siteVersionExampleMeta },
        } },
      }),
      previewRegisteredHost: defineHttpOperation({
        id: 'partner.sites.registered_host.preview',
        method: 'POST',
        path: '/sites/{siteId}/registered-host/preview',
        visibility: 'public',
        semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
        auth: { credentials: ['partner_key'], scopes: ['sites:read'], ownership: [{ credential: 'partner_key', rule: 'authorized_site' }] },
        request: { params: siteParams, query: null, headers: requestHeaders, body: siteVersionPreviewRequestSchema },
        responses: { 200: siteVersionPreviewResponse },
        errors: siteVersionErrors,
        errorResponse: errorEnvelopeSchemas(siteVersionErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.registration', idFrom: 'params.siteId' }], changes: [] },
        spends: null,
        lifecycle: { introduced: '5.6.0' },
        docs: { summary: 'Preview registered host correction', description: 'Checks exact-host correction eligibility without creating resources or changing the Site.', tags: ['Sites'], examples: {
          request: { params: { siteId: 's_01' }, body: { requestedUrl: siteVersionExamplePreview.requestedUrl, catalogSiteId: 17, window: siteVersionExamplePreview.window } },
          response: { data: siteVersionExamplePreview, meta: siteVersionExampleMeta },
        } },
      }),
      beginRegisteredHost: defineHttpOperation({
        id: 'partner.sites.registered_host.begin',
        method: 'POST',
        path: '/sites/{siteId}/registered-host/begin',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: false, retry: 'never', readConsistency: null },
        auth: { credentials: ['partner_key'], scopes: ['sites:write'], ownership: [{ credential: 'partner_key', rule: 'authorized_site' }] },
        request: { params: siteParams, query: null, headers: requestHeaders, body: siteVersionBeginRequestSchema },
        responses: { 200: siteVersionCandidateResponse },
        errors: siteVersionErrors,
        errorResponse: errorEnvelopeSchemas(siteVersionErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.registration', idFrom: 'params.siteId' }], changes: [{ type: 'site.lifecycle', idFrom: 'params.siteId' }] },
        spends: null,
        lifecycle: { introduced: '5.6.0' },
        docs: { summary: 'Begin registered host correction', description: 'Reserves an isolated candidate. Current registration and current reads keep their existing version.', tags: ['Sites'], examples: {
          request: { params: { siteId: 's_01' }, body: { preview: siteVersionExamplePreview } },
          response: { data: { ...siteVersionExampleCandidate, state: 'collecting' }, meta: siteVersionExampleMeta },
        } },
      }),
      verifyRegisteredHost: defineHttpOperation({
        id: 'partner.sites.registered_host.verify',
        method: 'POST',
        path: '/sites/{siteId}/registered-host/verify',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: { credentials: ['partner_key'], scopes: ['sites:write'], ownership: [{ credential: 'partner_key', rule: 'authorized_site' }] },
        request: { params: siteParams, query: null, headers: requestHeaders, body: siteVersionCandidateRequestSchema },
        responses: { 200: siteVersionCandidateResponse },
        errors: siteVersionErrors,
        errorResponse: errorEnvelopeSchemas(siteVersionErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.analytics', idFrom: 'params.siteId' }], changes: [{ type: 'site.lifecycle', idFrom: 'params.siteId' }] },
        spends: null,
        lifecycle: { introduced: '5.6.0' },
        docs: { summary: 'Verify registered host correction', description: 'Requires completed Google collection and matching physical coverage for every required slice.', tags: ['Sites'], examples: {
          request: { params: { siteId: 's_01' }, body: { version: 1, identity: siteVersionExampleIdentity } },
          response: { data: { ...siteVersionExampleCandidate, state: 'verified' }, meta: siteVersionExampleMeta },
        } },
      }),
      promoteRegisteredHost: defineHttpOperation({
        id: 'partner.sites.registered_host.promote',
        method: 'POST',
        path: '/sites/{siteId}/registered-host/promote',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: { credentials: ['partner_key'], scopes: ['sites:write'], ownership: [{ credential: 'partner_key', rule: 'authorized_site' }] },
        request: { params: siteParams, query: null, headers: requestHeaders, body: siteVersionCandidateRequestSchema },
        responses: { 200: siteVersionCandidateResponse },
        errors: siteVersionErrors,
        errorResponse: errorEnvelopeSchemas(siteVersionErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.registration', idFrom: 'params.siteId' }], changes: [{ type: 'site.registration', idFrom: 'params.siteId' }, { type: 'site.analytics', idFrom: 'params.siteId' }] },
        spends: null,
        lifecycle: { introduced: '5.6.0' },
        docs: { summary: 'Promote registered host correction', description: 'Atomically promotes a verified candidate while preserving Source and Catalog identities.', tags: ['Sites'], examples: {
          request: { params: { siteId: 's_01' }, body: { version: 1, identity: siteVersionExampleIdentity } },
          response: { data: { ...siteVersionExampleCandidate, state: 'active' }, meta: siteVersionExampleMeta },
        } },
      }),
      abortRegisteredHost: defineHttpOperation({
        id: 'partner.sites.registered_host.abort',
        method: 'POST',
        path: '/sites/{siteId}/registered-host/abort',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: { credentials: ['partner_key'], scopes: ['sites:write'], ownership: [{ credential: 'partner_key', rule: 'authorized_site' }] },
        request: { params: siteParams, query: null, headers: requestHeaders, body: siteVersionCandidateRequestSchema },
        responses: { 200: siteVersionCandidateResponse },
        errors: siteVersionErrors,
        errorResponse: errorEnvelopeSchemas(siteVersionErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.registration', idFrom: 'params.siteId' }], changes: [{ type: 'site.lifecycle', idFrom: 'params.siteId' }] },
        spends: null,
        lifecycle: { introduced: '5.6.0' },
        docs: { summary: 'Abort registered host correction', description: 'Excludes the candidate. Historical tables and the active Site version remain preserved.', tags: ['Sites'], examples: {
          request: { params: { siteId: 's_01' }, body: { version: 1, identity: siteVersionExampleIdentity } },
          response: { data: { ...siteVersionExampleCandidate, state: 'aborted' }, meta: siteVersionExampleMeta },
        } },
      }),
      rollbackRegisteredHost: defineHttpOperation({
        id: 'partner.sites.registered_host.rollback',
        method: 'POST',
        path: '/sites/{siteId}/registered-host/rollback',
        visibility: 'public',
        semantics: { kind: 'mutation', sideEffects: 'state', idempotent: true, retry: 'idempotent', readConsistency: null },
        auth: { credentials: ['partner_key'], scopes: ['sites:write'], ownership: [{ credential: 'partner_key', rule: 'authorized_site' }] },
        request: { params: siteParams, query: null, headers: requestHeaders, body: siteVersionCandidateRequestSchema },
        responses: { 200: siteVersionCandidateResponse },
        errors: siteVersionErrors,
        errorResponse: errorEnvelopeSchemas(siteVersionErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.registration', idFrom: 'params.siteId' }], changes: [{ type: 'site.lifecycle', idFrom: 'params.siteId' }, { type: 'site.analytics', idFrom: 'params.siteId' }] },
        spends: null,
        lifecycle: { introduced: '5.6.0' },
        docs: { summary: 'Roll back registered host correction', description: 'Suspends current analytics for the promoted version. The registered host and collected history remain preserved.', tags: ['Sites'], examples: {
          request: { params: { siteId: 's_01' }, body: { version: 1, identity: {
            ...siteVersionExampleIdentity,
            requestedUrl: siteVersionExampleCandidate.requestedUrl,
            namespace: siteVersionExampleCandidate.namespace,
            version: 1,
            revision: 2,
          } } },
          response: { data: { ...siteVersionExampleCandidate, state: 'aborted' }, meta: siteVersionExampleMeta },
        } },
      }),
    },
  })

  const analytics = defineHttpSurface({
    name: 'analytics',
    ...GSCDUMP_V1_ROUTE_SURFACES.analytics,
    operations: {
      queryFleetSummary: defineHttpOperation({
        id: 'analytics.fleet.summary.query',
        method: 'POST',
        path: '/fleet/summary',
        visibility: 'public',
        semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
        auth: { credentials: ['user_key'], scopes: ['analytics:execute'], ownership: [{ credential: 'user_key', rule: 'self' }] },
        request: { params: null, query: null, headers: requestHeaders, body: fleetSummaryV1RequestSchema },
        responses: { 200: fleetSummaryResponse },
        errors: analyticsFleetErrors,
        errorResponse: errorEnvelopeSchemas(analyticsFleetErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'user.sites', idFrom: 'principal.id' }], changes: [] },
        spends: null,
        lifecycle: { introduced: '7.20.0' },
        docs: {
          summary: 'Query search analytics across a Fleet of Sites',
          description: 'Returns per-Site totals, period deltas, coverage disclosures, and same-host deduplicated Fleet totals in one request.',
          tags: ['Analytics fleet'],
          examples: {
            request: { body: { period: 'last-7d', comparison: 'prev-period', sortBy: 'clicksDelta', sortDir: 'asc' } },
            response: {
              data: {
                window: { startDate: '2026-11-16', endDate: '2026-11-22', days: 7, comparison: { startDate: '2026-11-09', endDate: '2026-11-15' } },
                searchType: 'web',
                sortBy: 'clicksDelta',
                sortDir: 'asc',
                sortFormula: 'Ok Sites ordered by clicksDelta asc (nulls last, tie-break siteUrl asc, siteId asc), followed by non-Ok Sites ordered by siteUrl asc, siteId asc.',
                sites: [],
                deduplicatedTotals: {
                  _tag: 'Complete',
                  uniqueSiteUrls: 0,
                  includedSiteIds: [],
                  excludedDuplicateSiteIds: [],
                  failedSiteIds: [],
                  totals: { clicks: 0, impressions: 0, ctr: 0, position: null },
                },
              },
              meta: { requestId: 'req_01', surface: 'analytics', version: '1.0' },
            },
          },
        },
      }),
      runReport: defineHttpOperation({
        id: 'analytics.reports.run',
        method: 'POST',
        path: '/sites/{siteId}/reports/run',
        visibility: 'public',
        semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
        auth: { credentials: ['user_key', 'partner_key'], scopes: ['analytics:execute'], ownership: [{ credential: 'user_key', rule: 'authorized_site' }, { credential: 'partner_key', rule: 'authorized_site' }] },
        request: { params: siteParams, query: null, headers: requestHeaders, body: runReportV1RequestSchema },
        responses: { 200: runReportResponse },
        errors: analyticsRowsErrors,
        errorResponse: errorEnvelopeSchemas(analyticsRowsErrors, realtimeSchemas.publicRequestId),
        resources: { reads: [{ type: 'site.analytics', idFrom: 'params.siteId' }], changes: [] },
        spends: null,
        lifecycle: { introduced: '7.12.0' },
        docs: { summary: 'Run a retained search evidence report', description: 'Returns deterministic report evidence, coverage, and capture clocks without advice or severity.', tags: ['Analytics reports'], examples: {
          request: { params: { siteId: 's_01' }, body: { reportId: 'health' } },
          response: { data: { site: 'https://example.com/', generatedAt: '2026-11-10T00:00:00.000Z', cached: false, window: { start: '2026-10-01', end: '2026-10-28', days: 28 }, meta: { durationMs: 1, rowsScanned: 0, degraded: false, steps: [] }, sections: [] }, meta: { requestId: 'req_01', surface: 'analytics', version: '1.0' } },
        } },
      }),
      queryRows: defineHttpOperation({
        id: 'analytics.rows.query',
        method: 'POST',
        path: '/sites/{siteId}/rows',
        visibility: 'public',
        semantics: {
          kind: 'query',
          sideEffects: 'none',
          idempotent: true,
          retry: 'idempotent',
          readConsistency: 'primary',
        },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['analytics:execute'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: {
          params: siteParams,
          query: null,
          headers: requestHeaders,
          body: analyticsRowsRequest,
        },
        responses: { 200: analyticsRowsResponse },
        errors: analyticsRowsErrors,
        errorResponse: errorEnvelopeSchemas(
          analyticsRowsErrors,
          realtimeSchemas.publicRequestId,
        ),
        resources: {
          reads: [{ type: 'site.analytics', idFrom: 'params.siteId' }],
          changes: [],
        },
        spends: null,
        lifecycle: { introduced: '1.0.0' },
        docs: {
          summary: 'Query analytics rows',
          description: 'Executes an idempotent primary-consistent analytics row query.',
          tags: ['Analytics rows'],
          examples: {
            request: {
              params: { siteId: 's_01' },
              body: { dimensions: ['query'], metrics: ['clicks', 'impressions'], rowLimit: 100 },
            },
            response: {
              data: { rows: [] },
              meta: {
                requestId: 'req_01',
                surface: 'analytics',
                version: '1.0',
                sourceName: 'primary',
                sourceKind: 'sql',
                queryMs: 12,
              },
            },
          },
        },
      }),
      queryReport: defineHttpOperation({
        id: 'analytics.reports.query',
        method: 'POST',
        path: '/sites/{siteId}/reports',
        visibility: 'public',
        semantics: {
          kind: 'query',
          sideEffects: 'none',
          idempotent: true,
          retry: 'idempotent',
          readConsistency: 'primary',
        },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['analytics:execute'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: {
          params: siteParams,
          query: null,
          headers: requestHeaders,
          body: analyticsReportRequest,
        },
        responses: { 200: analyticsReportResponse },
        errors: analyticsRowsErrors,
        errorResponse: errorEnvelopeSchemas(
          analyticsRowsErrors,
          realtimeSchemas.publicRequestId,
        ),
        resources: {
          reads: [{ type: 'site.analytics', idFrom: 'params.siteId' }],
          changes: [],
        },
        spends: null,
        lifecycle: { introduced: '1.0.0' },
        docs: {
          summary: 'Query an analytics report',
          description: 'Returns the hosted analytics list report with totals, comparison fields, and sync metadata.',
          tags: ['Analytics reports'],
          examples: {
            request: {
              params: { siteId: 's_01' },
              body: { state: { dimensions: ['query'], searchType: 'web' } },
            },
            response: {
              data: {
                rows: [],
                totalCount: 0,
                totals: { clicks: 0, impressions: 0, ctr: 0, position: 0 },
                meta: {
                  siteUrl: 'sc-domain:example.com',
                  syncStatus: 'synced',
                  newestDateSynced: null,
                  oldestDateSynced: null,
                  dataDelay: '0 days',
                },
              },
              meta: {
                requestId: 'req_01',
                surface: 'analytics',
                version: '1.0',
                sourceName: 'hosted-report',
                sourceKind: 'sql',
                queryMs: 12,
              },
            },
          },
        },
      }),
      queryReportDetail: defineHttpOperation({
        id: 'analytics.reports.detail.query',
        method: 'POST',
        path: '/sites/{siteId}/reports/detail',
        visibility: 'public',
        semantics: {
          kind: 'query',
          sideEffects: 'none',
          idempotent: true,
          retry: 'idempotent',
          readConsistency: 'primary',
        },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['analytics:execute'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: {
          params: siteParams,
          query: null,
          headers: requestHeaders,
          body: analyticsReportDetailRequest,
        },
        responses: { 200: analyticsReportDetailResponse },
        errors: analyticsRowsErrors,
        errorResponse: errorEnvelopeSchemas(
          analyticsRowsErrors,
          realtimeSchemas.publicRequestId,
        ),
        resources: {
          reads: [{ type: 'site.analytics', idFrom: 'params.siteId' }],
          changes: [],
        },
        spends: null,
        lifecycle: { introduced: '1.0.0' },
        docs: {
          summary: 'Query analytics report detail',
          description: 'Returns the hosted analytics timeseries report with current and comparison totals.',
          tags: ['Analytics reports'],
          examples: {
            request: {
              params: { siteId: 's_01' },
              body: { state: { dimensions: ['date'], searchType: 'web' } },
            },
            response: {
              data: {
                daily: [],
                totals: { clicks: 0, impressions: 0, ctr: 0, position: 0 },
                meta: {
                  siteUrl: 'sc-domain:example.com',
                  syncStatus: 'synced',
                  newestDateSynced: null,
                  oldestDateSynced: null,
                  dataDelay: '0 days',
                },
              },
              meta: {
                requestId: 'req_01',
                surface: 'analytics',
                version: '1.0',
                sourceName: 'hosted-report',
                sourceKind: 'sql',
                queryMs: 12,
              },
            },
          },
        },
      }),
      queryAnalyticsSql: defineHttpOperation({
        id: 'analytics.sql.query',
        method: 'POST',
        path: '/sites/{siteId}/sql',
        visibility: 'public',
        semantics: {
          kind: 'query',
          sideEffects: 'none',
          idempotent: true,
          retry: 'idempotent',
          readConsistency: 'primary',
        },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['analytics:execute'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: {
          params: siteParams,
          query: null,
          headers: requestHeaders,
          body: analyticsSqlRequestV1Schema,
        },
        responses: { 200: analyticsSqlResponse },
        errors: analyticsSqlErrors,
        errorResponse: errorEnvelopeSchemas(
          analyticsSqlErrors,
          realtimeSchemas.publicRequestId,
        ),
        resources: {
          reads: [{ type: 'site.analytics', idFrom: 'params.siteId' }],
          changes: [],
        },
        spends: null,
        lifecycle: { introduced: '8.8.0' },
        docs: {
          summary: 'Run read-only DuckDB SQL against a Site record',
          description: 'Executes a single read-only SELECT or WITH DuckDB SQL query over the Site GSC, generative AI, and Bing tables.',
          tags: ['Analytics SQL'],
          examples: {
            request: {
              params: { siteId: 's_01' },
              body: {
                sql: 'SELECT date, clicks, impressions FROM dates ORDER BY date DESC LIMIT 7',
                searchType: 'web',
                limit: 100,
              },
            },
            response: {
              data: {
                columns: [
                  { name: 'date', type: 'DATE' },
                  { name: 'clicks', type: 'INTEGER' },
                  { name: 'impressions', type: 'INTEGER' },
                ],
                rows: [{ date: '2026-11-22', clicks: 120, impressions: 3400 }],
                meta: {
                  rowCount: 1,
                  truncated: false,
                  queryMs: 18,
                  engine: 'duckdb',
                  searchType: 'web',
                  requestedRange: null,
                  tables: ['dates'],
                  warnings: [],
                },
              },
              meta: {
                requestId: 'req_01',
                surface: 'analytics',
                version: '1.0',
              },
            },
          },
        },
      }),
      // No defineSiteRead: it belongs to the analytics surface.
      getAnalyticsSqlSchema: defineHttpOperation({
        id: 'analytics.sql.schema',
        method: 'GET',
        path: '/sites/{siteId}/sql/schema',
        visibility: 'public',
        semantics: {
          kind: 'query',
          sideEffects: 'none',
          idempotent: true,
          retry: 'idempotent',
          readConsistency: 'primary',
        },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['analytics:execute'],
          ownership: [
            { credential: 'user_key', rule: 'authorized_site' },
            { credential: 'partner_key', rule: 'authorized_site' },
          ],
        },
        request: {
          params: siteParams,
          query: analyticsSqlSchemaQueryV1Schema,
          headers: requestHeaders,
          body: null,
        },
        responses: { 200: analyticsSqlSchemaResponse },
        errors: analyticsSqlErrors,
        errorResponse: errorEnvelopeSchemas(
          analyticsSqlErrors,
          realtimeSchemas.publicRequestId,
        ),
        resources: {
          reads: [{ type: 'site.analytics', idFrom: 'params.siteId' }],
          changes: [],
        },
        spends: null,
        lifecycle: { introduced: '8.8.0' },
        docs: {
          summary: 'List SQL tables, columns, and macros for a Site',
          description: 'Returns available GSC, generative AI, and Bing SQL tables, their columns, grains, date ranges, and DuckDB macros for the Site.',
          tags: ['Analytics SQL'],
          examples: {
            request: {
              params: { siteId: 's_01' },
              query: { searchType: 'web' },
            },
            response: {
              data: {
                tables: [
                  {
                    name: 'dates',
                    source: 'gsc',
                    available: true,
                    grain: 'One row per day with authoritative Site totals and desktop/mobile/tablet pivot columns.',
                    dateRange: { start: '2026-01-01', end: '2026-11-22' },
                    rowCount: 326,
                    columns: [
                      { name: 'date', type: 'DATE', description: 'Reporting date (YYYY-MM-DD).' },
                      { name: 'clicks', type: 'INTEGER', description: 'Authoritative daily Site clicks.' },
                    ],
                  },
                ],
                macros: [
                  {
                    name: 'gsc_position',
                    signature: 'gsc_position(sum_position, impressions)',
                    description: 'Impression-weighted average Google Search position (adds 1 to zero-based sum_position / impressions). Use with GROUP BY.',
                  },
                ],
                notes: [],
              },
              meta: {
                requestId: 'req_01',
                surface: 'analytics',
                version: '1.0',
              },
            },
          },
        },
      }),
    },
  })

  const realtime = defineHttpSurface({
    name: 'realtime',
    ...GSCDUMP_V1_ROUTE_SURFACES.realtime,
    operations: {
      getStreamHead: defineHttpOperation({
        id: 'realtime.stream.head.get',
        method: 'GET',
        path: '/stream/head',
        visibility: 'public',
        semantics: {
          kind: 'query',
          sideEffects: 'none',
          idempotent: true,
          retry: 'idempotent',
          readConsistency: 'primary',
        },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['realtime:connect'],
          ownership: [
            { credential: 'user_key', rule: 'principal_stream' },
            { credential: 'partner_key', rule: 'principal_stream' },
          ],
        },
        request: { params: null, query: null, headers: requestHeaders, body: null },
        responses: { 200: headResponse },
        errors: realtimeErrors,
        errorResponse: errorEnvelopeSchemas(
          realtimeErrors,
          realtimeSchemas.publicRequestId,
        ),
        resources: { reads: [], changes: [] },
        spends: null,
        lifecycle: { introduced: '1.0.0' },
        docs: {
          summary: 'Get the inferred stream head',
          description: 'Returns the current durable head for the credential\'s one exact stream.',
          tags: ['Realtime'],
          examples: {
            request: {},
            response: {
              data: {
                head: { streamId: 'user:u_01', sequence: '142' },
              },
              meta: { requestId: 'req_01', surface: 'realtime', version: '1.0' },
            },
          },
        },
      }),
      createTicket: defineHttpOperation({
        id: 'realtime.tickets.create',
        method: 'POST',
        path: '/tickets',
        visibility: 'public',
        semantics: {
          kind: 'mutation',
          sideEffects: 'state',
          idempotent: false,
          retry: 'never',
          readConsistency: null,
        },
        auth: {
          credentials: ['user_key', 'partner_key'],
          scopes: ['realtime:connect'],
          ownership: [
            { credential: 'user_key', rule: 'principal_stream' },
            { credential: 'partner_key', rule: 'principal_stream' },
          ],
        },
        request: { params: null, query: null, headers: requestHeaders, body: realtimeSchemas.ticketRequest },
        responses: { 201: ticketResponse },
        errors: realtimeErrors,
        errorResponse: errorEnvelopeSchemas(
          realtimeErrors,
          realtimeSchemas.publicRequestId,
        ),
        resources: { reads: [], changes: [] },
        spends: null,
        lifecycle: { introduced: '1.0.0' },
        docs: {
          summary: 'Create a realtime ticket',
          description: 'Creates a short-lived single-use ticket for the credential\'s inferred stream.',
          tags: ['Realtime'],
          examples: {
            request: { body: { origin: 'https://nuxtseo.com' } },
            response: {
              data: {
                socketUrl: 'wss://gscdump.com/ws/v1',
                protocol: GSCDUMP_REALTIME_SUBPROTOCOL,
                protocolVersion: GSCDUMP_REALTIME_PROTOCOL_VERSION,
                ticket: 'gscdump.ticket.v1.cGF5bG9hZA.c2lnbmF0dXJl',
                expiresAt: '2026-07-14T08:01:00.000Z',
                head: { streamId: 'user:u_01', sequence: '142' },
                maxConnectionSeconds: GSCDUMP_REALTIME_MAX_CONNECTION_SECONDS,
              },
              meta: { requestId: 'req_01', surface: 'realtime', version: '1.0' },
            },
          },
        },
      }),
    },
  })

  return {
    constants: {
      httpVersion: GSCDUMP_HTTP_V1_VERSION,
      realtimeProtocolVersion: GSCDUMP_REALTIME_PROTOCOL_VERSION,
      realtimeSubprotocol: GSCDUMP_REALTIME_SUBPROTOCOL,
      realtimeTicketPrefix: GSCDUMP_REALTIME_TICKET_PREFIX,
      realtimeTicketIssuer: GSCDUMP_REALTIME_TICKET_ISSUER,
      realtimeTicketAudience: GSCDUMP_REALTIME_TICKET_AUDIENCE,
      ping: GSCDUMP_REALTIME_PING,
      pong: GSCDUMP_REALTIME_PONG,
      ticketTtlSeconds: GSCDUMP_REALTIME_TICKET_TTL_SECONDS,
      maxConnectionSeconds: GSCDUMP_REALTIME_MAX_CONNECTION_SECONDS,
      ticketPolicy: GSCDUMP_REALTIME_TICKET_POLICY,
      connectionPolicy: GSCDUMP_REALTIME_CONNECTION_POLICY,
      replayPolicy: GSCDUMP_REALTIME_REPLAY_POLICY,
      limits: GSCDUMP_REALTIME_LIMITS,
      ackPolicy: GSCDUMP_REALTIME_ACK_POLICY,
      closeCodes: GSCDUMP_REALTIME_CLOSE_CODES,
      eventSemantics: REALTIME_V1_EVENT_SEMANTICS,
    },
    schemas: {
      requestMetadata,
      requestHeaders,
      responseMeta,
      errorEnvelope,
      analyticsReportDetailRequest,
      analyticsReportDetailResponse,
      analyticsReportRequest,
      analyticsReportResponse,
      analyticsRowsRequest,
      analyticsRowsResponse,
      analysisBundleQuery: siteReads.getSiteAnalysisBundle.request.query,
      analysisBundleResponse: siteReads.getSiteAnalysisBundle.responses[200],
      analysisQuery: siteReads.getSiteAnalysis.request.query,
      analysisResponse: siteReads.getSiteAnalysis.responses[200],
      availableSitesQuery,
      availableSitesResponse,
      chartAnnotationsResponse: siteReads.getChartAnnotations.responses[200],
      siteAnnotationListResponse: siteReads.listSiteAnnotations.responses[200],
      siteAnnotationMutationResponse,
      siteAnnotationDeleteResponse,
      indexingDiagnosticsQuery: siteReads.getSiteIndexingDiagnostics.request.query,
      indexingDiagnosticsResponse: siteReads.getSiteIndexingDiagnostics.responses[200],
      indexingSummaryQuery: siteReads.getSiteIndexing.request.query,
      indexingSummaryResponse: siteReads.getSiteIndexing.responses[200],
      indexingTransitionsQuery: siteReads.listSiteIndexingTransitions.request.query,
      indexingTransitionsResponse: siteReads.listSiteIndexingTransitions.responses[200],
      indexingUrlsQuery: siteReads.listSiteIndexingUrls.request.query,
      indexingUrlsResponse: siteReads.listSiteIndexingUrls.responses[200],
      watchedUrlsResponse: siteReads.listSiteWatchedUrls.responses[200],
      watchedUrlsChangeResponse,
      bingIndexingEvidenceQuery: siteReads.listSiteBingIndexingEvidence.request.query,
      bingIndexingEvidenceResponse: siteReads.listSiteBingIndexingEvidence.responses[200],
      bingConnectionResponse,
      indexNowConnectionResponse,
      indexNowSubmissionResponse,
      indexNowSubmissionReceiptsResponse: siteReads.listSiteIndexNowSubmissionReceipts.responses[200],
      indexingApiGrantResponse,
      googleSubmissionResponse,
      googleSubmissionReceiptsResponse: siteReads.listSiteGoogleSubmissionReceipts.responses[200],
      bingSitesResponse,
      bingLinkResponse,
      bingAuthorizationResponse,
      bingSitemapSubmitResponse,
      sitemapEvidenceResponse: siteReads.inspectSiteSitemap.responses[200],
      sitemapSubmissionResponse: siteReads.getSiteSitemapSubmission.responses[200],
      sitemapSubmitResponse,
      lifecycleResponse,
      userEntitlementsResponse,
      registerSiteRequest,
      sitemapChangesQuery: siteReads.getSiteSitemapChanges.request.query,
      sitemapChangesResponse: siteReads.getSiteSitemapChanges.responses[200],
      sitemapsResponse: siteReads.getSiteSitemaps.responses[200],
      siteDeletionResponse,
      siteRegistrationResponse,
      streamHeadResponse: headResponse,
      ticketResponse,
      userRegistrationResponse,
      userTokenUpdateResponse,
      ...realtimeSchemas,
    },
    surfaces: { partner, analytics, realtime },
  }
}

export type GscdumpV1Protocol = ReturnType<typeof createGscdumpV1Protocol>
export type GscdumpV1Operation = HttpV1ProtocolOperation<GscdumpV1Protocol>
export type GscdumpV1OperationId = GscdumpV1Operation['id']
export type GscdumpV1ErrorEnvelope = z.infer<GscdumpV1Protocol['schemas']['errorEnvelope']['client']>
export type GscdumpV1RequestMetadata = z.infer<GscdumpV1Protocol['schemas']['requestMetadata']>
export type AnalyticsRowsV1Request = z.infer<GscdumpV1Protocol['schemas']['analyticsRowsRequest']>
export type AnalyticsRowsV1Response = z.infer<GscdumpV1Protocol['schemas']['analyticsRowsResponse']['client']>
export type AnalyticsReportV1Request = z.infer<GscdumpV1Protocol['schemas']['analyticsReportRequest']>
export type AnalyticsReportV1Response = z.infer<GscdumpV1Protocol['schemas']['analyticsReportResponse']['client']>
export type AnalyticsReportDetailV1Request = z.infer<GscdumpV1Protocol['schemas']['analyticsReportDetailRequest']>
export type AnalyticsReportDetailV1Response = z.infer<GscdumpV1Protocol['schemas']['analyticsReportDetailResponse']['client']>
export type PartnerAnalysisV1Response = z.infer<GscdumpV1Protocol['schemas']['analysisResponse']['client']>
export type PartnerAnalysisBundleV1Response = z.infer<GscdumpV1Protocol['schemas']['analysisBundleResponse']['client']>
export type PartnerAvailableSitesV1Response = z.infer<GscdumpV1Protocol['schemas']['availableSitesResponse']['client']>
export type PartnerIndexingV1Response = z.infer<GscdumpV1Protocol['schemas']['indexingSummaryResponse']['client']>
export type PartnerIndexingUrlsV1Response = z.infer<GscdumpV1Protocol['schemas']['indexingUrlsResponse']['client']>
export type PartnerBingIndexingEvidenceV1Response = z.infer<GscdumpV1Protocol['schemas']['bingIndexingEvidenceResponse']['client']>
export type PartnerBingConnectionV1Response = z.infer<GscdumpV1Protocol['schemas']['bingConnectionResponse']['client']>
export type PartnerIndexingTransitionsV1Response = z.infer<GscdumpV1Protocol['schemas']['indexingTransitionsResponse']['client']>
export type PartnerIndexingDiagnosticsV1Response = z.infer<GscdumpV1Protocol['schemas']['indexingDiagnosticsResponse']['client']>
export type PartnerWatchedUrlsV1Response = z.infer<GscdumpV1Protocol['schemas']['watchedUrlsResponse']['client']>
export type PartnerWatchedUrlsChangeV1Response = z.infer<GscdumpV1Protocol['schemas']['watchedUrlsChangeResponse']['client']>
export type PartnerSitemapsV1Response = z.infer<GscdumpV1Protocol['schemas']['sitemapsResponse']['client']>
export type PartnerSitemapChangesV1Response = z.infer<GscdumpV1Protocol['schemas']['sitemapChangesResponse']['client']>
export type PartnerSiteRegistrationV1Response = z.infer<GscdumpV1Protocol['schemas']['siteRegistrationResponse']['client']>
export type PartnerSiteDeletionV1Response = z.infer<GscdumpV1Protocol['schemas']['siteDeletionResponse']['client']>
export type PartnerUserLifecycleV1Response = z.infer<GscdumpV1Protocol['schemas']['lifecycleResponse']['client']>
export type PartnerUserEntitlementsV1Response = z.infer<GscdumpV1Protocol['schemas']['userEntitlementsResponse']['client']>
export type PartnerUserEntitlementsV1 = PartnerUserEntitlementsV1Response['data']
export type PartnerChartAnnotationsV1Response = z.infer<GscdumpV1Protocol['schemas']['chartAnnotationsResponse']['client']>
export type PartnerSiteAnnotationListV1Response = z.infer<GscdumpV1Protocol['schemas']['siteAnnotationListResponse']['client']>
export type PartnerSiteAnnotationMutationV1Response = z.infer<GscdumpV1Protocol['schemas']['siteAnnotationMutationResponse']['client']>
export type PartnerSiteAnnotationDeleteV1Response = z.infer<GscdumpV1Protocol['schemas']['siteAnnotationDeleteResponse']['client']>
