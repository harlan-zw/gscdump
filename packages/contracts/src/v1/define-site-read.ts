import type { ZodRawShape, ZodTypeAny } from 'zod'
import type { CompatibleResponseSchema, HttpV1Scope } from './http-core'
import { z } from 'zod'
import { defineResponseObject, defineSuccessResponse } from './http-core'
import { errorEnvelopeSchemas, partnerResponseMeta, partnerSiteErrors, realtimeSchemas, requestHeaders } from './operation-parts'
import { GSCDUMP_HTTP_V1_VERSION } from './version'

const siteParams = z.strictObject({ siteId: realtimeSchemas.publicSiteId })
const errorResponse = errorEnvelopeSchemas(partnerSiteErrors, realtimeSchemas.publicRequestId)

/**
 * The data of the answer. One shape is what the server sends, and a client then
 * accepts new fields beside it. Give both schemas only when a client must
 * accept new fields deeper inside.
 */
type SiteReadResponse = CompatibleResponseSchema | ZodRawShape

type DataSchemas<TResponse extends SiteReadResponse>
  = TResponse extends CompatibleResponseSchema
    ? { producer: TResponse['producer'], client: TResponse['client'] }
    : TResponse extends ZodRawShape
      ? { producer: z.ZodObject<TResponse>, client: z.ZodObject<TResponse> }
      : never

export interface SiteReadDefinition<
  TId extends `partner.sites.${string}`,
  TPath extends `/sites/{siteId}/${string}`,
  TScope extends HttpV1Scope,
  TQuery extends ZodTypeAny | null,
  TResponse extends SiteReadResponse,
  TReads extends 'site.analytics' | 'site.indexing' | 'site.sitemaps',
> {
  /** Names the operation in the API for good. */
  id: TId
  path: TPath
  /** What a user key must be allowed to do. */
  scope: TScope
  /** The package version that first has it. */
  introduced: `${number}.${number}.${number}`
  query: TQuery
  response: TResponse
  /** The data of the Site that the answer comes from. */
  reads: TReads
  docs: {
    summary: string
    description: string
    tags: readonly string[]
    /** One call and its answer. The Site and the envelope are filled in. */
    example: { query?: unknown, data: unknown }
  }
}

// An interface, because the compiler writes its name. The inferred type of the
// whole protocol has a length limit.
export interface SiteRead<
  TId extends string,
  TPath extends `/${string}`,
  TScope extends HttpV1Scope,
  TQuery extends ZodTypeAny | null,
  TData extends CompatibleResponseSchema,
  TReads extends string,
> {
  readonly id: TId
  readonly method: 'GET'
  readonly path: TPath
  readonly visibility: 'public'
  readonly semantics: {
    readonly kind: 'query'
    readonly sideEffects: 'none'
    readonly idempotent: true
    readonly retry: 'idempotent'
    readonly readConsistency: 'primary'
  }
  readonly auth: {
    readonly credentials: readonly ['user_key', 'partner_key']
    readonly scopes: readonly [TScope]
    readonly ownership: readonly [
      { readonly credential: 'user_key', readonly rule: 'authorized_site' },
      { readonly credential: 'partner_key', readonly rule: 'authorized_site' },
    ]
  }
  readonly request: {
    params: typeof siteParams
    query: TQuery
    headers: typeof requestHeaders
    body: null
  }
  readonly responses: {
    200: CompatibleResponseSchema<
      z.ZodObject<{ data: TData['producer'], meta: typeof partnerResponseMeta['producer'] }>,
      z.ZodObject<{ data: TData['client'], meta: typeof partnerResponseMeta['client'] }>
    >
  }
  readonly errors: typeof partnerSiteErrors
  readonly errorResponse: typeof errorResponse
  readonly resources: {
    readonly reads: readonly [{ readonly type: TReads, readonly idFrom: 'params.siteId' }]
    readonly changes: readonly []
  }
  readonly lifecycle: { readonly introduced: `${number}.${number}.${number}` }
  readonly docs: {
    readonly summary: string
    readonly description: string
    readonly tags: readonly string[]
    readonly examples: { readonly request: unknown, readonly response: unknown }
  }
}

/** The type of the data that a client gets from a read. */
export type SiteReadData<TRead extends { responses: { 200: CompatibleResponseSchema } }>
  = z.infer<TRead['responses'][200]['client']> extends { data: infer TData } ? TData : never

function hasTwoSchemas(response: SiteReadResponse): response is CompatibleResponseSchema {
  return 'producer' in response && 'client' in response
}

/**
 * A plain read: a GET of one Site that changes nothing and uses nothing up, for
 * a user key and a partner key. The name of the export is the name of the SDK
 * method. An operation with another credential, header, error or path value
 * belongs in `operations.ts`.
 */
export function defineSiteRead<
  const TId extends `partner.sites.${string}`,
  const TPath extends `/sites/{siteId}/${string}`,
  const TScope extends HttpV1Scope,
  TQuery extends ZodTypeAny | null,
  const TResponse extends SiteReadResponse,
  const TReads extends 'site.analytics' | 'site.indexing' | 'site.sitemaps',
>(read: SiteReadDefinition<TId, TPath, TScope, TQuery, TResponse, TReads>): SiteRead<TId, TPath, TScope, TQuery, DataSchemas<TResponse>, TReads> {
  const { summary, description, tags, example: { data, ...request } } = read.docs
  const schemas = hasTwoSchemas(read.response) ? read.response : defineResponseObject(read.response)
  return {
    id: read.id,
    method: 'GET',
    path: read.path,
    visibility: 'public',
    semantics: { kind: 'query', sideEffects: 'none', idempotent: true, retry: 'idempotent', readConsistency: 'primary' },
    auth: {
      credentials: ['user_key', 'partner_key'],
      scopes: [read.scope],
      ownership: [
        { credential: 'user_key', rule: 'authorized_site' },
        { credential: 'partner_key', rule: 'authorized_site' },
      ],
    },
    request: { params: siteParams, query: read.query, headers: requestHeaders, body: null },
    responses: { 200: defineSuccessResponse(schemas as DataSchemas<TResponse>, partnerResponseMeta) },
    errors: partnerSiteErrors,
    errorResponse,
    resources: { reads: [{ type: read.reads, idFrom: 'params.siteId' }], changes: [] },
    lifecycle: { introduced: read.introduced },
    docs: {
      summary,
      description,
      tags,
      examples: {
        request: { params: { siteId: 's_01' }, ...request },
        response: { data, meta: { requestId: 'req_01', surface: 'partner', version: GSCDUMP_HTTP_V1_VERSION } },
      },
    },
  }
}
