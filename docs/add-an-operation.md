# Add an operation

An operation is one call of the hosted v1 API. Its contract is in `@gscdump/contracts`.
The SDK method, the route catalog and the OpenAPI documents follow from it.

## A plain read

A plain read is a GET of one Site. It changes nothing and uses nothing up.
A user key and a partner key can call it.

It needs one file in this repository: `packages/contracts/src/v1/operations/<name>.ts`.

```ts
import type { SiteReadData } from '../define-site-read'
import { z } from 'zod'
import { defineSiteRead } from '../define-site-read'
import { dateRangeQuery, siteDataMeta } from '../operation-parts'

export const getClickShare = defineSiteRead({
  id: 'partner.sites.click.share.get',
  path: '/sites/{siteId}/click-share',
  scope: 'analytics:read',
  introduced: '10.1.0',
  query: dateRangeQuery,
  response: {
    pages: z.array(z.strictObject({ url: z.string(), clicks: z.number(), share: z.number() })),
    meta: siteDataMeta,
  },
  reads: 'site.analytics',
  docs: {
    summary: 'Get the click share of each Page',
    description: 'Returns the share of all clicks that each Page got in the window.',
    tags: ['Analytics'],
    example: {
      query: { startDate: '2026-06-01', endDate: '2026-06-28' },
      data: { pages: [], meta: { siteUrl: 'sc-domain:example.com', syncStatus: 'synced' } },
    },
  },
})

export type ClickShareV1 = SiteReadData<typeof getClickShare>
```

- The name of the export is the name of the SDK method.
- The name, the ID and the path must be its own. The script refuses a read that shares one, and names both files.
- `query` is `null` when the read takes no input.
- `response` is the data. `defineSiteRead` adds the envelope, the errors, the credentials and the headers.
- The server must send exactly these fields. A client accepts new ones.
- `operation-parts.ts` has the schemas that more than one operation uses, such as `calendarDate` and `pagination`.
- Every input has a description. See [Words for an input](#words-for-an-input).
- An exported type is public in `@gscdump/contracts/v1/http`. A schema in this file is not.

Then write the generated files, and check:

```bash
pnpm generate
pnpm test:contracts
```

`pnpm generate` writes the contract files and the operation list of the CLI Skill. It builds what it needs.
Commit the generated files too. CI fails when one is out of date.
`pnpm typecheck` needs every package built. Run `pnpm --filter "./packages/*" run build` before it.
The host then needs its own files, in `gscdump.com`.

## Words for an input

The OpenAPI documents and `gscdump api <operation> --schema` show these words. A person or an agent reads them before a call.
A test fails for a query, path, header or body input without a description.

```ts
const query = z.strictObject({
  limit: z.coerce.number().int().min(1).max(500).optional().describe('Maximum rows to return (1 to 500, default 100).'),
})
```

- Say what the input does, then the default, then the trap if there is one.
- Take it from the code of the server, and not from the name of the input.
- If the server ignores the input, write that. Then open an issue, because the name misleads.
- If two operations have the same input, describe it once in `operation-parts.ts` or `input-words.ts`.
- Use the words of the MCP tool for the same input.

An object that a caller copies from an earlier answer needs one description for the whole object.

## Any other operation

Define it in `packages/contracts/src/v1/operations.ts` with `defineHttpOperation`.
That file says why each GET of one Site in it is not a plain read.
Do not add an option to `defineSiteRead` for one operation.

Every operation says what it can use up in `spends`, also when that happens later. Write `null` for nothing.

| `spends` | What a call can use up |
| --- | --- |
| `sites` | A place in the Sites allowance of a Billing owner |
| `url-inspections` | URL Inspections of the month, and the daily quota of Google |
| `indexnow-urls` | URLs that a Site can send with IndexNow in a day |
| `google-submissions` | URLs that a Site can send to the Google Indexing API in a day |

The OpenAPI documents show it as `x-gscdump-spends`. `gscdump api` asks before such a call.

A lost answer does not say whether the call used something up. So an operation that spends does not compile until it says one of these:

- `repeat: 'idempotency-key'`: the body has an `idempotencyKey`, and the server answers a repeat with the first result.
- `repeat: 'same-state'`: the call sets a state, and the second call finds it set.
- `idempotent: false` and `retry: 'never'`: the server cannot recognise a repeat, as for a new URL Inspection.

Read the code of the server before you choose.

## An operation that exists

Its ID, path, scopes and fields are public. Do not rename or remove one.
A new optional input or a new field is safe. See [Hosted API v1 contract](./hosted-api-v1.md).
