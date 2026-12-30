# Hosted API v1 contract

## Status and intent

This document defines the public gscdump.com API contract.
The package registry holds every partner, analytics, and realtime operation.
The API wire version is `1.0`; npm package versions follow a separate release cycle.

The [producer inventory](./hosted-api-inventory.md) matches these operations to the host checkout.
It does not prove production deployment or consumer migration.
Use the [integration guide](./guides/hosted-v1.md) for setup and examples.
Shared constants live in [`hosted-api-v1-constants.json`](./hosted-api-v1-constants.json).

The words **MUST**, **MUST NOT**, **SHOULD**, and **MAY** are normative. A
constant change requires a reviewed update to this document and its JSON
companion before implementation changes.

## Public surfaces

The URL carries the surface and major version:

| Surface | Base path | Purpose |
| --- | --- | --- |
| Partner | `/api/partner/v1` | Partner-owned users, teams, sites, and lifecycle control |
| Analytics | `/api/analytics/v1` | Authorized site data and analyzer execution |
| Realtime HTTP | `/api/realtime/v1` | Ticket minting and stream-head reads |
| Realtime WebSocket | `/ws/v1` | Replayable invalidation and lifecycle events |

`/api/__gsc` is a legacy producer path, not a v1 alias. The retired
`/ws/user` and `/ws/partner` paths are also not aliases. A migration adapter
MAY exist temporarily, but public documentation, contracts, and generated
clients MUST use the paths above.

A consumer-side proxy MUST retain both the surface and major in its path. For
example, `/api/gscdump/analytics/v1/...` is acceptable; collapsing it into
unrelated app routes such as `/api/pro/...` is not the public integration
seam. This keeps the upstream contract visible in authentication, telemetry, and caching.

The executable registry generates operation paths, schemas, scopes, ownership checks, errors, examples, lifecycle metadata, and retry rules:

- [Partner OpenAPI](../packages/contracts/generated/openapi.partner.v1.json)
- [Analytics OpenAPI](../packages/contracts/generated/openapi.analytics.v1.json)
- [Realtime HTTP OpenAPI](../packages/contracts/generated/openapi.realtime.v1.json)
- [Realtime AsyncAPI](../packages/contracts/generated/asyncapi.realtime.v1.json)

Later operations must pass the same descriptor, implementation, SDK, and publication requirements before joining the public registry.

## Contract registry and release gate

`@gscdump/contracts` MUST own one executable descriptor for every public v1
operation. A descriptor MUST declare:

- stable operation ID, surface, method, and v1 path;
- `query` or `mutation` semantics;
- accepted credential classes and required scopes;
- resource-ownership checks in addition to scopes;
- request parameters/body schema, with a description for every input, and success/error schemas;
- consistency requirement;
- idempotency behavior for mutations;
- the allowance that a call can use up, now or later, when there is one.

There is no `noSchema` escape hatch in v1. Two logical actions MUST NOT share
one method/path descriptor and rely on an untyped body switch. Producer route,
contract descriptor, SDK method, documentation, and contract test are one
change.

[Add an operation](./add-an-operation.md) gives the steps.

Every v1 descriptor has schemas.
The host inventory matches 55 of them to routes.
The three `partner.users.api_keys.*` operations join the inventory when the host ships their routes.
New operations need production checks and consumer migration evidence before rollout is complete.
Legacy gaps block promotion of affected operations.
Host-only, session, CLI, public-site, and admin operations remain outside this protocol.

## Authentication and static scopes

V1 uses `Authorization: Bearer <credential>`. `x-api-key` is legacy-only. A
credential MUST NOT appear in a URL, WebSocket frame, browser state, or log.

Only principal-wide `user_key` and `partner_key` credentials are public v1
credential classes. Their scopes are static class entitlements, not
user-configurable grants:

| Credential | Exact default scopes |
| --- | --- |
| `user_key` | `users:read`, `users:write`, `sites:read`, `sites:write`, `analytics:read`, `analytics:execute`, `indexing:read`, `indexing:write`, `sitemaps:read`, `sitemaps:write`, `settings:read`, `settings:write`, `realtime:connect` |
| `partner_key` | All `user_key` scopes plus `teams:read`, `teams:write` |

For `user_key`, user and settings operations are self-only and site operations
are limited to sites the principal currently owns or may access. For
`partner_key`, user, team, and site operations are limited to resources owned
by or linked to that partner. Every operation requires both the static scope
and its principal/resource ownership check. Possessing a scope never grants
cross-tenant access.

`scoped_key`, `team_key`, `session`, and `cli_token` are outside the initial
public v1 surface and are realtime-ineligible. In particular,
`realtime:connect` is available only on a principal-wide key. Adding another
credential class is a later explicit design decision.

The existing `grantedScopes` fields describe Google OAuth permissions. They
are unrelated to these API entitlements. V1 adds no public grants model.

## Query consistency and mutation completion

Every operation declared as a query and authenticated by `user_key` MUST use a
D1 primary session for its credential lookup, authorization reads, and domain
reads. In the current host this means starting the request's reads with
`withSession('first-primary')`; falling back to a replica inside the same
request is not allowed. This applies to every user-key query, not only snapshot
or realtime endpoints.

Partner-key queries declare their consistency in the descriptor. Realtime
head, resync inputs, post-mutation reads, and authorization-sensitive reads
MUST be primary. An endpoint MUST NOT silently return stale data when its
descriptor promises primary consistency.

A mutation response means its declared synchronous effects completed. If work
continues asynchronously, the endpoint returns `202` with an explicit job
resource; it does not return a successful synchronous shape while dropping an
unawaited effect. Each descriptor declares intrinsic idempotency and retry
semantics. An operation that can use up an allowance is retried automatically
only when the host recognises the repeat. Current v1 does not define a
result-replay contract for the `Idempotency-Key` header.

## HTTP compatibility and errors

Within v1, adding optional fields to a response object is compatible. SDK and
consumer response parsers MUST tolerate unknown object keys while still
validating all known fields. Producer contract tests validate the strict
current response schema, so a producer cannot emit an undocumented field; the
schema and tolerant consumer parser move together. Request objects remain
closed unless a descriptor explicitly says otherwise.

Enum values are closed. Adding, renaming, or changing the meaning of an enum
value is breaking unless the enum already defines an explicit fallback value.
Removing or renaming a field, making an optional field required, changing a
field type or meaning, or changing success status semantics is breaking.

Errors use one object shape:

```json
{
  "error": {
    "code": "stable_machine_code",
    "message": "Human-readable summary",
    "requestId": "opaque-id",
    "retryable": false,
    "details": {}
  }
}
```

Successful JSON uses `{ "data": ..., "meta": ... }`; `meta` contains at
least `requestId`, the surface name, and wire version `1.0`. An answer about
one Site can add [`meta.dataState`](#the-state-of-an-answer). `code` is stable
and closed for each operation. `message` is not a parsing contract. `details`
is a required object (empty when unused) and is additive. Authentication
failures do not reveal whether a principal or resource exists.

## User API keys

A partner can issue API keys on behalf of a linked user.
The user puts an API key in the CLI, the MCP server, or a v1 client.
Each API key is separate from the partner's own `partner_key`.
Revoking an API key does not affect the partner, and repairing the partner credential does not revoke user API keys.

| Operation | Method and path | Success |
| --- | --- | --- |
| `partner.users.api_keys.create` | `POST /api/partner/v1/users/{userId}/api-keys` | `201` |
| `partner.users.api_keys.list` | `GET /api/partner/v1/users/{userId}/api-keys` | `200` |
| `partner.users.api_keys.revoke` | `DELETE /api/partner/v1/users/{userId}/api-keys/{keyId}` | `200` |

- Only `partner_key` may call these operations, with `linked_user` ownership.
- Create and revoke need `users:write`. List needs `users:read`.
- An API key has the `gsd_user_` prefix and authenticates as `user_key`. Its public id has the `ak_` prefix.
- The create response is the only response that contains the raw API key. The host stores a hash and a preview. The partner shows the key once and does not store it.
- Create is not idempotent and never retries. A retry would issue a second key.
- The limit is 10 active API keys per partner and user. If the limit is reached, create returns `409 api_key_limit_reached`.
- List returns only active API keys that the calling partner issued.
- Revoke is idempotent. If the calling partner already revoked the key, revoke returns `200` again.
- If the key is unknown or another issuer created it, revoke returns `404 api_key_not_found`.
- `createdAt` and `lastUsedAt` are Unix seconds. `lastUsedAt` is `null` until first use.

## Entitlements

gscdump bills each partner in one of two modes. An exempt partner's Sites count
against no Meter. A metered partner's Sites count against the free allowance of
their Billing owner, in a usage pool for that partner. The pool uses the same
free allowance and size limit as gscdump.com. gscdump.com ADR-0014, "Partner
billing modes", records this decision.

`partner.users.entitlements.get` (`GET /api/partner/v1/users/{userId}/entitlements`)
returns the Meters that apply to the user's partner Sites:

- `user_key` may call it for itself. `partner_key` may call it for a linked user. Both need `users:read`.
- `{ "mode": "exempt" }` means no free allowance applies.
- `mode: "metered"` gives `used` and `allowance` for `sites`, `preservedRows`, and `urlInspections`, the size limit, and the held Sites the user can read.
- `preservedRows.used` is `null` before the first daily usage snapshot.
- `urlInspections.allowance` is `null` when URL Inspections have no cap. `resetsAt` is the first UTC day of the next usage month.

If an operation refuses work because of an entitlement, `details.reason` names
the refusal. Parse `details` with `parseEntitlementRefusal` from `@gscdump/contracts`:

| `details` | HTTP | `code` |
| --- | --- | --- |
| `{ reason: "site_allowance", limit }` | 409 | `invalid_request` |
| `{ reason: "duplicate_property", siteUrl }` | 409 | `invalid_request` |
| `{ reason: "site_held", hold }` | 409 | `invalid_request` |
| `{ reason: "inspection_off" }` | 409 | `invalid_request` |
| `{ reason: "inspection_allowance", limit, resetsAt }` | 429 | `rate_limited` |

`hold` is one of `size_limit`, `sitemap_limit`, `size_unknown`, and
`size_pending`. Each lifecycle Site carries the same `hold`, or `null` when
gscdump does not hold it. A client reads a lifecycle Site without `hold` as
`null`.

gscdump does not email the users of a metered partner. At 80% and 100% of a free
allowance it sends the `user.allowance.notice` webhook to the partner. Its
`data` is `{ userId, meter, threshold, used, allowance, period }`: `meter` is
`sites`, `preserved_rows`, or `url_inspections`, `threshold` is `80` or `100`,
and `period` is the UTC month as `YYYY-MM`.

## Lifecycle Site registration

A `partner_key` read of `partner.users.lifecycle.get` carries `registration` on
each Site that gscdump can serve. `registration` is the `{ identity, coverage }`
that `partner.sites.registered_host.identity.get` answers for that Site. The host
reads it on the D1 primary during the lifecycle read.

- A `user_key` read carries no `registration`, because the identity operation is partner-only.
- If the identity operation would refuse the Site, the Site carries no `registration`. Read the identity operation for the refusal.
- A host that predates this field sends no `registration`. Read the identity operation then.
- A `registration` is as old as the lifecycle read that carried it. `identity.dataVersion` changes when a sync writes rows, so a cached lifecycle is not a live identity read.

## Site data states

A lifecycle Site can carry `dataStates`. It says what gscdump knows about each
of the Site's data sets: `searchConsole`, `indexing`, `sitemaps`, `bing`,
`indexNow`, `generativeAi`, and `socialProfiles`.

Each entry is a Site data state with three regions:

| Region | Question | `_tag` values |
| --- | --- | --- |
| `access` | Can gscdump ask the provider about this Site? | `not_applicable`, `unlinked`, `linked`, `broken` |
| `data` | What does gscdump hold? | `none`, `live`, `empty`, `held` |
| `work` | Is anything on its way? | `idle`, `moving`, `paused`, `failed` |

gscdump sends facts, never a view. A consumer adds what only it knows, such as
its own pauses and setup, and then decides what to show. `viewOf` in
`@gscdump/sdk/lifecycle` is the shared rule for that step.

| Field | Values |
| --- | --- |
| `not_applicable.reason` | `not_enabled`, `not_supported` |
| `unlinked.gap` | `account_not_connected`, `not_linked`, `not_verified`, `inspection_off`, `no_key`, `key_not_verified`, `no_profile` |
| `broken.fault` | `reauth_required`, `relink_required`, `scope_missing`, `permission_lost`, `property_unverified`, `insufficient_permission`, `key_rejected` |
| `moving.step` | `queued`, `running`, `preparing` |
| `paused.by` | `size_limit`, `sitemap_limit`, `size_unknown`, `idle`, `billing`, `owner` |
| `failed.cause` | `provider`, `quota`, `ours` (gscdump failed), `site` (the Site's own files or host failed) |

Rules for the host:

- `broken` is access that a person must repair. If a provider does not answer, send `work: failed`.
- Access never changes `data`. If a Google grant is lost, the record stays `held`.
- A fault appears on every entry it stops. If a Google grant is lost, send it on each data set that reads Google.
- `reauth_required` means the account must sign in again: the provider no longer accepts its grant, the grant has no refresh token, or the Google connection now belongs to another partner.
- `relink_required` means the account works and the Site must be linked to it again. A new sign-in changes nothing.
- `held` means gscdump holds rows. `lastRowAt` is the newest day with a row. Send `null` only when gscdump holds rows and does not know their days.
- If every covered day is empty, send `empty`. Covered days alone do not prove a row. If the host cannot tell whether a row exists, leave the entry out.
- Send `freshUntil: null` when the host does not know the age of the data, or when the data does not age. A client then never calls it stale.
- Send `askedAt: null` when the host stores no time for the answer. Never send the time of the read in its place.
- `complete` says the whole history was asked, not only a preview of it.
- `live` means each read asks the provider, so a consumer has nothing to wait for.
- `moving.since` is a stored time of progress, never the time of the read. Work is late when it still moves `waitMs` milliseconds after `since`.
- `covers.from`, `covers.to`, and `lastRowAt` are the provider's calendar days (`YYYY-MM-DD`), ends included. `askedAt`, `freshUntil`, and `since` are ISO 8601 times.
- An absent entry means gscdump says nothing about that data set, or cannot tell. It never means "not connected".

Rules for a client:

- The client schema defines a fallback from its first version. A new `_tag`, `step`, or `cause` reads as `{ "_tag": "unknown" }`. A new `reason`, `gap`, `fault`, or `by` stays as sent. New data sets and keys are accepted.
- Read `unknown` as "a newer host". Never read it as linked, or as no data.
- A host that predates this field sends no `dataStates`. `resolveSiteDataStates` in `@gscdump/sdk/lifecycle` reads the older lifecycle fields for each absent entry. Those fields cannot tell a Site with rows from one without, so a covered range reads as `held` with `lastRowAt: null`.

### The state of an answer

A successful answer about one Site can carry `meta.dataState`. It says why the
numbers of this answer are old, partial, or not measured. It is a view, already
decided, for the one data set that explains the answer.

```json
{
  "id": "searchConsole",
  "view": "ready",
  "reason": "reauth_required",
  "notices": ["broken", "stale"],
  "covers": { "from": "2025-08-25", "to": "2026-12-04" },
  "lastRowDate": "2026-12-03",
  "message": "Google access expired for this Site.",
  "fix": { "who": "site_owner", "action": "Reconnect Google." }
}
```

| Field | Meaning |
| --- | --- |
| `id` | The data set, with the same names as `dataStates` |
| `view` | One of `SITE_DATA_VIEWS`: the `_tag` that `viewOf` gives |
| `reason` | The gap, fault, pause, or failure behind the view |
| `notices` | What to say beside the data, most important first, from `SITE_DATA_NOTICES` |
| `covers` | The days that gscdump holds, ends included |
| `lastRowDate` | The newest day that holds a row |
| `message` | One fact, for any reader |
| `fix` | Who can end the state (`site_owner` or `site_manager`), the action, and a `url` when gscdump.com is the place to do it |

Rules for the host:

- Send the key only when the state says something. For a Site without trouble, send nothing.
- Send it to a person's credential: a user key, a CLI login, or OAuth. A `partner_key` reads the facts from `dataStates` on the lifecycle Site, and decides its own view.
- Never put the address of a person in it.

Rules for a client:

- `id`, `view`, and `message` are always there. All other keys are optional.
- An absent `meta.dataState` never means that the data is complete.
- A zero for a day outside `covers` is not measured. Never read it as no traffic.
- Every value is an open string in the client schema. Show `message` when you do not know the `view`.

## Record read refusals

By default, if the Site's record cannot serve an `analytics.rows.query` read, the host
refuses it with `409 invalid_request`, and `details.reason` names the state.
The host never answers that read from live Google, and never answers it with
an empty `200`. An immediate retry gets the same answer. Parse `details` with
`parseRecordReadRefusal` from `@gscdump/contracts`:

| `details.reason` | When | Other `details` |
| --- | --- | --- |
| `record_not_ready` | The Site has no synced data, or its Team catalog does not serve reads yet. | none |
| `range_not_synced` | The record lacks days inside the range that Google still serves. The record can lag `newestDateSynced`. | `missingStart`, `missingEnd` (`YYYY-MM-DD`) |

Both can carry the Site's `syncStatus`, `lastSyncAt` (Unix seconds),
`oldestDateSynced`, and `newestDateSynced`. A corrupted catalog fails as
retryable `503 internal_error` instead.

## Live Search Console reads

Set `source: "live"` with a date filter to read Google Search Console for the
registered host. Use `brandedClassification` as a grouping dimension or an
`equals` filter with `BRANDED` or `NON_BRANDED`. Google classifies queries
from 21 February 2026 for eligible top-level properties. Omit query filters
when using Google's brand classification.

Use `searchType: "webMultimodal"` for Google Lens, Circle to Search and image
uploads. Use page, date, country, or device for Web Multimodal.
Use Web, Image, Video, or News for Google brand classification.

For multiple countries or devices, send one OR group of exact
matches per dimension. The host sends them to Google as `filterLists`.

## Bing and Sitemap submission states

gscdump applies the Bing linking rules and the Sitemap submission rules itself.
A client renders the tag it receives and calls the Operation that tag names. It
never predicts write access, filters Sitemap candidates, or joins grant state.

`partner.users.indexing.bing.sites.list` (`GET /api/partner/v1/users/{userId}/indexing/bing/sites`)
returns the user's Bing grant and one state for each Site the user can see:

- `user_key` may call it for itself. `partner_key` may call it for a linked user and sees only its own Sites. Both need `indexing:read`.
- `?teamId=t_…` limits the list to one Team.
- `state._tag` is `collecting`, `verification-required`, `linkable`, `grant-required`, `reauthorization-required`, or `unavailable`.
- `collecting` carries a Sitemap view: `submitted`, `missing`, `awaiting-bing`, or `unknown`. `awaiting-bing` covers a submit in the last 72 hours that Bing does not list yet.
- `callerCanAct` says whether the caller may run the Operation the state names.

The Bing actions need `indexing:write`:

| Operation | Request | Result |
| --- | --- | --- |
| `partner.sites.indexing.bing.link.create` | `POST /sites/{siteId}/indexing/bing/link` | `linked` with the new Site state, `grant-required`, or `failed` |
| `partner.sites.indexing.bing.authorization.create` | `POST /sites/{siteId}/indexing/bing/authorization` with optional `returnUrl` and `browserChallenge` | `{ authorizeUrl, expiresAt }` |
| `partner.sites.indexing.bing.authorization.confirm` | `POST /sites/{siteId}/indexing/bing/authorization/confirm` with `handoff` and `browserVerifier` | `linked` with the new Site state, or `failed` |
| `partner.sites.indexing.bing.sitemaps.submit` | `POST /sites/{siteId}/indexing/bing/sitemaps` with optional `url` | `submitted` with the Sitemap view, or `failed` |

Only the Site owner's user credential may link or authorize Bing. Any other
caller gets `403 forbidden` with `details.reason` `site-owner-required`. A
`returnUrl` outside the allowed origins gets `400 invalid_request` with
`details.reason` `return-url-not-allowed`.

A credential a partner's server holds has no gscdump browser session to bind
the consent to. Bind it to your own browser session instead:

1. For each authorization, create a fresh verifier: 32 or more bytes from a
   cryptographically secure random source, encoded as 43 to 128 unreserved
   characters. Keep it in the session of the browser that starts the consent.
   Never reuse it, and never send it to the browser.
2. Send `browserChallenge`, the canonical unpadded base64url SHA-256 of the
   verifier (43 characters), and a `returnUrl` on your own allowed origin.
   With a challenge, any other `returnUrl` fails with `400 invalid_request` and
   `details.reason` `partner-return-url-required`.
3. After consent, gscdump returns the browser with `bing=confirm&handoff=<code>`.
   It has not stored the grant yet. Remove `handoff` from the URL before the
   page loads anything else.
4. From the session the browser returned to, call
   `partner.sites.indexing.bing.authorization.confirm` with `handoff` and that
   session's `browserVerifier`, then delete the verifier. gscdump then stores
   the grant and links the Site.

`browserChallenge` is optional for now. Without it, the consent completes
unbound, as before, and gscdump records the request. A later lifecycle step
will require it once no partner sends a request without it.

The handoff expires after 5 minutes and confirms once. `failed` with
`handoff-invalid` covers an unknown, spent, or expired handoff and a verifier
from another browser alike. A retryable failure means: start a new
authorization.

`partner.sites.sitemaps.submission.get` (`GET /sites/{siteId}/sitemaps/submission`,
`sitemaps:read`) names the Sitemap gscdump would submit to Google and what
blocks it: `listed`, `awaiting-google`, `ready`, `needs-write-access`,
`insufficient-permission`, `no-sitemap-found`, `not-checked`, or `unavailable`.
The two blocked states name the Google account whose grant submits: the caller,
or the Site owner with the email and name gscdump stores for them. It reads
gscdump's own record of the granted scopes and the property permission, and
makes no Google call. `partner.sites.sitemaps.submission.create` (`POST`, `sitemaps:write`, no
body) submits that Sitemap and returns `submitted` or `failed` with a reason.

## Rate limits and lifecycle signaling

The hosted policy is one atomic 60-second fixed-window counter per authenticated
principal and operation:

| Operation | Requests per 60 seconds |
| --- | ---: |
| `analytics.reports.detail.query` | 60 |
| `analytics.reports.query` | 60 |
| `analytics.rows.query` | 60 |
| `partner.sites.analysis.bundle.get` | 20 |
| `partner.sites.analysis.get` | 30 |
| `partner.sites.bing.data.get` | 60 |
| `partner.sites.bing.data.totals.get` | 60 |
| `partner.sites.canonical.mismatches.get` | 60 |
| `partner.sites.content.velocity.get` | 60 |
| `partner.sites.ctr.curve.get` | 30 |
| `partner.sites.dark.traffic.get` | 30 |
| `partner.sites.delete` | 20 |
| `partner.sites.device.gap.get` | 60 |
| `partner.sites.index.percent.get` | 30 |
| `partner.sites.indexing.bing.authorization.confirm` | 10 |
| `partner.sites.indexing.bing.authorization.create` | 10 |
| `partner.sites.indexing.bing.connection.get` | 60 |
| `partner.sites.indexing.bing.connection.verify` | 10 |
| `partner.sites.indexing.bing.evidence.list` | 60 |
| `partner.sites.indexing.bing.link.create` | 10 |
| `partner.sites.indexing.bing.sitemaps.submit` | 10 |
| `partner.sites.indexing.diagnostics.get` | 60 |
| `partner.sites.indexing.get` | 60 |
| `partner.sites.indexing.inspect.create` | 20 |
| `partner.sites.indexing.transitions.list` | 30 |
| `partner.sites.indexing.urls.list` | 60 |
| `partner.sites.indexing.watched.add` | 20 |
| `partner.sites.indexing.watched.list` | 60 |
| `partner.sites.indexing.watched.remove` | 20 |
| `partner.sites.keyword.breadth.get` | 30 |
| `partner.sites.keyword.sparklines.query` | 60 |
| `partner.sites.page.trend.get` | 60 |
| `partner.sites.permission.recover` | 10 |
| `partner.sites.position.distribution.get` | 60 |
| `partner.sites.query.trend.get` | 60 |
| `partner.sites.sitemaps.action.create` | 10 |
| `partner.sites.sitemaps.changes.get` | 60 |
| `partner.sites.sitemaps.export.get` | 20 |
| `partner.sites.sitemaps.get` | 60 |
| `partner.sites.sitemaps.membership.query` | 60 |
| `partner.sites.sitemaps.submission.create` | 10 |
| `partner.sites.sitemaps.submission.get` | 60 |
| `partner.sites.sitemaps.urls.get` | 60 |
| `partner.sites.team.update` | 30 |
| `partner.sites.top.association.get` | 120 |
| `partner.teams.catalog.bind` | 10 |
| `partner.teams.catalog.get` | 60 |
| `partner.teams.create` | 20 |
| `partner.teams.delete` | 20 |
| `partner.teams.members.add` | 30 |
| `partner.teams.members.list` | 60 |
| `partner.teams.members.remove` | 30 |
| `partner.teams.members.role.update` | 30 |
| `partner.teams.rename` | 20 |
| `partner.users.api_keys.create` | 10 |
| `partner.users.api_keys.list` | 60 |
| `partner.users.api_keys.revoke` | 20 |
| `partner.users.create` | 20 |
| `partner.users.delete` | 10 |
| `partner.users.entitlements.get` | 60 |
| `partner.users.indexing.bing.sites.list` | 60 |
| `partner.users.lifecycle.get` | 120 |
| `partner.users.sites.available.list` | 30 |
| `partner.users.sites.create` | 20 |
| `partner.users.sites.crosswalk.get` | 10 |
| `partner.users.sites.verify.create` | 10 |
| `partner.users.tokens.update` | 20 |
| `partner.users.verification.token.create` | 10 |
| `realtime.stream.head.get` | 120 |
| `realtime.tickets.create` | 30 |

Valid credentials consume quota after their static scope is accepted, including
resource-forbidden and failed domain attempts. Malformed requests, invalid keys,
and credentials without the static scope do not consume a principal counter.
Limiter-state failure is fail-closed as retryable `503 internal_error` with
`Retry-After: 5`.

Quota-evaluated responses carry `RateLimit-Policy` and `RateLimit` in the current
HTTPAPI Internet-Draft structured-field form. A rejected attempt returns
`429 rate_limited`; its `Retry-After` value is authoritative while the two
`RateLimit*` fields remain advisory. All v1 responses carry
`GSCdump-API-Version: 1.0`, `Cache-Control: private, no-store`, and
`Vary: Authorization`.

The current v1 descriptors declare no deprecation or sunset date.
Legacy routes have separate lifecycle metadata and usage telemetry. A future v1 deprecation must update
executable lifecycle metadata, generated artifacts, and its migration guide
first. Runtime signaling then uses the RFC 9745
`Deprecation: @<unix-seconds>` date form, a `rel="deprecation"` documentation
link, and an RFC 8594 `Sunset` only when removal is committed.

## Realtime identity and ticket exchange

The credential class determines the only stream a caller can receive:

- `user_key` → `user:{credential.userPublicId}`
- `partner_key` → `partner:{credential.partnerPublicId}`

The ticket request body is either `{}` or `{ "origin": "https://host" }`.
It MUST NOT accept a stream, user ID, partner ID, site IDs, filters, scopes, or
cursor. Dynamic subscriptions and partner-on-behalf-of-user sockets are not in
v1. `origin`, when present, is a canonical Origin (`scheme://host[:port]`) with
no credentials, path, query, or fragment and must match the credential's exact
registered allowlist entry.

For a browser connection, the consumer server keeps the long-lived credential
server-side, requests a ticket with the browser's exact registered Origin, and
returns only the short-lived ticket to the browser. The WebSocket upgrade
Origin MUST exactly match the ticket claim. An origin-less ticket is accepted
only for an upgrade that has no Origin header, which is the server-to-server
case.

Tickets use the exact compact format
`gscdump.ticket.v1.<base64url-payload>.<base64url-signature>`. The JSON payload
and HMAC-SHA-256 signature are base64url encoded without padding; the signature
covers the ASCII `gscdump.ticket.v1.<base64url-payload>` bytes. `iss` is
`https://gscdump.com`, `aud` is `https://gscdump.com/ws/v1`, and `iat`, `exp`,
and `connectionExpiresAt` are integer Unix seconds.

```ts
interface TicketClaims {
  v: 1
  iss: 'https://gscdump.com'
  aud: 'https://gscdump.com/ws/v1'
  kid: string
  jti: string
  iat: number
  exp: number
  connectionExpiresAt: number
  principalClass: 'user_key' | 'partner_key'
  principalPublicId: string
  streamId: `user:${string}` | `partner:${string}`
  origin: string | null
}
```

Tickets are single-use, valid for at most 60 seconds, and limited to 2 KiB.
The signed claims are frozen in the constants file; static API scopes and the
consumer's cache scope are intentionally not ticket claims. `jti` MUST contain
at least 128 bits of randomness and is consumed atomically by the target stream
object on upgrade. An `iat` at most five seconds in the future is tolerated for
issuer/verifier skew, but there is no tolerance after the hard `exp` and
`exp - iat` MUST NOT exceed 60 seconds. `connectionExpiresAt` is no later than
15 minutes after issue; the server closes the connection at that time even
though the ticket itself was consumed earlier.

The signing key ring contains a current key and, during rotation, one previous
key. Each signing key contains at least 32 random bytes. Mints always use the
current `kid`. Verification accepts the current and previous keys for 90
seconds after the last possible mint with the old key: the 60-second maximum
ticket lifetime plus a 30-second rollout margin. It then rejects the old or
unknown `kid`. The signing secret is independent from credential hashing and
other application secrets.

The browser opens the socket with these subprotocol tokens:

```ts
[
  'gscdump.v1',
  'gscdump.ticket.v1.<base64url-claims>.<base64url-signature>',
]
```

The server selects `gscdump.v1`; it never echoes the ticket token.
Ticket-bearing `Sec-WebSocket-Protocol` values MUST be redacted from logs. A
ticket never belongs in the URL or an authentication frame.

The ticket HTTP success `data` contains `socketUrl`, protocol `gscdump.v1`,
`protocolVersion: 1`, the compact `ticket`, RFC 3339 `expiresAt`, inferred
`head: { streamId, sequence }`, and `maxConnectionSeconds: 900`. The HTTP
response uses the standard success `meta`; it never returns the long-lived
credential.

## Stream and frame model

One Durable Object owns one exact principal stream. Its persisted sequence is
monotonic per stream. Sequence values are serialized as base-10 strings and
treated as opaque by clients, avoiding a future JSON safe-integer break. A
cursor is the stream ID plus the highest contiguous durable sequence whose
base envelope validated and whose required async effect completed. Delivery is
at least once; event `id` provides idempotent deduplication.

A client MUST ignore a frame field that it does not know, at every depth. A new
frame `type`, resync reason, or error code needs a new protocol version.

The base server frames are:

```ts
interface StreamCursor {
  streamId: string
  sequence: string // unsigned base-10 integer, opaque to consumers
}

interface HelloFrame {
  type: 'hello'
  protocolVersion: 1
  sdkVersion: string
  resume: StreamCursor | null
}

interface AckFrame {
  type: 'ack'
  cursor: StreamCursor
}

interface ReadyFrame {
  type: 'ready'
  protocolVersion: 1
  connectionId: string
  streamId: string
  head: StreamCursor
  replayFloor: StreamCursor
  limits: { maxBatchEvents: number, maxUnackedEvents: number }
  heartbeat: { ping: 'ping', pong: 'pong' }
  expiresAt: string
}

interface ResourceChange {
  type: string
  id: string
  kind: 'created' | 'updated' | 'deleted'
}

interface EventEnvelope {
  type: 'event'
  protocolVersion: 1
  eventVersion: number
  id: string
  name: string
  cursor: StreamCursor | null
  subject: { type: 'partner' | 'team' | 'user' | 'site', id: string }
  changes: ResourceChange[]
  occurredAt: string
  correlationId: string | null
  delivery: 'durable' | 'ephemeral'
  data: unknown
}
```

The initial public change vocabulary is `partner.user`, `partner.team`,
`user.sites`, `site.registration`, `site.lifecycle`, `site.analytics`,
`site.sitemaps`, `site.indexing`, and `site.auth`. The initial semantic event
registry is:

| Event name | Delivery | Base changes |
| --- | --- | --- |
| `user.lifecycle.changed` | Durable | `partner.user`, `user.sites` |
| `site.lifecycle.changed` | Durable | `site.lifecycle` |
| `site.lifecycle.progress` | Ephemeral | None |
| `site.analytics.ready` | Durable | `site.analytics`, `site.lifecycle` |
| `site.sitemaps.ready` | Durable | `site.sitemaps`, `site.lifecycle` |
| `site.indexing.ready` | Durable | `site.indexing`, `site.lifecycle` |
| `site.auth.failed` | Durable | `site.auth`, `site.lifecycle` |
| `site.lifecycle.failed` | Durable | `site.lifecycle` |
| `site.registration.changed` | Durable | `site.registration`, `user.sites` |

`batch` contains ordered `EventEnvelope` entries. Client frames are `hello`
with the last durably applied `StreamCursor` and cumulative `ack` with the
newest durably applied `StreamCursor`. Server frames are `ready`,
`replay.begin`, `replay.end`, `event`, `batch`, `resync.required`, and `error`.
`resync.required` carries a stable reason, affected public scope, and
`resumeAfter` cursor. No public resource revision or per-resource grant appears
in a frame; `eventVersion` versions only the named event's optional `data`
payload and is a positive integer. V1 resync reasons are `cursor_expired`,
`retention_gap`, `sequence_gap`, and `stream_mismatch`. V1 accepted-socket
error codes are `invalid_frame`, `protocol_mismatch`, `policy_violation`,
`overloaded`, and `internal_error`.

One semantic event can carry several `changes`. For example,
`site.analytics.ready` invalidates both `site.analytics` and `site.lifecycle`.
The base `changes` array defines the cache effects.
The optional `data` object is never authoritative state. The SDK strictly validates
the base envelope. For an unknown event name or unsupported known
`eventVersion`, it ignores `data`, applies every base change, and emits a
non-fatal upgrade advisory.

Durable events have a cursor, are replayed, and participate in cumulative ACK.
Ephemeral progress is a complete latest snapshot with `cursor: null` and an
empty `changes` array. It may be coalesced or dropped, is never replayed, and
does not advance the durable cursor.

The client MUST send `hello` within 10 seconds. A missing cursor means no safe
resume point and triggers resync. Otherwise the server replays every retained
event after the cursor, in order, before live delivery. If the cursor is older
than the replay window, the server sends `resync.required`; it never skips to
head silently. A stream mismatch or sequence gap also pauses application until
replay or resync establishes a contiguous cursor.

`GET /api/realtime/v1/stream/head` uses the authenticated credential to infer
the same stream and returns `head: { streamId, sequence }`. It accepts no stream
selector. It is the HTTP reconciliation and health seam, not a second event
transport; `replayFloor` is supplied by the accepted socket's `ready` frame.

For SSR, the consumer server captures this head before its primary-consistent
HTTP reads and serializes the resulting watermark with query state. After
hydration, `hello` resumes after that cursor, closing the read-to-socket gap.
A pure client entry with no watermark captures `ready.head`, performs the full
unsafe resync while event application is paused, and only then resumes after
the captured head.

Events tell clients which resources changed.
Clients fetch authoritative state separately.
The source mutation and a durable outbox record MUST commit together. Dispatch to
the stream is idempotent by event `id`. A delete, unlink, or transfer captures
the audience before and after mutation in the outbox and targets the union, so
both the old and new principal caches are invalidated after ownership changes.
Resolving audiences only after the mutation is incorrect because the old
relationship may already be gone.

## Replay, size, heartbeat, and lag bounds

| Constant | Frozen value | Reason |
| --- | ---: | --- |
| Replay age | 24 hours | Covers normal sleep, deploy, and short outage windows; events are still only invalidations |
| Replay count | 10,000 events per stream | Bounds a noisy tenant even inside 24 hours |
| Client frame | 16 KiB | `hello`, `ack`, and heartbeat need nowhere near platform limits |
| Durable event | 64 KiB | Keeps invalidations small and well below a Durable Object SQLite row limit |
| Ephemeral event | 16 KiB | Progress is a coalescible latest snapshot, not a data transport |
| Outbound frame/batch | 256 KiB | Bounds per-socket allocation and latency |
| Batch count | 20 events | Keeps replay responsive instead of building large frames |
| Hibernation attachment | 2 KiB | Stores only cursor/principal state |
| Heartbeat | `ping` every 25 seconds; stale after 75 seconds | Three missed heartbeats before reconnect |
| Soft ACK lag | 100 events or 1 MiB | Pause delivery and coalesce non-durable work |
| Hard ACK lag | 500 events or 4 MiB | Close with `1013`; reconnect must replay or resync |

Age and count limits both apply; pruning either limit advances
`replayFloor`. Count and byte thresholds use serialized durable event sizes.
The server pauses new delivery at the soft threshold. The stream may continue
to append events, so reaching the hard threshold closes the slow consumer
instead of growing per-connection state indefinitely.

Heartbeat payloads are the literal strings `ping` and `pong`, allowing a
Durable Object hibernation auto-response without waking application code.
Reconnect uses equal-jitter exponential backoff from 1 to 30 seconds. The
client obtains a new ticket for every new socket and rotates a healthy socket
30 seconds before its connection expiry. If the socket does not open within the
60-second life of its ticket, or `ready` does not arrive 10 seconds after it
opens, the client reports `handshake_timeout` and reconnects.

Accepted-socket close policy is stable:

| Code | Meaning | SDK action |
| ---: | --- | --- |
| `1000` | Normal/manual | Stop |
| `1002` | Malformed or incompatible protocol | Terminal until SDK update |
| `1008` | Stream/frame policy violation | Terminal |
| `1011` | Internal failure | Jittered reconnect with a fresh ticket |
| `1012` | Service restart/deploy | Jittered reconnect with a fresh ticket |
| `1013` | Overload or hard ACK lag | Honor `retryAfter`; replay or resync if below floor |
| `4001` | Maximum connection lifetime | Fresh ticket and cursor resume |
| `1001`, `1005`, `1006`, `1014`, `1015` | The network or a proxy ended the connection | Jittered reconnect with a fresh ticket |
| Any other | A refusal | Terminal |

A browser cannot send `1011` or another code of the server. The client closes a
socket that it replaces with `4000`.

A pre-acceptance browser upgrade failure is normally observable only as an
opaque error/`1006`. The SDK reports `upgrade_rejected`, discards that ticket,
and does not invent an auth, Origin, or replay diagnosis from unavailable HTTP
details. A JSON protocol error's optional `retryAfter` is an integer number of
seconds. All byte limits measure the UTF-8 serialized frame or envelope.

These application limits bound allocation and replay work per connection.
For platform limits, see Cloudflare's
[WebSocket guidance](https://developers.cloudflare.com/durable-objects/best-practices/websockets/),
[Durable Object limits](https://developers.cloudflare.com/durable-objects/platform/limits/),
and [Workers limits](https://developers.cloudflare.com/workers/platform/limits/).

## ACKs, rejected effects, and safe cache integration

An ACK confirms that the client applied a durable event.
For each durable event, the SDK MUST:

1. deduplicate by event `id` and cursor without advancing beyond an unapplied sequence;
2. await the required `applyEvent` effect;
3. persist the new cursor locally;
4. send the cumulative ACK;
5. notify observational listeners.

If `applyEvent` rejects, the SDK retains the previous cursor and sends no ACK.
It closes/reconnects and retries that sequence. After three failures of the
same event, it attempts the unsafe-resync procedure below. A rejected resync
also sends no ACK and surfaces a terminal integration error; it is never
converted into success by a `finally` block or fire-and-forget callback.

For `nuxt-use-query`, the host supplies the SDK with an opaque, host-owned
`cacheScope` epoch. It is local consumer state, not a ticket request field,
ticket claim, or server frame. Every known entry in `changes` maps to explicit
query keys, and the single required event effect awaits all of their
purge/invalidation and primary-backed reseed work. An unknown resource change
MUST purge its whole `subject` keyspace before ACK; it must not be ignored
because the installed consumer predates that resource. If the subject is
missing or cannot be mapped safely, the event is unsafe.

Unsafe resync MUST purge the entire opaque `cacheScope`, then primary-reseed
the authoritative queries needed by the mounted application. Only after that
promise resolves may the client adopt `resumeAfter` and reconnect/resume from
the advertised head. This is also the required response to `resync.required`,
an absent initial cursor, an unrecoverable event mapping, or an event apply
failure threshold.

The Nuxt bridge may use `useNuxtSubscription` for lifecycle/status exposure,
but the SDK's awaited apply/resync hooks own cursor advancement. A callback
that merely pushes an event into an asynchronous subscription queue is not a
completed effect and cannot authorize an ACK.

The `nuxt-use-query` bridge therefore needs promise-bearing effects:

- durable `ctx.push(raw)` serializes delivery and resolves only after its async
  `onMessage` work succeeds;
- `ctx.resync(request)` awaits async `onResync` and propagates rejection;
- whole-scope removal deletes inactive and active cached data without refetch,
  then only currently active views are primary-reseeded;
- invalidation rejects if any required active refresh settles in an error
  state;
- teardown or cache-scope rotation rejects queued work with `AbortError`
  instead of resolving it as applied.

The host rotates `cacheScope`, closes realtime, and removes the old
scope/cursor whenever principal or authorization changes. Its session payload
contains only opaque principal/cache scope, surface-aware proxy metadata,
ticket metadata, and the SSR watermark. It never includes a gscdump key.

An HTTP descriptor's `query`/`mutation` kind is independent of method. An
idempotent analytics `POST` query remains a `defineNuxtRpcQuery`, and its
validated canonical body participates automatically in the cache key and SSR
payload. It must not be modeled as a mutation merely because it uses `POST`.

## Internal RPC and storage revisions

Public v1 has no resource revision system. Internal service RPC DTOs and
persisted event envelopes instead carry mandatory integer `revision: 1`.
Writers emit only the current revision. During a rolling deploy, readers accept
the current and immediately previous revision; any other value fails with
`unsupported_internal_revision`. Because 1 is the first revision, revision-1
readers accept only 1; the previous-revision window begins with revision 2 and
never makes an unversioned or revision-0 payload valid.

Rollouts use expand/read/write/cleanup order:

1. deploy readers that accept old and new internal DTOs;
2. deploy writers that emit the new revision;
3. wait until no old writer or queued old payload remains;
4. remove old-read compatibility.

Durable Object SQLite schema migrations use an independent monotonically
increasing migration number. They are not the public protocol major or the
internal RPC revision. Destructive cleanup happens only after every deployed
reader is compatible with the expanded schema.

## Explicitly deferred

V1 does not add public configurable grants, per-resource revisions, dynamic
WebSocket filters, team/scoped credentials, arbitrary stream selection, or a
generic public operation passthrough. Any of these requires a new evidence-led
design; none should be pre-scaffolded into the first implementation.

Before removing legacy routes, verify the replacement in production and complete the consumer migration.
Record zero-use evidence for each predecessor route.
Browser checks must cover authenticated proxy reads and confirm that long-lived keys never reach browser payloads.
Production checks must also cover replay expiry, backpressure, and ticket-key rotation.
