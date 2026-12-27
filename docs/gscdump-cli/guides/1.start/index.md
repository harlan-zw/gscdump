---
title: Start with the Google Search Console CLI
description: Choose Local or Hosted mode, read your first live Google Search Console query, or connect an AI agent.
navigation:
  title: Start
---

# Start with gscdump CLI

Connect a Google Search Console Site and run your first query from the terminal. You need Node.js 22.13 or later in the 22 release line, or Node.js 24 or later, plus access to at least one verified Site.

## Choose Local or Hosted mode

Pick an access mode before your first command. Your saved mode applies to Google and Bing commands in the active CLI profile, and `--mode local` or `--mode hosted` overrides it for a single run.

| Mode | Credentials | Where history lives | Best when |
| --- | --- | --- | --- |
| **Local** | Your Google service account or OAuth client | Local Parquet Store on disk | You want full control over Google credentials, local DuckDB SQL, and disk exports. |
| **Hosted** | Browser login to gscdump.com | Managed daily sync record on gscdump.com | You want synced Google and Bing records, Reports, and Indexing Evidence without managing Google Cloud keys. |

## First three commands

Install the CLI, authenticate in your chosen mode, and confirm that your Site appears before running queries.

```bash
npm install -g @gscdump/cli
gscdump init
gscdump auth status --json
gscdump sites --json
```

In Local mode, add `--live` to `gscdump query` to call Search Console directly before you sync a local Store. In Hosted mode, omit `--live` so `gscdump query` reads your synced Hosted record.

## Onboarding guides

| Guide | What you will finish |
| --- | --- |
| [Run your first Search Console query](/gscdump-cli/guides/start/first-result) | Install `@gscdump/cli`, connect one Site, and inspect clicks, impressions, CTR, and position in JSON. |
| [Choose how gscdump connects](/gscdump-cli/guides/start/choose-access) | Compare Local service accounts, Local OAuth, and Hosted sessions, and switch modes cleanly. |
| [Connect an agent](/gscdump-cli/guides/start/connect-an-agent) | Install the packaged `gscdump` Agent Skill or configure the local `gscdump mcp` stdio server. |

## Next steps

Once your first query returns rows, move to [Use Search Console data](/gscdump-cli/guides/use-data) to build history, filter results, or export datasets. Check the [Commands reference](/gscdump-cli/api/commands) for global flags, profiles, and `gscdump doctor` health checks.
