---
title: Google Search Console CLI (gscdump)
navigation:
  title: gscdump CLI
description: Query Google Search Console and Bing Webmaster Tools from your terminal, archive history in DuckDB and Parquet, install the Agent Skill, and run local MCP.
---

# gscdump CLI

Query Google Search Console and Bing Webmaster Tools from your terminal or coding agent. Store history on disk with DuckDB and Parquet, or read your managed record on gscdump.com.

## Choose Hosted MCP or Local CLI

Pick the path that fits your workflow. You can start with either and move between them later.

| Path | Best for | Setup | Data and tools |
| --- | --- | --- | --- |
| **Hosted MCP** (`https://gscdump.com/mcp`) | Claude Code, Codex, Cursor, Claude, and ChatGPT with zero-ops daily sync | Connect `https://gscdump.com/mcp` over OAuth | Managed Google and Bing records, Reports, and Indexing Evidence |
| **Local CLI + Store** (`@gscdump/cli`) | Your own Google credentials, local DuckDB/Parquet SQL, and scripted exports | `npx @gscdump/cli init` | Local Parquet Store, live Google queries, Bing exports, and `gscdump mcp` (live Google tools plus `run-sql` over your local Store; no Bing tools) |

Use the [Google Search Console MCP server](https://gscdump.com/mcp) when you want managed daily sync without Google Cloud setup. Use Local mode when you want full ownership of credentials and Parquet files on your own disk.

## Quickstart

Run setup in one command. Interactive `init` lets you choose Hosted or Local mode and offers to install the [Agent Skill](https://gscdump.com/skill).

```bash
npx @gscdump/cli init
```

Or install the CLI globally and add the skill for your coding agent (`claude`, `codex`, `cursor`, or `agents`):

```bash
npm install -g @gscdump/cli
gscdump skill install --agent claude # or codex, cursor, agents
```

## Move between Local and Hosted mode

Both modes use the same CLI commands (`sites`, `query`, `sql`, `analyze`, `report`).

Start in Local mode with your own service account or OAuth client to keep a DuckDB/Parquet Store on disk. If you later want managed daily sync, Hosted MCP, or hosted Bing records without maintaining Google Cloud keys, switch the CLI with one command:

```bash
gscdump auth login --mode hosted
```

Pass `--mode local` or `--mode hosted` on any command to switch back without changing your default. See [Choose access](/gscdump-cli/guides/start/choose-access) for credentials and scope details.

## Run a daily Search Console query

[Install the CLI and set up access](/gscdump-cli/guides/start/first-result). Replace `example.com` with your Site. In Local mode, `--live` reads directly from Search Console. In Hosted mode, omit `--live` to read the record on gscdump.com.

```bash
gscdump query --live --site example.com --dimensions date --limit 1 --format json
```

This excerpt comes from a test fixture.

```json
{
  "data": [{ "date": "2026-10-19", "clicks": 5, "impressions": 50, "ctr": 0.1, "position": 3 }],
  "meta": { "source": "live" }
}
```

The `data` array contains up to one daily row. In `meta.source`, `live` means Search Console returned the row. The same field reads `hosted` in Hosted mode.

## DevTools and TypeScript packages

- **Nuxt and Vite DevTools:** inspect Search Console metrics for the page you are developing inside Nuxt DevTools or Vite DevTools. See [gscdump for Nuxt and Vite](https://gscdump.com/google-search-console).
- **TypeScript SDK and Builders:** call Google, Bing, and the hosted API from Node.js, Workers, or browsers. See the [SDK documentation](/gscdump-sdk) and [Builders overview](https://gscdump.com/builders).

## Find your next task

| Start with | When |
| --- | --- |
| [Choose access](/gscdump-cli/guides/start/choose-access) | You need to choose Local mode (your own Google credentials) or Hosted mode (your gscdump.com record). |
| [Run your first query](/gscdump-cli/guides/start/first-result) | You need a working Site and live result. |
| [Use data](/gscdump-cli/guides/use-data) | You need history, filters, or an export. |
| [Investigate traffic](/gscdump-cli/guides/investigate-traffic) | You have a change or opportunity to check. |
| [Check visibility](/gscdump-cli/guides/check-visibility) | You need page overlap or Indexing Evidence. |
| [Connect an agent](/gscdump-cli/guides/start/connect-an-agent) | You want an agent to run the CLI with the packaged skill or local MCP. |

## Guides

- [Start with gscdump CLI](/gscdump-cli/guides/start): access, first result, and agent setup.
- [Use data](/gscdump-cli/guides/use-data): Store, queries, and exports.
- [Investigate traffic](/gscdump-cli/guides/investigate-traffic): seven SEO runbooks.
- [Check visibility](/gscdump-cli/guides/check-visibility): pages, sitemaps, Google, and Bing.

## Reference

[Commands](/gscdump-cli/api/commands) · [Query](/gscdump-cli/api/query) · [Export](/gscdump-cli/api/export) · [Sync](/gscdump-cli/api/sync) · [Bing](/gscdump-cli/api/bing) · [Analyzers](/gscdump-cli/api/analyzers) · [Reports](/gscdump-cli/api/reports)
