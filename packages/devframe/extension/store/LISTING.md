# Chrome Web Store listing

The submission kit for the gscdump Chrome extension.
The listing strings come from `COPY.md` in the gscdump.com repository, under "Chrome Web Store listing". Change them there first, then copy them here.

## Package

Build the upload from `packages/devframe`:

```bash
pnpm run pack:extension
```

The command writes `dist-extension.zip`, with `manifest.json` at the root. The manifest version is the package version. Each upload needs a higher version than the last one.

The bundle loads no remote code. It reads only `https://gscdump.com`.

## Store listing tab

| Field | Value |
| --- | --- |
| Name (from the manifest) | gscdump: Search Console |
| Summary (from the manifest, 132-character limit) | Search Console clicks, impressions, and queries for the page in the current tab, from your gscdump Sites. |
| Category | Developer Tools |
| Language | English |
| Homepage URL | https://gscdump.com |
| Support URL | https://github.com/harlan-zw/gscdump/issues |
| Store icon | Inside the package: `icons/icon-128.png` |
| Screenshots (1280x800) | `screenshot-1-page-stats.png`, `screenshot-2-top-queries.png`, `screenshot-3-sign-in.png` |
| Small promo tile (440x280) | `promo-tile-440x280.png` |

**Description**

> See Google Search Console clicks, impressions, CTR, and position for the page in your current tab. The side panel reads them from your gscdump Sites.
>
> You need a gscdump.com account with a connected Site. gscdump syncs Google Search Console data, backfills up to 16 months of available history, and preserves your collected data for MCP, API, and SQL.
>
> Open a page on one of your Sites, then select the toolbar button. The panel compares the page's totals with the previous period. Select a metric to see its daily chart. The panel also lists the page's top search queries and marks Brand queries, with their share of clicks. It shows the page's Indexing Evidence too: Google's verdict, coverage state, and last crawl, from saved URL Inspections. Choose the last 7 days, 28 days, or 3 months. The panel follows the tab as you browse, or you can type a path.
>
> The extension uses your gscdump.com login and stores no API key. It sends a page's path and URL to gscdump.com only when the tab's host matches one of your Sites.
>
> Open source: the engine, CLI, and SDK are MIT licensed on GitHub.

The screenshots show **Example data** for a made-up Site, `trailnotes.example`. A fixture server answered the panel's reads. The panel and its styles are the real build.

## Privacy practices tab

**Single purpose**

> Show Google Search Console data from the user's gscdump Sites for the page in the current tab.

**Permission justifications**

| Permission | Justification |
| --- | --- |
| `sidePanel` | The extension shows its stats in the Chrome side panel. |
| `tabs` | The panel reads the active tab's address and title. The host selects the user's gscdump Site, and the URL selects the page to show. |
| Host permission `https://gscdump.com/*` | The panel reads the user's Sites and the page's Search Console data from gscdump.com with the user's gscdump.com login. |

**Remote code:** No, I am not using remote code.

**Data usage**

- Check **Web history**. The panel sends a page's path and URL to gscdump.com when the tab's host matches one of the user's Sites. It sends no other address.
- Leave the other data types unchecked. The extension collects no other data. It stores no credential: Chrome sends the existing gscdump.com login cookie.
- Check all three certifications: no sale to third parties, no use unrelated to the single purpose, and no use for credit decisions.

**Privacy policy URL:** https://gscdump.com/privacy

Publish only after the privacy policy describes the extension.

## Manual steps

1. Register a Chrome Web Store developer account and pay the one-time fee.
2. Select New item, then upload `dist-extension.zip`.
3. Fill the Store listing and Privacy practices tabs from this file.
4. Set Distribution to Public, then submit for review.
