# @gscdump/sdk

Consumer SDK for hosted gscdump.com integrations.

Use `@gscdump/sdk/v1` for hosted HTTP and realtime clients.
The package root has no export.
Keep long-lived credentials on your server.

```bash
npm install @gscdump/sdk
```

```ts
import { createGscdumpV1Client } from '@gscdump/sdk/v1'

const gscdump = createGscdumpV1Client({
  credential: () => process.env.GSCDUMP_API_KEY!,
  fetch,
})

const lifecycle = await gscdump.getUserLifecycle({
  params: { userId: 'u_01' },
})
```

The v1 surface uses a server-held Bearer credential and exposes a generic
operation executor plus typed convenience methods for all 55 registered HTTP
operations across partner, analytics, and realtime.

Focused guides:

- [SDK documentation on gscdump.com](https://gscdump.com/gscdump-sdk?ref=npm-sdk) and [Builders overview](https://gscdump.com/builders?ref=npm-sdk)
- [Quickstart](https://github.com/harlan-zw/gscdump/blob/main/docs/guides/hosted-v1.md#quickstart)
- [Authentication](https://github.com/harlan-zw/gscdump/blob/main/docs/guides/hosted-v1.md#authentication)
- [Errors](https://github.com/harlan-zw/gscdump/blob/main/docs/guides/hosted-v1.md#errors)
- [Rate limits](https://github.com/harlan-zw/gscdump/blob/main/docs/guides/hosted-v1.md#rate-limits)
- [Idempotency and retries](https://github.com/harlan-zw/gscdump/blob/main/docs/guides/hosted-v1.md#idempotency-and-retries)
- [Realtime](https://github.com/harlan-zw/gscdump/blob/main/docs/guides/hosted-v1.md#realtime)
- [Upgrade guide](https://github.com/harlan-zw/gscdump/blob/main/docs/guides/hosted-v1.md#upgrade-from-compatibility-clients)

`createPartnerClient` remains at `@gscdump/sdk/partner` only for operations
still in the compatibility inventory. Do not use it for an operation already
available from `@gscdump/sdk/v1`.

Use focused subpaths for pure helpers, including `period`, `period-presets`,
`site-triage`, `site-baseline`, `search-console-stage`, `indexing-issues`,
`analytics`, `partner`, `partner-errors`, `lifecycle`, `webhook`, and
`gsc-console-url`.

For example, a typed hosted report query is:

```ts
const report = await gscdump.queryAnalyticsReport({
  params: { siteId: 's_01' },
  body: { state: { dimensions: ['query'], searchType: 'web' } },
})
```

`@gscdump/sdk/lifecycle` decides what to show for each of a Site's data sets.
`resolveSiteDataStates` reads one lifecycle Site. `viewOf` turns each Site data
state into one view, and `answerOf` says what zero rows means.

```ts
import { answerOf, resolveSiteDataStates, viewOf } from '@gscdump/sdk/lifecycle'

const readAt = Date.now()
const { data } = await gscdump.getUserLifecycle({ params: { userId: 'u_01' } })

for (const site of data.sites) {
  const states = resolveSiteDataStates({ account: data.account, site, readAt })
  const view = viewOf(states.searchConsole!, Date.now())
  if (view._tag === 'ready')
    console.log(site.requestedUrl, view.covers, view.notices)
}
```

An absent entry means that gscdump says nothing about the data set.
`readSiteDataStates` reads a `dataStates` field without a lifecycle Site around it.
The [Site data state contract](https://github.com/harlan-zw/gscdump/blob/main/docs/hosted-api-v1.md#site-data-states) lists every value.

`@gscdump/sdk/indexing` holds the pure indexing dashboard maths: Portfolio
stacks and issue counts, the Indexing window, the Indexing overview, the Trust
gate, Index cohorts, the Regression lead, and the Portfolio Markdown export.
Every function takes data and returns data. A function that needs today takes `now`.

```ts
import { indexingWindow, portfolioIssueCounts, readSiteIndexing } from '@gscdump/sdk/indexing'

const window = indexingWindow('28d', true, new Date())
const sites = reads.map(read => ({ id: read.siteId, label: read.name, trend: readSiteIndexing(read.response).trend }))
const issues = portfolioIssueCounts(sites, window)
```

## Browser integration

Keep `user_key` and `partner_key` credentials on your server.
Expose a same-origin proxy that preserves the upstream surface and major version, such as `/api/gscdump/analytics/v1/...`.
The browser receives a single-use realtime ticket.

Your `applyEvent` callback must await every cache change before the SDK advances its cursor or sends an ACK.
Your `resync` callback must clear the affected cache scope and reload authoritative state.
See the [realtime guide](https://github.com/harlan-zw/gscdump/blob/main/docs/guides/hosted-v1.md#realtime) for the client hooks.

The SDK provides HTTP transport, realtime state, and webhook receiver helpers.
Your application owns authentication, caching, and UI integration.
gscdump.com owns webhook delivery, queues, and storage.

## Webhooks

`@gscdump/contracts` owns the webhook payload schema and event constants.
`@gscdump/sdk` provides receiver-side helpers to verify the signature, parse the
payload, and accept events that are newer than the installed package.
gscdump.com owns webhook production and delivery.

```ts
import { parseWebhookPayload } from '@gscdump/sdk/webhook'

const payload = await parseWebhookPayload(await request.text(), {
  secret: webhookSecret,
  signature: request.headers.get('x-gscdump-signature'),
})

if (payload._tag === 'KnownEvent')
  await handle(payload.envelope)
```
