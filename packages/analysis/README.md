# @gscdump/analysis

[![npm version](https://img.shields.io/npm/v/@gscdump/analysis?color=yellow)](https://npmjs.com/package/@gscdump/analysis)
[![npm downloads](https://img.shields.io/npm/dm/@gscdump/analysis?color=yellow)](https://npm.chart.dev/@gscdump/analysis)
[![license](https://img.shields.io/github/license/harlan-zw/gscdump?color=yellow)](https://github.com/harlan-zw/gscdump/blob/main/LICENSE)

Analyzers and Reports for Google Search Console data.
Use pure functions for rows you already have, or run an Analyzer against a Source.

## Install

```bash
npm install @gscdump/analysis
```

Node.js 22 or newer is required for Node consumers.

## Choose an export

| Subpath | Purpose |
| --- | --- |
| `@gscdump/analysis` | Pure Analyzers, browser dispatch, and shared Analyzer contracts |
| `@gscdump/analysis/registry` | All 31 registered Analyzers, including SQL implementations |
| `@gscdump/analysis/report` | Report registry, `runReport`, and formatting |
| `@gscdump/analysis/source` | Composite and in-memory Source factories |
| `@gscdump/analysis/sitemap-health` | Sitemap health deltas and sitemap collapse checks, with no imports |
| `@gscdump/analysis/errors` | Typed analysis errors and rendering helpers |

`@gscdump/engine` owns the Analyzer, Source, and period contracts.
The analysis root re-exports the common contracts.
The default registry imports every Analyzer; avoid it when you need a smaller browser bundle.

## Analyze rows

```ts
import { analyzeDecay, analyzeMovers } from '@gscdump/analysis'

const current = [{
  query: 'example query',
  page: 'https://example.com/docs',
  clicks: 40,
  impressions: 1000,
  ctr: 0.04,
  position: 8,
}]
const previous = [{
  query: 'example query',
  page: 'https://example.com/docs',
  clicks: 100,
  impressions: 1000,
  ctr: 0.1,
  position: 4,
}]

const movers = analyzeMovers({ current, previous })
const decay = analyzeDecay({ current, previous })
console.log(movers.declining, decay)
```

Comparison functions take one `{ current, previous }` input object.
Options are a separate second argument.
See the [SEO guide](https://gscdump.com/gscdump-cli/guides/investigate-traffic?ref=npm-analysis) for a complete striking-distance example.

## Sources

Use `runAnalyzerFromSource` to choose an Analyzer's row or SQL plan:

```ts
import { defaultAnalyzerRegistry } from '@gscdump/analysis/registry'
import { createGscApiQuerySource } from '@gscdump/engine-gsc-api'
import { runAnalyzerFromSource } from '@gscdump/engine/analyzer'
import { googleSearchConsole } from 'gscdump'

const client = googleSearchConsole({ accessToken: process.env.GSC_ACCESS_TOKEN! })
const source = createGscApiQuerySource({ client, siteUrl: 'sc-domain:example.com' })
const result = await runAnalyzerFromSource(source, {
  type: 'striking-distance',
  startDate: '2026-08-01',
  endDate: '2026-08-28',
  minImpressions: 100,
}, defaultAnalyzerRegistry)

console.log(result.results)
```

Install `@gscdump/engine`, `@gscdump/engine-gsc-api`, and `gscdump` for this example.

These Analyzers have row plans:

- `brand`, `cannibalization`, `clustering`, `concentration`
- `data-detail`, `data-query`, `decay`, `movers`
- `opportunity`, `seasonality`, `site-change`, `striking-distance`, `trajectory`, `url-clusters`, `zero-click`

All Analyzers have SQL plans.
SQL-only Analyzers need a Source that supports their required capabilities.

| Factory | Import path | Input |
| --- | --- | --- |
| `createGscApiQuerySource` | `@gscdump/engine-gsc-api` | `{ client, siteUrl }` |
| `createLiveGscSource` | `@gscdump/engine-gsc-api` | `{ siteUrl, getAccessToken }` |
| `createEngineQuerySource` | `@gscdump/engine/source` | `{ engine, ctx, searchType }` |
| `createSqliteQuerySource` | `@gscdump/engine-sqlite` | `{ executor, siteId, regex? }` |
| `createInMemoryQuerySource` | `@gscdump/analysis/source` | `{ queryRows }` |
| `createCompositeSource` | `@gscdump/analysis/source` | `{ engine, live, site }` |

For a composite Source, `site` contains `oldestDateSynced`, `newestDateSynced`, and optional `coveredSpans`.
It routes supported queries to Google when stored coverage is missing or stored dimensions cannot answer the query.
SQL execution always uses the Engine.

## Reports

Reports combine Analyzers into bounded Sections.
After creating `source` above, run a Report supported by that Source:

```ts
import { defaultReportRegistry, runReport } from '@gscdump/analysis/report'
import { resolveWindow } from '@gscdump/engine/period'
import { getLatestGscDate } from 'gscdump/dates'

const report = defaultReportRegistry.getReport('movers')!
const window = resolveWindow({ preset: 'last-28d', anchor: getLatestGscDate(), comparison: 'prev-period' })
const result = await runReport(report, {
  source,
  analyzers: defaultAnalyzerRegistry,
  ctx: {
    site: 'sc-domain:example.com',
    window,
    params: {},
    registryVersion: defaultReportRegistry.version,
  },
})

console.log(result.sections, result.meta.degraded)
```

See the [Report list](https://gscdump.com/gscdump-cli/api/reports?ref=npm-analysis) for inputs and defaults.
If an optional step fails, `meta.degraded` is `true`.
A required step failure rejects the Report.

Use `defineReport` from `@gscdump/engine/report` to define your own Report.

## DuckDB and browser use

For Node, create an Engine Source with `createEngineQuerySource({ engine, ctx, searchType: 'web' })` from `@gscdump/engine/source`.
The context supplies `userId` and `siteId`.
Pass `searchType: 'all'` to add every search type together.
Node attachment helpers live at `@gscdump/engine/node`.

For browsers, use [`@gscdump/engine-duckdb-wasm`](https://github.com/harlan-zw/gscdump/blob/main/packages/engine-duckdb-wasm/README.md) to attach Parquet tables.
`analyzeInBrowser` accepts a runner with `query(sql, params, signal?)`, options, analysis parameters, and an Analyzer registry.
Browser analysis runs against per-partition Parquet files attached as views.

For SQLite and D1, use [`@gscdump/engine-sqlite`](https://github.com/harlan-zw/gscdump/blob/main/packages/engine-sqlite/README.md).
Analyzer support depends on the Source's SQL dialect and capabilities.

## Date windows

```ts
import { resolveWindow } from '@gscdump/analysis'

const window = resolveWindow({ preset: 'last-30d', anchor: '2026-08-28', comparison: 'yoy' })
console.log(window.start, window.end, window.comparison)
```

Every preset except `custom` needs an `anchor`: the last date the window includes.
Pass the newest complete date in your data, such as the Store's newest synced day or `getLatestGscDate()` from `gscdump/dates`.
`resolveWindow` never reads the clock.

Presets: `last-7d`, `last-28d`, `last-30d`, `last-90d`, `last-180d`, `last-365d`, `mtd`, `qtd`, `ytd`, `last-quarter`, and `custom`.
Comparisons: `none`, `prev-period`, and `yoy`. `yoy` shifts the window back 364 days, so each day compares with the same weekday.

## Fetch budget and output limit

`limit` caps the rows an Analyzer returns. It never caps the rows it reads.
Row plans read at most `fetchBudget` rows per query: 25,000 (one GSC page) by default, up to 100,000.
`meta.total` counts every match on every Analyzer with a row plan, not only the returned rows.
The SQL-only Analyzers are the exception. They still report `meta.total` after `limit`: `bayesian-ctr`, `bipartite-pagerank`, `change-point`, `ctr-anomaly`, `intent-atlas`, `long-tail`, `query-migration`, `stl-decompose`, and `trends`.
`meta.coverage` is `{ kind: 'complete' }`, or `{ kind: 'truncated', fetched }` when a query reached its fetch budget.
A truncated run can miss rows, so treat its totals and rankings as partial.

## Public API

Use the package exports listed above.
Files under `src/` are private and may change without a public migration path.

## License

[MIT](https://github.com/harlan-zw/gscdump/blob/main/LICENSE)
