/**
 * Answer typed archetype reads from a decoded `GSC1` columnar read pack.
 *
 * Pure: no storage, no auth, no clock. The caller loads and verifies the pack.
 * The same functions run on a server and in a browser that holds the pack, so
 * both answer a read with the same rows.
 *
 * Two steps:
 * 1. `planColumnarPackArchetype(query)` declines reads the pack cannot answer
 *    exactly, before any pack is loaded. It names the tables and date windows
 *    the read needs.
 * 2. `readColumnarPackArchetype(pack, plan)` runs the read. It returns `null`
 *    when the decoded pack cannot serve it (for example, a page search on a
 *    pack without `verbatimPages`).
 */

import type { ArchetypeFacet, ArchetypeQuery, ArchetypeResultRow, EntityDailySparklineQuery, EntityDailyTimeseriesQuery, SiteDailyTimeseriesQuery, TopNBreakdownQuery } from '@gscdump/contracts/archetypes'
import type { ColumnarEntityTable, ColumnarPackFilter, DecodedColumnarReadPack } from './pack'
import { toPath } from '../ingest'
import { ColumnarPackUnsupportedFilterError, queryColumnarArchetypeTopN, queryColumnarSparklines, queryColumnarTimeseries } from './pack'
import { MAX_PACK_REGEX_FACETS, packRegexFilter } from './regex'

type PackDimension = 'query' | 'page' | 'country'
type StandardMetric = 'clicks' | 'impressions' | 'ctr' | 'position'

/** The archetypes a pack can answer. */
export type ColumnarPackArchetypeQuery = TopNBreakdownQuery | SiteDailyTimeseriesQuery | EntityDailyTimeseriesQuery | EntityDailySparklineQuery

/** The archetype route refuses larger pages, so the pack never answers them. */
export const COLUMNAR_PACK_TOP_N_MAX_LIMIT = 10_000
export const COLUMNAR_PACK_TOP_N_MAX_OFFSET = 100_000

export interface ColumnarPackArchetypePlan {
  query: ColumnarPackArchetypeQuery
  /** Entity tables the pack must hold. Empty for a site daily read without facets. */
  tables: readonly ColumnarEntityTable[]
  /** The read matches page text, so the pack needs `verbatimPages`. */
  needsVerbatimPages: boolean
  /** The read groups or filters by `queryCanonical`, which the pack reads as the raw query. */
  usesQueryCanonical: boolean
  /** The earliest and latest date the read touches, the compare window included. */
  coverStart: string
  coverEnd: string
  /** The later of the two window starts. */
  latestWindowStart: string
  /** Every date window the read touches: the range, then the compare range. */
  windows: readonly { startDate: string, endDate: string }[]
  /** Facets mapped to pack filters. */
  dimension: PackDimension | undefined
  filters: readonly ColumnarPackFilter[]
}

export interface ColumnarPackArchetypeRows {
  rows: ArchetypeResultRow[]
  totalRows?: number
}

const PACK_DIMENSIONS = new Set<string>(['query', 'page', 'country'])

function isStandardMetric(value: string): value is StandardMetric {
  return value === 'clicks' || value === 'impressions' || value === 'ctr' || value === 'position'
}

function packDimension(dimension: string): PackDimension | null {
  if (dimension === 'queryCanonical')
    return 'query'
  return PACK_DIMENSIONS.has(dimension) ? dimension as PackDimension : null
}

export function columnarTableFor(dimension: PackDimension): ColumnarEntityTable {
  return dimension === 'page' ? 'pages' : dimension === 'country' ? 'countries' : 'queries'
}

/**
 * Archetype SQL reads `queryCanonical` as the raw query. So the pack reads it as
 * `query` too. A caller whose SQL binds a copied canonical key declines those
 * reads itself (`usesQueryCanonical`).
 */
function mapArchetypeFacets(
  facets: readonly ArchetypeFacet[] | undefined,
  initialDim: PackDimension | undefined,
): { dimension: PackDimension | undefined, filters: ColumnarPackFilter[] } | null {
  let dim = initialDim
  const filters: ColumnarPackFilter[] = []
  for (const facet of facets ?? []) {
    const mapped = packDimension(facet.column)
    if (!mapped)
      return null
    if (dim && dim !== mapped)
      return null
    dim = mapped
    if (facet.op === 'eq') {
      filters.push({ dimension: mapped, operator: 'equals', expression: facet.value })
      continue
    }
    const regexFilter = packRegexFilter(facet)
    if (!regexFilter)
      return null
    filters.push(regexFilter)
  }
  return { dimension: dim, filters }
}

function readDimension(query: ColumnarPackArchetypeQuery): string | undefined {
  return query.archetype === 'entity-daily-timeseries'
    ? query.entity.dimension
    : query.archetype === 'top-n-breakdown' || query.archetype === 'entity-daily-sparkline' ? query.dimension : undefined
}

function usesQueryCanonical(query: ColumnarPackArchetypeQuery): boolean {
  return readDimension(query) === 'queryCanonical' || Boolean(query.facets?.some(facet => facet.column === 'queryCanonical'))
}

function pageEqualities(query: ColumnarPackArchetypeQuery): string[] {
  const values = (query.facets ?? []).filter(facet => facet.column === 'page' && facet.op === 'eq').map(facet => facet.value)
  if (query.archetype === 'entity-daily-timeseries' && query.entity.dimension === 'page')
    values.push(query.entity.value)
  return values
}

/**
 * Whether the pack can match every regex facet of a read. A regex facet reads
 * through SQL unless the pack can match its shape without a regex engine
 * (`./regex`). The checks run cheapest first: the facet count, then
 * the column, then the pattern.
 */
function packMatchesRegexFacets(query: ColumnarPackArchetypeQuery): boolean {
  const regexFacets = (query.facets ?? []).filter(facet => facet.op !== 'eq')
  if (regexFacets.length === 0)
    return true
  if (regexFacets.length > MAX_PACK_REGEX_FACETS)
    return false
  const dimension = readDimension(query)
  // A read without a dimension still filters one pack table, so every regex facet shares a column.
  const column = dimension === 'queryCanonical' ? 'query' : dimension ?? regexFacets[0]!.column
  if (regexFacets.some(facet => facet.column !== column))
    return false
  return regexFacets.every(facet => packRegexFilter(facet) !== null)
}

/**
 * Decline every read the pack cannot answer exactly, before a pack is loaded.
 * Returns the tables and windows to load and verify, or `null`.
 */
export function planColumnarPackArchetype(query: ArchetypeQuery): ColumnarPackArchetypePlan | null {
  if (query.archetype !== 'top-n-breakdown'
    && query.archetype !== 'site-daily-timeseries'
    && query.archetype !== 'entity-daily-timeseries'
    && query.archetype !== 'entity-daily-sparkline') {
    return null
  }
  if ((query.searchType || 'web') !== 'web')
    return null
  if (query.archetype === 'top-n-breakdown') {
    if (query.dimension === 'device')
      return null
    if (query.limit > COLUMNAR_PACK_TOP_N_MAX_LIMIT || (query.offset ?? 0) > COLUMNAR_PACK_TOP_N_MAX_OFFSET)
      return null
  }
  if (!packMatchesRegexFacets(query))
    return null
  const needsVerbatimPages = Boolean(query.facets?.some(facet => facet.column === 'page' && facet.op !== 'eq'))
  // A pack page equality runs `toPath` on its value, and SQL compares the value as sent.
  // Beside a page search, the pack answers only when the two agree.
  if (needsVerbatimPages && pageEqualities(query).some(value => toPath(value) !== value))
    return null

  let entityDim: PackDimension | undefined
  if (query.archetype === 'site-daily-timeseries') {
    if (!query.metrics.every(isStandardMetric))
      return null
  }
  else if (query.archetype === 'entity-daily-timeseries') {
    if (!query.metrics.every(isStandardMetric))
      return null
    entityDim = packDimension(query.entity.dimension) ?? undefined
    if (!entityDim)
      return null
  }
  else if (query.archetype === 'entity-daily-sparkline') {
    if (query.entities.length === 0 || !isStandardMetric(query.metric))
      return null
    entityDim = packDimension(query.dimension) ?? undefined
    if (!entityDim)
      return null
  }
  else {
    if (!query.metrics.every(isStandardMetric) || !isStandardMetric(query.orderBy.metric))
      return null
    entityDim = packDimension(query.dimension) ?? undefined
    if (!entityDim)
      return null
  }
  const mapped = mapArchetypeFacets(query.facets, entityDim)
  if (!mapped)
    return null

  const compareRange = query.compareRange
  const coverStart = compareRange && compareRange.start < query.range.start ? compareRange.start : query.range.start
  const coverEnd = compareRange && compareRange.end > query.range.end ? compareRange.end : query.range.end
  const latestWindowStart = compareRange && compareRange.start > query.range.start ? compareRange.start : query.range.start
  return {
    query,
    tables: mapped.dimension ? [columnarTableFor(mapped.dimension)] : [],
    needsVerbatimPages,
    usesQueryCanonical: usesQueryCanonical(query),
    coverStart,
    coverEnd,
    latestWindowStart,
    windows: [
      { startDate: query.range.start, endDate: query.range.end },
      ...(compareRange ? [{ startDate: compareRange.start, endDate: compareRange.end }] : []),
    ],
    dimension: mapped.dimension,
    filters: mapped.filters,
  }
}

function pickDailyMetrics(row: Record<string, unknown>, metrics: readonly StandardMetric[]): ArchetypeResultRow {
  const out: ArchetypeResultRow = { date: String(row.date) }
  const imp = Number(row.impressions ?? 0)
  for (const m of metrics) {
    if ((m === 'ctr' || m === 'position') && imp === 0)
      out[m] = null
    else
      out[m] = Number(row[m] ?? 0)
  }
  return out
}

function runPlan(pack: DecodedColumnarReadPack, plan: ColumnarPackArchetypePlan): ColumnarPackArchetypeRows {
  const { query, filters } = plan
  const range = { startDate: query.range.start, endDate: query.range.end }
  if (query.archetype === 'site-daily-timeseries') {
    const ts = queryColumnarTimeseries(pack, {
      range,
      ...(plan.dimension ? { table: columnarTableFor(plan.dimension) } : {}),
      filters,
      includeZeroImpressions: true,
    })
    return { rows: ts.rows.map(r => pickDailyMetrics(r, query.metrics as readonly StandardMetric[])) }
  }
  if (query.archetype === 'entity-daily-timeseries') {
    const entityDim = plan.dimension!
    const ts = queryColumnarTimeseries(pack, {
      range,
      table: columnarTableFor(entityDim),
      filters: [...filters, { dimension: entityDim, operator: 'equals', expression: query.entity.value }],
      includeZeroImpressions: true,
    })
    return { rows: ts.rows.map(r => pickDailyMetrics(r, query.metrics as readonly StandardMetric[])) }
  }
  if (query.archetype === 'entity-daily-sparkline') {
    const metric = query.metric as StandardMetric
    const sparkRows = queryColumnarSparklines(pack, {
      table: columnarTableFor(plan.dimension!),
      range,
      entities: query.entities,
      filters,
    })
    return {
      rows: sparkRows.map(row => ({
        date: row.date,
        entity: row.entity,
        [metric]: (metric === 'ctr' || metric === 'position') && row.impressions === 0 ? null : row[metric],
      })),
    }
  }
  const compareRange = query.compareRange
  const topN = queryColumnarArchetypeTopN(pack, {
    table: columnarTableFor(plan.dimension!),
    dimension: query.dimension as PackDimension | 'queryCanonical',
    range,
    ...(compareRange ? { compareRange: { startDate: compareRange.start, endDate: compareRange.end } } : {}),
    filters,
    metrics: query.metrics as readonly StandardMetric[],
    orderBy: { metric: query.orderBy.metric as StandardMetric, dir: query.orderBy.dir },
    movers: query.movers,
    moverMetric: query.moverMetric as StandardMetric | undefined,
    offset: Math.max(0, Math.floor(query.offset ?? 0)),
    limit: Math.max(0, Math.floor(query.limit)),
  })
  return {
    rows: topN.rows,
    ...(query.includeTotal ? { totalRows: topN.totalCount } : {}),
  }
}

/**
 * Run a planned read on a decoded pack. Returns `null` when this pack cannot
 * serve it, for example a page search without `verbatimPages`. A decoded pack
 * reads a table it was built without as empty, so the caller first checks that
 * the pack reference lists every table in `plan.tables`.
 */
export function readColumnarPackArchetype(pack: DecodedColumnarReadPack, plan: ColumnarPackArchetypePlan): ColumnarPackArchetypeRows | null {
  if (plan.needsVerbatimPages && !pack.verbatimPages)
    return null
  try {
    return runPlan(pack, plan)
  }
  catch (error) {
    if (error instanceof ColumnarPackUnsupportedFilterError)
      return null
    throw error
  }
}

/**
 * The pack's legacy history dates and coverage gaps inside `[coverStart, coverEnd]`.
 * Gaps are clipped to the window.
 */
export function columnarPackWindowScope(pack: Pick<DecodedColumnarReadPack, 'scope'>, coverStart: string, coverEnd: string): {
  legacyDates: string[]
  legacyGaps: Array<{ startDate: string, endDate: string }>
} {
  return {
    legacyDates: pack.scope.dates.filter(d => d >= coverStart && d <= coverEnd),
    legacyGaps: pack.scope.gaps
      .filter(gap => gap.endDate >= coverStart && gap.startDate <= coverEnd)
      .map(gap => ({ startDate: gap.startDate < coverStart ? coverStart : gap.startDate, endDate: gap.endDate > coverEnd ? coverEnd : gap.endDate })),
  }
}
