import type { GscSearchType } from '@gscdump/contracts/search-types'
import type { GscSearchAnalyticsFilterList } from './core/types'

// Schema/storage vocabulary is owned by the dependency-free `@gscdump/contracts`
// leaf package; re-exported here so `gscdump/contracts` stays the single import
// surface for GSC consumers. The GSC Search Analytics wire types below remain
// owned by this package (the live-API client is their only consumer).
export type { GscSearchAnalyticsFilterList } from './core/types'
export type { ColumnDef, ColumnType, Row, TableName, TableSchema, TenantCtx } from '@gscdump/contracts'
export type { GenerativeAiSearchType, GenerativeAiTable, GscSearchType } from '@gscdump/contracts/search-types'

export type GscSearchAnalyticsDimension = 'page' | 'query' | 'country' | 'device' | 'date' | 'hour' | 'searchAppearance' | 'brandedClassification'
export type GscBrandedClassification = 'BRANDED' | 'NON_BRANDED'

/** Overall performance includes impressions and clicks from generative AI features. */
export type GscSearchAnalyticsScope = 'overall' | 'generativeAi'

export { GENERATIVE_AI_DIMENSIONS, GENERATIVE_AI_FIRST_DATE, GENERATIVE_AI_SEARCH_TYPES, GENERATIVE_AI_TABLE_DIMENSIONS, GENERATIVE_AI_TABLES, generativeAiTableSupportsSearchType, isGenerativeAiTable } from '@gscdump/contracts/search-types'

export type GscDataState = 'final' | 'all' | 'hourly_all'

export interface GscSearchAnalyticsMetadata {
  /** First date (YYYY-MM-DD, PT) still being collected. Populated when dataState=`all` and grouped by `date`. */
  first_incomplete_date?: string
  /** First hour (YYYY-MM-DDThh:mm:ss±hh:mm, PT) still being collected. Populated when dataState=`hourly_all` and grouped by `hour`. */
  first_incomplete_hour?: string
}

export type GscSearchAnalyticsFilterOperator
  = | 'equals'
    | 'notEquals'
    | 'contains'
    | 'notContains'
    | 'includingRegex'
    | 'excludingRegex'

export interface GscSearchAnalyticsFilter {
  dimension: GscSearchAnalyticsDimension
  expression: string
  operator?: GscSearchAnalyticsFilterOperator
}

export interface GscSearchAnalyticsFilterGroup {
  /** Google answers HTTP 400 to any other value. */
  groupType?: 'and'
  filters: GscSearchAnalyticsFilter[]
  filterLists?: GscSearchAnalyticsFilterList[]
}

export type GscAggregationType = 'auto' | 'byPage' | 'byProperty' | 'byNewsShowcasePanel'

export type GscResponseAggregationType = 'auto' | 'byPage' | 'byProperty' | 'byNewsShowcasePanel'

export interface GscSearchAnalyticsRequest {
  startDate: string
  endDate: string
  dimensions?: GscSearchAnalyticsDimension[]
  dimensionFilterGroups?: GscSearchAnalyticsFilterGroup[]
  rowLimit?: number
  startRow?: number
  /** GSC search corpus. Maps to wire field `type` (the API still accepts the deprecated `searchType` alias). */
  type?: GscSearchType
  scope?: GscSearchAnalyticsScope
  dataState?: GscDataState
  aggregationType?: GscAggregationType
}

export interface GscSearchAnalyticsRow {
  keys: string[]
  clicks: number
  impressions: number
  ctr: number
  position: number
}

export interface GscSearchAnalyticsResponse {
  rows?: GscSearchAnalyticsRow[]
  responseAggregationType?: GscResponseAggregationType
  metadata?: GscSearchAnalyticsMetadata
}
