/* eslint-disable ts/explicit-function-return-type -- internal aggregators return wide inferred row shapes */
/**
 * Compact binary typed-array columnar read pack (`GSC1`) for Search Console
 * analytics reads (`dates`, `queries`, `pages`, `countries`). It runs in a
 * Worker or a browser.
 *
 * Replaces JSON tuple packs for eligible Sites (~95% of fleet, up to 400k rows
 * in <= 4 MiB gzip / <= 16 MiB decoded RAM) while preserving exact Float64
 * `sum_position`, UTF-8 tie-break ordering, and SQL parity.
 */

import type { PackQueryRegex, PackRegexFilter, PreparedPackQueryValue } from './regex'
import { toPath } from '../ingest'
import { matchPreparedPackQueryRegex, preparePackQueryValue } from './regex'

const MAGIC = 0x31435347 // 'GSC1' little-endian
const FORMAT_VERSION = 1

export const COLUMNAR_PACK_MAX_COMPRESSED_BYTES = 4 * 1024 * 1024
export const COLUMNAR_PACK_MAX_DECODED_BYTES = 16 * 1024 * 1024
export const COLUMNAR_PACK_MAX_ROWS = 400_000

export type ColumnarEntityTable = 'queries' | 'pages' | 'countries'

export interface ColumnarDateFact {
  date: string
  clicks: number
  impressions: number
  sumPosition: number
}

export interface ColumnarEntityFact {
  date: string
  entity: string
  clicks: number
  impressions: number
  sumPosition: number
}

export interface ColumnarPackInput {
  dates: readonly ColumnarDateFact[]
  queries?: readonly ColumnarEntityFact[]
  pages?: readonly ColumnarEntityFact[]
  countries?: readonly ColumnarEntityFact[]
  scope: {
    dates: readonly string[]
    gaps: readonly { startDate: string, endDate: string }[]
  }
  selection?: readonly [date: string, waveId: string, flushedAt: number][]
  /**
   * The builder found every page value equal to the stored `url` value, so
   * `toPath` changed none. Only then can the pack match a page regex facet as
   * SQL does, because SQL matches the stored value.
   */
  verbatimPages?: boolean
}

export interface DecodedEntityColumnarTable {
  dictionary: readonly string[]
  dateIdx: Uint16Array
  entityIdx: Uint32Array
  clicks: Uint32Array
  impressions: Uint32Array
  sumPosition: Float64Array
}

export interface DecodedColumnarReadPack {
  decodedByteLength?: number
  datesDict: readonly string[]
  dates: {
    dateIdx: Uint16Array
    clicks: Uint32Array
    impressions: Uint32Array
    sumPosition: Float64Array
  }
  queries: DecodedEntityColumnarTable
  pages: DecodedEntityColumnarTable
  countries: DecodedEntityColumnarTable
  scope: {
    dates: readonly string[]
    gaps: readonly { startDate: string, endDate: string }[]
  }
  selection?: readonly [date: string, waveId: string, flushedAt: number][]
  /** See `ColumnarPackInput.verbatimPages`. A pack built before the flag existed has none. */
  verbatimPages?: true
}

export type ColumnarPackFilter
  = | {
    dimension: 'query' | 'page' | 'country'
    operator: 'equals' | 'notEquals' | 'contains' | 'notContains' | 'includingRegex' | 'excludingRegex' | 'includingLowerRegex' | 'excludingLowerRegex'
    expression: string
  }
  | {
    dimension: 'query' | 'page' | 'country'
    operator: 'inArray'
    values: readonly string[]
  }
  | PackRegexFilter

export interface ColumnarPackMetricFilter {
  metric: 'clicks' | 'impressions' | 'ctr' | 'position'
  operator: 'metricGte' | 'metricGt' | 'metricLte' | 'metricLt' | 'metricBetween'
  value: number
  value2?: number
}

export type ColumnarComparisonFilter = 'new' | 'lost' | 'improving' | 'declining'
export type ColumnarComparisonOrderColumn = 'clicksChange' | 'impressionsChange' | 'ctrChange' | 'positionChange'

export interface ColumnarPackQuery {
  table: ColumnarEntityTable
  range: { startDate: string, endDate: string }
  previousRange?: { startDate: string, endDate: string }
  filters?: readonly ColumnarPackFilter[]
  metricFilters?: readonly ColumnarPackMetricFilter[]
  comparisonFilter?: ColumnarComparisonFilter
  comparisonOrderBy?: { column: ColumnarComparisonOrderColumn, dir: 'asc' | 'desc' }
  orderBy?: { column: 'clicks' | 'impressions' | 'ctr' | 'position' | 'query' | 'page' | 'country', dir: 'asc' | 'desc' }
  offset: number
  limit: number
}

export class ColumnarPackUnsupportedFilterError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ColumnarPackUnsupportedFilterError'
  }
}

const utf8Encoder = new TextEncoder()
// Keep a leading U+FEFF: it is part of the stored value, and SQL compares it.
const utf8Decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

async function collectStream(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<Uint8Array> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done)
        break
      total += next.value.byteLength
      if (total > maxBytes) {
        await reader.cancel()
        throw new RangeError('Columnar read pack exceeds byte limit.')
      }
      chunks.push(next.value)
    }
  }
  finally {
    reader.releaseLock()
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

function encodeStringTable(strings: readonly string[]): Uint8Array {
  const encoded = strings.map(str => utf8Encoder.encode(str))
  let total = 4
  for (const bytes of encoded)
    total += 4 + bytes.byteLength
  const out = new Uint8Array(total)
  const view = new DataView(out.buffer)
  view.setUint32(0, strings.length, true)
  let offset = 4
  for (const bytes of encoded) {
    view.setUint32(offset, bytes.byteLength, true)
    offset += 4
    out.set(bytes, offset)
    offset += bytes.byteLength
  }
  return out
}

function decodeStringTable(bytes: Uint8Array, start: number): { values: string[], nextOffset: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (start + 4 > bytes.byteLength)
    throw new Error('Truncated string table header.')
  const count = view.getUint32(start, true)
  let offset = start + 4
  const values: string[] = []
  for (let i = 0; i < count; i++) {
    if (offset + 4 > bytes.byteLength)
      throw new Error('Truncated string entry length.')
    const len = view.getUint32(offset, true)
    offset += 4
    if (offset + len > bytes.byteLength)
      throw new Error('Truncated string entry bytes.')
    values.push(utf8Decoder.decode(bytes.subarray(offset, offset + len)))
    offset += len
  }
  return { values, nextOffset: offset }
}

function align8(offset: number): number {
  return (offset + 7) & ~7
}

function viewUint16(bytes: Uint8Array, off: number, count: number): Uint16Array {
  const byteOffset = bytes.byteOffset + off
  return byteOffset % 2 === 0
    ? new Uint16Array(bytes.buffer, byteOffset, count)
    : new Uint16Array(bytes.slice(off, off + count * 2).buffer)
}

function viewUint32(bytes: Uint8Array, off: number, count: number): Uint32Array {
  const byteOffset = bytes.byteOffset + off
  return byteOffset % 4 === 0
    ? new Uint32Array(bytes.buffer, byteOffset, count)
    : new Uint32Array(bytes.slice(off, off + count * 4).buffer)
}

function viewFloat64(bytes: Uint8Array, off: number, count: number): Float64Array {
  const byteOffset = bytes.byteOffset + off
  return byteOffset % 8 === 0
    ? new Float64Array(bytes.buffer, byteOffset, count)
    : new Float64Array(bytes.slice(off, off + count * 8).buffer)
}

function encodeEntitySection(rows: readonly ColumnarEntityFact[], dateToIdx: ReadonlyMap<string, number>): Uint8Array {
  const dict: string[] = []
  const entityToIdx = new Map<string, number>()
  const n = rows.length
  const dateIdx = new Uint16Array(n)
  const entityIdx = new Uint32Array(n)
  const clicks = new Uint32Array(n)
  const impressions = new Uint32Array(n)
  const sumPosition = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const row = rows[i]!
    const dIdx = dateToIdx.get(row.date)
    if (dIdx === undefined)
      throw new Error(`Unknown date in columnar section: ${row.date}`)
    let eIdx = entityToIdx.get(row.entity)
    if (eIdx === undefined) {
      eIdx = dict.length
      dict.push(row.entity)
      entityToIdx.set(row.entity, eIdx)
    }
    dateIdx[i] = dIdx
    entityIdx[i] = eIdx
    clicks[i] = row.clicks
    impressions[i] = row.impressions
    sumPosition[i] = row.sumPosition
  }
  const dictBytes = encodeStringTable(dict)
  const headerSize = 4
  const dictEnd = headerSize + dictBytes.byteLength
  const dateOff = align8(dictEnd)
  const entityOff = align8(dateOff + dateIdx.byteLength)
  const clicksOff = align8(entityOff + entityIdx.byteLength)
  const impOff = align8(clicksOff + clicks.byteLength)
  const posOff = align8(impOff + impressions.byteLength)
  const total = posOff + sumPosition.byteLength

  const out = new Uint8Array(total)
  const view = new DataView(out.buffer)
  view.setUint32(0, n, true)
  out.set(dictBytes, headerSize)
  out.set(new Uint8Array(dateIdx.buffer), dateOff)
  out.set(new Uint8Array(entityIdx.buffer), entityOff)
  out.set(new Uint8Array(clicks.buffer), clicksOff)
  out.set(new Uint8Array(impressions.buffer), impOff)
  out.set(new Uint8Array(sumPosition.buffer), posOff)
  return out
}

function decodeEntitySection(bytes: Uint8Array, start: number, maxRows: number): { table: DecodedEntityColumnarTable, nextOffset: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (start + 4 > bytes.byteLength)
    throw new Error('Truncated entity section header.')
  const n = view.getUint32(start, true)
  if (n > maxRows)
    throw new RangeError('Columnar entity section exceeds row limit.')
  const { values: dictionary, nextOffset: dictEnd } = decodeStringTable(bytes, start + 4)
  const dateOff = align8(dictEnd)
  const entityOff = align8(dateOff + n * 2)
  const clicksOff = align8(entityOff + n * 4)
  const impOff = align8(clicksOff + n * 4)
  const posOff = align8(impOff + n * 4)
  const end = posOff + n * 8
  if (end > bytes.byteLength)
    throw new Error('Truncated entity section columns.')

  return {
    table: {
      dictionary,
      dateIdx: viewUint16(bytes, dateOff, n),
      entityIdx: viewUint32(bytes, entityOff, n),
      clicks: viewUint32(bytes, clicksOff, n),
      impressions: viewUint32(bytes, impOff, n),
      sumPosition: viewFloat64(bytes, posOff, n),
    },
    nextOffset: end,
  }
}

export async function encodeColumnarReadPack(input: ColumnarPackInput): Promise<ArrayBuffer> {
  const queries = input.queries ?? []
  const pages = input.pages ?? []
  const countries = input.countries ?? []
  const totalRows = input.dates.length + queries.length + pages.length + countries.length
  if (totalRows > COLUMNAR_PACK_MAX_ROWS)
    throw new RangeError('Columnar read pack exceeds row limit.')

  const dateSet = new Set<string>(input.scope.dates)
  for (const row of input.dates) dateSet.add(row.date)
  for (const row of queries) dateSet.add(row.date)
  for (const row of pages) dateSet.add(row.date)
  for (const row of countries) dateSet.add(row.date)
  const datesDict = [...dateSet].sort()
  if (datesDict.length > 65_535)
    throw new RangeError('Columnar read pack exceeds date dictionary limit.')
  const dateToIdx = new Map(datesDict.map((d, i) => [d, i]))

  const metaBytes = utf8Encoder.encode(JSON.stringify({ scope: input.scope, ...(input.selection ? { selection: input.selection } : {}), ...(input.verbatimPages ? { verbatimPages: true } : {}) }))
  const datesDictBytes = encodeStringTable(datesDict)

  const dn = input.dates.length
  const dDateIdx = new Uint16Array(dn)
  const dClicks = new Uint32Array(dn)
  const dImpressions = new Uint32Array(dn)
  const dSumPos = new Float64Array(dn)
  for (let i = 0; i < dn; i++) {
    const row = input.dates[i]!
    dDateIdx[i] = dateToIdx.get(row.date)!
    dClicks[i] = row.clicks
    dImpressions[i] = row.impressions
    dSumPos[i] = row.sumPosition
  }

  const queriesSec = encodeEntitySection(queries, dateToIdx)
  const pagesSec = encodeEntitySection(pages, dateToIdx)
  const countriesSec = encodeEntitySection(countries, dateToIdx)

  const metaOff = 16
  const datesDictOff = align8(metaOff + 4 + metaBytes.byteLength)
  const datesCountOff = align8(datesDictOff + datesDictBytes.byteLength)
  const dDateOff = align8(datesCountOff + 4)
  const dClicksOff = align8(dDateOff + dDateIdx.byteLength)
  const dImpOff = align8(dClicksOff + dClicks.byteLength)
  const dPosOff = align8(dImpOff + dImpressions.byteLength)
  const qOff = align8(dPosOff + dSumPos.byteLength)
  const pOff = align8(qOff + queriesSec.byteLength)
  const cOff = align8(pOff + pagesSec.byteLength)
  const totalBytes = cOff + countriesSec.byteLength

  if (totalBytes > COLUMNAR_PACK_MAX_DECODED_BYTES)
    throw new RangeError('Columnar read pack exceeds decoded byte limit.')

  const raw = new Uint8Array(totalBytes)
  const view = new DataView(raw.buffer)
  view.setUint32(0, MAGIC, true)
  view.setUint32(4, FORMAT_VERSION, true)
  view.setUint32(8, totalRows, true)
  view.setUint32(12, 0, true)
  view.setUint32(metaOff, metaBytes.byteLength, true)
  raw.set(metaBytes, metaOff + 4)
  raw.set(datesDictBytes, datesDictOff)
  view.setUint32(datesCountOff, dn, true)
  raw.set(new Uint8Array(dDateIdx.buffer), dDateOff)
  raw.set(new Uint8Array(dClicks.buffer), dClicksOff)
  raw.set(new Uint8Array(dImpressions.buffer), dImpOff)
  raw.set(new Uint8Array(dSumPos.buffer), dPosOff)
  raw.set(queriesSec, qOff)
  raw.set(pagesSec, pOff)
  raw.set(countriesSec, cOff)

  const compressed = await collectStream(
    new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip')),
    COLUMNAR_PACK_MAX_COMPRESSED_BYTES,
  )
  return compressed.buffer.slice(compressed.byteOffset, compressed.byteOffset + compressed.byteLength) as ArrayBuffer
}

export async function decodeColumnarReadPack(compressed: ArrayBuffer): Promise<DecodedColumnarReadPack> {
  if (compressed.byteLength > COLUMNAR_PACK_MAX_COMPRESSED_BYTES)
    throw new RangeError('Columnar read pack exceeds compressed byte limit.')
  const raw = await collectStream(
    new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip')),
    COLUMNAR_PACK_MAX_DECODED_BYTES,
  )
  if (raw.byteLength < 20)
    throw new Error('Truncated columnar read pack header.')
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
  if (view.getUint32(0, true) !== MAGIC || view.getUint32(4, true) !== FORMAT_VERSION)
    throw new Error('Unsupported columnar read pack header.')
  const totalRows = view.getUint32(8, true)
  if (totalRows > COLUMNAR_PACK_MAX_ROWS)
    throw new RangeError('Columnar read pack exceeds row limit.')

  const metaLen = view.getUint32(16, true)
  if (20 + metaLen > raw.byteLength)
    throw new Error('Truncated columnar metadata.')
  const meta = JSON.parse(utf8Decoder.decode(raw.subarray(20, 20 + metaLen))) as {
    scope: { dates: string[], gaps: { startDate: string, endDate: string }[] }
    selection?: [string, string, number][]
    verbatimPages?: unknown
  }
  const datesDictOff = align8(20 + metaLen)
  const { values: datesDict, nextOffset: afterDatesDict } = decodeStringTable(raw, datesDictOff)
  const datesCountOff = align8(afterDatesDict)
  const dn = view.getUint32(datesCountOff, true)
  if (dn > COLUMNAR_PACK_MAX_ROWS)
    throw new RangeError('Columnar dates section exceeds row limit.')
  const dDateOff = align8(datesCountOff + 4)
  const dClicksOff = align8(dDateOff + dn * 2)
  const dImpOff = align8(dClicksOff + dn * 4)
  const dPosOff = align8(dImpOff + dn * 4)
  const qOff = align8(dPosOff + dn * 8)
  if (qOff > raw.byteLength)
    throw new Error('Truncated columnar dates section.')

  const dates = {
    dateIdx: viewUint16(raw, dDateOff, dn),
    clicks: viewUint32(raw, dClicksOff, dn),
    impressions: viewUint32(raw, dImpOff, dn),
    sumPosition: viewFloat64(raw, dPosOff, dn),
  }
  const remaining = COLUMNAR_PACK_MAX_ROWS - dn
  const q = decodeEntitySection(raw, qOff, remaining)
  const pOff = align8(q.nextOffset)
  const p = decodeEntitySection(raw, pOff, remaining - q.table.dateIdx.length)
  const cOff = align8(p.nextOffset)
  const c = decodeEntitySection(raw, cOff, remaining - q.table.dateIdx.length - p.table.dateIdx.length)

  return {
    decodedByteLength: raw.byteLength,
    datesDict,
    dates,
    queries: q.table,
    pages: p.table,
    countries: c.table,
    scope: meta.scope,
    ...(meta.selection ? { selection: meta.selection } : {}),
    ...(meta.verbatimPages === true ? { verbatimPages: true as const } : {}),
  }
}

type CompiledEntityFilter
  = | { operator: 'equals' | 'notEquals' | 'contains' | 'notContains', expression: string }
    | { operator: 'inArray', values: ReadonlySet<string> }
    | { operator: 'matchesPackRegex' | 'notMatchesPackRegex', regex: PackQueryRegex, foldDiacritics?: boolean }

/**
 * Compile entity filters. A caller regex never runs here: JavaScript regex
 * engines backtrack (`RegExp`), so a crafted pattern could use
 * up the request's CPU, or fold case and classes differently from RE2. It
 * throws `ColumnarPackUnsupportedFilterError` instead, and the read falls back
 * to SQL, where DuckDB's RE2 matcher is linear and exact.
 *
 * The shapes in `./regex` are the exception. They are parsed
 * by hand and matched with a linear scan, never with a regex engine. A page
 * shape also needs `verbatimPages`: SQL matches the stored `url` value, and
 * without the flag a page value may differ from it.
 */
function compileEntityFilters(pack: DecodedColumnarReadPack, filters: readonly ColumnarPackFilter[]): CompiledEntityFilter[] {
  return filters.map((filter) => {
    if (filter.operator === 'inArray')
      return { operator: 'inArray', values: new Set(filter.values) }
    if ('regex' in filter) {
      if (filter.dimension === 'page' && !pack.verbatimPages)
        throw new ColumnarPackUnsupportedFilterError('This pack does not prove its page values match the stored URLs.')
      return { operator: filter.operator, regex: filter.regex, ...(filter.foldDiacritics !== undefined ? { foldDiacritics: filter.foldDiacritics } : {}) }
    }
    if (filter.operator === 'includingRegex' || filter.operator === 'excludingRegex'
      || filter.operator === 'includingLowerRegex' || filter.operator === 'excludingLowerRegex') {
      throw new ColumnarPackUnsupportedFilterError('Regex filters run in SQL.')
    }
    const { dimension, expression } = filter
    return { operator: filter.operator, expression: dimension === 'page' ? toPath(expression) : expression }
  })
}

/**
 * Whether a dictionary value passes every filter. A regex filter lowers the
 * value on first use, and later regex filters share that lowered form.
 */
function matchesEntityFilters(value: string, filters: readonly CompiledEntityFilter[]): boolean {
  let prepared: PreparedPackQueryValue | undefined
  for (const filter of filters) {
    let matched: boolean
    switch (filter.operator) {
      case 'equals':
        matched = value === filter.expression
        break
      case 'notEquals':
        matched = value !== filter.expression
        break
      case 'contains':
        matched = value.includes(filter.expression)
        break
      case 'notContains':
        matched = !value.includes(filter.expression)
        break
      case 'inArray':
        matched = filter.values.has(value)
        break
      case 'matchesPackRegex':
      case 'notMatchesPackRegex': {
        prepared ??= preparePackQueryValue(value)
        const regexMatched = matchPreparedPackQueryRegex(prepared, filter.regex, filter.foldDiacritics)
        if (regexMatched === undefined)
          throw new ColumnarPackUnsupportedFilterError('DuckDB and R2 SQL could match this value differently.')
        matched = filter.operator === 'matchesPackRegex' ? regexMatched : !regexMatched
        break
      }
    }
    if (!matched)
      return false
  }
  return true
}

function matchesMetricFilters(
  metrics: { clicks: number, impressions: number, ctr: number, position: number },
  filters: readonly ColumnarPackMetricFilter[],
): boolean {
  for (const filter of filters) {
    const value = metrics[filter.metric]
    switch (filter.operator) {
      case 'metricGte':
        if (!(value >= filter.value))
          return false
        break
      case 'metricGt':
        if (!(value > filter.value))
          return false
        break
      case 'metricLte':
        if (!(value <= filter.value))
          return false
        break
      case 'metricLt':
        if (!(value < filter.value))
          return false
        break
      case 'metricBetween':
        if (filter.value2 === undefined || !(value >= filter.value && value <= filter.value2))
          return false
        break
    }
  }
  return true
}

function compareUtf8(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function buildDateMask(datesDict: readonly string[], range: { startDate: string, endDate: string }): Uint8Array {
  const mask = new Uint8Array(datesDict.length)
  for (let i = 0; i < datesDict.length; i++) {
    const d = datesDict[i]!
    if (d >= range.startDate && d <= range.endDate)
      mask[i] = 1
  }
  return mask
}

function aggregateEntityWindow(
  section: DecodedEntityColumnarTable,
  dateAllowed: Uint8Array,
  entityAllowed: Uint8Array | undefined,
) {
  const dictSize = section.dictionary.length
  const clicks = new Float64Array(dictSize)
  const impressions = new Float64Array(dictSize)
  const sumPosition = new Float64Array(dictSize)
  const seen = new Uint8Array(dictSize)
  const indices: number[] = []

  const n = section.dateIdx.length
  for (let i = 0; i < n; i++) {
    if (!dateAllowed[section.dateIdx[i]!])
      continue
    const imp = section.impressions[i]!
    if (imp < 1)
      continue
    const eIdx = section.entityIdx[i]!
    if (entityAllowed && !entityAllowed[eIdx])
      continue
    if (!seen[eIdx]) {
      seen[eIdx] = 1
      indices.push(eIdx)
    }
    clicks[eIdx] = clicks[eIdx]! + section.clicks[i]!
    impressions[eIdx] = impressions[eIdx]! + imp
    sumPosition[eIdx] = sumPosition[eIdx]! + section.sumPosition[i]!
  }
  return { clicks, impressions, sumPosition, seen, indices }
}

function summarizeSiteDates(pack: DecodedColumnarReadPack, dateAllowed: Uint8Array) {
  let totalClicks = 0
  let totalImpressions = 0
  let totalSumPos = 0
  const dn = pack.dates.dateIdx.length
  for (let i = 0; i < dn; i++) {
    if (!dateAllowed[pack.dates.dateIdx[i]!])
      continue
    const imp = pack.dates.impressions[i]!
    if (imp < 1)
      continue
    totalClicks += pack.dates.clicks[i]!
    totalImpressions += imp
    totalSumPos += pack.dates.sumPosition[i]!
  }
  return {
    clicks: totalClicks,
    impressions: totalImpressions,
    ctr: totalImpressions > 0 ? totalClicks / totalImpressions : 0,
    position: totalImpressions > 0 ? 1 + totalSumPos / totalImpressions : 0,
  }
}

export function queryColumnarReadPack(pack: DecodedColumnarReadPack, query: ColumnarPackQuery) {
  const dateAllowed = buildDateMask(pack.datesDict, query.range)
  const prevDateAllowed = query.previousRange ? buildDateMask(pack.datesDict, query.previousRange) : undefined

  const section = pack[query.table]
  const dimKey = query.table === 'queries' ? 'query' : query.table === 'pages' ? 'page' : 'country'
  const filters = compileEntityFilters(pack, (query.filters ?? []).filter(f => f.dimension === dimKey))
  const metricFilters = query.metricFilters ?? []
  const entityAllowed = filters.length > 0 ? new Uint8Array(section.dictionary.length) : undefined
  if (entityAllowed) {
    for (let i = 0; i < section.dictionary.length; i++) {
      const value = section.dictionary[i]!
      if (matchesEntityFilters(value, filters))
        entityAllowed[i] = 1
    }
  }

  const cur = aggregateEntityWindow(section, dateAllowed, entityAllowed)
  const prev = prevDateAllowed ? aggregateEntityWindow(section, prevDateAllowed, entityAllowed) : undefined

  const metricsAt = (agg: typeof cur, eIdx: number) => {
    const clicks = agg.clicks[eIdx]!
    const impressions = agg.impressions[eIdx]!
    return {
      clicks,
      impressions,
      ctr: impressions > 0 ? clicks / impressions : 0,
      position: impressions > 0 ? 1 + agg.sumPosition[eIdx]! / impressions : 0,
    }
  }

  const curKept = metricFilters.length > 0 ? new Uint8Array(section.dictionary.length) : cur.seen
  const curFilteredIndices: number[] = []
  if (metricFilters.length > 0) {
    for (const eIdx of cur.indices) {
      if (matchesMetricFilters(metricsAt(cur, eIdx), metricFilters)) {
        curKept[eIdx] = 1
        curFilteredIndices.push(eIdx)
      }
    }
  }

  const currentMetricsAt = (eIdx: number) => {
    if (!curKept[eIdx])
      return { clicks: 0, impressions: 0, ctr: 0, position: 0 }
    return metricsAt(cur, eIdx)
  }

  let activeIndices: number[]
  if (!prev) {
    activeIndices = metricFilters.length > 0 ? curFilteredIndices : cur.indices
  }
  else {
    // Match SQL `WITH current AS (... HAVING <metricFilters>), previous AS (...)
    // SELECT ... FROM current c FULL OUTER JOIN previous p`: metric filters prune
    // `current` before the full outer join so previous-only / `lost` rows survive
    // with zeroed current metrics.
    const union: number[] = [...(metricFilters.length > 0 ? curFilteredIndices : cur.indices)]
    for (const eIdx of prev.indices) {
      if (!curKept[eIdx])
        union.push(eIdx)
    }
    activeIndices = union.filter((eIdx) => {
      if (!query.comparisonFilter)
        return true
      const c = currentMetricsAt(eIdx)
      const prevClicks = prev.clicks[eIdx]!
      const prevImp = prev.impressions[eIdx]!
      switch (query.comparisonFilter) {
        case 'new':
          return c.impressions > 0 && prevImp === 0
        case 'lost':
          return c.impressions === 0 && prevImp > 0
        case 'improving':
          return c.clicks > prevClicks
        case 'declining':
          return c.clicks < prevClicks
        default:
          return true
      }
    })
  }

  const cmpOrder = prev ? query.comparisonOrderBy : undefined
  const orderCol = cmpOrder?.column ?? query.orderBy?.column ?? 'clicks'
  const dir = (cmpOrder?.dir ?? query.orderBy?.dir ?? 'desc') === 'asc' ? 1 : -1

  if (orderCol === dimKey) {
    activeIndices.sort((left, right) => dir * compareUtf8(section.dictionary[left]!, section.dictionary[right]!))
  }
  else {
    // Precompute numeric sort keys once so sorting allocates zero per-comparison objects.
    const sortKeys = new Float64Array(section.dictionary.length)
    for (let i = 0; i < activeIndices.length; i++) {
      const eIdx = activeIndices[i]!
      const kept = curKept[eIdx] === 1
      const cClicks = kept ? cur.clicks[eIdx]! : 0
      const cImp = kept ? cur.impressions[eIdx]! : 0
      const cSumPos = kept ? cur.sumPosition[eIdx]! : 0
      let key: number
      if (orderCol === 'clicks') {
        key = cClicks
      }
      else if (orderCol === 'impressions') {
        key = cImp
      }
      else if (orderCol === 'ctr') {
        key = cImp > 0 ? cClicks / cImp : 0
      }
      else if (orderCol === 'position') {
        key = cImp > 0 ? 1 + cSumPos / cImp : 0
      }
      else {
        const pClicks = prev!.clicks[eIdx]!
        const pImp = prev!.impressions[eIdx]!
        if (orderCol === 'clicksChange')
          key = cClicks - pClicks
        else if (orderCol === 'impressionsChange')
          key = cImp - pImp
        else if (orderCol === 'ctrChange')
          key = (cImp > 0 ? cClicks / cImp : 0) - (pImp > 0 ? pClicks / pImp : 0)
        else
          key = (cImp > 0 ? 1 + cSumPos / cImp : 0) - (pImp > 0 ? 1 + prev!.sumPosition[eIdx]! / pImp : 0)
      }
      sortKeys[eIdx] = key
    }
    activeIndices.sort((left, right) => {
      const diff = sortKeys[left]! - sortKeys[right]!
      if (diff !== 0)
        return dir * diff
      if (orderCol === 'clicks' && dir === -1) {
        const impLeft = curKept[left] === 1 ? cur.impressions[left]! : 0
        const impRight = curKept[right] === 1 ? cur.impressions[right]! : 0
        if (impRight !== impLeft)
          return impRight - impLeft
      }
      return compareUtf8(section.dictionary[left]!, section.dictionary[right]!)
    })
  }

  const pageSlice = activeIndices.slice(query.offset, query.offset + query.limit)
  const rows: Record<string, unknown>[] = pageSlice.map((eIdx) => {
    const c = currentMetricsAt(eIdx)
    if (!prev) {
      return {
        [dimKey]: section.dictionary[eIdx]!,
        ...c,
      }
    }
    const p = metricsAt(prev, eIdx)
    return {
      [dimKey]: section.dictionary[eIdx]!,
      ...c,
      prevClicks: p.clicks,
      prevImpressions: p.impressions,
      prevCtr: p.ctr,
      prevPosition: p.position,
      clicksChange: c.clicks - p.clicks,
      impressionsChange: c.impressions - p.impressions,
      ctrChange: c.ctr - p.ctr,
      positionChange: c.position - p.position,
    }
  })

  // Unfiltered dimension lists use site-wide `dates` totals (including anonymized
  // queries); dimension-filtered lists sum the matching entity rows. SQL totals
  // (`buildTotalsSql` / `buildComparisonTotalsSql`) apply WHERE only, never HAVING.
  const hasDimensionFilters = filters.length > 0
  const sumFiltered = (agg: typeof cur, list: readonly number[]) => {
    let totalClicks = 0
    let totalImpressions = 0
    let totalSumPos = 0
    for (const eIdx of list) {
      totalClicks += agg.clicks[eIdx]!
      totalImpressions += agg.impressions[eIdx]!
      totalSumPos += agg.sumPosition[eIdx]!
    }
    return {
      clicks: totalClicks,
      impressions: totalImpressions,
      ctr: totalImpressions > 0 ? totalClicks / totalImpressions : 0,
      position: totalImpressions > 0 ? 1 + totalSumPos / totalImpressions : 0,
    }
  }
  const totals = !hasDimensionFilters
    ? summarizeSiteDates(pack, dateAllowed)
    : sumFiltered(cur, cur.indices)
  const previousTotals = prev && prevDateAllowed
    ? (!hasDimensionFilters ? summarizeSiteDates(pack, prevDateAllowed) : sumFiltered(prev, prev.indices))
    : undefined

  return {
    rows,
    totalCount: activeIndices.length,
    totals,
    ...(previousTotals ? { previousTotals } : {}),
  }
}

function buildEntityAllowedMask(
  section: DecodedEntityColumnarTable,
  filters: readonly CompiledEntityFilter[],
): Uint8Array | undefined {
  if (filters.length === 0)
    return undefined
  const mask = new Uint8Array(section.dictionary.length)
  for (let i = 0; i < section.dictionary.length; i++) {
    const value = section.dictionary[i]!
    if (matchesEntityFilters(value, filters))
      mask[i] = 1
  }
  return mask
}

export interface ColumnarTimeseriesQuery {
  range: { startDate: string, endDate: string }
  previousRange?: { startDate: string, endDate: string }
  /** Entity table when filtering or grouping by query/page/country; omit for site-wide `dates`. */
  table?: ColumnarEntityTable
  filters?: readonly ColumnarPackFilter[]
  /** When true, emit one row per `(date, entity)` pair instead of collapsing to one row per date. */
  groupByEntity?: boolean
  /** Output property name for grouped entity values (defaults to `'query' | 'page' | 'country'`). */
  entityKey?: string
  /** Include rows with zero impressions (archetype SQL omits `impressions >= 1`). Default false. */
  includeZeroImpressions?: boolean
}

export interface ColumnarTimeseriesResult {
  rows: Record<string, unknown>[]
  totalCount: number
  totals: { clicks: number, impressions: number, ctr: number, position: number }
  previousRows?: Record<string, unknown>[]
  previousTotals?: { clicks: number, impressions: number, ctr: number, position: number }
}

/**
 * Pure daily timeseries over `DecodedColumnarReadPack` supporting site-wide `dates`,
 * single-dimension filtered daily series, and grouped `(date, entity)` daily series,
 * with optional comparison window.
 */
export function queryColumnarTimeseries(
  pack: DecodedColumnarReadPack,
  query: ColumnarTimeseriesQuery,
): ColumnarTimeseriesResult {
  const minImpressions = query.includeZeroImpressions ? 0 : 1
  const dateAllowed = buildDateMask(pack.datesDict, query.range)
  const prevDateAllowed = query.previousRange ? buildDateMask(pack.datesDict, query.previousRange) : undefined

  const summarizeDailyTotals = (clicks: number, impressions: number, sumPos: number) => ({
    clicks,
    impressions,
    ctr: impressions > 0 ? clicks / impressions : 0,
    position: impressions > 0 ? 1 + sumPos / impressions : 0,
  })

  if (!query.table) {
    const runDates = (mask: Uint8Array) => {
      const numDates = pack.datesDict.length
      const clicks = new Float64Array(numDates)
      const impressions = new Float64Array(numDates)
      const sumPos = new Float64Array(numDates)
      const seen = new Uint8Array(numDates)
      const dn = pack.dates.dateIdx.length
      for (let i = 0; i < dn; i++) {
        const dIdx = pack.dates.dateIdx[i]!
        if (!mask[dIdx])
          continue
        const imp = pack.dates.impressions[i]!
        if (imp < minImpressions)
          continue
        seen[dIdx] = 1
        clicks[dIdx] = clicks[dIdx]! + pack.dates.clicks[i]!
        impressions[dIdx] = impressions[dIdx]! + imp
        sumPos[dIdx] = sumPos[dIdx]! + pack.dates.sumPosition[i]!
      }
      const rows: Record<string, unknown>[] = []
      let totalClicks = 0
      let totalImp = 0
      let totalSumPos = 0
      for (let dIdx = 0; dIdx < numDates; dIdx++) {
        if (!seen[dIdx])
          continue
        const c = clicks[dIdx]!
        const imp = impressions[dIdx]!
        const sp = sumPos[dIdx]!
        totalClicks += c
        totalImp += imp
        totalSumPos += sp
        rows.push({
          date: pack.datesDict[dIdx]!,
          clicks: c,
          impressions: imp,
          ctr: imp > 0 ? c / imp : 0,
          position: imp > 0 ? 1 + sp / imp : 0,
        })
      }
      return { rows, totals: summarizeDailyTotals(totalClicks, totalImp, totalSumPos) }
    }

    const cur = runDates(dateAllowed)
    const prev = prevDateAllowed ? runDates(prevDateAllowed) : undefined
    return {
      rows: cur.rows,
      totalCount: cur.rows.length,
      totals: cur.totals,
      ...(prev ? { previousRows: prev.rows, previousTotals: prev.totals } : {}),
    }
  }

  const section = pack[query.table]
  const dimKey = query.table === 'queries' ? 'query' : query.table === 'pages' ? 'page' : 'country'
  const outEntityKey = query.entityKey ?? dimKey
  const compiledFilters = compileEntityFilters(pack, (query.filters ?? []).filter(f => f.dimension === dimKey))
  const entityAllowed = buildEntityAllowedMask(section, compiledFilters)

  if (query.groupByEntity) {
    const runGrouped = (mask: Uint8Array) => {
      const grouped = new Map<string, { dateIdx: number, entityIdx: number, clicks: number, impressions: number, sumPos: number }>()
      const n = section.dateIdx.length
      let totalClicks = 0
      let totalImp = 0
      let totalSumPos = 0
      for (let i = 0; i < n; i++) {
        const dIdx = section.dateIdx[i]!
        if (!mask[dIdx])
          continue
        const imp = section.impressions[i]!
        if (imp < minImpressions)
          continue
        const eIdx = section.entityIdx[i]!
        if (entityAllowed && !entityAllowed[eIdx])
          continue
        const c = section.clicks[i]!
        const sp = section.sumPosition[i]!
        totalClicks += c
        totalImp += imp
        totalSumPos += sp
        const key = `${dIdx}:${eIdx}`
        const acc = grouped.get(key)
        if (acc) {
          acc.clicks += c
          acc.impressions += imp
          acc.sumPos += sp
        }
        else {
          grouped.set(key, { dateIdx: dIdx, entityIdx: eIdx, clicks: c, impressions: imp, sumPos: sp })
        }
      }
      const entries = [...grouped.values()].sort((a, b) =>
        a.dateIdx !== b.dateIdx
          ? a.dateIdx - b.dateIdx
          : compareUtf8(section.dictionary[a.entityIdx]!, section.dictionary[b.entityIdx]!),
      )
      const rows: Record<string, unknown>[] = entries.map(entry => ({
        date: pack.datesDict[entry.dateIdx]!,
        [outEntityKey]: section.dictionary[entry.entityIdx]!,
        clicks: entry.clicks,
        impressions: entry.impressions,
        ctr: entry.impressions > 0 ? entry.clicks / entry.impressions : 0,
        position: entry.impressions > 0 ? 1 + entry.sumPos / entry.impressions : 0,
      }))
      return { rows, totals: summarizeDailyTotals(totalClicks, totalImp, totalSumPos) }
    }

    const cur = runGrouped(dateAllowed)
    const prev = prevDateAllowed ? runGrouped(prevDateAllowed) : undefined
    return {
      rows: cur.rows,
      totalCount: cur.rows.length,
      totals: cur.totals,
      ...(prev ? { previousRows: prev.rows, previousTotals: prev.totals } : {}),
    }
  }

  const runFiltered = (mask: Uint8Array) => {
    const numDates = pack.datesDict.length
    const clicks = new Float64Array(numDates)
    const impressions = new Float64Array(numDates)
    const sumPos = new Float64Array(numDates)
    const seen = new Uint8Array(numDates)
    const n = section.dateIdx.length
    for (let i = 0; i < n; i++) {
      const dIdx = section.dateIdx[i]!
      if (!mask[dIdx])
        continue
      const imp = section.impressions[i]!
      if (imp < minImpressions)
        continue
      const eIdx = section.entityIdx[i]!
      if (entityAllowed && !entityAllowed[eIdx])
        continue
      seen[dIdx] = 1
      clicks[dIdx] = clicks[dIdx]! + section.clicks[i]!
      impressions[dIdx] = impressions[dIdx]! + imp
      sumPos[dIdx] = sumPos[dIdx]! + section.sumPosition[i]!
    }
    const rows: Record<string, unknown>[] = []
    let totalClicks = 0
    let totalImp = 0
    let totalSumPos = 0
    for (let dIdx = 0; dIdx < numDates; dIdx++) {
      if (!seen[dIdx])
        continue
      const c = clicks[dIdx]!
      const imp = impressions[dIdx]!
      const sp = sumPos[dIdx]!
      totalClicks += c
      totalImp += imp
      totalSumPos += sp
      rows.push({
        date: pack.datesDict[dIdx]!,
        clicks: c,
        impressions: imp,
        ctr: imp > 0 ? c / imp : 0,
        position: imp > 0 ? 1 + sp / imp : 0,
      })
    }
    return { rows, totals: summarizeDailyTotals(totalClicks, totalImp, totalSumPos) }
  }

  const cur = runFiltered(dateAllowed)
  const prev = prevDateAllowed ? runFiltered(prevDateAllowed) : undefined
  return {
    rows: cur.rows,
    totalCount: cur.rows.length,
    totals: cur.totals,
    ...(prev ? { previousRows: prev.rows, previousTotals: prev.totals } : {}),
  }
}

export interface ColumnarPositionDistributionRow {
  date: string
  pos_1_3: number
  pos_4_10: number
  pos_11_20: number
  pos_20_plus: number
  total: number
}

/** Daily keyword ranking position distribution matching the position distribution SQL. */
export function queryColumnarPositionDistribution(
  pack: DecodedColumnarReadPack,
  range: { startDate: string, endDate: string },
): ColumnarPositionDistributionRow[] {
  const dateAllowed = buildDateMask(pack.datesDict, range)
  const numDates = pack.datesDict.length
  const pos13 = new Uint32Array(numDates)
  const pos410 = new Uint32Array(numDates)
  const pos1120 = new Uint32Array(numDates)
  const pos20Plus = new Uint32Array(numDates)
  const total = new Uint32Array(numDates)

  const section = pack.queries
  const n = section.dateIdx.length
  for (let i = 0; i < n; i++) {
    const dIdx = section.dateIdx[i]!
    if (!dateAllowed[dIdx])
      continue
    const imp = section.impressions[i]!
    if (imp <= 0)
      continue
    const pos = section.sumPosition[i]! / imp + 1
    if (pos <= 3)
      pos13[dIdx] = pos13[dIdx]! + 1
    else if (pos <= 10)
      pos410[dIdx] = pos410[dIdx]! + 1
    else if (pos <= 20)
      pos1120[dIdx] = pos1120[dIdx]! + 1
    else
      pos20Plus[dIdx] = pos20Plus[dIdx]! + 1
    total[dIdx] = total[dIdx]! + 1
  }

  const rows: ColumnarPositionDistributionRow[] = []
  for (let dIdx = 0; dIdx < numDates; dIdx++) {
    const cnt = total[dIdx]!
    if (cnt === 0)
      continue
    rows.push({
      date: pack.datesDict[dIdx]!,
      pos_1_3: pos13[dIdx]!,
      pos_4_10: pos410[dIdx]!,
      pos_11_20: pos1120[dIdx]!,
      pos_20_plus: pos20Plus[dIdx]!,
      total: cnt,
    })
    if (rows.length >= 2000)
      break
  }
  return rows
}

export interface ColumnarCtrCurveBucket {
  bucket: string
  avgCtr: number
  medianPosition: number
  keywordCount: number
  totalClicks: number
  totalImpressions: number
}

export interface ColumnarCtrOutlier {
  query: string
  clicks: number
  impressions: number
  ctr: number
  position: number
  expectedCtr: number
  ctrDiff: number
}

export interface ColumnarCtrCurveResult {
  curve: ColumnarCtrCurveBucket[]
  overperforming: ColumnarCtrOutlier[]
  underperforming: ColumnarCtrOutlier[]
}

const CTR_CURVE_BUCKETS = ['1', '2', '3', '4-5', '6-10', '11-20', '20+'] as const

function ctrFineBucketIndex(pos: number): number {
  if (pos <= 1.5)
    return 0
  if (pos <= 2.5)
    return 1
  if (pos <= 3.5)
    return 2
  if (pos <= 5.5)
    return 3
  if (pos <= 10.5)
    return 4
  if (pos <= 20.5)
    return 5
  return 6
}

function ctrCoarseBucketIndex(pos: number): number {
  if (pos <= 3.5)
    return 0
  if (pos <= 10.5)
    return 1
  if (pos <= 20.5)
    return 2
  return 3
}

/** Position-to-CTR curve and outlier detection matching the CTR curve SQL. */
export function queryColumnarCtrCurve(
  pack: DecodedColumnarReadPack,
  range: { startDate: string, endDate: string },
): ColumnarCtrCurveResult {
  const dateAllowed = buildDateMask(pack.datesDict, range)
  const section = pack.queries
  const dictSize = section.dictionary.length

  // Fine 7-bucket curve accumulators.
  const fineSumCtr = new Float64Array(7)
  const fineSumPos = new Float64Array(7)
  const fineRows = new Uint32Array(7)
  const fineClicks = new Float64Array(7)
  const fineImp = new Float64Array(7)
  const fineDistinct: Set<number>[] = Array.from({ length: 7 }, () => new Set<number>())

  // Coarse 4-bucket baseline accumulators (`impressions >= 10`).
  const coarseSumCtr = new Float64Array(4)
  const coarseRows = new Uint32Array(4)

  // Per-query totals for outlier detection (`HAVING SUM(impressions) >= 20`).
  const qClicks = new Float64Array(dictSize)
  const qImp = new Float64Array(dictSize)
  const qSumPos = new Float64Array(dictSize)
  const qSeen = new Uint8Array(dictSize)
  const qIndices: number[] = []

  const n = section.dateIdx.length
  for (let i = 0; i < n; i++) {
    if (!dateAllowed[section.dateIdx[i]!])
      continue
    const imp = section.impressions[i]!
    if (imp <= 0)
      continue
    const clicks = section.clicks[i]!
    const sumPos = section.sumPosition[i]!
    const eIdx = section.entityIdx[i]!
    const pos = sumPos / imp + 1
    const ctr = clicks / imp

    const fb = ctrFineBucketIndex(pos)
    fineSumCtr[fb] = fineSumCtr[fb]! + ctr
    fineSumPos[fb] = fineSumPos[fb]! + pos
    fineRows[fb] = fineRows[fb]! + 1
    fineClicks[fb] = fineClicks[fb]! + clicks
    fineImp[fb] = fineImp[fb]! + imp
    fineDistinct[fb]!.add(eIdx)

    if (imp >= 10) {
      const cb = ctrCoarseBucketIndex(pos)
      coarseSumCtr[cb] = coarseSumCtr[cb]! + ctr
      coarseRows[cb] = coarseRows[cb]! + 1
    }

    if (!qSeen[eIdx]) {
      qSeen[eIdx] = 1
      qIndices.push(eIdx)
    }
    qClicks[eIdx] = qClicks[eIdx]! + clicks
    qImp[eIdx] = qImp[eIdx]! + imp
    qSumPos[eIdx] = qSumPos[eIdx]! + sumPos
  }

  const rawCurve: Array<ColumnarCtrCurveBucket & { rawMedianPosition: number }> = []
  for (let b = 0; b < 7; b++) {
    const count = fineRows[b]!
    if (count === 0)
      continue
    const rawMedianPosition = fineSumPos[b]! / count
    rawCurve.push({
      bucket: CTR_CURVE_BUCKETS[b]!,
      avgCtr: fineSumCtr[b]! / count,
      medianPosition: Math.round(rawMedianPosition * 10) / 10,
      keywordCount: fineDistinct[b]!.size,
      totalClicks: fineClicks[b]!,
      totalImpressions: fineImp[b]!,
      rawMedianPosition,
    })
  }
  rawCurve.sort((a, b) => a.rawMedianPosition - b.rawMedianPosition)
  const curve: ColumnarCtrCurveBucket[] = rawCurve.map(({ rawMedianPosition: _raw, ...bucket }) => bucket)

  const coarseAvg = new Float64Array(4)
  for (let cb = 0; cb < 4; cb++) {
    coarseAvg[cb] = coarseRows[cb]! > 0 ? coarseSumCtr[cb]! / coarseRows[cb]! : Number.NaN
  }

  const rawOutliers: Array<{ eIdx: number, clicks: number, impressions: number, ctr: number, position: number, expectedCtr: number, ctrDiff: number, roundedAbsDiff: number }> = []
  for (const eIdx of qIndices) {
    const imp = qImp[eIdx]!
    if (imp < 20)
      continue
    const clicks = qClicks[eIdx]!
    const ctr = clicks / imp
    const position = qSumPos[eIdx]! / imp + 1
    const cb = ctrCoarseBucketIndex(position)
    if (coarseRows[cb]! === 0)
      continue
    const expectedCtr = coarseAvg[cb]!
    const ctrDiff = ctr - expectedCtr
    rawOutliers.push({
      eIdx,
      clicks,
      impressions: imp,
      ctr,
      position,
      expectedCtr,
      ctrDiff,
      roundedAbsDiff: Math.round(Math.abs(ctrDiff) * 1e12) / 1e12,
    })
  }

  rawOutliers.sort((a, b) => {
    if (b.roundedAbsDiff !== a.roundedAbsDiff)
      return b.roundedAbsDiff - a.roundedAbsDiff
    return compareUtf8(section.dictionary[a.eIdx]!, section.dictionary[b.eIdx]!)
  })

  const topOutliers: ColumnarCtrOutlier[] = rawOutliers.slice(0, 50).map(o => ({
    query: section.dictionary[o.eIdx]!,
    clicks: o.clicks,
    impressions: o.impressions,
    ctr: o.ctr,
    position: Math.round(o.position * 10) / 10,
    expectedCtr: o.expectedCtr,
    ctrDiff: o.ctrDiff,
  }))

  return {
    curve,
    overperforming: topOutliers.filter(o => o.ctrDiff > 0).slice(0, 25),
    underperforming: topOutliers.filter(o => o.ctrDiff < 0).slice(0, 25),
  }
}

export interface ColumnarTrendsQuery {
  table: 'queries' | 'pages'
  range: { startDate: string, endDate: string }
  previousRange?: { startDate: string, endDate: string }
}

export interface ColumnarTrendsResult {
  daily: Array<{ date: string, count: number }>
  total: number
  previousTotal?: number
}

/** Daily distinct entity counts and period-wide distinct totals matching the trends SQL. */
export function queryColumnarTrends(
  pack: DecodedColumnarReadPack,
  query: ColumnarTrendsQuery,
): ColumnarTrendsResult {
  const section = pack[query.table]
  const dateAllowed = buildDateMask(pack.datesDict, query.range)
  const prevDateAllowed = query.previousRange ? buildDateMask(pack.datesDict, query.previousRange) : undefined
  const numDates = pack.datesDict.length
  const dictSize = section.dictionary.length

  const perDateSets: Array<Set<number> | undefined> = Array.from({ length: numDates })
  const curDistinct = new Uint8Array(dictSize)
  let total = 0
  const prevDistinct = prevDateAllowed ? new Uint8Array(dictSize) : undefined
  let previousTotal = 0

  const n = section.dateIdx.length
  for (let i = 0; i < n; i++) {
    const dIdx = section.dateIdx[i]!
    const eIdx = section.entityIdx[i]!
    if (dateAllowed[dIdx]) {
      let set = perDateSets[dIdx]
      if (!set) {
        set = new Set<number>()
        perDateSets[dIdx] = set
      }
      set.add(eIdx)
      if (!curDistinct[eIdx]) {
        curDistinct[eIdx] = 1
        total++
      }
    }
    if (prevDateAllowed && prevDateAllowed[dIdx] && prevDistinct && !prevDistinct[eIdx]) {
      prevDistinct[eIdx] = 1
      previousTotal++
    }
  }

  const daily: Array<{ date: string, count: number }> = []
  for (let dIdx = 0; dIdx < numDates; dIdx++) {
    const set = perDateSets[dIdx]
    if (!set || set.size === 0)
      continue
    daily.push({ date: pack.datesDict[dIdx]!, count: set.size })
    if (daily.length >= 2000)
      break
  }

  return {
    daily,
    total,
    ...(prevDateAllowed ? { previousTotal } : {}),
  }
}

export interface ColumnarSparklinesQuery {
  table: ColumnarEntityTable
  range: { startDate: string, endDate: string }
  entities: readonly string[]
  filters?: readonly ColumnarPackFilter[]
}

export interface ColumnarSparklineRow {
  date: string
  entity: string
  clicks: number
  impressions: number
  ctr: number
  position: number
}

/** Per-entity daily metric rows matching `entity-daily-sparkline` SQL. */
export function queryColumnarSparklines(
  pack: DecodedColumnarReadPack,
  query: ColumnarSparklinesQuery,
): ColumnarSparklineRow[] {
  if (query.entities.length === 0)
    return []
  const section = pack[query.table]
  const dimKey = query.table === 'queries' ? 'query' : query.table === 'pages' ? 'page' : 'country'
  const dateAllowed = buildDateMask(pack.datesDict, query.range)
  const requestedSet = new Set(query.entities)
  const extraFilters = compileEntityFilters(pack, (query.filters ?? []).filter(f => f.dimension === dimKey))

  const entityAllowed = new Uint8Array(section.dictionary.length)
  let matchedEntities = 0
  for (let i = 0; i < section.dictionary.length; i++) {
    const val = section.dictionary[i]!
    if (!requestedSet.has(val))
      continue
    if (extraFilters.length > 0 && !matchesEntityFilters(val, extraFilters))
      continue
    entityAllowed[i] = 1
    matchedEntities++
  }
  if (matchedEntities === 0)
    return []

  const grouped = new Map<string, { dateIdx: number, entityIdx: number, clicks: number, impressions: number, sumPos: number }>()
  const n = section.dateIdx.length
  for (let i = 0; i < n; i++) {
    const dIdx = section.dateIdx[i]!
    if (!dateAllowed[dIdx])
      continue
    const eIdx = section.entityIdx[i]!
    if (!entityAllowed[eIdx])
      continue
    const c = section.clicks[i]!
    const imp = section.impressions[i]!
    const sp = section.sumPosition[i]!
    const key = `${dIdx}:${eIdx}`
    const acc = grouped.get(key)
    if (acc) {
      acc.clicks += c
      acc.impressions += imp
      acc.sumPos += sp
    }
    else {
      grouped.set(key, { dateIdx: dIdx, entityIdx: eIdx, clicks: c, impressions: imp, sumPos: sp })
    }
  }

  return [...grouped.values()]
    .sort((a, b) => a.dateIdx !== b.dateIdx
      ? a.dateIdx - b.dateIdx
      : compareUtf8(section.dictionary[a.entityIdx]!, section.dictionary[b.entityIdx]!))
    .map(entry => ({
      date: pack.datesDict[entry.dateIdx]!,
      entity: section.dictionary[entry.entityIdx]!,
      clicks: entry.clicks,
      impressions: entry.impressions,
      ctr: entry.impressions > 0 ? entry.clicks / entry.impressions : 0,
      position: entry.impressions > 0 ? 1 + entry.sumPos / entry.impressions : 0,
    }))
}

export interface ColumnarArchetypeTopNQuery {
  table: ColumnarEntityTable
  dimension: 'query' | 'page' | 'country' | 'queryCanonical'
  range: { startDate: string, endDate: string }
  compareRange?: { startDate: string, endDate: string }
  filters?: readonly ColumnarPackFilter[]
  metrics: readonly ('clicks' | 'impressions' | 'ctr' | 'position')[]
  orderBy: { metric: 'clicks' | 'impressions' | 'ctr' | 'position', dir: 'asc' | 'desc' }
  movers?: ColumnarComparisonFilter
  moverMetric?: ColumnarArchetypeTopNQuery['orderBy']['metric']
  offset: number
  limit: number
}

/**
 * Exact `top-n-breakdown` archetype execution over `DecodedColumnarReadPack`,
 * matching `@gscdump/cloudflare/server-tail`'s `buildTopNBreakdown` column names,
 * mover ordering, and null/zero semantics.
 */
export function queryColumnarArchetypeTopN(
  pack: DecodedColumnarReadPack,
  query: ColumnarArchetypeTopNQuery,
): { rows: Record<string, string | number | null>[], totalCount: number } {
  const section = pack[query.table]
  const dimKey = query.table === 'queries' ? 'query' : query.table === 'pages' ? 'page' : 'country'
  const dateAllowed = buildDateMask(pack.datesDict, query.range)
  const prevDateAllowed = query.compareRange ? buildDateMask(pack.datesDict, query.compareRange) : undefined
  const compiledFilters = compileEntityFilters(pack, (query.filters ?? []).filter(f => f.dimension === dimKey))
  const entityAllowed = buildEntityAllowedMask(section, compiledFilters)

  const aggregateAll = (mask: Uint8Array) => {
    const dictSize = section.dictionary.length
    const clicks = new Float64Array(dictSize)
    const impressions = new Float64Array(dictSize)
    const sumPosition = new Float64Array(dictSize)
    const seen = new Uint8Array(dictSize)
    const indices: number[] = []
    const n = section.dateIdx.length
    for (let i = 0; i < n; i++) {
      if (!mask[section.dateIdx[i]!])
        continue
      const eIdx = section.entityIdx[i]!
      if (entityAllowed && !entityAllowed[eIdx])
        continue
      if (!seen[eIdx]) {
        seen[eIdx] = 1
        indices.push(eIdx)
      }
      clicks[eIdx] = clicks[eIdx]! + section.clicks[i]!
      impressions[eIdx] = impressions[eIdx]! + section.impressions[i]!
      sumPosition[eIdx] = sumPosition[eIdx]! + section.sumPosition[i]!
    }
    return { clicks, impressions, sumPosition, seen, indices }
  }

  const cur = aggregateAll(dateAllowed)
  const prev = prevDateAllowed ? aggregateAll(prevDateAllowed) : undefined

  const metricValue = (agg: typeof cur, eIdx: number, metric: 'clicks' | 'impressions' | 'ctr' | 'position', coalesceNulls: boolean): number | null => {
    if (!agg.seen[eIdx])
      return coalesceNulls ? 0 : null
    const c = agg.clicks[eIdx]!
    const imp = agg.impressions[eIdx]!
    if (metric === 'clicks')
      return c
    if (metric === 'impressions')
      return imp
    if (imp === 0)
      return coalesceNulls ? 0 : null
    return metric === 'ctr' ? c / imp : agg.sumPosition[eIdx]! / imp + 1
  }

  const moverMetric = query.moverMetric ?? 'clicks'
  const moverChanges = new Map<number, number>()

  let activeIndices: number[]
  if (!prev) {
    activeIndices = [...cur.indices]
  }
  else {
    const union = [...cur.indices]
    for (const eIdx of prev.indices) {
      if (!cur.seen[eIdx])
        union.push(eIdx)
    }
    activeIndices = query.movers
      ? union.filter((eIdx) => {
          const curImp = cur.seen[eIdx] ? cur.impressions[eIdx]! : 0
          const prevImp = prev.seen[eIdx] ? prev.impressions[eIdx]! : 0
          switch (query.movers) {
            case 'improving':
            case 'declining': {
              const zeroFill = moverMetric === 'clicks' || moverMetric === 'impressions'
              const current = metricValue(cur, eIdx, moverMetric, zeroFill)
              const previous = metricValue(prev, eIdx, moverMetric, zeroFill)
              if (current === null || previous === null)
                return false
              const change = moverMetric === 'position' ? previous - current : current - previous
              moverChanges.set(eIdx, change)
              return query.movers === 'improving' ? change > 0 : change < 0
            }
            case 'new':
              return prevImp === 0 && curImp > 0
            case 'lost':
              return curImp === 0 && prevImp > 0
            default:
              return true
          }
        })
      : union
  }

  const compareNullable = (a: number | null, b: number | null, dir: 1 | -1): number => {
    if (a === b)
      return 0
    if (a === null)
      return 1
    if (b === null)
      return -1
    return dir * (a - b)
  }

  if (prev && query.movers) {
    activeIndices.sort((left, right) => {
      const lc = cur.seen[left] ? cur.clicks[left]! : 0
      const rc = cur.seen[right] ? cur.clicks[right]! : 0
      if (query.movers === 'improving') {
        const diff = moverChanges.get(right)! - moverChanges.get(left)!
        if (diff !== 0)
          return diff
      }
      else if (query.movers === 'declining') {
        const diff = moverChanges.get(left)! - moverChanges.get(right)!
        if (diff !== 0)
          return diff
      }
      else if (query.movers === 'new') {
        if (rc !== lc)
          return rc - lc
        const li = cur.seen[left] ? cur.impressions[left]! : 0
        const ri = cur.seen[right] ? cur.impressions[right]! : 0
        if (ri !== li)
          return ri - li
      }
      else if (query.movers === 'lost') {
        const lpi = prev.seen[left] ? prev.impressions[left]! : 0
        const rpi = prev.seen[right] ? prev.impressions[right]! : 0
        if (rpi !== lpi)
          return rpi - lpi
      }
      return compareUtf8(section.dictionary[left]!, section.dictionary[right]!)
    })
  }
  else {
    const dir: 1 | -1 = query.orderBy.dir === 'asc' ? 1 : -1
    const coalesceNulls = Boolean(prev)
    const breakClicksByImpressions = query.orderBy.metric === 'clicks'
      && query.orderBy.dir === 'desc'
      && query.metrics.includes('impressions')
    activeIndices.sort((left, right) => {
      const lv = metricValue(cur, left, query.orderBy.metric, coalesceNulls)
      const rv = metricValue(cur, right, query.orderBy.metric, coalesceNulls)
      const diff = compareNullable(lv, rv, dir)
      if (diff !== 0)
        return diff
      if (breakClicksByImpressions) {
        const li = metricValue(cur, left, 'impressions', coalesceNulls)
        const ri = metricValue(cur, right, 'impressions', coalesceNulls)
        const impDiff = compareNullable(li, ri, -1)
        if (impDiff !== 0)
          return impDiff
      }
      return compareUtf8(section.dictionary[left]!, section.dictionary[right]!)
    })
  }

  const metricList0 = query.metrics.includes(query.orderBy.metric)
    ? [...query.metrics]
    : [...query.metrics, query.orderBy.metric]
  const metricList: ('clicks' | 'impressions' | 'ctr' | 'position')[] = prev && query.movers
    ? [...new Set<'clicks' | 'impressions' | 'ctr' | 'position'>([...metricList0, 'clicks', 'impressions', moverMetric])]
    : metricList0
  const dimOutputKey = !prev && query.dimension === 'page' ? 'url' : query.dimension
  const slice = activeIndices.slice(query.offset, query.offset + query.limit)

  const rows: Record<string, string | number | null>[] = slice.map((eIdx) => {
    const row: Record<string, string | number | null> = {
      [dimOutputKey]: section.dictionary[eIdx]!,
    }
    const coalesceNulls = Boolean(prev)
    for (const metric of metricList)
      row[metric] = metricValue(cur, eIdx, metric, coalesceNulls)
    if (prev) {
      row.prevClicks = metricValue(prev, eIdx, 'clicks', true)
      row.prevImpressions = metricValue(prev, eIdx, 'impressions', true)
      row.prevCtr = metricValue(prev, eIdx, 'ctr', true)
      row.prevPosition = metricValue(prev, eIdx, 'position', true)
    }
    if (query.dimension === 'queryCanonical')
      row.variantCount = cur.seen[eIdx] ? 1 : null
    return row
  })

  return { rows, totalCount: activeIndices.length }
}
