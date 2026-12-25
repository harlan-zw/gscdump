---
name: weekly-site-check
description: Compare the latest seven days of Google Search Console clicks with the prior seven for one Site or a Fleet. Use before other gscdump tools for a latest-week summary or weekly SEO reporting, to see what moved and check the dates behind it.
argument-hint: "[Site or Fleet]"
---

# Weekly Site check

Use read-only gscdump MCP tools. For one specific Page, use the `gscdump-mcp` Skill instead. Use `list-sites` to resolve connected Sites. If no Sites are connected, point the user to the [Claude setup guide](https://gscdump.com/mcp/claude) and stop. If the user names no Site and has one connected Site, use it. If several Sites match or the scope is unclear, ask which Site or whether to use the whole Fleet.

## One Site

1. Use the Site's public `siteId` as `siteUrl` in Tool calls. If the Site is held, its storage is unavailable, or `newestDateSynced` is absent, report the reason and stop.
2. End the latest seven-day window on `newestDateSynced`. Use the seven calendar days immediately before that window for comparison. Call `get-analytics-coverage` with all four date bounds. If either window is incomplete or the check fails, show both dates and which window could not be verified. Stop the comparison.
3. Call `get-analytics` for the current window with `comparison: "prev-period"`. Read `totals` and `previousTotals`. If comparison totals are missing, report that the comparison is unavailable and stop.
4. Call `get-pages` for the same dates and comparison with `limit: 20`. Show up to three page changes you can support from those rows. If `page.hasMore` is true, describe the sample as the first 20 pages by clicks.

## Fleet

1. Call `get-fleet-analytics` with `period: "last-7d"`, `comparison: "prev-period"`, `sortBy: "clicksDelta"`, and `sortDir: "asc"`. If the user names up to 50 Sites, pass their `siteIds`. For a larger named subset, ask the user to choose up to 50. If the whole Fleet has more than 50 Sites, state that the report covers only the Sites returned.
2. Use the returned `window` and `window.comparison`. Eligible rows are `Empty` rows and `Ok` rows with `coverage.complete: true` and `previousTotals`. For each host, check the eligible row in `deduplicatedTotals.includedSiteIds` first. Call `get-analytics-coverage` with its `siteId` and all four dates. A verified row has both windows complete. For a verified `Empty` row, both weeks had zero clicks. If the included row fails, try another eligible row for that host. Check different hosts in parallel when available.
3. A Fleet-wide comparison requires the full requested scope, a `Complete` aggregate, and at least one included Site. Verify both windows for every included Site. Use `deduplicatedTotals.previousTotals` when present. When every included Site is a verified `Empty` row, report zero Fleet clicks in both windows.
4. If the Fleet-wide comparison is unavailable, show verified Site changes only, once per host. Name unverified Sites and the affected dates. Leave aggregate metrics and unverified Site metrics out of the answer, including in explanations or caveats.

## Answer

If the latest window ends more than three calendar days before today, lead with the date through which data synced. Label the comparison historical and say the latest week lacks full coverage. Use exact dates instead of calling a historical window “this week.”

For a verified comparison, show clicks and exact dates for both windows. Add the largest verified changes from the rows you read. If a Tool call fails, say what could not be read. End with one follow-up question grounded in those rows, such as which queries lost clicks on a named page.
