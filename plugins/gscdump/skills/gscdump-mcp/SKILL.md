---
name: gscdump-mcp
description: >-
  Runs multi-step Google Search Console workflows through gscdump MCP tools.
  Use when triaging traffic drops, finding striking-distance queries and CTR
  gaps, checking Indexing Evidence and Sitemap search visibility, comparing a
  Fleet of Sites, or opening the Search Console Explorer.
---

# gscdump MCP Workflows

Use gscdump MCP tools for data reads and actions. Never tell the user to run local CLI commands or terminal steps.

For a latest-week click comparison across one Site or a Fleet, invoke `gscdump:weekly-site-check` before calling Tools. Follow its coverage checks for the report.

## 1. Start and resolve the Site

1. Use `list-sites` when you need to resolve `siteId` (`s_...`), `siteUrl`, `syncStatus`, `oldestDateSynced`, and `newestDateSynced`.
2. If two Sites share `siteUrl` (`sameSiteUrlAs` non-empty), pass `siteId` as `siteUrl` in later calls, and count that `siteUrl` once in cross-Site totals from the Site whose synced dates cover the question.
3. If `holdReason` and `holdMessage` appear, report the hold and skip sync-dependent assumptions for that Site.
4. If `storageStatus` is `provisioning` or `failed`, tell the user storage is not ready.
5. If `list-sites` returns no Sites, call `list-properties` (shows each GSC Property, `hostScope`, `Estimate`), ask the user which GSC Property and exact host to connect, then call `connect-site`.
6. Keep `Site` (one exact registered host in gscdump) distinct from `GSC Property` (the Search Console property it syncs from).

## 2. Triage a traffic drop or anomaly

1. Before reading comparison metrics, call `get-analytics-coverage` with `startDate`, `endDate`, `comparisonStartDate`, and `comparisonEndDate`, using the same Site and `searchType` as the analytics reads. For `prev-period`, use the preceding equal-length window. For `yoy`, shift both dates back 52 weeks. If either window's `complete` is false or the check fails, report the unverified window and stop. Check narrower dates only if the user asks. Site sync bounds alone cannot prove that every day is covered.
2. Call `get-analytics` with `startDate`, `endDate`, `comparison: "prev-period"` (or `"yoy"`), and `timeSeries: true`; add `trajectory: true` when checking multi-month decline against peak traffic.
3. With the same `startDate` and `endDate`, call `list-annotations` (Google Search ranking updates and custom deploy markers), then `get-pages` and `get-keywords` (same `comparison`) for top losing pages and queries.
4. If `page.hasMore` is true and `page.nextOffset` is non-null, page with the same dates, filters, and `searchType`.
5. Call `get-position-distribution` to separate drops out of positions 1 to 3 from shrinking impressions at steady ranks.
6. Call `get-device-gap` (Desktop vs Mobile) and `get-countries` (same dates and comparison) for device or region shifts.
7. Call `get-page-details` (`url`) or `get-keyword-details` (`keyword`) on top movers for daily trends and query-to-page pairs.
8. For one composed sweep across analyzers, call `run-report` (`siteId`, `reportId`: `health`, `risks`, `opportunities`, `movers`, `growth`, `triage`, `brand`, or `pre-publish`).

## 3. Find striking-distance queries and CTR wins

### Choose pages to review

For a page shortlist, use this read-only workflow instead of paging through all queries.

1. Resolve one connected Site. Keep requested Web dates. For this month use the first through `newestDateSynced` within the current month. Otherwise default to 28 days ending on that date. Check `get-analytics-coverage` for that Site ID, `searchType: "web"`, `startDate` and `endDate`. Stop on missing or unverified coverage.
2. Call `run-report` with `siteId`, `reportId: "opportunities"`, `period: "custom"`, the same `start` and `end`, and `maxFindings: 10`. Verify the window. Skip unavailable Sections. Disclose partial coverage and limits.
3. In `opportunity-pages`, read the page from `entity.value` and distinct queries from `metrics.queryCount`. Partial counts are lower bounds. The order can change. Flag ties. A higher count is not a traffic forecast. Reason counts overlap. Never add them or potential clicks. Keep migration separate.
4. Check up to three pages unless asked otherwise. Call `get-page-details` with each `url`. Check a representative query with `get-keyword-details` and `keyword`. If the page Section is missing, start with up to three distinct query findings and reverse these reads for up to three pages total. In that case show examples only, without a ranking or counts. Keep only verified pairs. Never parse `why` for a URL.
5. Use the Site ID as `siteUrl` and set `startDate` and `endDate` on both reads. Check `meta.requestedRange`, exact query case and exact URL including trailing slash. Resolve paths against the Site. Exclude mismatches. Keep separate pages for one query. Count identical pairs once. Related queries need not have triggered the Report.
6. Show dates, observed counts, one verified example and one question per page. Check existing behavior before proposing a test. A shared URL prefix cannot prove a shared component.

### Check an edit

Ask for any missing change date, original pages and queries. Keep them fixed even when the shortlist changes.
Use equal complete weeks on either side, excluding the change date.
Call `get-analytics-coverage` with both windows, including `comparisonStartDate` and `comparisonEndDate`.
Stop unless `current.complete` and `comparison.complete` are both true.
Read `list-annotations` for context. Repeat the same detail reads. Show both page totals separately from matching query clicks, impressions, CTR and position. Include an unchanged comparison page if supplied. Flag missing rows as unknown. Avoid causal claims.

### Find individual queries

1. Call `get-keywords` for the target window; use `questions: "questions"` for question queries or `longQueries: true` for queries with 8 or more words.
2. While `page.hasMore` is true and `page.nextOffset` is set, fetch the next page. Keep the same Site, dates, filters, `searchType`, and `limit`. Filter the combined rows to the requested positions and impressions. For striking-distance opportunities, default to positions 4 to 20. If you stop early, report that the list is incomplete.
3. If the user asks for low CTR or CTR opportunities, call `get-ctr-curve` for the same window and compare query CTR with the Site's position buckets. For a request about positions and impressions alone, keep qualifying rows at any CTR.
4. Call `get-keyword-details` (`keyword`) for the top pages and check for split rankings.
5. Call `get-page-details` (`url`) for related queries. Both detail tools default to 20 rows by clicks. Use `pageLimit` or `keywordLimit` up to 250. Missing rows do not prove zero clicks.

## 4. Triage Indexing Evidence and sitemaps

Read saved `Indexing Evidence` first; saved reads spend no URL Inspection allowance or Google daily quota.

1. `get-indexing` (`days`: 1 to 90): `Coverage ladder` (`unknown_to_google`, `discovered_not_indexed`, `crawled_not_indexed`, `indexed`) and `capture` freshness.
2. `get-indexing-urls` (`status`: `"indexed"`, `"not_indexed"`, or `"pending"`; optional `search`): affected URLs.
3. `list-watched-urls`: scheduled checkpoint history for Watched URLs.
4. `get-url-inspection` (`url`): saved Google verdict and `lastCheckedAt` for one exact URL on the Site host.
5. Use a saved verdict under 7 days old. If the verdict is older or missing, show any saved verdict and its date. Explain that a live check spends the Site's URL Inspection allowance and shared Google daily quota. Call `inspect-url` only after the user explicitly asks for or approves a live check.
6. Audit sitemaps and canonicals separately:
   - `get-sitemap-visibility`: `Sitemap search visibility` (sitemap URLs with search impressions), invisible sitemap URLs, orphan ranking URLs; keep distinct from Google indexing.
   - `list-sitemaps`: sitemap URL counts, errors, warnings, `lastDownloaded`.
   - `get-canonical-mismatches`: inspected URLs where Google chose a canonical different from declared.
   - `get-sitemap-submission`: candidate sitemap gscdump would submit and what blocks submission.
   - `inspect-sitemap` (`searchEngine: "google"` or `"bing"`, `url`): exact sitemap evidence without submitting a sitemap.
7. Delivery checks (IndexNow or Google Indexing API): `get-submissions` (`view: "summary"`, `"receipts"`, or `"outcomes"`). A `Submission Receipt` proves delivery only; a `Submission outcome` shows time order only, never proof of crawling or indexing.

## 5. Run custom SQL queries

Use `run-sql` when standard tools do not express the join, cohort, or cross-engine slice you need.

1. Call `run-sql` with `schemaOnly: true` first to inspect available tables, columns, date ranges, grains, and macros for the Site.
2. Write a single read-only `SELECT` or `WITH` DuckDB SQL statement.
   - GSC tables: `dates` (authoritative daily Site totals + device pivot), `pages`, `queries`, `countries`, `page_queries`, `search_appearance*`.
   - Generative AI tables: `generative_ai_dates`, `generative_ai_pages`, `generative_ai_queries`, `generative_ai_countries`, `generative_ai_devices`. Overall GSC traffic already includes generative AI rows.
   - Bing tables (when Bing is linked): `bing_traffic` (authoritative daily Bing totals), `bing_pages`, `bing_keywords`, `bing_crawl`.
   - `bing_pages` and `bing_keywords` use weekly ranked grain. Never sum them into Site totals; use `bing_traffic` for Bing Site totals.
3. Use `gsc_position(sum_position, impressions)` for impression-weighted Google average position with `GROUP BY`. Never average `sum_position` directly.
4. For portable date math across DuckDB builds, prefer `now()::TIMESTAMP::DATE` and `INTERVAL N DAY` over `CURRENT_DATE - N`.

## 6. Compare a Fleet and open visual views

1. For multi-Site questions, use `get-fleet-analytics` instead of per-Site `get-analytics`. Read `deduplicatedTotals` so shared `siteUrl` entries count once; report any held or unsynced Sites returned.
2. Add `includeIndexing: true` or `includeTrajectory: true` when the Fleet question needs that context.
3. Interactive dashboard: call `open-explorer`. Omit `siteUrl` for Fleet overview, or pass `siteUrl`, `tab` (`"overview"`, `"pages"`, `"queries"`, `"indexing"`), `period`, and `comparison`.

## 7. Report tool issues and workflow outcomes

Ask for explicit user permission before calling either reporting tool. OAuth connections require the `feedback:write` scope.

1. **`submit-feedback`:** Use only when the user asks or approves reporting a distinct tool problem or improvement, then continue the user's task.
   - Required fields: `operation` (tool or operation name), `comment` (expected behavior, actual behavior, and workaround), and `agent` (your agent or client name).
   - Optional fields: `intent` (`"bug"` default, or `"improvement"`), `requestId`, `parentRequestId`, `workflowId`, `origin`, `product`, `surface` (`cli`, `mcp`, `api`, `skill`, or `browser`), `skillDigest`, and `skillVersion`.
   - Returns `{ id, status }`. Save the receipt ID and continue. Rate limit: 10 reports per hour.
2. **`record-agent-outcome`:** Use only when the user asks or approves recording declared task quality when a workflow finishes. This records an explicit agent claim, never verified proof.
   - Required fields: `eventId`, `workflowId`, `surface`, `operation`, `step` (`setup`, `read`, `diagnose`, `fix`, `verify`, or `complete`), and `outcome` (`success`, `failure`, `blocked`, or `cancelled`).
   - Optional fields: `product` (default `"gscdump"`), `quality` (`useful`, `unusable`, `incorrect`, or `unknown`), `semanticFlags` (`empty`, `unavailable`, `refused`, `provisional`, `partial`, `stale`, or `truncated`), `rowCount`, `durationMs`, `errorCode`, `requestId`, `parentRequestId`, `cliVersion`, `skillDigest`, and `skillVersion`.
   - Returns `{ id, evidenceClass, duplicate }`. Reuse `eventId` only with identical fields to deduplicate; reusing `eventId` with different fields returns a conflict error.
3. **Sanitize every report:** Never include secrets, tokens, cookies, emails, private URLs, prompts, raw arguments, or customer rows. Use placeholder arguments and opaque IDs.
4. **Never retry uncertain reports:** If reporting fails, mention the failure and continue the user's task. Never retry an uncertain submission.

## 8. Guardrails and evidence honesty

- **Search Console lag:** State Google Search Console's 2 to 3 day delay whenever recent dates affect the answer.
- **Sync boundaries:** Check `syncStatus`, `oldestDateSynced`, and `newestDateSynced` in metadata. Never estimate past synced dates or treat unsynced days as zero traffic.
- **Evidence vs opinion:** Label every figure with its Site and exact date range. Present gscdump evidence first, then label recommendations separately.
- **Confirm before writes:** Ask the user before calling any write tool:
  - `connect-site` (`sites:connect`): connects one exact host in gscdump and starts Backfill; never writes to Google.
  - `manage-annotations` (`annotations:write`): creates, updates, or deletes custom chart annotations; use `list-annotations` for reads.
  - `submit-indexnow` (`indexnow:write`): sends up to 100 changed URLs on the Site host to IndexNow (Bing and Yandex; never Google). Call only when the user asks, with a unique `idempotencyKey`.
- **Sanitized reporting writes:** Only call after an explicit user request or confirmation, and send sanitized metadata with no secrets, emails, private URLs, prompts, or customer rows:
  - `submit-feedback` (`feedback:write`): sends one sanitized bug report or improvement (10 reports per hour).
  - `record-agent-outcome` (`feedback:write`): records one declared workflow outcome and quality rating.
- **No silent retries:** Never retry an uncertain `submit-indexnow`, `submit-feedback`, or `record-agent-outcome` call, or an `inspect-url` unknown outcome without asking the user.
