# Store queries

## Query rows

```sh
gscdump query --site example.com --dimensions page,query \
  --start 2026-08-01 --end 2026-08-28 --limit 1000 --format json
```

- Dimension names are singular: `page`, `query`, `date`, `country`, `device`.
- A page breakdown uses `--tables pages` for sync and `-d page` for query.
  `-d page,query` needs `page_queries`; syncing only `pages` does not fill that table.
- Filters: `--query`, `--page`, `--country`, `--device`,
  `--search-appearance`. Prefixes: bare equals, `~` contains, `!~` not
  contains, `re:` regex, `!re:` not regex, `!` not equals.
- `--page` takes a path or a full URL. The Store compares paths.
- Without dates, `query` reads the 28 days ending on the newest synced day.
- `--live` bypasses the Store and needs Local mode. `--type` selects a search type. The default is `web`.
  `--data-state` and `--aggregation-type` apply to live mode only.
- Metrics already include clicks, impressions, CTR, and position. There is no `--metrics` option.
- If Store coverage is missing, read the JSON error and run its `nextCommand`. It syncs only the missing dates and tables.
  Do not switch dimensions to make a failed query succeed.
- `--explain` prints the request body or planned SQL without executing.

## SQL over Hosted or Store tables

```sh
gscdump sql --schema --site example.com --json
gscdump sql --site example.com "SELECT date, clicks, impressions FROM dates ORDER BY date DESC LIMIT 14"
gscdump sql --file query.sql --site example.com --format csv
gscdump sql --local "SELECT search_type, SUM(clicks) AS clicks, gsc_position(sum_position, impressions) AS position FROM pages GROUP BY search_type"
```

- `gscdump sql` runs a single read-only `SELECT` or `WITH` DuckDB SQL query.
- In Hosted mode, `gscdump sql` queries the Site's hosted record through the v1 SQL API, covering GSC tables (`dates`, `pages`, `queries`, `countries`, `page_queries`), generative AI tables (`generative_ai_dates`, `generative_ai_pages`, `generative_ai_countries`, `generative_ai_devices`), and Bing tables (`bing_traffic`, `bing_pages`, `bing_keywords`, `bing_crawl`). It refuses `search_appearance*`: only the local Store holds those tables. Pass `--local` to read the local Store instead.
- In Hosted mode, a zero can mean that the Site has no record. `COUNT(*)` answers 0 and `SUM(clicks)` answers null over an empty table, exactly like a Site without traffic. Read `meta.warnings` before you report zero. A warning that ends with `Do not report zero clicks.` means that nobody knows the number.
- `bing_pages` and `bing_keywords` use weekly ranked grain. Never sum them into Site totals; use `bing_traffic` for Bing Site totals.
- Pass SQL as a positional statement, `--sql`, `--file <path>`, or `--stdin`. Pass `--schema` to list available tables, columns, grains, date ranges, and macros.
- `--start` and `--end` (paired `YYYY-MM-DD`), `--type`, and `--limit` (1 to 10000) narrow the query.
- `gscdump query --sql` and `gscdump query --schema` read the local Store views directly:
  `pages`, `queries`, `page_queries`, `countries`, `dates`, `hourly_pages`, `search_appearance*`, and `generative_ai_*`.
- Local Store views include `site` (the Site URL) and `search_type`. Filter or group by `search_type`, or a plain `SUM` adds web, image, and Discover rows together.
- `url` holds the page path. `page` is the same value in local Store views.
- `sum_position` is the zero-based position times impressions. Use `gsc_position(sum_position, impressions)` for average position. It adds 1 and weights by impressions. Never average a per-row position.
- Dates return as `YYYY-MM-DD`. Integers return as numbers.
- If a query names a table with no synced data, the JSON includes a `warnings` list.

## Export the Store

```sh
gscdump dump --site example.com --format parquet --out ./export
gscdump dump --all-sites --format sqlite --out ./export
```

- `dump` reads only the Store. It never calls Google to fill a gap.
- Every exported row has `site` and `search_type`.
- File formats write `<site>/<search_type>/<table>.<ext>` and
  `<site>/<dataset>.<ext>` for inspections, sitemaps, and Indexing API metadata.
- `csv`, `json`, and `ndjson` rows also have `position`: `sum_position / impressions + 1`.
- `sqlite` and `duckdb` write one file, `gscdump.sqlite` or `gscdump.duckdb`,
  with one table per dataset for every Site and search type.
- `manifest.json` lists every dataset with its row count, plus the coverage that `sync --status --json` reports. Partial coverage is progress: daily sync fills the rest.
- `sites.json` lists each exported Site URL with its Store ID.

