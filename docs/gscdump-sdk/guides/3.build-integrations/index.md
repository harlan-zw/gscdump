---
title: Build a Google Search Console integration
navigation:
  title: Build integrations
description: Keep your gscdump API key on the server and connect synced Google Search Console data to Nuxt, Next.js, Hono, Express, Python, n8n, realtime WebSockets, or webhooks.
---

# Build an integration

Keep `GSCDUMP_API_KEY` on your server across every runtime. Never ship a long-lived Bearer key to browser code, query parameters, or logs.

## Choose your authentication boundary

- **Browser apps (Nuxt, Next.js)**: verify the signed-in user session and Site allowlist inside your server route before calling `@gscdump/sdk/v1`.
- **Server-to-server services (Hono, Express, Python)**: authenticate callers with your own server key or service boundary, then send `Authorization: Bearer <GSCDUMP_API_KEY>` upstream.
- **Browser change notices (Realtime)**: mint a single-use, short-lived ticket on your server with `createRealtimeTicket` and pass the ticket over WebSocket subprotocols.
- **Background workflows (n8n, Webhooks)**: trigger scheduled HTTP reads or verify signed HMAC webhook deliveries on a partner server endpoint.

## Non-TypeScript runtimes and OpenAPI specs

You do not need TypeScript to consume the hosted v1 API. Every surface publishes an OpenAPI 3.1 document at `https://gscdump.com/openapi/analytics.v1.json`, `https://gscdump.com/openapi/partner.v1.json`, and `https://gscdump.com/openapi/realtime.v1.json`. Use the [Python integration guide](/gscdump-sdk/guides/build-integrations/python) to query rows and Reports with `httpx`, handle `Retry-After` headers, and generate Pydantic v2 models or a typed Python client directly from those specs.

## Integration guides

| Runtime or pattern | Guide | Auth pattern |
| --- | --- | --- |
| Nuxt | [Nuxt](/gscdump-sdk/guides/build-integrations/nuxt) | Verified Nuxt Auth Utils session + server route |
| Next.js App Router | [Next.js](/gscdump-sdk/guides/build-integrations/nextjs) | Verified Auth.js session + route handler |
| Hono or Express | [Hono / Express](/gscdump-sdk/guides/build-integrations/hono-express) | Shared server function + dedicated caller key |
| Python (`httpx` + OpenAPI) | [Python](/gscdump-sdk/guides/build-integrations/python) | Server-side Bearer header + OpenAPI codegen |
| n8n workflows & AI agents | [n8n](/gscdump-sdk/guides/build-integrations/n8n) | HTTP Request Bearer header or MCP `X-API-Key` |
| Browser change notices | [Realtime](/gscdump-sdk/guides/build-integrations/realtime) | Single-use server ticket + HTTP resync |
| Server event delivery | [Webhooks](/gscdump-sdk/guides/build-integrations/webhooks) | Raw body HMAC signature verification |

## Next steps

Complete [Hosted first result](/gscdump-sdk/guides/start/hosted-first-result) before wiring your framework route. Before deploying to production, review [Operate a hosted integration](/gscdump-sdk/guides/operate) and the [Hosted HTTP reference](/gscdump-sdk/api/hosted-http).
