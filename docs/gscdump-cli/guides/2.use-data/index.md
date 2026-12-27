---
title: Use Search Console data
description: Sync Google Search Console history into a local Store, filter live or stored rows, run DuckDB SQL, and export to Parquet, DuckDB, SQLite, or CSV.
navigation:
  title: Use data
---

# Use Search Console data

Move from one-off live checks to repeatable history, filtered queries, DuckDB SQL, and portable exports. Every run reads one source: live Search Console (`--live`), your local Store, or your Hosted record. One command never mixes live and stored rows.

## Decide when to build a Store

Query live data when you need a quick snapshot inside Google's recent API window. Build a local Store when you want to keep daily history past Google's retention cutoff, run stored-only Analyzers, or join tables with SQL.

- **Live queries (`--live`)**: end three days ago in Google's Pacific reporting calendar and return top API rows only.
- **Local Store**: saves `pages`, `queries`, `page_queries`, `countries`, `dates`, and search-appearance tables as Parquet files on disk.
- **Hosted record**: serves your synced gscdump.com record without calling Google during `query`, `sql`, or `dump`.

## Core data workflow

Preview a backfill, check coverage, query filtered rows, or export the Store to another tool:

```bash
# 1. Sync Google history into the local Store and verify coverage
gscdump sync --site example.com --full --dry-run
gscdump sync --site example.com --full
gscdump sync --site example.com --status

# 2. Filter rows or run read-only DuckDB SQL
gscdump query --site example.com --type web --page '~/blog/' --dimensions page,query --format table
gscdump sql --site example.com "SELECT date, clicks, impressions FROM dates ORDER BY date DESC LIMIT 14"

# 3. Export stored datasets to Parquet, DuckDB, SQLite, CSV, JSON, or NDJSON
gscdump dump --site example.com --format parquet --out ./search-export
```

If a local Store covers only part of the requested window, `query`, `analyze`, and `report` stop and print the exact `gscdump sync` command needed to fill the gap.

## Data guides

| Guide | What you will finish |
| --- | --- |
| [Save history in a Store](/gscdump-cli/guides/use-data/build-history) | Backfill up to 16 months of available Google history, verify date coverage, repair gaps, and schedule daily syncs. |
| [Query and export search data](/gscdump-cli/guides/use-data/query-and-export) | Filter pages and queries, write CSV or JSON output, dump local or Hosted archives, and read terminal charts. |

## References and next steps

- [Sync reference](/gscdump-cli/api/sync): backfill windows, `--max-calls`, table selection, and quota ledger behavior.
- [Query reference](/gscdump-cli/api/query): filter prefixes, Pacific date defaults, DuckDB SQL views, and source routing.
- [Export reference](/gscdump-cli/api/export): `gscdump dump` formats (Parquet, DuckDB, SQLite, CSV, JSON, NDJSON), `manifest.json`, and Hosted Parquet archive downloads.

When your date windows are complete, continue to [Investigate search traffic](/gscdump-cli/guides/investigate-traffic).
