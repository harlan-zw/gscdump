# gscdump

Ask Claude to compare your Google Search Console clicks this quarter with the same quarter last year. See which queries and pages gained or lost clicks. Check whether Google indexed a URL. Answers include the rows and dates behind them.

Connect your Sites with one Google sign-in. gscdump backfills up to 16 months of available history. It keeps each day it syncs past Google's 16-month window.

## What to ask first

- Which pages lost clicks this week? Show the queries that lost clicks on those pages.
- Which queries sit at positions 4 to 20 with high impressions?
- Is my home page indexed by Google? Show the verdict and the date.

For weekly SEO reporting, ask Claude for a weekly Site check. It compares the latest seven days with the seven before. In Claude Code or Cowork, run `/gscdump:weekly-site-check`.

![Claude shows the top five Search Console queries for nuxtseo.com from 31 August to 27 September 2026.](./assets/claude-search-console-report.webp)

[Open the full-size Claude report](https://gscdump.com/mcp-captures/claude-answer.webp) · [See the weekly example](https://gscdump.com/mcp/claude)

## Connect

In Claude, open the plugin's **Connectors** tab and select **Connect** for gscdump. Sign in with Google and allow read-only Search Console access for your Google account. In gscdump, connect a Site if needed, then approve the Sites Claude can read. [Claude setup guide](https://gscdump.com/mcp/claude)

Google Search Console access is read-only. A live URL Inspection counts toward your allowance.

## Install from GitHub in Claude Code

```sh
claude plugin marketplace add harlan-zw/gscdump
claude plugin install gscdump@gscdump
```

Open Claude Code and run `/mcp`. Select the gscdump server and follow the sign-in steps in your browser. Approve the Sites Claude can read, then return to Claude Code.

Open source: the engine, CLI, and SDK are MIT licensed on GitHub.

gscdump is an unofficial tool by Harlan Wilton. It is not affiliated with or endorsed by Google.

[Privacy](https://gscdump.com/privacy) · [Terms](https://gscdump.com/terms) · [Support](https://gscdump.com/support)
