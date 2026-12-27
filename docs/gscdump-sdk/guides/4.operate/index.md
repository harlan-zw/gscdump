---
title: Operate a hosted integration
navigation:
  title: Operate
description: Verify API key classes, required scopes, Site ownership, structured v1 errors, rate limits, and idempotent retry behavior in production.
---

# Operate a hosted integration

Prepare your server integration for credential rotation, authorization refusals, rate limits, and transient upstream outages. Every hosted v1 request validates three checks before running: credential class, required scope, and Site ownership.

## Production checklist

1. **Match credential class and scope**: user API keys (`gsd_user_`) carry a fixed scope set for their user's authorized Sites; partner keys authorize linked users and Teams. Send keys only in `Authorization: Bearer <key>`.
2. **Catch `GscdumpV1Error` at your server boundary**: inspect `error.code`, `error.retryable`, and `error.details`, and log `error.requestId` without logging `Authorization` headers.
3. **Retry only idempotent operations**: honor `Retry-After` on `429 rate_limited` and retryable `503 internal_error` responses. Never automatically retry mutations marked `retry: "never"` in the OpenAPI contract.

```ts
import { isGscdumpV1Error } from '@gscdump/sdk/v1'

try {
  await client.queryAnalyticsRows({
    params: { siteId },
    body: { dimensions: ['query'], rowLimit: 100 },
  })
}
catch (error) {
  if (!isGscdumpV1Error(error))
    throw error
  console.error({ code: error.code, requestId: error.requestId, retryable: error.retryable })
}
```

## Operations guides

| Guide | What you will finish |
| --- | --- |
| [Keys and scopes](/gscdump-sdk/guides/operate/keys-and-scopes) | Compare user API keys and partner keys, verify scope tables per operation, and rotate credentials safely. |
| [Errors and retry](/gscdump-sdk/guides/operate/errors-and-retry) | Handle `GscdumpV1Error`, branch on `401`, `403`, `409`, `429`, and `503`, and keep retries idempotent. |

## Reference

See the [Hosted HTTP reference](/gscdump-sdk/api/hosted-http) for the generated OpenAPI contracts, `RateLimit-Policy` headers, and the full idempotency and retry specification.
