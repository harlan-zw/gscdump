# Glossary

This file owns product vocabulary across packages, commands, documentation, and public contracts.
The internal definitions below were moved from `CONTEXT.md` without changing their meaning.
Public command names and stored identifiers keep their existing meanings.

## Map

```mermaid
flowchart LR
  SRC[Source<br/><small>AnalysisQuerySource · engine/source</small>]
  AN[Analyzer<br/><small>ROW/SQL_ANALYZERS · analysis/registry</small>]
  RP[Report<br/><small>report/reports · analysis/report</small>]
  SE[Section<br/><small>inline id · analysis/report</small>]
  QB[Query builder<br/><small>gscdump/query</small>]
  QT[queries table<br/><small>engine/schema</small>]
  GO[Google<br/><small>GoogleSearchConsoleClient</small>]
  BI[Bing<br/><small>gscdump/bing</small>]
  SEN[Search Engine<br/><small>public discriminator</small>]
  IE[Indexing Evidence<br/><small>contracts/v1</small>]
  SR[Submission Receipt<br/><small>IndexNow and Google delivery contracts</small>]
  MD[Mode<br/><small>--mode · @gscdump/cli</small>]
  STO[Store<br/><small>Parquet directory · @gscdump/cli</small>]
  HR[Hosted record<br/><small>gscdump.com/api</small>]
  LH[Legacy history<br/><small>legacyHistoryNoticeSchema · contracts</small>]

  SRC -- rows --> AN
  SRC -- retained dates --> LH
  LH -- scope disclosure --> HR
  AN -- composed --> RP
  RP -- bounded --> SE
  QB -- compiled --> SRC
  QT -- read by --> SRC
  GO -- identified as --> SEN
  BI -- identified as --> SEN
  SEN -- observed --> IE
  SEN -- accepted or rejected --> SR
  MD -- "Local: own Google keys" --> STO
  MD -- "Hosted: reads" --> HR

  TOOL(("&quot;tool&quot;<br/>customer word"))
  REP(("&quot;report&quot;<br/>customer word"))
  QRY(("&quot;query&quot;<br/>customer word"))
  LOC(("&quot;Local&quot;<br/>customer word"))
  HOS(("&quot;Hosted&quot;<br/>customer word"))
  LHU(("&quot;Legacy history&quot;<br/>customer word"))

  AN -.-> TOOL
  RP -.-> TOOL
  RP -.-> REP
  SE -.-> REP
  QB -.-> QRY
  QT -.-> QRY
  SRC -.-> QRY
  MD -.-> LOC
  MD -.-> HOS
  LH -.-> LHU

  classDef internal fill:#E7EFF6,stroke:#34648A,color:#16202B;
  classDef customer fill:#F8EEDC,stroke:#9A6714,color:#16202B;
  class SRC,AN,RP,SE,QB,QT,GO,BI,SEN,IE,SR,MD,STO,HR,LH internal
  class TOOL,REP,QRY,LOC,HOS,LHU customer
```

| Term | Table / module | Owner | Cardinality | Customer word |
| --- | --- | --- | --- | --- |
| [Legacy history](packages/contracts/GLOSSARY.md#legacy-history) | `legacyHistoryNoticeSchema` | `@gscdump/contracts` | Read 1—N affected dates | Legacy history |
| Site | (no table; `siteId` string key) | `gscdump/tenant` | Team 1—N Site (hosted); Auth 1—N Site (CLI) | "property" (README, docs), "site" (`--site`, `siteUrl`) |
| Search Engine | `GoogleSearchConsoleClient`; `gscdump/bing` | `gscdump`, `@gscdump/contracts` | Site 1—N Search Engine | "Google" or "Bing" |
| Indexing Evidence | `gscdump/api/indexing`; `gscdump/bing`; `@gscdump/contracts/v1` | `gscdump`, `@gscdump/contracts` | (Site, URL, Search Engine) 1—N observation | "indexing evidence" |
| Submission Receipt | `indexNowSubmissionReceiptV1Schemas`, `googleSubmissionReceiptV1Schemas` in `@gscdump/contracts/v1` | `@gscdump/contracts` | Submission 1—1 Submission Receipt | "submission receipt" |
| Coverage state | `COVERAGE_STATE_TAGS` in `@gscdump/contracts`; `parseCoverageState` in `gscdump` | `@gscdump/contracts`, `gscdump` | URL 1—1 Coverage state per inspection | "coverage state" |
| Coverage ladder | `COVERAGE_LADDER` in `@gscdump/contracts` | `@gscdump/contracts` | Coverage ladder 1—4 Coverage state | "coverage ladder" |
| Watched URL | `partner.sites.indexing.watched.*`; `WATCHED_URL_LIMIT` | `@gscdump/contracts` | Site 1—N Watched URL, at most 50 | "watched URL" |
| Watched URL inspection | `watchedUrlCheckpointSchema`; `checkpoints` | `@gscdump/contracts` | Watched URL 1—N Watched URL inspection, newest 12 returned | "Watched URL inspection" |
| Count freshness | `indexingCaptureSchema`; `capture` | `@gscdump/contracts` | Indexing summary 1—1 Count freshness | "count freshness" |
| Fleet | `analytics.fleet.summary.query`; `buildFleetSummary` in `@gscdump/sdk/fleet-summary`; `gscdump fleet` | `@gscdump/contracts`, `@gscdump/sdk`, `@gscdump/cli` | Fleet 1—N Site | "all my sites", "your sites" |
| Portfolio | `IndexingPortfolioSite`; `portfolioIssueCounts`, `portfolioIndexingTrend` in `@gscdump/sdk/indexing` | `@gscdump/sdk` | Legacy indexing subset of Fleet | "across sites" |
| Indexing window | `IndexingWindow`; `indexingWindow` in `@gscdump/sdk/indexing` | `@gscdump/sdk` | Portfolio view 1—1 Indexing window | "date range" |
| Held reading | `windowReadings` in `@gscdump/sdk/indexing` | `@gscdump/sdk` | (Site, Indexing window) 1—0..1 Held reading | not surfaced |
| Inspection stages | `InspectionStageCounts`; `countInspectionStages` in `@gscdump/sdk/indexing` | `@gscdump/sdk` | Site 1—1 Inspection stages per URL list read | "Inspected, Crawled, Indexable, Indexed" |
| Indexing overview | `IndexingOverviewModel`; `buildIndexingOverviewModel` in `@gscdump/sdk/indexing` | `@gscdump/sdk` | Site 1—1 Indexing overview per read | "indexing overview" |
| Trust gate | `TrustGate`; `computeTrustGate` in `@gscdump/sdk/indexing` | `@gscdump/sdk` | Site 1—1 Trust gate per read | none; its `reason` sentence shows |
| Index cohort | `IndexCohortCell`; `buildIndexCohortsFromIndexingUrls` in `@gscdump/sdk/indexing` | `@gscdump/sdk` | Site 1—N Index cohort | "route family", "pages under /path" |
| Regression lead | `IndexingRegressionLead`; `selectIndexingRegressionLead` in `@gscdump/sdk/indexing` | `@gscdump/sdk` | Index cohort 1—0..1 Regression lead | "Google dropped N pages" headline |
| Index change | `IndexChange`, `SiteIndexChanges`; `classifyIndexChange`, `foldIndexChanges`, and `summarizeSiteIndexChanges` in `@gscdump/sdk/indexing` | `@gscdump/sdk` | Site 1—N Index change per window | "Newly indexed", "Dropped from index" |
| Team | `gscdumpTeamRowSchema` | `contracts/partner` | Team 1—N Site | "team" |
| Engine | `packages/engine` + 3 adapters | `@gscdump/engine` | Engine 1—1 Driver | not surfaced |
| Driver | (runtime handle) | `@gscdump/engine` | — | not surfaced |
| Source | `AnalysisQuerySource` | `engine/source` | Engine 1—N Source | not surfaced |
| Adapter | `ResolverAdapter` | `engine/resolver`, `engine-sqlite/resolver` | Source 1—1 Adapter | not surfaced |
| Analyzer | `ROW_ANALYZERS`/`SQL_ANALYZERS` | `analysis/registry` | Report 1—N Analyzer | "tool" (`analyze <tool>`, README table header) |
| Report | `report/reports/*` | `analysis/report` | Report 1—N Section | "report" (`gscdump report`, `run-report`) |
| Section | inline `id:` in each report | `analysis/report` | Section 1—1 Analyzer run | "finding" / section id in `ReportResult` |
| Rollup | `u_<u>/<s>/rollups/<id>` | `engine/rollups` | Site 1—N Rollup | "rollup" (`store rollups`) |
| Entity | per-site entity stores | `engine/entities` | Site 1—N Entity | "saved URL inspections" or "Indexing API metadata" in `entities` help |
| Canonical Query | `query_canonical` | `analysis` (`normalizeQuery`) | Query N—1 Canonical Query | not surfaced |
| Query Dimension | `query_dim` | `engine/entities` | Site 1—1 Query Dimension | not surfaced |
| Query Embeddings | `query_embeddings` | `engine/entities` | Site 1—1 Query Embeddings | "embeddings" (`entities embeddings build\|status`) |
| Manifest authority | `ManifestStore` / R2 HEAD pointer | `engine` | (siteId, table, searchType) 1—1 Manifest | not surfaced |
| Sitemap generation manifest | hosted entity store | `contracts` (ADR-0022) | Site 1—1 current generation | "sitemap" |
| Store | configured Parquet directory | `@gscdump/cli` | Site 1—1 Store | "store" (`gscdump store *`) |
| Mode | CLI authentication state (`--mode`) | `@gscdump/cli` | User 1—N Mode | "Local" or "Hosted" (`--mode local`, `--mode hosted`) |
| Trajectory | `analyzeTrajectory`; `trajectory` Analyzer in `@gscdump/analysis` | `analysis/analyzers` | Site 1—1 Trajectory per read of its record | "trajectory" (`analyze trajectory`) |

## Usage

Google's discovery, crawling, rendering, indexing, and serving name separate Search processes. Use these platform terms when explaining Google.
Indexing Evidence records a dated observation of those processes. A Submission Receipt records notification acceptance or rejection.
Neither one establishes a publication-to-indexing deadline. A gscdump sync or export moves data; it does not run Google's Search processes.

- Use Analyzer in prose. `<tool>` is the existing CLI positional label; MCP also uses the protocol noun "tool".
- Analyzer, Report, and Section IDs use separate namespaces. `brand` can name both an Analyzer and a Report.
- Use Site in prose. Explain it as a Google Search Console property when readers need the Google term.
- Store names the local Parquet directory. It is not a synonym for Engine.
- `sitemapd` is an external dependency, separate from `gscdump/sitemap-identity`.
- Cite full ADR filenames when two decisions share a number.

The two ADR-0012 decisions are
[export surface](./docs/adr/0012-export-surface-tracks-consumers.md) and
[Iceberg backend](./docs/adr/0012-iceberg-backend-seam-and-edge-node-split.md).

## Terms

### Search Engine
**Is:** Google or Bing as the origin of Indexing Evidence.
**Use for:** the `searchEngine` discriminator in public contracts, schemas, Operations, and SDK methods.
**Never:** Engine, Source, or provider as a public discriminator. Engine and Source retain their existing package meanings. Provider remains internal adapter vocabulary.
**Casing:** `Search Engine` in prose, `searchEngine` in identifiers, lowercase values `google` and `bing`.
**Ratified by:** gscdump.com ADR-0008.

### Indexing Evidence
**Is:** one dated observation about one URL from one Search Engine, including its freshness and uncertainty.
**Use for:** Search-Engine-labelled URL discovery, crawl, origin-response, and supported verdict observations.
**Never:** indexing status, combined status, cross-engine verdict, coverage answer.
**Casing:** `Indexing Evidence` in prose, `indexingEvidence` in identifiers.
**Ratified by:** gscdump.com ADR-0008.

### Submission Receipt
**Is:** proof that a change notification was accepted or rejected.
**Use for:** IndexNow and Google Indexing API delivery contracts, and immutable delivery records.
**Never:** Indexing Evidence, indexed verdict, submission evidence, acknowledgement.
**Casing:** `Submission Receipt` in prose, `submissionReceipt` in identifiers.
**Ratified by:** gscdump.com ADR-0008.

### Automatic sending
**Is:** the per-Site IndexNow switch. While it is on and the key is verified, the host sends new and changed sitemap URLs to IndexNow after each sitemap update.
**Use for:** `indexNowAutomaticSendingV1Schemas`, `updateSiteIndexNowAutomaticSending`, and `trigger: 'automatic'` on an IndexNow Submission Receipt.
**Never:** auto-submit, automatic indexing, auto IndexNow. Never a claim that an engine indexed or crawled a URL.
**Casing:** `Automatic sending` in prose, `automaticSending` in identifiers.
**Ratified by:** gscdump.com ADR-0031, accepted on 2026-11-18.

### Analyzer
**Is:** the pure `{ id, requires, build, reduce }` contract in `@gscdump/analysis`;
one unit of analysis over rows or SQL. The internal Analyzer contract has the same meaning.
**Use for:** `ROW_ANALYZERS`/`SQL_ANALYZERS` members, `runAnalyzerFromSource`,
the `@gscdump/analysis/registry` export.
**Never:** report, query, tool as a prose synonym. The CLI positional label `<tool>` remains supported.
**Casing:** `Analyzer` in prose, `analyzer` in identifiers, kebab-case ids (`striking-distance`).

### Report
**Is:** a composition of Analyzers that answers a question about search traffic.
It returns a `ReportResult` with bounded Sections of findings.
**Use for:** the `gscdump report` command, the `list-reports`/`run-report` MCP tools,
`@gscdump/analysis/report`, the eight IDs in README Reports.
**Never:** analysis run, digest, summary, audit.
**Casing:** `Report` in prose, `report` in identifiers, kebab-case ids (`pre-publish`).

### Section
**Is:** one bounded block of findings inside a `ReportResult`, carrying its own
`id` (`low-ctr`, `decliners`, `striking-peers`, `brand-split`, `cannibalization-risk`).
**Use for:** the `id:` field on entries inside `report/reports/*`.
**Never:** finding-group, block, panel, sub-report.
**Casing:** `Section` in prose, kebab-case IDs.
Analyzer, Report, and Section IDs use separate namespaces.

### Site
**Is:** in Local Google access, one Google Search Console property, keyed by `siteId` / `siteUrl`.
A property can be a Domain property (`sc-domain:example.com`) or a URL-prefix property (`https://example.com/`).
In Hosted access, a Site is the exact registered host, associated with a Search Console property.
A Domain property can include several hosts. Hosted Site registration does not grant access to every host in that property.
**Use for:** `--site`, `siteUrl` in every MCP tool input, `site_id` in the
SQLite multi-tenant path, `gscdump/tenant`, the `sites` CLI command.
**Never:** domain, host, tenant (Team is the tenant), account.
**Casing:** `Site` in prose, `site` in identifiers and flags.
Use "Google Search Console property" only to explain the Google term for a Site.

### Mode
**Is:** which credentials and API path the CLI uses. Two values: Local and Hosted.
Store reads work in either Mode. The CLI runs on the user's machine in either Mode.
**Use for:** CLI docs, the packaged skill, `--mode` help text, and auth errors.
**Never:** deployment, access type, "the CLI" or "the platform" as a mode label.
**Casing:** `Local` and `Hosted` as labels; `local` and `hosted` mid-sentence.
**Ratified by:** gscdump.com ADR-0012.
**Identifiers:** `--mode local` and `--mode hosted`; the authentication tags are `Local` and `Hosted`. The CLI rejects `cloud`.

### Local
**Is:** Google access with the user's own Google keys. The Store holds the saved search history.
**Use for:** CLI authentication with a service account first, or an OAuth client second.
**Never:** BYOK, Bring Your Own Keys, self-hosted, "local access without your own keys".
No Local request uses gscdump's OAuth client or Google quota.

### Hosted
**Is:** gscdump.com runs the sync and keeps the record. The CLI in Hosted mode reads that record. An explicit `indexing inspect --yes` request asks the platform for new Google URL Inspections within its shared quota. `sitemaps inspect --engine google` reads one Sitemap live through the platform. That read uses Google's API quota, without spending URL Inspections. Bing Sitemap inspection reads dated stored evidence.
**Use for:** the SDK and CLI paths that reach `gscdump.com/api`.
**Never:** Cloud, cloud mode, the cloud, Pro.

### Store
**Is:** the local append-only Parquet/DuckDB directory the CLI reads and writes.
**Use for:** the `gscdump store *` command group, `--live` as its opposite.
**Never:** database, cache, warehouse, local db.
**Casing:** `store` in commands, `Store` in prose.
Store is a separate concept from Engine.

### Trajectory
**Is:** the classification of the traffic shape across a Site's whole preserved daily record. The classification is `launch-honeymoon-then-cliff`, `sudden-drop`, `growing`, `steady`, `gradual-decline`, or `insufficient-data`.
**Use for:** `analyzeTrajectory`, `TrajectoryRecord`, the `trajectory` Analyzer, and `gscdump analyze trajectory`.
**Never:** traffic trend, growth curve, decline pattern (as names for this classification).
**Casing:** `Trajectory` in prose, `trajectory` in identifiers, kebab-case classification tags.
A Trajectory reads every day it is given, not a 28 or 90 day window. It says which metric it read and why. Clicks carry the read when impressions were over-counted or disagree about the fall.

### Coverage state
**Is:** the tagged Google verdict for one URL, parsed from the `coverageState` prose of one URL Inspection.
**Use for:** `COVERAGE_STATE_TAGS`, `parseCoverageState`, `coverageStates` counts in the indexing trend, and the `coverageState` field of a Watched URL inspection.
**Never:** indexing status, coverage answer, index status history (as a name for the daily counts per state).
**Casing:** `Coverage state` in prose, `coverageState` in identifiers, snake_case tags (`crawled_not_indexed`).
The first four tags form the Coverage ladder. The rest are exclusions Google reports beside it. `unrecognized` holds prose no tag maps yet, and `not_reported` holds an inspection with no coverage prose.
A Coverage state is Google's verdict only. Indexing Evidence is a dated observation from any Search Engine.

### Coverage ladder
**Is:** the first four Coverage states in order: `unknown_to_google`, `discovered_not_indexed`, `crawled_not_indexed`, `indexed`.
**Use for:** `COVERAGE_LADDER`, `CoverageLadderTag`, and prose that places a URL between "Google does not know it" and "Google indexed it".
**Never:** funnel, pipeline, rung (as a noun for a state).
**Casing:** `Coverage ladder` in prose, `coverageLadder` in identifiers.

### Watched URL
**Is:** a URL that gscdump re-inspects every 7 days, before other scheduled URLs, and never backs off.
**Use for:** `partner.sites.indexing.watched.list`, `.add` and `.remove`, `gscdump indexing watch`, `WATCHED_URL_LIMIT` (50 per Site), and `WATCHED_URL_CADENCE_DAYS`.
**Never:** tracked URL, pinned URL, watchlist, panel.
**Casing:** `Watched URL` in prose, `watchedUrl` in identifiers.

### Watched URL inspection
**Is:** one recorded inspection result for a Watched URL: `checkedAt`, the Coverage state, Google's coverage text, the verdict, and the last crawl time.
**Use for:** `watchedUrlCheckpointSchema` and the `checkpoints` array on a Watched URL, newest first.
**Never:** snapshot (Entity snapshots keep that word), history entry, inspection record.
**Casing:** `Watched URL inspection` in prose. Existing `checkpoint` identifiers remain fixed.
This scheduled history exists only for a Watched URL. Other saved URL Inspection verdicts remain separate.

### Count freshness
**Is:** the capture time and freshness of the indexing evidence behind a summary: when gscdump counted the verdicts, the oldest and newest verdict, and the share older than 7 and 30 days.
**Use for:** `capture` on the indexing summary and diagnostics, and `capturedAt` on a trend day. `capture.source` is `stored` or `live`. `capture.scope` says which URLs the counts cover.
**Never:** asOf, snapshot, report date (as names for the capture time).
**Casing:** `Count freshness` in displayed indexing summaries. Existing `capture` identifiers remain fixed.
**Source values:** `stored` means the counts gscdump saved on a daily run. `live` means gscdump counted during this request. Use `stored`, never `snapshot`, for the first value.
Neither source value means a new Google URL Inspection ran. Always distinguish the count time from the inspection dates.
The field name `source` overlaps the Source term. It stays until a wider rename.

### Search query
**Is:** the phrase a person used in Google Search, represented by the Google `query` dimension.
**Use for:** search analytics rows and reported query counts. Qualify SQL query when discussing a data request.
Existing `keyword` fields and Analyzer IDs remain compatibility identifiers.

### Analyzer display names
The IDs below stay fixed. Use these task names in displayed explanations and Report titles.

| Existing ID | Display name | Meaning |
| --- | --- | --- |
| `zero-click` | Low-CTR queries | High-impression search queries with strong positions and low CTR. Clicks can be nonzero. |
| `content-velocity` | Newly observed search queries | Queries first observed within the selected window, grouped by week. This does not measure publishing pace. |
| `intent-atlas` | Shared-word query groups | Groups formed from shared query words. This does not classify Search Intent. |
| `dark-traffic` | Clicks without reported queries | Page clicks minus clicks attributed to reported search queries. This does not identify a traffic source. |
| `keyword-breadth` | Search queries per page | Distinct reported queries with impressions per page. The count does not establish topical authority or ranking vulnerability. |

### Analyzer reference
**Is:** an Analyzer ID and parameters attached to a Report Section.
**Use for:** explaining the existing `artifact` field and `ReportSectionArtifact` type.
It is not a file or a complete rerun request. Supply the original Site and window separately.

### Indexing assessment
**Is:** a heuristic classification of available inspection and crawl observations.
The existing `healthy` tag means no warning threshold was exceeded. Missing URL counts cannot establish indexing health.
The existing `quality_rejection` tag combines crawled-not-indexed and soft-404 observations. It does not establish a quality cause.
The existing `not_indexed` classification starts at 30% of known URLs, with over 50 affected URLs.
Known URLs are the supplied denominator, not proof of every URL on the Site.

### Fleet
**Is:** all Sites a user or agent connection can read together, matching the `Fleet` term in `gscdump.com/GLOSSARY.md`.
**Use for:** `analytics.fleet.summary.query` (`POST /fleet/summary`), `@gscdump/sdk/fleet-summary` (`buildFleetSummary`), `queryFleetSummary`, and `gscdump fleet`.
**Never:** workspace, account (as a name for the set), group (as a name for the set), Team (Team is the tenant), rollup (Rollup is a stored engine table).
**Casing:** `Fleet` in prose, `fleet` in identifiers. Customer-facing copy may pair it with "all Sites" when addressing non-developer owners.

### Portfolio
**Is:** the existing compatibility identifier prefix for multi-Site indexing helpers in `@gscdump/sdk/indexing`. Prefer `Fleet` for new cross-Site surfaces.
**Use for:** `IndexingPortfolioSite`, `portfolioIssueCounts`, `portfolioIndexingTrend`, and `buildIndexingPortfolioMarkdown` in `@gscdump/sdk/indexing`.
**Never:** new cross-Site analytics contracts or CLI commands (use `Fleet`).
**Casing:** `Portfolio` only when naming the existing `@gscdump/sdk/indexing` exports.

### Indexing window
**Is:** the UTC days a Portfolio indexing view shows, both ends inclusive. A current window ends today and keeps its Period length. A past window keeps its own days.
**Use for:** `IndexingWindow` and `indexingWindow`. `readDays` and `readFrom` say how far the capped 90-day indexing read reaches.
**Never:** period (Period names the selector the window comes from), range.
**Casing:** `Indexing window` in prose, `indexingWindow` in identifiers.

### Held reading
**Is:** a Site's last indexing trend reading before the Indexing window. The Site holds that level until its next reading, so a skipped day never reads as a change.
**Use for:** `windowReadings` and every Portfolio stack and trend.
**Never:** carried value, stale point, fill.
**Casing:** `Held reading` in prose.

### Inspection stages
**Is:** four counts from one complete URL list read: Inspected, Crawled, Indexable, and Indexed. A partial list or a population mismatch has no Inspection stages.
**Use for:** `InspectionStageCounts`, `countInspectionStages`, and the `stages` field of the Indexing overview.
**Never:** funnel, pipeline, pipeline evidence. The Coverage ladder is a different, Google-defined sequence.
**Casing:** `Inspection stages` in prose, `inspectionStage` in identifiers.

### Indexing overview
**Is:** the one state a Site's indexing Overview shows: `waiting`, `trust_failure`, `verify_scope`, `partial_scope`, or `diagnosis`.
**Use for:** `IndexingOverviewModel` and `buildIndexingOverviewModel`. The caller passes its own diagnosis function.
**Never:** verdict (a Coverage state is Google's verdict), indexing status.
**Casing:** `Indexing overview` in prose, `indexingOverview` in identifiers.

### Trust gate
**Is:** whether a Site's indexing figures can be trusted, from its setup, a live sitemap probe, and stored corroboration. A probe failure turns `broken` only with a stale download or a sitemap collapse.
**Use for:** `TrustGate`, `TrustGateState`, and `computeTrustGate`.
**Never:** health check, liveness (liveness names the probe input only).
**Casing:** `Trust gate` in prose, `trustGate` in identifiers.

### Index cohort
**Is:** a section path or a lifecycle group of inspected URLs that Google indexes measurably worse than the rest of the Site. A cohort must clear a Bonferroni-corrected interval for the difference from its complement, which counts the uncertainty of both rates. Each URL counts once.
**Use for:** `IndexCohortCell`, `buildIndexCohortDiagnosis`, `buildIndexCohortsFromIndexingUrls`, and `selectIndexCohortLead`.
**Never:** cluster, segment, bucket.
**Casing:** `Index cohort` in prose, `indexCohort` in identifiers.

### Index change
**Is:** one URL whose saved URL Inspection verdict crossed PASS between two inspections. Newly indexed crosses into PASS; Dropped from index leaves it. It counts on the UTC day of the inspection that found it; the change happened on or before that day. A URL entering or leaving the inspected set is not an Index change.
**Use for:** `IndexChange`, `SiteIndexChanges`, `classifyIndexChange`, `foldIndexChanges`, and `summarizeSiteIndexChanges`.
**Never:** deindexed, recovered, fixed, or a claim about why the verdict changed.
**Casing:** `Index change` in prose.

### Regression lead
**Is:** the previously indexed URLs under one Index cohort's path whose saved URL Inspection verdict changed away from PASS. Inspection dates bound the change window; they do not date the change.
**Use for:** `IndexingRegressionLead` and `selectIndexingRegressionLead`.
**Never:** removal date or drop date (as names for its window bounds).
**Casing:** `Regression lead` in prose.

## Internal terms

### Storage & data

**Schema**:
The canonical drizzle pg-core tables in `@gscdump/engine/schema` (`pages`, `queries`, `countries`, `dates`, `page_queries`, search-appearance tables, and `hourly_pages`). Single source of truth; the parquet `SCHEMAS` map and the sqlite-core compatibility variant are derived from or drift-checked against it.
_Avoid_: tables, models, columns-as-source-of-truth.

**Engine**:
A storage runtime — DuckDB-Node, DuckDB-WASM, SQLite/D1, or GSC live-API — that produces a `Source` consumers can query. Distinct from the **Driver** it wraps.
_Avoid_: backend, store, datastore.

**Driver**:
The low-level runtime binding an **Engine** wraps: an `AsyncDuckDB` handle, a sqlite-proxy executor, an R2 bucket. Analyzers never see one.
_Avoid_: connection, client (overloaded).

### Query plumbing

**Source** (`AnalysisQuerySource`):
The query abstraction analyzers consume. Single interface; `queryRows` is always present and raw SQL is opt-in through method presence (`typeof source.executeSql === 'function'`). Capability flags advertise planner support (`regex`, `comparisonJoin`, `windowTotals`, `multiDataset`) and storage support (`attachedTables`, `fileSets`, `adapter`). The `kind` tag (`local | browser | live | in-memory | composite | attached-table`) is telemetry only — never used for routing. The deep seam between analyzers and engines.
_Avoid_: provider, repository, query service. Don't reintroduce a `RowQuerySource`/`SqlQuerySource` discriminated union or an `executeSql` capability flag; see ADR-0003.

**Adapter** (`ResolverAdapter<TableKey>`):
Dialect-specific translator that compiles `BuilderState` → `{ sql, params }` against a drizzle schema. Two real variants: `pgResolverAdapter` (DuckDB; single-tenant) and `sqliteResolverAdapter` (SQLite/D1; multi-tenant via `site_id`). Built via `createResolverAdapter`.
_Avoid_: compiler, translator, dialect.

**Archetype Query**:
Typed hosted analytics query contract exported from `@gscdump/contracts/archetypes`. Describes the finite server-tail/browser query shapes (`site-daily-timeseries`, `top-n-breakdown`, `arbitrary-sql`, etc.) and their execution class without owning transport or SQL execution.
_Avoid_: keeping or re-exporting archetype contracts from `@gscdump/sdk`; import them from their owner.

**Archetype SQL compiler**:
Server-tail compiler that turns an `ArchetypeQuery` into `{ sql, params, table }` with a `{{TABLE}}` placeholder. Runtime adapters substitute the concrete table reference; browser/WASM keeps its own compiler because attached partition bindings use a different contract.
_Avoid_: per-runtime server-tail SQL builders.

**Analyzer** (`Analyzer<P, R>`):
Pure contract `{ id, requires, build, reduce }`. Two families: `ROW_ANALYZERS` (against rows) and `SQL_ANALYZERS` (against `SqlQuerySource`). Dispatched by `runAnalyzerFromSource(source, params, registry)`.
_Avoid_: tool, report, query as prose synonyms. The CLI positional label `<tool>` is an existing interface label.

**Rollup** (`RollupDef`):
Post-sync aggregate written to `u_<u>/<s>/rollups/<id>__v<ts>.{json,parquet}`. Cheap reads, fixed shape. JSON for small widgets; parquet for server-side-filterable tables. The opt-in canonical-primary set (`CANONICAL_ROLLUPS`: `query_canonical_daily`, `query_canonical_variants`) is materialized from the **Query Dimension** and consumed via the read-path overlay seams. Distinct from analyzers, which run on demand.
_Avoid_: aggregate, summary, snapshot (collides with **Entity** snapshots).

**Entity**:
Per-site slow-changing state, point-lookup-by-id — URL inspections, sitemap snapshots, indexing-metadata events, the query dimension. Distinct family from time-series facts.
Use the concrete data name in CLI help: saved URL inspections or Google Indexing API metadata.
The `entities` command keeps its name. Its metadata contains notification times, which do not prove Google indexed a URL.
_Avoid_: record (overloaded), object.

**Sitemap document reader** (`sitemapd`):
The external `sitemapd` package owns sitemap parsing and traversal. It owns XML/robots parsing, decompression and byte limits, nested-index traversal, redirect handling, and caller-supplied target authorization. It does not persist sitemap state.
_Avoid_: app-local parser wrappers, importing framework sitemap modules to parse XML.

**Sitemap generation authority**:
The hosted gscdump.com entity store for one site's exact sitemap membership. A complete traversal stages immutable feed bases and events, then publishes one site manifest as the only visibility point. Readers pin to that manifest and its reachable ancestry.
_Avoid_: CLI-local sitemap snapshots, prefix scans that discover unreferenced objects, treating GSC's submitted-sitemap metadata as URL membership.

**Sitemap feed identity**:
The WHATWG-canonical absolute HTTP(S) document URL with its fragment removed. Scheme and host casing plus default ports normalize; path casing, query, and trailing slash remain identity-bearing. Cross-site traversal is explicit authorization at the `sitemapd` load boundary.
_Avoid_: `urlMatchKey`; it is an analytics grouping key and must never identify feeds or membership records.

**Sitemap product scoping** (`gscdump/sitemap-identity`):
Parser-free helpers for canonical same-site feed identity, duplicate evidence selection, and exact membership digests. This is a product policy seam distinct from `sitemapd` document authorization.
_Avoid_: moving XML parsing back into `gscdump` or using analytics URL normalization for identity.

**Dropped Sitemap**:
A Sitemap that answered HTTP 404 or 410 on every Sync for 3 consecutive UTC days. It no longer blocks its Site's next Generation. Sync still fetches it, and one good fetch counts it again. The partner sitemap read marks it with `feed: { _tag: 'dropped', status, since }` (`gscdumpSitemapFeedSchema`). Ratified by gscdump.com ADR-0015.
_Avoid_: removed, retired, excluded, skipped, or dead for this state.

**Sitemap membership hash** / **payload hash**:
Versioned exact hashes over a feed's effective records. Membership hashes include exact `loc` values. Payload hashes also include `lastmod`, so lastmod-only changes remain observable.
_Avoid_: normalized URL hashes, unversioned digests, using membership equality to infer payload equality.

**Sitemap generation manifest**:
An immutable, complete site observation containing feed base references, exact event references, previous-manifest ancestry, completeness, and history-floor evidence. The mutable site manifest points to the current immutable generation. Orphan staged data and crashed immutable manifests are intentionally invisible.
_Avoid_: listing storage prefixes to infer published generations or events.

**Inspection base manifest** (`base-manifest.json`; `resolveInspectionReadPlan`):
The mutable pointer to one site's current immutable inspection base. Compaction writes each base under a new key and publishes the manifest last. The manifest also lists superseded bases and folded event files. Those stay readable for a grace period, so a read that resolved the previous manifest can finish. A read resolves the manifest once, then lists event files.
_Avoid_: rewriting `base.parquet` in place, or listing `bases/` to find the current base.

**Canonical Query** (`query_canonical`; `normalizeQuery` in `@gscdump/analysis`):
The grouping key for near-duplicate search queries — unicode-folded, lowercased, singularized, bag-of-words sorted (except asymmetric `X to Y` conversions), versioned by `NORMALIZER_VERSION`. Fact-table reads derive it by joining the **Query Dimension** and falling back to raw `query`; canonical rollups may materialize the derived `query_canonical` output. See ADR-0018/0019.
_Avoid_: slug, hash. Don't bake brand into it (brand is per-tenant + mutable).

**Query Dimension** (`query_dim`; `createQueryDimStore`):
Per-site **Entity** mapping each distinct `query → { canonical, intent_code, normalizer_version, intent_version }`, built offline. The versioned home for everything derived from a query string; rollups/reads JOIN it, so re-canonicalizing is a dimension rebuild, not a fact re-ingest. See ADR-0017/0020.
_Avoid_: lookup table, cache.

**Query Embeddings** (`query_embeddings`; `createQueryEmbeddingsStore`):
Opt-in per-site **Entity** beside **Query Dimension** mapping each distinct `query_canonical → { model, dims, scale, vec_i8_b64, normalizer_version }`, built offline with a user-selected provider (local Ollama or Cloudflare Workers AI). Stored as symmetric Int8 vectors in Parquet with a JSON freshness sidecar, consumed only by `semantic-clusters` while core SQL Analyzers remain zero-ML.
_Avoid_: vector database, embedding cache, index.

**Search Intent** (`classifyQueryIntent`):
Lexical, versioned (`INTENT_CLASSIFIER_VERSION`) class of a raw query — informational / commercial / transactional / unknown, plus a `howTo` flag, packed to a small int (`encodeIntent`). Query-pure → materialized in the dimension or computed at query time. Brand intent is deliberately excluded (per-tenant + mutable). See ADR-0020.
_Avoid_: category, tag.

**GSC Date Semantics** (`gscdump/dates`):
Lightweight date seam separating UTC storage arithmetic (`daysAgoUtc`, `MS_PER_DAY`, `toIsoDate`) from Search Console's Pacific reporting calendar (`daysAgoPst`, freshness/finalization helpers). Engine, analysis, browser, and CLI code import this subpath instead of the compatibility root.
_Avoid_: an unqualified `daysAgo` outside the query-builder compatibility surface; it hides whether a UTC or Pacific day was intended.

**Read-path overlay seam** (`canonicalSource`, `resolveExtra`):
Opt-in hooks on `runOptimizedQuery` that let the MAIN query read a materialized canonical rollup, and extras read a variant rollup, instead of re-aggregating facts — gated so a miss falls back to live aggregation (correct, never wrong). See ADR-0017/0018.
_Avoid_: cache, materialized view (it's a fallback-gated source override).

**PyIceberg recovery runtime**:
Private, Node-only Engine adapter for Python-backed Iceberg overwrite/delete recovery jobs. Owns the Python interpreter fallback and subprocess JSON contract; the edge append path uses `@gscdump/lakehouse`/`icebird` directly.
_Avoid_: each writer reading PyIceberg env defaults or parsing writer stdout independently.

**Lakehouse maintenance seam** (`@gscdump/lakehouse/maintenance`):
Stable operational interface for package-owned catalog maintenance workflows and failure classifiers. It accepts `IcebergConnection` and narrow storage interfaces; catalog enumeration stays on the root `listIcebergTables(conn)` wrapper. Raw Icebird primitives remain isolated behind `unsafe-raw` for package adapters and diagnostic tools.
_Avoid_: application code importing `unsafe-raw` for maintenance operations or passing raw Icebird catalog arguments through its own wrappers.

### Tenancy & layout

**Manifest authority**:
The component that owns the live pointer for a `(siteId, table)` shard. Filesystem `ManifestStore` is single-writer; R2-native uses HEAD pointer + immutable snapshot with `etagMatches` CAS for concurrent writers.
_Avoid_: index, registry.

**searchType partition**:
First-class partition dimension on `WriteCtx`/`ManifestEntry`/`SyncStateScope`. Non-`web` types (`discover`, `news`, `googleNews`, `image`, `video`) get a `<table>/<searchType>/` path segment; `web` preserves legacy paths.
_Avoid_: vertical, channel.

**Compaction tier** (`CompactionTier`):
`raw | d7 | d30 | d90`. Tier on each `ManifestEntry` so input cohorts are unambiguous (later tiers don't re-pick their own output).
_Avoid_: level, generation.

### Hosted APIs

**Hosted surface**:
A public API plane with its own routes and wire schemas. The partner control plane lives under `@gscdump/contracts/partner`; the analytics data plane lives under `@gscdump/contracts/analytics`. The contracts root stays as compatibility aggregation.
_Avoid_: using `partnerEndpointSchemas` as a catch-all for unrelated hosted APIs.

**Hosted requester**:
SDK-private HTTP transport factory for hosted clients. Owns base-path joining, headers/API-key merge, validation phase policy, and partner error mapping. Surface clients own endpoint-specific schemas and method names.
_Avoid_: duplicating request helpers in each hosted SDK client.

**API key**:
A revocable `gsd_user_` credential that authenticates as `user_key` for the CLI, the MCP server, and v1 clients. A partner issues one for a linked user through `partner.users.api_keys.*`; its public id has the `ak_` prefix. The raw key appears once, in the create response.
_Avoid_: token, secret, or personal access token for this credential; "token" already names Google OAuth grants and realtime tickets.

**Usage pool**:
The Sites of one Billing owner that share one free allowance: the gscdump.com Sites, or the Sites of one metered partner. An exempt partner's Sites belong to no usage pool. `partner.users.entitlements.get` reads the pool of the partner that linked the user. Billing owner, Meter, and free allowance are gscdump.com terms. gscdump.com ADR-0014 records the billing modes.

**Entitlement refusal**:
The `details` of a v1 error envelope when gscdump refuses work because of an entitlement. `details.reason` is one of `ENTITLEMENT_REFUSAL_REASONS`. Read it with `parseEntitlementRefusal`.

**Hold**:
Why gscdump holds a Site and does not start its Backfill: `size_limit`, `sitemap_limit`, `size_unknown`, or `size_pending` (`SiteHoldReason`). Each lifecycle Site carries it as `hold`, or `null` when gscdump does not hold the Site.

**Site data state**:
What gscdump knows about one data set of one Site, in three regions: `access` (can gscdump ask the provider?), `data` (what does gscdump hold?), and `work` (is anything on its way?). A lifecycle Site carries them as `dataStates`, with one key per data set. An absent key means that the host says nothing about that data set. gscdump sends these facts and no view, because a consumer has its own pauses and setup. `viewOf` in `@gscdump/sdk/lifecycle` turns the regions into one view. `data: held` means that gscdump holds rows. A Site on Hold is `work: paused`. Ratified by gscdump.com ADR-0066.
_Avoid_: Source state, or `source` as a public name; sync status, readiness, or health for this answer.

**State of an answer** (proposed, awaiting confirmation):
The Site data state that explains one successful v1 answer, sent as `meta.dataState`. It names the data set (`id`), the view and its notices, the days that gscdump holds (`covers`), and one `message`. gscdump sends it only when the state says something, and only to a person's credential. `dataStates` on a lifecycle Site carries facts. `meta.dataState` carries a decided view.
_Avoid_: warning, status, or health for this key.

**Bing grant** (proposed, awaiting confirmation):
The one stored Microsoft authorization of a user. It serves every Site the user owns. `partner.users.indexing.bing.sites.list` reports it as `authorized`, `reauthorization-required`, or `missing`. `partner.sites.indexing.bing.authorization.create` starts the Microsoft consent that creates or renews it. For a credential a partner's server holds, `partner.sites.indexing.bing.authorization.confirm` stores it after the partner confirms its starting browser.
_Avoid_: Bing connection for the grant; `BingConnectionV1` names one Site's binding. Avoid "connect" as its verb, because Connect adds a Site.

**Indexing API grant**:
One Google OAuth grant that carries `auth/indexing`, stored per partner and user (`IndexingApiGrantV1`: `missing`, `granted`, `reauthorization-required`). The partner's dedicated Cloud project issues it, and it never shares a row with the Search Console connection. `partner.users.indexing.google.grant.update` hands it over. Ratified by gscdump.com ADR-0016.
_Avoid_: indexing connection, indexing account, indexing token, or Google grant alone.

**Search Console grant**:
The Google OAuth grant that gives gscdump Search Console access for one user. gscdump stores one Google connection per user, and the OAuth client of one partner may have issued its tokens (gscdump.com ADR-0009). `partner.users.delete` reports what it did to the deleting partner's grant as `searchConsoleGrant`: `revoked`, `already-invalid`, `not-revoked` with a reason, or `revoke-failed` with a reason.
Harlan approved the term by merging [#175](https://github.com/harlan-zw/gscdump/pull/175).
_Avoid_: Google grant alone, because the Indexing API grant is also a Google grant.

**Google Submission refusal**:
The `details` of a v1 error envelope when gscdump refuses a Google Submission before it sends anything. `details.reason` is one of `GOOGLE_SUBMISSION_REFUSAL_REASONS`. Read it with `parseGoogleSubmissionRefusal`.

**Link** (proposed, awaiting confirmation):
Bind one Site to the Site owner's Bing grant with no Microsoft redirect (`partner.sites.indexing.bing.link.create`). Only the Site owner may link.
_Avoid_: connect, attach, or bind in public names.

**Sitemap submission** (proposed, awaiting confirmation):
The Sitemap gscdump would submit to Google for a Site, and what blocks it (`partner.sites.sitemaps.submission.get`). gscdump picks a Sitemap it found on the Site's own host, under the linked property, and checks its own record of the granted scopes and the property permission.
_Avoid_: Submission Receipt for this; a Submission Receipt proves a change notification.

**Search Console API surface**:
The package root is the sole direct Google Search Console / Indexing / Site Verification client surface. Query, date, result, normalization, and tenant concepts use their named subpaths; v1 removes the duplicate `gscdump/api` barrel.
_Avoid_: recreating an app-local direct Google client or importing the removed `gscdump/api` barrel.

## Relationships

- An **Engine** wraps a **Driver** and produces a **Source**
- A **Source** uses an **Adapter** to compile typed builder state to dialect SQL
- An **Analyzer** consumes a **Source** via `runAnalyzerFromSource`
- A **Rollup** is written by the sync path; an **Analyzer** is run on demand
- The **Manifest authority** is the single source of truth for which parquet files belong to a `(siteId, table, searchType)` shard
- `sitemapd` reads documents; the hosted **Sitemap generation authority** persists and serves their exact membership
- A **Sitemap generation manifest** is published only after all referenced feed bases and events are durable
- An **Inspection base manifest** is published only after the base it names is durable, and compaction never rewrites a base in place

## Flagged ambiguities

- "engine" was previously used for both storage runtime and `SqlQuerySource` factory (e.g. `createEngine` in adapter packages). Resolved 2026-05: **Engine** is the storage runtime; the factory is `createSqlQuerySource` (or `createEngineQuerySource` for partitioned-Parquet sources). See ADR-0001.
- "browser engine" formerly implied a canonical-schema DuckDB-WASM source. Resolved 2026-05: in the browser there is no canonical-schema source — only `createAttachedTableSource` over per-partition parquet attaches. See ADR-0001.

## Banned

Every candidate ban below was checked against stored enum values, column names,
public export paths, and the ADR log before being listed. Words that survive that
check are banned; words that did not are recorded in Open questions instead.

| Never | Use instead | Why |
| --- | --- | --- |
| keyword (as the stored noun) | query | `queries` is the table and `query` is the GSC dimension; "keyword" is fine in marketing prose only |
| local db, warehouse, database | Store | The CLI concept is a parquet directory, not a server |
| GSC account | Site or Team | "account" collides with Google account vs partner Team |
| bare `engine` or `source` as a public search discriminator | Search Engine | Both words already name package concepts |
| indexing status as a public evidence noun | Indexing Evidence | It collides with pipeline state and hides observation uncertainty |
| snapshot (as the value of `capture.source`) | stored | Entity snapshots keep the word `snapshot`. The fixed `capture.source` value is `stored` |
| funnel, pipeline, rung (as names for the Coverage ladder) | Coverage ladder | The Coverage ladder is the four ordered Coverage states. "pipeline state" keeps its other meaning |
| tracked URL, pinned URL, watchlist | Watched URL | One name for the URL gscdump re-inspects every 7 days |
| asOf (for the capture time of indexing counts) | Count freshness | `capturedAt` names the count time. Existing contract field names stay fixed |
| BYOK, Bring Your Own Keys, self-hosted (as a mode) | Local | gscdump.com ADR-0012 names the mode. `resolveBYOK` stays an internal identifier |
| Cloud, cloud mode, `--mode cloud` | Hosted, `--mode hosted` | gscdump.com ADR-0012 names the mode. The CLI rejects `cloud` |
| powerful, seamless, robust, blazing | (cut) | Marketing filler |
| traffic trend (as a name for the whole-record classification) | Trajectory | Trajectory is one classification with named tags. A `trend` field elsewhere keeps its own meaning |
| workspace, portfolio, account, all-sites view, issue rollup (for cross-Site sets or issue counts) | Fleet, Portfolio issue counts (legacy indexing prefix) | Fleet is the ratified cross-Site term; Rollup names a stored engine table |
| funnel, pipeline evidence (for Inspected, Crawled, Indexable, Indexed) | Inspection stages | The Coverage ladder owns Google's sequence, and Indexing Evidence names one observation |

### Site Triage

**Is:** A deterministic comparison of search reach and saved indexing observations.
**Reach labels:** Growing, Declining, Stable, Mixed trend, Emerging, and Waiting for data.
Stable requires flat measured clicks and impressions across complete periods and at least three paired weeks.
Known zero clicks can be Stable when both periods contain at least 1000 impressions.
Emerging describes sparse observations, not Site age.
Valid sparse early history can be Emerging. Malformed supplied observations or a mismatched reporting date require Waiting for data.
Growing and Declining require meaningful changes across at least three paired weeks.
Opposing measured click and impression directions produce Mixed trend when both baselines are measurable.
Every Mixed trend verdict has null reach progression. Opposing directions appear in the summary with both measured changes.
Clicks otherwise lead when their baseline is measurable. Sparse clicks permit impressions-based Growing or Declining.
An impressions-based Declining comparison requires at least 1000 impressions in the prior period.
Period comparisons for Growing and Declining require at least 20% change and 20 clicks or 200 impressions.
At least three paired weeks must each change by 20% and 5 clicks or 50 impressions.
A sustained impressions collapse also produces Declining. Low CTR alone does not establish decay.
**Stored names:** Version 4 plateaued renders Stable. Older plateaued records require a fresh classification.
The quality_rejection tag records crawled-not-indexed or soft-404 observations. It does not establish a quality cause.
**Ratified by:** Harlan's deterministic Site status and Brundlefly naming review request, 12 October 2026.
