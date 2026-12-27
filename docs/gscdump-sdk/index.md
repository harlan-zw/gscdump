---
title: Google Search Console TypeScript SDK
navigation:
  title: gscdump SDK
description: Query Google Search Console and Bing Webmaster Tools in TypeScript with gscdump, or read hosted analytics, Reports, Indexing Evidence, and realtime updates with @gscdump/sdk/v1.
---

# Build with search data

Choose the package that matches how your application connects to Search Console data. Both packages are framework-agnostic and run on Node.js 22.13 or later; `gscdump` also stays edge-safe without Node-only storage dependencies.

## Choose a package

| Package | What it calls | Credential | Best when |
| --- | --- | --- | --- |
| `gscdump` | Google Search Console and Bing Webmaster APIs directly | Google OAuth access token or Bing credential | Your app holds Search Engine tokens and runs live queries, URL inspections, or sitemap calls. |
| `@gscdump/sdk/v1` | Hosted gscdump.com v1 HTTP API and WebSocket realtime | Server-held `gsd_user_` API key or partner key | Your app reads synced history, Reports, saved Indexing Evidence, sitemap generations, or live sync events. |
| `@gscdump/contracts/v1` | OpenAPI 3.1 and AsyncAPI specifications | None (build-time schema export) | You generate typed clients or models for non-TypeScript services such as [Python](/gscdump-sdk/guides/build-integrations/python) or [n8n](/gscdump-sdk/guides/build-integrations/n8n). |

See the [Builders overview](https://gscdump.com/builders) to compare hosted access options. For your own server app, create a user API key in the [Builders quickstart](https://gscdump.com/app/developers?setup=builders#builders). If you build a commercial integration for linked users, request a partner key in [Partner access](https://gscdump.com/app/developers?setup=partner-access#partner-access).

## Quick examples

Call Google Search Console directly with `gscdump`:

```ts
import { googleSearchConsole } from 'gscdump'
import { between, date, gsc, page, query } from 'gscdump/query'

const google = googleSearchConsole({ accessToken: process.env.GOOGLE_ACCESS_TOKEN! })
const request = gsc.select(page, query).where(between(date, '2026-08-01', '2026-08-28'))

for await (const rows of google.query('sc-domain:example.com', request)) {
  console.log(rows.length)
}
```

Read synced analytics rows from the hosted API with `@gscdump/sdk/v1`:

```ts
import { createGscdumpV1Client } from '@gscdump/sdk/v1'

const client = createGscdumpV1Client({
  credential: () => process.env.GSCDUMP_API_KEY!,
})

const result = await client.queryAnalyticsRows({
  params: { siteId: process.env.GSCDUMP_SITE_ID! },
  body: { dimensions: ['query'], metrics: ['clicks', 'impressions'], rowLimit: 100 },
})
console.log(result.data.rows, result.meta.requestId)
```

## Guide sections

| Section | What it covers |
| --- | --- |
| [Start with the SDK](/gscdump-sdk/guides/start) | Compare direct and hosted access, install packages, and make your first typed request. |
| [Read search data](/gscdump-sdk/guides/read-data) | Page through direct rows, query hosted analytics and Reports, read Indexing Evidence, check sitemaps, and use Bing or IndexNow. |
| [Build integrations](/gscdump-sdk/guides/build-integrations) | Keep keys on the server in Nuxt, Next.js, Hono, Express, [Python](/gscdump-sdk/guides/build-integrations/python), and n8n, plus realtime and webhooks. |
| [Operate](/gscdump-sdk/guides/operate) | Match credential classes, scopes, and Site ownership, and handle typed errors, rate limits, and idempotent retries. |

## API reference

[Direct client exports](/gscdump-sdk/api/direct-client) · [Hosted HTTP v1](/gscdump-sdk/api/hosted-http) · [Realtime WebSocket](/gscdump-sdk/api/realtime)
