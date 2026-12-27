---
title: Start with the Search Console TypeScript SDK
navigation:
  title: Start
description: Choose direct Google Search Console or Bing calls, or hosted gscdump API reads, and make your first typed request on your server.
---

# Start with the SDK

Pick your data path before installing a package or wiring routes. Direct calls reach Google or Bing using your own Search Engine token. Hosted calls read synced gscdump.com data using a server-held API key and a `s_...` Site ID.

## Compare the two paths

| Aspect | Direct (`gscdump`) | Hosted (`@gscdump/sdk/v1`) |
| --- | --- | --- |
| Install | `pnpm add gscdump` | `pnpm add @gscdump/sdk` |
| Auth credential | Google OAuth access token or Bing credential | `gsd_user_` API key (`Authorization: Bearer`) |
| Site identifier | `sc-domain:example.com` or `https://example.com/` | Hosted Site ID (`s_...`) |
| Data available | Live Google Search Analytics, URL Inspections, sitemaps, and Bing Webmaster APIs | Synced history, Reports, saved Indexing Evidence, sitemap generations, IndexNow, and realtime |
| Quota and storage | Managed by your app | Managed by gscdump.com with per-operation rate limits |

## Prerequisites

- Node.js 22.13 or later.
- Server-side secret storage so API keys and OAuth tokens never enter browser bundles, URLs, or logs.
- For Hosted access: a user API key from the [Builders quickstart](https://gscdump.com/app/developers?setup=builders#builders) and your Site ID (`s_...`).
- For Direct access: a valid Search Console grant or Bing Webmaster credential with permission on the target Site.

## Start guides

| Guide | What you will finish |
| --- | --- |
| [Choose access](/gscdump-sdk/guides/start/choose-access) | Decide between direct Search Engine clients and the hosted v1 API for your architecture. |
| [Hosted first result](/gscdump-sdk/guides/start/hosted-first-result) | Initialize `createGscdumpV1Client` and fetch your first hosted Search Analytics rows. |
| [Direct first result](/gscdump-sdk/guides/start/direct-first-result) | Initialize `googleSearchConsole` and list verified Sites with their exact Google identifiers. |

## Next steps

After your first request succeeds, move to [Read search data](/gscdump-sdk/guides/read-data) for pagination, Reports, Indexing Evidence, and sitemaps. Check the [Direct client](/gscdump-sdk/api/direct-client) and [Hosted HTTP](/gscdump-sdk/api/hosted-http) references for full export lists and contracts.
