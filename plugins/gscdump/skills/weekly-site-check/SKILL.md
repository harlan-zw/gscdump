---
name: weekly-site-check
description: Compare the latest seven days of Google Search Console clicks with the prior seven for one Site or a Fleet. Use for weekly SEO reporting, to see what moved and check the dates behind it.
argument-hint: "[Site or Fleet]"
---

# Weekly Site check

Use read-only gscdump MCP tools. Start with `list-sites`. If no Sites are connected, point the user to the [Claude setup guide](https://gscdump.com/mcp/claude) and stop. If the user names no Site and has one connected Site, use it. If several Sites match or the scope is unclear, ask which Site or whether to use the whole Fleet.

## One Site

1. Use the Site's public `siteId` as `siteUrl` in Tool calls. If the Site is held, its storage is unavailable, or `newestDateSynced` is absent, report the reason and stop.
2. End the latest seven-day window on `newestDateSynced`. Use the seven calendar days immediately before that window for comparison. Call `get-analytics-coverage` with all four date bounds. If either window is incomplete or the check fails, show both dates and which window could not be verified. Stop the comparison.
3. Call `get-analytics` for the current window with `comparison: "prev-period"`. Read `totals` and `previousTotals`. If comparison totals are missing, report that the comparison is unavailable and stop.
4. Call `get-pages` for the same dates and comparison with `limit: 20`. Show up to three page changes you can support from those rows. If `page.hasMore` is true, describe the sample as the first 20 pages by clicks.

## Fleet

1. Call `get-fleet-analytics` with `period: "last-7d"`, `comparison: "prev-period"`, `sortBy: "clicksDelta"`, and `sortDir: "asc"`. If the user names up to 50 Sites, pass their `siteIds`. For a larger named subset, ask the user to choose up to 50. If the whole Fleet has more than 50 Sites, state that the report covers only the Sites returned.
2. Use the returned `window` and `window.comparison`. Show Fleet changes only if `deduplicatedTotals._tag` is `Complete` and `previousTotals` is present. Otherwise, show individual Site changes and say which Sites lack comparable data. For Site changes, use `Ok` rows with complete coverage and `previousTotals`. Count each host once, using the Site listed in `includedSiteIds` when duplicates exist.

## Answer

For a verified comparison, lead with current clicks, prior clicks, and both date windows. Add the largest verified changes from the rows you read. If a Tool call fails, say what could not be read. End with one follow-up question grounded in those rows, such as which queries lost clicks on a named page.
