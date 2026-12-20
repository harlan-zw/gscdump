# gscdump

Ask your agent to compare your Google Search Console clicks this quarter with the same quarter last year. See which queries and pages gained or lost clicks. Check whether Google indexed a URL. Answers include the rows and dates behind them.

Connect your Sites with one Google sign-in. gscdump backfills up to 16 months of available history. It keeps each day it syncs past Google's 16-month window.

## What to ask first

- Which pages lost clicks this week? Show the queries that lost clicks on those pages.
- Which queries sit at positions 4 to 20 with high impressions?
- Is my home page indexed by Google? Show the verdict and the date.

To [review page losses](https://gscdump.com/learn-google-search-console/ai-agents/seo-workflows?ref=gh-decay#review-page-losses), ask which page lost the most clicks in the last 28 days. Ask for the queries that lost clicks on that page in the same comparison.

For weekly SEO reporting, ask for a weekly Site check. It compares the latest seven days with the seven before. The plugin includes the `gscdump-mcp` workflow skill and `weekly-site-check` reporting skill.

![Claude shows the top five Search Console queries for nuxtseo.com from 31 August to 27 September 2026.](./assets/claude-search-console-report.webp)

[Open the full-size Claude report](https://gscdump.com/mcp-captures/claude-answer.webp) · [See the weekly example](https://gscdump.com/mcp/claude)

## Connect

In GitHub Copilot or Claude, follow the gscdump MCP sign-in prompt. Sign in with Google and allow read-only Search Console access for your Google account. In gscdump, connect a Site if needed, then approve the Sites your agent can read. [Claude setup guide](https://gscdump.com/mcp/claude)

Google Search Console access is read-only. A live URL Inspection counts toward your allowance.

### Optional write and reporting tools

By default, gscdump tools read Search Console and Bing Webmaster Tools data stored in your account (`mcp:read`). Five tools modify state or send reports only when you approve their optional OAuth scopes and ask Claude to use them:

- `connect-site` (`sites:connect`): connects a verified Search Console property in `gscdump.com` and starts its Backfill. Never writes to Google.
- `manage-annotations` (`annotations:write`): creates, updates, or deletes custom chart annotations on your `gscdump.com` Sites.
- `submit-indexnow` (`indexnow:write`): sends URLs you choose to IndexNow (Bing and Yandex; never Google).
- `submit-feedback` (`feedback:write`): sends a sanitized bug report or improvement request you ask for to `gscdump.com` (never credentials, private URLs, emails, or customer rows).
- `record-agent-outcome` (`feedback:write`): when you explicitly ask for or approve workflow reporting, records one declared outcome claim to `gscdump.com` with required `eventId`, `workflowId`, `surface`, `operation`, `step`, and `outcome` fields plus optional quality rating, `rowCount`, `semanticFlags`, `durationMs`, and version metadata (never prompts, URLs, arguments, or customer output).

## Install in GitHub Copilot

The plugin uses the Agent Plugins 1.0 layout and includes both [`plugin.json`](./plugin.json) and [`mcp.json`](./mcp.json) while preserving the existing Claude and legacy Copilot files.

Once GitHub lists gscdump in its official marketplace, install **gscdump** from the GitHub Copilot plugin catalog. The plugin loads the `gscdump-mcp` and `weekly-site-check` skills and connects the hosted MCP server.

## Install from GitHub in Claude Code

```sh
claude plugin marketplace add harlan-zw/gscdump
claude plugin install gscdump@gscdump
```

Open Claude Code and run `/mcp`. Select the gscdump server and follow the sign-in steps in your browser. Approve the Sites Claude can read, then return to Claude Code.

Open source: the engine, CLI, and SDK are MIT licensed on GitHub.

gscdump is an unofficial tool by Harlan Wilton. It is not affiliated with or endorsed by Google.

[Privacy](https://gscdump.com/privacy) · [Terms](https://gscdump.com/terms) · [Support](https://gscdump.com/support)
