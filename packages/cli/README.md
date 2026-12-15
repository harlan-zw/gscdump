# @gscdump/cli

Read Google Search Console and Bing Webmaster Tools data from your terminal. The CLI's MCP server reads live Google data only.

Choose [Local or Hosted mode](../../docs/gscdump-cli/guides/1.start/2.choose-access.md) before login. Local mode calls Google with your own credentials: a service account or an OAuth client. Hosted mode opens gscdump.com, saves a CLI session, and reads your hosted record. Explicit `indexing inspect --yes` requests spend URL Inspections through the platform. `sitemaps inspect --engine google` reads one Sitemap live through the platform. It uses Google's API quota, without spending URL Inspections. Bing Sitemap inspection reads dated stored evidence.

```bash
npm install -g @gscdump/cli
```

- [CLI documentation](https://gscdump.com/gscdump-cli?utm_source=npm&utm_medium=readme&utm_campaign=gscdump-cli) and [SDK documentation](https://gscdump.com/gscdump-sdk?utm_source=npm&utm_medium=readme&utm_campaign=gscdump-cli)
- [Google Search Console MCP server](https://gscdump.com/mcp?utm_source=npm&utm_medium=readme&utm_campaign=gscdump-cli) ([Claude](https://gscdump.com/mcp/claude?utm_source=npm&utm_medium=readme&utm_campaign=gscdump-cli), [ChatGPT](https://gscdump.com/mcp/chatgpt?utm_source=npm&utm_medium=readme&utm_campaign=gscdump-cli))
- [Compare Search Console alternatives](https://gscdump.com/compare?utm_source=npm&utm_medium=readme&utm_campaign=gscdump-cli)
- [Getting started](../../docs/gscdump-cli/guides/1.start/1.first-result.md)
- [Authentication](../../docs/gscdump-cli/guides/1.start/2.choose-access.md)
- [Command reference](../../docs/gscdump-cli/api/1.commands.md)
- [AI integration and MCP](../../docs/gscdump-cli/guides/1.start/3.connect-an-agent.md)

## License

MIT
