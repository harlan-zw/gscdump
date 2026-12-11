import type { GoogleSearchConsoleClient } from 'gscdump/client'
import type { GenerativeAiTable, GscSearchAnalyticsRequest, GscSearchType, Row } from 'gscdump/contracts'
import { GENERATIVE_AI_FIRST_DATE, GENERATIVE_AI_TABLE_DIMENSIONS, generativeAiTableSupportsSearchType } from 'gscdump/contracts'
import { hostPagePattern } from './sync-slice'

export interface ReadGscGenerativeAiDateOptions {
  client: GoogleSearchConsoleClient
  siteUrl: string
  searchType: GscSearchType
  table: GenerativeAiTable
  date: string
  /** Scope a domain property to an exact registered host. Omit for platform properties. */
  registeredHost?: string
  maxRows?: number
  pageSize?: number
  signal?: AbortSignal
}

const GSC_PAGE_SIZE = 25_000
const MAX_DAY_ROWS = 500_000

export class GenerativeAiRowLimitError extends RangeError {
  constructor(table: GenerativeAiTable, date: string, limit: number) {
    super(`${table} ${date} exceeds the limit of ${limit} rows for one day.`)
    this.name = 'GenerativeAiRowLimitError'
  }
}

/** Read one finalized day. Only a terminal empty page completes the partition. */
export async function readGscGenerativeAiDate(options: ReadGscGenerativeAiDateOptions): Promise<Row[]> {
  const { client, siteUrl, searchType, table, date, registeredHost, signal } = options
  if (!generativeAiTableSupportsSearchType(table, searchType))
    throw new RangeError(`${table} does not support ${searchType}.`)
  if (date < GENERATIVE_AI_FIRST_DATE)
    throw new RangeError(`Generative AI performance starts on ${GENERATIVE_AI_FIRST_DATE}.`)
  const maxRows = options.maxRows ?? MAX_DAY_ROWS
  const pageSize = options.pageSize ?? Math.min(GSC_PAGE_SIZE, maxRows)
  if (!Number.isSafeInteger(maxRows) || maxRows < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > GSC_PAGE_SIZE)
    throw new RangeError('Use a positive generative AI row limit and a page size up to 25000.')

  const dimension = GENERATIVE_AI_TABLE_DIMENSIONS[table]
  const breakdown = dimension === 'date' ? null : dimension
  const column = breakdown === 'page' ? 'url' : breakdown
  const dimensions: GscSearchAnalyticsRequest['dimensions'] = breakdown ? [breakdown, 'date'] : ['date']
  const request: GscSearchAnalyticsRequest = {
    startDate: date,
    endDate: date,
    dimensions,
    scope: 'generativeAi',
    type: searchType,
    dataState: 'final',
    ...(registeredHost
      ? { dimensionFilterGroups: [{ filters: [{ dimension: 'page', operator: 'includingRegex', expression: hostPagePattern(registeredHost) }] }] }
      : {}),
  }

  const rows = new Map<string, Row>()
  let startRow = 0
  while (true) {
    signal?.throwIfAborted()
    const rowLimit = Math.min(pageSize, Math.max(1, maxRows - startRow))
    const response = await client.searchAnalytics.query(siteUrl, { ...request, rowLimit, startRow }, { signal })
    const batch = response.rows ?? []
    if (batch.length === 0)
      return [...rows.values()]
    startRow += batch.length
    if (startRow > maxRows)
      throw new GenerativeAiRowLimitError(table, date, maxRows)

    for (const item of batch) {
      const keys = item.keys
      const key = keys?.[0]
      if (!key || keys?.length !== dimensions.length || keys.at(-1) !== date)
        throw new Error(`Google returned an invalid ${table} row for ${date}.`)
      rows.set(key, {
        date,
        ...(column ? { [column]: key } : {}),
        clicks: item.clicks ?? 0,
        impressions: item.impressions ?? 0,
      })
    }
  }
}
