# @gscdump/cli

Read Google Search Console and Bing Webmaster Tools data from your terminal. The CLI's MCP server reads live Google data only.

Choose [Local or Hosted mode](../../docs/gscdump-cli/guides/1.start/2.choose-access.md) before login. Local mode calls Google with your own credentials: a service account or an OAuth client. Hosted mode opens gscdump.com, saves a CLI session, and reads your hosted record. Explicit `indexing inspect --yes` requests spend URL Inspections through the platform. `sitemaps inspect --engine google` reads one Sitemap live through the platform. It uses Google's API quota, without spending URL Inspections. Bing Sitemap inspection reads dated stored evidence.

```bash
npm install -g @gscdump/cli
```

- [CLI documentation](https://gscdump.com/gscdump-cli) and [SDK documentation](https://gscdump.com/gscdump-sdk)
- [Google Search Console MCP server](https://gscdump.com/mcp) ([Claude](https://gscdump.com/mcp/claude), [ChatGPT](https://gscdump.com/mcp/chatgpt))
- [Compare Search Console alternatives](https://gscdump.com/compare)
- [Getting started](../../docs/gscdump-cli/guides/1.start/1.first-result.md)
- [Authentication](../../docs/gscdump-cli/guides/1.start/2.choose-access.md)
- [Command reference](../../docs/gscdump-cli/api/1.commands.md)
- [AI integration and MCP](../../docs/gscdump-cli/guides/1.start/3.connect-an-agent.md)

`gscdump mcp` excludes Google write tools by default.
To enable Site changes, sitemap changes, verification changes, and Indexing API notifications, use `gscdump mcp --allow-writes`.
Live sitemap discovery permits only public network destinations.

## License

MIT
