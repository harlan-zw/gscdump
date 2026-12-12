/**
 * Canonical drizzle pg-core schema — single source of truth for the GSC
 * analytics storage shape. Consumed directly by engine-duckdb-wasm / DuckDB-WASM
 * (runs Postgres-flavored SQL natively) and by the node DuckDB adapter.
 * The engine-sqlite schema declares its own sqlite-core tables, but its
 * column set must be a superset of these (enforced by `assertSchemaInSync`
 * in that package).
 *
 * Abstract `SCHEMAS: Record<TableName, TableSchema>` in `./schema` is
 * derived from this file via drizzle `getTableConfig`; parquet writer /
 * planner / hyparquet codec consume the derived shape. Adding a column =
 * edit one drizzle table; everything downstream updates.
 *
 * `TABLE_METADATA` carries sortKey + clusterKey + schema version that drizzle
 * can't express; bump `version` when a table's physical layout changes so
 * stored manifests tag rows correctly.
 *
 * `sortKey` is the natural-key identity (used by `dedupeByNaturalKey` and the
 * manifest dedup `PARTITION BY`) — order is irrelevant, only membership.
 * `clusterKey` is the physical row order written into parquet: dimension-first
 * (`query`/`url` before `date`) so the high-cardinality dimension column is
 * contiguous within each row group. That keeps dictionary indices run-length
 * friendly (smaller files) and tightens per-dimension page statistics (so a
 * per-entity query — the keyword/page sparkline + detail charts — prunes pages
 * sharply). Raw daily files carry a single `date`, so this only changes the
 * physical layout of multi-day compacted tiers (d7/d30/d90).
 */

import type { TableName } from '@gscdump/contracts'

import { date } from 'drizzle-orm/pg-core/columns/date'
import { doublePrecision } from 'drizzle-orm/pg-core/columns/double-precision'
import { integer } from 'drizzle-orm/pg-core/columns/integer'
import { varchar } from 'drizzle-orm/pg-core/columns/varchar'
import { pgTable } from 'drizzle-orm/pg-core/table'

function countCols(): {
  clicks: ReturnType<ReturnType<typeof integer>['notNull']>
  impressions: ReturnType<ReturnType<typeof integer>['notNull']>
} {
  return { clicks: integer('clicks').notNull(), impressions: integer('impressions').notNull() }
}

function metricCols(): ReturnType<typeof countCols> & {
  sum_position: ReturnType<ReturnType<typeof doublePrecision>['notNull']>
} {
  return {
    ...countCols(),
    sum_position: doublePrecision('sum_position').notNull(),
  }
}

const dateCol = (): ReturnType<ReturnType<typeof date>['notNull']> => date('date').notNull()

export const pages = pgTable('pages', {
  url: varchar('url').notNull(),
  date: dateCol(),
  ...metricCols(),
})

export const queries = pgTable('queries', {
  query: varchar('query').notNull(),
  date: dateCol(),
  ...metricCols(),
})

export const countries = pgTable('countries', {
  country: varchar('country').notNull(),
  date: dateCol(),
  ...metricCols(),
})

export const page_queries = pgTable('page_queries', {
  url: varchar('url').notNull(),
  query: varchar('query').notNull(),
  date: dateCol(),
  ...metricCols(),
})

/**
 * Per-`(site, search_type, date)` daily totals + device breakdown.
 *
 * Replaces the standalone `devices` long table and the legacy `daily_totals`
 * rollup. Does NOT fit the generic `metricCols()` shape — it has bespoke
 * site-total columns, an anonymized-impressions ratio, and a 9-column device
 * pivot (clicks/impressions/sum_position × desktop/mobile/tablet).
 *
 * - `clicks`/`impressions`/`sum_position`: TRUE site totals from a GSC
 *   `['date']` query — authoritative, includes anonymized impressions.
 * - `anonymized_impressions_pct`: `1 - query_grained_impressions /
 *   page_grained_impressions` — fraction of impressions GSC withholds at
 *   query grain. Mirrors the legacy `dailyTotalsRollup` formula.
 * - `clicks_{device}` / `impressions_{device}` / `sum_position_{device}`:
 *   device breakdown pivoted from a GSC `['date','device']` query.
 */
export const dates = pgTable('dates', {
  date: dateCol(),
  clicks: integer('clicks').notNull(),
  impressions: integer('impressions').notNull(),
  sum_position: doublePrecision('sum_position').notNull(),
  anonymized_impressions_pct: doublePrecision('anonymized_impressions_pct').notNull(),
  clicks_desktop: integer('clicks_desktop').notNull(),
  clicks_mobile: integer('clicks_mobile').notNull(),
  clicks_tablet: integer('clicks_tablet').notNull(),
  impressions_desktop: integer('impressions_desktop').notNull(),
  impressions_mobile: integer('impressions_mobile').notNull(),
  impressions_tablet: integer('impressions_tablet').notNull(),
  sum_position_desktop: doublePrecision('sum_position_desktop').notNull(),
  sum_position_mobile: doublePrecision('sum_position_mobile').notNull(),
  sum_position_tablet: doublePrecision('sum_position_tablet').notNull(),
})

export const search_appearance = pgTable('search_appearance', {
  searchAppearance: varchar('searchAppearance').notNull(),
  date: dateCol(),
  ...metricCols(),
})

export const search_appearance_pages = pgTable('search_appearance_pages', {
  searchAppearance: varchar('searchAppearance').notNull(),
  url: varchar('url').notNull(),
  date: dateCol(),
  ...metricCols(),
})

export const search_appearance_queries = pgTable('search_appearance_queries', {
  searchAppearance: varchar('searchAppearance').notNull(),
  query: varchar('query').notNull(),
  date: dateCol(),
  ...metricCols(),
})

export const search_appearance_page_queries = pgTable('search_appearance_page_queries', {
  searchAppearance: varchar('searchAppearance').notNull(),
  url: varchar('url').notNull(),
  query: varchar('query').notNull(),
  date: dateCol(),
  ...metricCols(),
})

// Per-(url, hour) Discover slice. `hour` is the PT hour-of-day (0-23), derived
// from the GSC `hourly_all` timestamp (ISO 8601 with PT offset, e.g.
// `2026-05-17T15:00:00-07:00` → 15). `date` is the derived PT calendar day used
// for partitioning; one parquet file per day holds 24 hourly buckets per url.
// Read-merge-write keyed on (url, hour). Storing the hour as an INT (not the
// 25-char ISO timestamp) shrinks the column to 4 bytes and keeps the (date,
// hour) natural key compact — `date` already pins the day, so the timestamp's
// date + offset parts were redundant.
export const hourly_pages = pgTable('hourly_pages', {
  url: varchar('url').notNull(),
  hour: integer('hour').notNull(),
  date: dateCol(),
  ...metricCols(),
})

export const generative_ai_dates = pgTable('generative_ai_dates', {
  date: dateCol(),
  ...countCols(),
})

export const generative_ai_pages = pgTable('generative_ai_pages', {
  url: varchar('url').notNull(),
  date: dateCol(),
  ...countCols(),
})

export const generative_ai_countries = pgTable('generative_ai_countries', {
  country: varchar('country').notNull(),
  date: dateCol(),
  ...countCols(),
})

export const generative_ai_devices = pgTable('generative_ai_devices', {
  device: varchar('device').notNull(),
  date: dateCol(),
  ...countCols(),
})

// Reference table types so declarations do not repeat their column definitions.
export const drizzleSchema: {
  pages: typeof pages
  queries: typeof queries
  countries: typeof countries
  page_queries: typeof page_queries
  dates: typeof dates
  search_appearance: typeof search_appearance
  search_appearance_pages: typeof search_appearance_pages
  search_appearance_queries: typeof search_appearance_queries
  search_appearance_page_queries: typeof search_appearance_page_queries
  hourly_pages: typeof hourly_pages
  generative_ai_dates: typeof generative_ai_dates
  generative_ai_pages: typeof generative_ai_pages
  generative_ai_countries: typeof generative_ai_countries
  generative_ai_devices: typeof generative_ai_devices
} = { pages, queries, countries, page_queries, dates, search_appearance, search_appearance_pages, search_appearance_queries, search_appearance_page_queries, hourly_pages, generative_ai_dates, generative_ai_pages, generative_ai_countries, generative_ai_devices }
export type DrizzleSchema = typeof drizzleSchema

export const TABLE_METADATA: Record<TableName, { sortKey: string[], clusterKey: string[], version: number }> = {
  pages: { sortKey: ['date', 'url'], clusterKey: ['url', 'date'], version: 1 },
  queries: { sortKey: ['date', 'query'], clusterKey: ['query', 'date'], version: 3 },
  countries: { sortKey: ['date', 'country'], clusterKey: ['country', 'date'], version: 1 },
  page_queries: { sortKey: ['date', 'url', 'query'], clusterKey: ['url', 'query', 'date'], version: 3 },
  dates: { sortKey: ['date'], clusterKey: ['date'], version: 1 },
  search_appearance: { sortKey: ['date', 'searchAppearance'], clusterKey: ['searchAppearance', 'date'], version: 1 },
  search_appearance_pages: { sortKey: ['date', 'searchAppearance', 'url'], clusterKey: ['searchAppearance', 'url', 'date'], version: 1 },
  search_appearance_queries: { sortKey: ['date', 'searchAppearance', 'query'], clusterKey: ['searchAppearance', 'query', 'date'], version: 2 },
  search_appearance_page_queries: { sortKey: ['date', 'searchAppearance', 'url', 'query'], clusterKey: ['searchAppearance', 'url', 'query', 'date'], version: 2 },
  hourly_pages: { sortKey: ['date', 'hour', 'url'], clusterKey: ['url', 'date', 'hour'], version: 2 },
  generative_ai_dates: { sortKey: ['date'], clusterKey: ['date'], version: 1 },
  generative_ai_pages: { sortKey: ['date', 'url'], clusterKey: ['url', 'date'], version: 1 },
  generative_ai_countries: { sortKey: ['date', 'country'], clusterKey: ['country', 'date'], version: 1 },
  generative_ai_devices: { sortKey: ['date', 'device'], clusterKey: ['device', 'date'], version: 1 },
}
