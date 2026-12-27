---
title: Investigate search traffic
description: Run repeatable SEO traffic investigations with gscdump Reports and Analyzers, then verify each Section against underlying Search Analytics rows.
navigation:
  title: Investigate traffic
---

# Investigate search traffic

Turn a traffic question into a repeatable check backed by raw rows. Keep the Site, search type (`web`, `image`, `video`, `discover`, `news`, or `googleNews`), and complete date windows fixed across every command in an investigation.

## Repeatable investigation workflow

1. Confirm date coverage with `gscdump sync --site example.com --status` so comparisons use complete, final days.
2. Preview or run a composed Report to narrow where clicks or impressions moved.
3. Drill down with a focused Analyzer or raw `gscdump query` slice to verify each finding before changing pages.

```bash
# Preview a Report plan without making API calls
gscdump report movers --explain

# Run weekly movement and page-level triage
gscdump report movers --site example.com --json
gscdump report triage --site example.com --target /blog/post --target-kind page --json
```

## Choose an investigation runbook

| Question | Guide | Source requirement |
| --- | --- | --- |
| What changed this week? | [Review search traffic each week](/gscdump-cli/guides/investigate-traffic/weekly-triage) | Store or live |
| Why did one page lose clicks? | [Investigate a page traffic drop](/gscdump-cli/guides/investigate-traffic/traffic-drop) | Store required for `triage` Report |
| Which queries have weak CTR? | [Find search queries with low CTR](/gscdump-cli/guides/investigate-traffic/low-ctr) | Store required for `ctr-anomaly` and `bayesian-ctr` |
| Did brand traffic change? | [Separate brand and non-brand traffic](/gscdump-cli/guides/investigate-traffic/brand-traffic) | Store or live; supply `--brand-terms` or `--brand-pattern` |
| Why are impressions not turning into clicks? | [Find queries with impressions but few clicks](/gscdump-cli/guides/investigate-traffic/impressions-no-clicks) | Store or live, depending on Analyzer |
| Is growth seasonal? | [Check whether search growth is seasonal](/gscdump-cli/guides/investigate-traffic/growth-trends) | Store history required for multi-month windows |
| Is mobile different? | [Compare traffic by device and search type](/gscdump-cli/guides/investigate-traffic/device-gaps) | Store required for `device-gap` Analyzer |

## Verify findings against raw rows

Live runs can hit row budgets or omit low-volume query detail. Raise `--fetch-budget` on supported live runs, or sync the full window into your Store first. Check any Report Section against [underlying query rows](/gscdump-cli/guides/use-data/query-and-export) before editing titles, links, or content.

## References and next steps

Read the [Reports reference](/gscdump-cli/api/reports) for all eight composed Reports (`health`, `movers`, `opportunities`, `risks`, `growth`, `brand`, `triage`, `pre-publish`) and the [Analyzers reference](/gscdump-cli/api/analyzers) for live versus SQL support across all 31 Analyzers. For crawl, sitemap, or overlap questions, continue to [Check search visibility](/gscdump-cli/guides/check-visibility).
