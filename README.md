<p align="center">
  <a href="https://gscdump.com/?ref=gh"><img src="./.github/assets/og.png" alt="gscdump" width="1200"></a>
</p>

[![npm version](https://img.shields.io/npm/v/gscdump?color=555b66&labelColor=1b2130&style=flat)](https://npmjs.com/package/gscdump)
[![npm downloads](https://img.shields.io/npm/dm/gscdump?color=555b66&labelColor=1b2130&style=flat)](https://npm.chart.dev/gscdump)
[![license](https://img.shields.io/badge/license-MIT-555b66?labelColor=1b2130&style=flat)](https://github.com/harlan-zw/gscdump/blob/main/LICENSE)
[![Skill on skilld.dev](https://img.shields.io/badge/Skill-skilld.dev-c23e00?labelColor=1b2130&style=flat)](https://skilld.dev/gh/harlan-zw/gscdump)
[![gscdump MCP server](https://glama.ai/mcp/servers/harlan-zw/gscdump/badges/score.svg)](https://glama.ai/mcp/servers/harlan-zw/gscdump)
[![gscdump MCP connector](https://glama.ai/mcp/connectors/com.gscdump/gscdump/badges/score.svg)](https://glama.ai/mcp/connectors/com.gscdump/gscdump)

> **Ask your search data the hard questions.** gscdump syncs Google Search Console into a record, on gscdump.com or on your own disk. Your agent queries it without Google's rate limits. It reads Bing Webmaster Tools too.

- 🔓 **Open source:** every package in this repository is MIT licensed, including the Google and Bing clients, the Parquet and DuckDB engine, the CLI, and its local MCP server.
- **Start free on [gscdump.com](https://gscdump.com/?ref=gh).** Add gscdump to [Claude](https://claude.ai/directory/gscdump) or [ChatGPT](https://chatgpt.com/plugins/plugin_asdk_app_6ac71bf470188191a736feaa2f0c8c6c).

<p align="center">
<table>
<tbody>
<td align="center">
<sub>Made possible by my <a href="https://github.com/sponsors/harlan-zw">Sponsor Program 💖</a><br> Follow me <a href="https://twitter.com/harlan_zw">@harlan_zw</a> 🐦 • Join <a href="https://discord.gg/275MBUBvgP">Discord</a> for help</sub><br>
</td>
</tbody>
</table>
</p>

## Features

- 🤖 **Agents:** run Reports through the CLI or MCP and read the results as JSON.
- 🔍 **31 Analyzers:** find cannibalization, long-tail queries close to the top 3, content decay, and the queries with the most estimated clicks at a top 3 position.
- 📋 **Reports:** eight Reports combine Analyzers to answer questions about your search traffic.
- 💾 **Own your data:** sync Search Console rows to a local Parquet Store and query them with DuckDB.
- ⚡ **Indexing and sitemaps:** inspect URLs, send eligible indexing notifications, and manage sitemap submissions.
- 🎯 **Typed query builder:** select dimensions, filter rows, and stream paginated results from Google.
- 🌐 **Edge support:** use the core library in Cloudflare Workers, Deno, Bun, or Node.js.

## What is gscdump?

Ask your agent which pages lost clicks last month. Then ask for the queries, dates, and click counts behind its answer.
On gscdump.com, you can chart that data or export it as Parquet. Open the export in DuckDB to query it with SQL.

gscdump.com runs the sync and keeps the data it collects past [Google's 16-month window](https://gscdump.com/learn-google-search-console/limits/16-month-data-retention?ref=gh).
In Local mode, `gscdump sync` saves rows to a Parquet Store on your disk. If you keep the Store, you can query those rows after they leave Google's window.
Google's [API quotas](https://gscdump.com/learn-google-search-console/api/rate-limits?ref=gh) and [row limits](https://gscdump.com/learn-google-search-console/limits/export-row-limits?ref=gh) still apply when collecting data.

## Use with Claude or ChatGPT

Add gscdump from your agent's directory, then connect a Site. Once gscdump syncs its data, your agent can query it.

- **Claude:** [gscdump in the Claude directory](https://claude.ai/directory/gscdump)
- **ChatGPT:** [gscdump in the ChatGPT directory](https://chatgpt.com/plugins/plugin_asdk_app_6ac71bf470188191a736feaa2f0c8c6c)
- **Other MCP clients:** connect to `https://gscdump.com/mcp`.

For developers, the CLI runs its own MCP server.
`gscdump mcp` starts a stdio server in Local mode with your own Google keys.
It runs live Google Search Console tools plus `run-sql` over your synced local DuckDB/Parquet Store, and has no Bing tools.
See [AI integration and MCP](./docs/gscdump-cli/guides/1.start/3.connect-an-agent.md) for setup.

## Get Started

Tell your agent:

> Use this Skill: https://skilld.dev/gh/harlan-zw/gscdump

Install the CLI with Node.js 22.13 or later in the 22 release line, or Node.js 24 or later:

```bash
npm install -g @gscdump/cli
gscdump init
gscdump skill install --agent claude # or codex, cursor, agents
```

The CLI has 2 access modes:

| Mode | Credentials | What the CLI reads |
| --- | --- | --- |
| Local | Your own Google credentials: a service account (recommended) or an OAuth client | Google directly, into a local Store |
| Hosted | Your gscdump.com account | Your hosted record. `indexing inspect --yes` spends URL Inspections. `sitemaps inspect --engine google` reads one Sitemap live |

### Local mode

A service account is the simplest Local setup, and its key never expires. Add the service account email as a user of the Site in Search Console, then run `gscdump auth login --mode local --service-account ./key.json`.

To sign in as yourself, create a Desktop OAuth client in Google Cloud and set `GSC_CLIENT_ID` and `GSC_CLIENT_SECRET` before login. Set the OAuth consent screen to "In production": in "Testing" status, Google expires refresh tokens after 7 days. The [access guide](./docs/gscdump-cli/guides/1.start/2.choose-access.md#local-mode) covers both paths and existing Google tokens.

```bash
export GSC_CLIENT_ID=your-client-id
export GSC_CLIENT_SECRET=your-client-secret

gscdump init --mode local
gscdump sites

# Read a quick result from Google
gscdump query --live --mode local --site example.com --dimensions date --limit 7

# Sync before querying or exporting stored data; start with one day
gscdump sync --site example.com --days 1
gscdump query --site example.com --dimensions page,query
gscdump dump --site example.com --out ./export

# Build more history when ready
gscdump sync --site example.com --days 90

# Start the MCP server
gscdump mcp
```

### Hosted mode

Hosted login reuses a valid saved Hosted session for the same API root (pass `--force` to re-authenticate, or `--api-key` to replace a saved API key). Otherwise, it opens gscdump.com in your browser. Sign in, approve the CLI, then [connect a Site](https://gscdump.com/app/onboarding?step=connect-sites&ref=gh). The CLI saves its own session. Hosted mode reads your hosted record. `indexing inspect --yes` requests new Google URL Inspections through the platform. `sitemaps inspect --engine google` reads one Sitemap live through the platform. That read uses Google's API quota, without spending URL Inspections. Bing Sitemap inspection reads dated stored evidence. Direct Google commands, such as `sync`, `inspect`, and `query --live`, need Local mode.

To connect chat agents directly over OAuth with no local server, use the [Google Search Console MCP server](https://gscdump.com/mcp?ref=gh) (`https://gscdump.com/mcp`): [connect Google Search Console to Claude](https://gscdump.com/mcp/claude?ref=gh) or [connect Google Search Console to ChatGPT](https://gscdump.com/mcp/chatgpt?ref=gh). Compare Hosted, Local CLI, live-API proxies, desktop archives, and BigQuery export on [Compare Search Console alternatives](https://gscdump.com/compare?ref=gh).

```bash
gscdump auth login --mode hosted
gscdump sites
gscdump query --site example.com --dimensions date --limit 7
```

See [the first-result guide](./docs/gscdump-cli/guides/1.start/1.first-result.md) for the full path.

For one-off commands, use `npx -y @gscdump/cli` in place of `gscdump`.
The `gscdump` npm package contains the library; `@gscdump/cli` provides the command.

## Documentation

- [CLI documentation](https://gscdump.com/gscdump-cli?ref=gh) and [SDK documentation](https://gscdump.com/gscdump-sdk?ref=gh) on gscdump.com
- [Agent Skill](https://gscdump.com/skill?ref=gh) (`gscdump skill install --agent claude|codex|cursor|agents`)
- [Builders overview](https://gscdump.com/builders?ref=gh) and [Nuxt and Vite DevTools](https://gscdump.com/google-search-console?ref=gh)
- [Google Search Console MCP server](https://gscdump.com/mcp?ref=gh): [Claude guide](https://gscdump.com/mcp/claude?ref=gh) and [ChatGPT guide](https://gscdump.com/mcp/chatgpt?ref=gh)
- [Compare Search Console alternatives](https://gscdump.com/compare?ref=gh) (`mcp-gsc`, GSC Wizard, SEO Utils, BigQuery)
- [Getting started](./docs/gscdump-cli/guides/1.start/1.first-result.md)
- [Authentication](./docs/gscdump-cli/guides/1.start/2.choose-access.md)
- [Command reference](./docs/gscdump-cli/api/1.commands.md)
- [Keep historical data](./docs/gscdump-cli/guides/2.use-data/1.build-history.md)
- [Analyzers](./docs/gscdump-cli/api/6.analyzers.md) and [Reports](./docs/gscdump-cli/api/7.reports.md)
- [SEO analysis](./docs/gscdump-cli/guides/3.investigate-traffic/index.md)
- [AI integration and MCP](./docs/gscdump-cli/guides/1.start/3.connect-an-agent.md)
- [URL inspection and indexing](./docs/gscdump-cli/guides/4.check-visibility/2.indexing-evidence.md)
- [CLI charts](./docs/gscdump-cli/guides/2.use-data/2.query-and-export.md)

## API Usage

```bash
npm install gscdump
```

```ts
import { googleSearchConsole } from 'gscdump'
import { between, date, daysAgo, gsc, page, query } from 'gscdump/query'

const client = googleSearchConsole({ accessToken: process.env.GSC_ACCESS_TOKEN! })
const request = gsc
  .select(page, query)
  .where(between(date, daysAgo(30), daysAgo(3)))
  .limit(10000)

for await (const rows of client.query('sc-domain:example.com', request)) {
  console.log(rows)
}
```

See the [core library](./packages/gscdump/README.md) for authentication, query methods, and Bing Indexing Evidence.

### Query Builder

```ts
import { and, between, contains, country, date, daysAgo, device, eq, gsc, page, query } from 'gscdump/query'

const builder = gsc
  .select(page, query, device, country)
  .where(and(
    eq(device, 'MOBILE'),
    contains(page, '/blog/'),
    between(date, daysAgo(30), daysAgo(3)),
  ))
  .limit(25000)

const body = builder.toBody()
```

**Dimensions:** `page`, `query`, `date`, `country`, `device`, `searchAppearance`.

**Operators:** `eq`, `ne`, `contains`, `like`, `regex`, `notRegex`, `inArray`, `between`, `and`, `or`, `not`.

Google joins every filter with AND. A request to Google accepts `inArray`, or an `or` group of exact values of one dimension. Any other `or` group throws. Stored data accepts every `or` group of dimension filters.

### Other Client Methods

Using the `client` from [API Usage](#api-usage):

```ts
const siteUrl = 'sc-domain:example.com'
const url = 'https://example.com/jobs/frontend-engineer'

const sites = await client.sites()
const inspection = await client.inspect(siteUrl, url)

const sitemaps = await client.sitemaps.list(siteUrl)
await client.sitemaps.submit(siteUrl, 'https://example.com/sitemap.xml')

// For eligible job or livestream pages
await client.indexing.publish(url, 'URL_UPDATED')
const metadata = await client.indexing.getMetadata(url)
```

## Hosted API v1

Use `@gscdump/sdk/v1` for the hosted gscdump.com API.
The contracts describe its partner, analytics, and realtime operations.
The API wire version is `1.0`, separate from npm package versions.

Start with the [hosted integration guide](./docs/guides/hosted-v1.md).
The [generated contracts](./packages/contracts/generated) define operation inputs and responses.

## Packages

| Package | Description |
| --- | --- |
| [`gscdump`](./packages/gscdump) | Google and Bing clients, typed query builder |
| [`@gscdump/analysis`](./packages/analysis) | Analyzers and Reports |
| [`@gscdump/engine`](./packages/engine) | Parquet storage, DuckDB execution, and Source contracts |
| [`@gscdump/engine-duckdb-wasm`](./packages/engine-duckdb-wasm) | Browser DuckDB runtime |
| [`@gscdump/engine-sqlite`](./packages/engine-sqlite) | SQLite and D1 adapter |
| [`@gscdump/engine-gsc-api`](./packages/engine-gsc-api) | Live Google API Source |
| [`@gscdump/lakehouse`](./packages/lakehouse) | Iceberg catalog and dataset registry |
| [`@gscdump/contracts`](./packages/contracts) | Hosted API schemas and operation metadata |
| [`@gscdump/sdk`](./packages/sdk) | Hosted HTTP, realtime, and webhook clients |
| [`@gscdump/cloudflare`](./packages/cloudflare) | Cloudflare server-tail and request deduplication helpers |
| [`@gscdump/cli`](./packages/cli) | CLI, MCP server (`gscdump mcp`), and every hosted API operation (`gscdump api`) |
| [`@gscdump/devframe`](./packages/devframe) | Search Console data for the page in view, in Vite DevTools, Nuxt DevTools, and devframe hubs |

## Support and contributions

| Entry point | Scope | First result |
| --- | --- | --- |
| CLI | Local and Hosted access modes for Google and Bing, local Store, exports | [Getting started](./docs/gscdump-cli/guides/1.start/1.first-result.md) |
| Core library | Google and Bing clients, typed queries, fetch runtimes | [Library examples](./packages/gscdump/README.md) |
| MCP | Live Google tools, supported Reports, and `run-sql` over the local Store | [AI integration](./docs/gscdump-cli/guides/1.start/3.connect-an-agent.md) |
| Hosted SDK | gscdump.com API credentials and published v1 operations | [Hosted integration](./docs/gscdump-sdk/guides/1.start/2.hosted-first-result.md) |
| Runtime adapters | Browser DuckDB, SQLite, and Cloudflare integrations | Package READMEs above |

Use the latest published version when reporting a bug.
See [Contributing](./CONTRIBUTING.md) for setup and checks.
Report vulnerabilities through [Security](./SECURITY.md).

## License

[MIT](./LICENSE)
