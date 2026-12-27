# @gscdump/devframe

Search Console data for the page you are developing, in Vite DevTools, Nuxt DevTools, and any [devframe](https://devfra.me) hub.

The dock shows clicks, impressions, CTR, and average position for the page that is open in your app, with the change against the previous window, a daily chart, and the top queries. It follows client-side navigation. Type any path or URL to read another page.

The data comes from your gscdump [Hosted record](https://gscdump.com/?ref=npm-devframe), so the devtool makes no calls to Google.

```bash
npm install -D @gscdump/devframe
```

## Vite

Enable Vite DevTools and add the plugin:

```ts
// vite.config.ts
import { gscdump } from '@gscdump/devframe/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  devtools: true,
  plugins: [gscdump({ site: 'example.com' })],
})
```

`@gscdump/devframe/vite` needs `@vitejs/devtools` in the project.

## Nuxt

Nuxt DevTools 4 hosts the Search Console dock. Add the official Nuxt module:

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@gscdump/devframe/nuxt'],
  devtools: { enabled: true },
  gscdump: {
    site: 'example.com',
  },
})
```

Use Nuxt 4.5 or later and Nuxt DevTools 4:

```bash
pnpm add -D @gscdump/devframe @nuxt/devtools@^4.0.0-beta.3
```

The module runs during development only. Set `gscdump.enabled: false` to skip it.
If Nuxt DevTools is disabled, the module skips the dock too.
Credentials stay on the dev server. Never put them in public runtime config.

Setup guides: [Nuxt](https://gscdump.com/google-search-console/nuxt?ref=npm-devframe) and [Vite](https://gscdump.com/google-search-console/vite?ref=npm-devframe).

## Any devframe hub

`createGscdumpDevframe()` returns a devframe definition for any hub or adapter:

```ts
import { initHub } from '@devframes/hub/initiate'
import { createGscdumpDevframe } from '@gscdump/devframe'

const hub = initHub({
  base: '/__devframes/',
  devframes: [createGscdumpDevframe({ site: 'example.com' })],
})
```

## Credentials

The devtool reads with a Hosted credential. It looks in this order:

1. The `apiKey` option.
2. The `GSCDUMP_API_KEY` environment variable: a user API key from gscdump.com.
3. The CLI's Hosted login. Run `gscdump auth login --mode hosted` once.

The credential stays in the dev server process. The panel never receives it.

## Options

| Option | Default | Description |
| --- | --- | --- |
| `site` | The only Site | The Site to read: a Site ID, a Site URL, or its host. If the credential holds several Sites and `site` is not set, the panel asks you to pick one. |
| `apiKey` | See [Credentials](#credentials) | A gscdump user API key. |
| `apiRoot` | `GSCDUMP_API_ROOT`, then `https://gscdump.com/api` | The Hosted API root. |

## Pages and windows

Search Console stores a Site's pages by path. The devtool reads the path of the page in view, with its query string, and ignores the dev server's origin. Search Console matches a path exactly, so `/blog/` and `/blog` are different pages.

The window ends three days before today in Pacific time, because Google has not finalized newer days. The gscdump.com dashboard uses the same end. If the Hosted record ends earlier, the window ends on its last day. The comparison window is the same number of days just before it.

## Chrome extension

The same panel also builds as a Chrome side panel. It shows the stats for the page in the current tab, on your live site.

```bash
pnpm --filter @gscdump/devframe build:extension
```

1. Open `chrome://extensions` and turn on Developer mode.
2. Select Load unpacked, then select `packages/devframe/dist-extension`.
3. Sign in to gscdump.com in the same browser.
4. Open a page on one of your Sites, then select the extension's toolbar button.

The extension stores no API key. It reads your Sites with your gscdump.com login, and the tab's host selects the Site. It asks for `sidePanel`, `tabs` to read the current tab's address, and access to gscdump.com. It sends a page's path and URL to gscdump.com only when the tab's host matches one of your Sites.

The side panel adds two sections that the devtool does not have:

- **Indexing Evidence:** the page's saved URL Inspection, with Google's verdict, coverage state, and last crawl. It reads saved evidence only and spends no URL Inspection.
- **Brand split:** when the Site has Brand terms, the panel marks Brand queries and shows their share of the page's query clicks. A query is a Brand query when it contains a Brand term, ignoring case.

`pnpm --filter @gscdump/devframe pack:extension` builds `dist-extension.zip` for the Chrome Web Store. [extension/store/LISTING.md](https://github.com/harlan-zw/gscdump/blob/main/packages/devframe/extension/store/LISTING.md) holds the listing text, the privacy answers, and the store images.

## Coding agents

The `get-page-stats` function is also an MCP tool. When the host serves MCP (Vite DevTools does), a coding agent can read a page's clicks, impressions, CTR, position, and top queries while it changes the page.

## License

MIT
