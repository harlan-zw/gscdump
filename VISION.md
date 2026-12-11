# Vision

gscdump gives developers and AI agents direct, owned access to Google Search Console data through an open-source core library, CLI, local MCP server, and local Parquet + DuckDB Store. The core library and CLI also read Bing Webmaster Tools.

Keep every package boundary crisp: `gscdump` stays edge-safe, `@gscdump/sdk` stays framework-agnostic, `@gscdump/contracts` owns hosted wire shapes, and `gscdump/query` owns query-builder types.
Follow [GLOSSARY.md](GLOSSARY.md) vocabulary across code, CLI output, and docs.

## What belongs

- Accurate Search Console and Bing API clients, typed query builders, and reliable pagination/sync.
- Evidence-backed Analyzers and Reports over Google Search Console data that return structured, verifiable numbers for agents and humans.
- Fast, bounded, indexed queries in `packages/cloudflare` and `packages/engine-sqlite`.
- Clean CLI and MCP ergonomics with zero hidden host-app coupling.

## What to reject

- `node:*`, DuckDB, or storage imports inside edge-safe `gscdump`.
- Nuxt-specific logic inside `@gscdump/sdk` or duplicated query types outside `gscdump/query`.
- Host-app features that belong in `gscdump.com` or `nuxtseo.com` unless two consumers share a stable protocol contract.
- Unbounded SELECT queries, full-table scans, or N+1 query loops in Cloudflare D1 or SQLite paths.
- New synonyms that conflict with [GLOSSARY.md](GLOSSARY.md).
