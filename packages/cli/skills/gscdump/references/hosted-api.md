<!-- Written by packages/cli/test/hosted-commands.test.ts. Run `pnpm --filter @gscdump/cli generate` to write it again. -->

# Hosted API operations

`gscdump api <operation>` calls one operation of the hosted API and prints its JSON. It needs Hosted mode.
Use a named command when there is one. Use this table when there is none.

- Run `gscdump api <operation> --schema` first. It prints the options, the scopes, and an example.
- Pass `--site` for an operation of one Site. The CLI fills in your user ID.
- `--all` reads every page of a list that has pages. Each page is one line of JSON.
- An operation that changes something, or that can use something up, needs `--yes`. Get the user's consent first.

## Need `--yes`

| Operation | What it does | Effect |
| --- | --- | --- |
| `partner.sites.annotations.create` | Create a custom Site annotation | changes data |
| `partner.sites.annotations.delete` | Delete a custom Site annotation | changes data |
| `partner.sites.annotations.update` | Update a custom Site annotation | changes data |
| `partner.sites.delete` | Delete a site registration | changes data |
| `partner.sites.indexing.bing.authorization.confirm` | Confirm a partner Bing authorization | changes data |
| `partner.sites.indexing.bing.authorization.create` | Authorize Bing for a Site | changes data |
| `partner.sites.indexing.bing.connection.verify` | Check Bing Site verification | changes data |
| `partner.sites.indexing.bing.link.create` | Link a Site to Bing | changes data |
| `partner.sites.indexing.bing.sitemaps.submit` | Submit a Sitemap to Bing | changes data |
| `partner.sites.indexing.indexnow.automatic_sending.update` | Turn IndexNow automatic sending on or off | changes data, can use up IndexNow URLs |
| `partner.sites.indexing.indexnow.connection.configure` | Configure IndexNow connection | changes data |
| `partner.sites.indexing.indexnow.connection.switch_host` | Switch IndexNow host | changes data |
| `partner.sites.indexing.indexnow.connection.verify` | Verify IndexNow key file | changes data |
| `partner.sites.indexing.indexnow.submissions.create` | Submit IndexNow change notifications | changes data, can use up IndexNow URLs |
| `partner.sites.indexing.inspect.create` | Inspect URLs on demand | changes data, can use up URL Inspections |
| `partner.sites.indexing.watched.add` | Add Watched URLs | changes data, can use up URL Inspections |
| `partner.sites.indexing.watched.remove` | Remove Watched URLs | changes data |
| `partner.sites.permission.recover` | Re-check and recover site permission | changes data |
| `partner.sites.platform_properties.attach` | Attach a platform property | changes data |
| `partner.sites.platform_properties.detach` | Detach a platform property | changes data |
| `partner.sites.platform_properties.update` | Change platform property Sync | changes data |
| `partner.sites.sitemaps.action.create` | Run a sitemap action | changes data |
| `partner.sites.sitemaps.submission.create` | Submit a Sitemap to Google | changes data |
| `partner.users.sites.create` | Register a site | changes data, can use up a Site of your Site allowance |
| `partner.users.sites.verify.create` | Add and verify a site | changes data |
| `realtime.tickets.create` | Create a realtime ticket | changes data |

## Reads

They change nothing.

| Operation | What it does |
| --- | --- |
| `analytics.fleet.summary.query` | Query search analytics across a Fleet of Sites |
| `analytics.reports.detail.query` | Query analytics report detail |
| `analytics.reports.query` | Query an analytics report |
| `analytics.reports.run` | Run a retained search evidence report |
| `analytics.rows.query` | Query analytics rows |
| `analytics.sql.query` | Run read-only DuckDB SQL against a Site record |
| `analytics.sql.schema` | List SQL tables, columns, and macros for a Site |
| `partner.sites.analysis.bundle.get` | Run an analysis bundle |
| `partner.sites.analysis.get` | Run an analysis preset |
| `partner.sites.analytics.coverage.get` | Get recorded analytics coverage |
| `partner.sites.annotations.list` | List custom Site annotations |
| `partner.sites.bing.data.get` | Read Bing search data |
| `partner.sites.bing.data.totals.get` | Read ranked Bing keyword or Page totals |
| `partner.sites.canonical.mismatches.get` | List canonical mismatches |
| `partner.sites.chart_annotations.list` | List chart annotations |
| `partner.sites.content.velocity.get` | Get content velocity |
| `partner.sites.ctr.curve.get` | Get CTR curve and outliers |
| `partner.sites.dark.traffic.get` | Get dark traffic breakdown |
| `partner.sites.device.gap.get` | Get desktop/mobile gap |
| `partner.sites.generative_ai.coverage.get` | Get saved generative AI coverage |
| `partner.sites.generative_ai.get` | Get generative AI performance |
| `partner.sites.index.percent.get` | Get sitemap index-percent |
| `partner.sites.indexing.bing.connection.get` | Get Bing connection |
| `partner.sites.indexing.bing.evidence.list` | List Bing Indexing Evidence |
| `partner.sites.indexing.diagnostics.get` | Get indexing diagnostics |
| `partner.sites.indexing.get` | Get site indexing summary |
| `partner.sites.indexing.google.submissions.list` | List Google Indexing API Submission Receipts |
| `partner.sites.indexing.indexnow.connection.get` | Get IndexNow connection |
| `partner.sites.indexing.indexnow.submissions.list` | List IndexNow Submission Receipts |
| `partner.sites.indexing.submissions.outcomes.list` | List Submission outcomes |
| `partner.sites.indexing.submissions.summary.get` | Summarize Submissions |
| `partner.sites.indexing.transitions.list` | List observed indexing transitions |
| `partner.sites.indexing.urls.list` | List indexed URLs |
| `partner.sites.indexing.watched.list` | List Watched URLs |
| `partner.sites.keyword.breadth.get` | Get keyword breadth |
| `partner.sites.keyword.sparklines.query` | Query keyword sparklines |
| `partner.sites.page.trend.get` | Get unique-page trend |
| `partner.sites.platform_properties.available.list` | List available platform properties |
| `partner.sites.platform_properties.coverage.get` | Get saved platform dates |
| `partner.sites.platform_properties.list` | List attached platform properties |
| `partner.sites.platform_properties.performance.get` | Get live platform performance |
| `partner.sites.platform_properties.sql.query` | Query saved platform dates |
| `partner.sites.position.distribution.get` | Get position distribution |
| `partner.sites.query.trend.get` | Get unique-query trend |
| `partner.sites.record_export.file.get` | Download a Site record export file |
| `partner.sites.record_export.get` | Get a Site record export manifest |
| `partner.sites.sitemaps.changes.get` | Get sitemap URL changes |
| `partner.sites.sitemaps.export.get` | Get sitemap bulk export |
| `partner.sites.sitemaps.get` | Get sitemap snapshot |
| `partner.sites.sitemaps.inspect` | Inspect a Sitemap |
| `partner.sites.sitemaps.membership.query` | Query sitemap membership |
| `partner.sites.sitemaps.submission.get` | Get Sitemap submission |
| `partner.sites.sitemaps.urls.get` | List sitemap URLs |
| `partner.sites.top.association.get` | Get top association |
| `partner.users.entitlements.get` | Get user entitlements |
| `partner.users.indexing.bing.sites.list` | List Bing state for every Site |
| `partner.users.indexing.indexnow.sites.list` | List IndexNow state for every Site |
| `partner.users.lifecycle.get` | Get user lifecycle |
| `partner.users.sites.available.list` | List available Search Console properties |
| `partner.users.sites.crosswalk.get` | Get the site int-id crosswalk |
| `partner.users.verification.token.create` | Create a site verification token |
| `realtime.stream.head.get` | Get the inferred stream head |
