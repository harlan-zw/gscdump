import type { GscAggregationType, GscBrandedClassification, GscDataState } from '../contracts'
import type { Country, Device, SearchType } from './constants'

// Dimension value mapping (groupable dimensions)
export interface DimensionValueMap {
  query: string
  brandedClassification: GscBrandedClassification
  queryCanonical: string
  page: string
  country: Country
  device: Device
  searchAppearance: string
  date: string
  /** Hour bucket — ISO-8601 with PT offset, e.g. `2025-07-14T13:00:00-07:00`. Use with `dataState: 'hourly_all'`. */
  hour: string
}

export type Dimension = keyof DimensionValueMap

// Query param value mapping (non-groupable, top-level query params)
export interface QueryParamValueMap {
  searchType: SearchType
}

export type QueryParamName = keyof QueryParamValueMap

// Branded column type (for groupable dimensions)
export interface Column<D extends Dimension> {
  readonly __columnBrand: 'gscdump.Column'
  readonly dimension: D
}

// Branded query param type (for non-groupable top-level params)
export interface QueryParam<P extends QueryParamName> {
  readonly __queryParamBrand: 'gscdump.QueryParam'
  readonly param: P
}

// Filter operator types for GSC API
export type FilterOperator
  = | 'equals'
    | 'notEquals'
    | 'contains'
    | 'notContains'
    | 'includingRegex'
    | 'excludingRegex'

// Date comparison operators (resolved to startDate/endDate)
export type DateOperator = 'gte' | 'gt' | 'lte' | 'lt' | 'between'

// Metric filter operator (for HAVING clauses)
export type MetricOperator = 'metricGte' | 'metricGt' | 'metricLte' | 'metricLt' | 'metricBetween'

// Special operators
export type SpecialOperator = 'topLevel'

// Internal filter representation
export interface InternalFilter {
  dimension: Dimension | QueryParamName | Metric
  operator: FilterOperator | DateOperator | MetricOperator | SpecialOperator
  expression: string
  expression2?: string // for between operator
}

// Branded filter type with constraint tracking
export interface Filter<C = object> {
  readonly __filterBrand: 'gscdump.Filter'
  readonly _constraints: C
  readonly _filters: InternalFilter[]
  readonly _nestedGroups?: Filter<any>[] // Preserve nested or/and groups
  readonly _groupType?: 'and' | 'or'
}

/**
 * A condition that every row must meet: a date range, a search type, a metric
 * threshold, or `topLevel`. `or()` does not accept one, because each of them
 * applies to the whole query and never to one branch.
 */
export interface RowConditionFilter<C = object> extends Filter<C> {
  readonly __rowCondition: true
}

// Merge constraints utility (for and())
export type MergeConstraints<F extends Filter<any>[]> = UnionToIntersection<
  F[number]['_constraints']
>

// UnionToIntersection helper
export type UnionToIntersection<U>
  = (U extends any ? (k: U) => void : never) extends ((k: infer I) => void) ? I : never

// Result types
export interface GSCResult<D extends Dimension[], C> {
  rows: Array<GSCRow<D, C>>
}

export type GSCRow<D extends Dimension[], C> = {
  [K in D[number]]: K extends keyof C ? C[K] : DimensionValueMap[K]
} & {
  clicks: number
  impressions: number
  ctr: number
  position: number
}

// Metric types (aggregated values, not groupable)
export type Metric = 'clicks' | 'impressions' | 'ctr' | 'position'

// Branded metric column type
export interface MetricColumn<M extends Metric> {
  readonly __metricColumnBrand: 'gscdump.MetricColumn'
  readonly metric: M
}

// Internal builder state. A type alias, never an interface: an alias gets the
// implicit index signature that lets builder output pass straight into the
// v1 contract's loose Report state without a spread. The lint autofix would
// turn it back into an interface and bring the bug back.
// eslint-disable-next-line ts/consistent-type-definitions
export type BuilderState = {
  dimensions: Dimension[]
  metrics?: Metric[]
  filter?: Filter<any>
  // Row-level WHERE filter on raw metric columns (clicks/impressions/sum_position).
  // Distinct from `filter` HAVING semantics: applied pre-aggregation to cut scan cost.
  // Caller-controlled — unsafe for queries that need zero-impression rows.
  prefilter?: Filter<any>
  orderBy?: {
    column: Metric | 'date'
    dir: 'asc' | 'desc'
  }
  rowLimit?: number
  startRow?: number
  /** GSC `dataState`. `'hourly_all'` is required when grouping by `hour`. */
  dataState?: GscDataState
  /** GSC `aggregationType`. `'byNewsShowcasePanel'` requires `type=discover|googleNews` with NEWS_SHOWCASE searchAppearance. */
  aggregationType?: GscAggregationType
  /** GSC search corpus. Wins over any `searchType` filter when both are set. */
  searchType?: SearchType
}

// JSON-serialized filter (survives JSON.stringify/parse roundtrip)
export interface JsonInternalFilter {
  dimension: string
  operator: string
  expression: string
  expression2?: string
}

export interface JsonFilter {
  _filters: JsonInternalFilter[]
  _nestedGroups?: JsonFilter[]
  _groupType?: 'and' | 'or'
}

// Union type for functions that accept both formats
export type FilterInput = Filter<any> | JsonFilter
