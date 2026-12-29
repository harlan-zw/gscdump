# @gscdump/cli

Read Google Search Console and Bing Webmaster Tools data from your terminal. Its local MCP server (`gscdump mcp`) runs live Google Search Console tools plus `run-sql` over your synced local DuckDB/Parquet Store, and has no Bing tools.

Choose [Local or Hosted mode](https://gscdump.com/gscdump-cli/guides/start/choose-access?ref=npm-cli) before login. Local mode calls Google with your own credentials: a service account or an OAuth client. Hosted mode opens gscdump.com, saves a CLI session, and reads your hosted record. Explicit `indexing inspect --yes` requests spend URL Inspections through the platform. `sitemaps inspect --engine google` reads one Sitemap live through the platform. It uses Google's API quota, without spending URL Inspections. Bing Sitemap inspection reads dated stored evidence.

```bash
npm install -g @gscdump/cli
gscdump init
gscdump skill install --agent claude # or codex, cursor, agents
```

Or run setup without a global install:

```bash
npx @gscdump/cli init
```

- [CLI documentation](https://gscdump.com/gscdump-cli?ref=npm-cli) and [SDK documentation](https://gscdump.com/gscdump-sdk?ref=npm-cli)
- [Agent Skill](https://gscdump.com/skill?ref=npm-cli) (`--agent claude|codex|cursor|agents`)
- [Google Search Console MCP server](https://gscdump.com/mcp?ref=npm-cli) ([Claude](https://gscdump.com/mcp/claude?ref=npm-cli), [ChatGPT](https://gscdump.com/mcp/chatgpt?ref=npm-cli))
- [Builders overview](https://gscdump.com/builders?ref=npm-cli) and [Nuxt and Vite DevTools](https://gscdump.com/google-search-console?ref=npm-cli)
- [Compare Search Console alternatives](https://gscdump.com/compare?ref=npm-cli)
- [Getting started](https://gscdump.com/gscdump-cli/guides/start/first-result?ref=npm-cli)
- [Authentication](https://gscdump.com/gscdump-cli/guides/start/choose-access?ref=npm-cli)
- Any hosted API operation from a terminal: [`gscdump api`](https://gscdump.com/gscdump-cli/api/commands?ref=npm-cli#call-any-api-operation)
- [Command reference](https://gscdump.com/gscdump-cli/api/commands?ref=npm-cli)
- [AI integration and MCP](https://gscdump.com/gscdump-cli/guides/start/connect-an-agent?ref=npm-cli)

## License

[MIT](https://github.com/harlan-zw/gscdump/blob/main/LICENSE)
