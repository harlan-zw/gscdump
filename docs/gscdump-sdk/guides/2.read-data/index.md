---
title: Read search data
navigation:
  title: Read data
description: Query Search Analytics rows, hosted Reports, saved Indexing Evidence, exact sitemap generations, Bing Webmaster data, and IndexNow notifications.
---

# Read search data

Select the right read operation for the question your app answers. Raw rows return a filtered slice; hosted Reports add totals, comparisons, and sync metadata (`newestDateSynced`, `syncStatus`). Indexing Evidence and sitemap generations stay separate from Search Analytics traffic.

## Match the data shape to the SDK method

| Data shape | Direct method (`gscdump`) | Hosted method (`@gscdump/sdk/v1`) | Required hosted scope |
| --- | --- | --- | --- |
| Search Analytics rows | `google.query(site, request)` | `client.queryAnalyticsRows` | `analytics:execute` |
| Aggregated Reports and detail series | Build over rows | `client.queryAnalyticsReport`, `client.queryAnalyticsReportDetail` | `analytics:execute` |
| Saved Google Indexing Evidence | `gscdump/indexing` live calls | `client.getSiteIndexing`, `client.listSiteIndexingUrls`, `client.getSiteIndexingDiagnostics` | `indexing:read` |
| Sitemap generations and membership | `gscdump` sitemap calls | `client.getSiteSitemaps`, `client.inspectSiteSitemap` | `sitemaps:read` |
| Bing traffic, crawl, and IndexNow | `gscdump/bing` (`getPageStats`, `getQueryStats`) | `client.listUserBingSites`, `client.getSiteBingData`, `client.submitSiteIndexNow` | `indexing:read`, `analytics:read`, `indexing:write` |

Keep Google search types (`web`, `image`, `video`, `discover`, `news`, `googleNews`) separate when comparing totals. Google's reporting calendar uses Pacific dates, and the newest days can still shift while Google finalizes data.

## Read data guides

| Guide | What you will finish |
| --- | --- |
| [Direct Search Analytics](/gscdump-sdk/guides/read-data/direct-search-analytics) | Build typed `gscdump/query` filters and iterate paginated Google rows with Pacific dates. |
| [Hosted analytics](/gscdump-sdk/guides/read-data/hosted-analytics) | Query raw hosted rows and cached Reports, and inspect `meta.syncStatus` before displaying trends. |
| [Hosted indexing](/gscdump-sdk/guides/read-data/hosted-indexing) | Read saved URL Inspection verdicts, trends, and diagnostics without spending live inspection quota. |
| [Hosted sitemaps](/gscdump-sdk/guides/read-data/hosted-sitemaps) | Inspect published sitemap generations, exact URL membership, and live Google sitemap status. |
| [Direct Bing](/gscdump-sdk/guides/read-data/direct-bing) | Call Bing Webmaster APIs directly for page stats, query stats, and URL inspection evidence. |
| [Hosted Bing and IndexNow](/gscdump-sdk/guides/read-data/hosted-bing-indexnow) | Read hosted Bing Fleet state and Indexing Evidence, and configure or trigger IndexNow notifications. |

## Next steps

Need to switch between direct and hosted access? Review [Choose access](/gscdump-sdk/guides/start/choose-access). Ready to expose data inside an application route? Continue to [Build integrations](/gscdump-sdk/guides/build-integrations) or check the [Hosted HTTP reference](/gscdump-sdk/api/hosted-http).
