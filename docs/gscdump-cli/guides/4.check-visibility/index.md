---
title: Check search visibility
description: Audit page overlap, inspect dated Google and Bing Indexing Evidence, and verify sitemap membership before changing URLs or publishing new pages.
navigation:
  title: Check visibility
---

# Check search visibility

Verify whether pages compete for the same queries, whether Search Engines crawled and indexed a URL, and whether your sitemaps list the expected paths. Keep Search Analytics rows, sitemap membership, Indexing Evidence, and Submission Receipts separate when diagnosing visibility issues.

## Three visibility checks

- **Page overlap**: run `gscdump analyze cannibalization` or `gscdump report pre-publish` to see which existing URLs already earn impressions for a topic before publishing a new page.
- **Google Indexing Evidence and sitemaps**: inspect URLs with `gscdump inspect` in Local mode, or read saved observations with `gscdump entities show`, `gscdump indexing summary`, and `gscdump indexing urls --status not_indexed` without spending inspection quota.
- **Cross-engine evidence**: read dated Bing observations with `gscdump bing inspect` beside Google observations while keeping each Search Engine's timestamp and verdict separate.

```bash
# Check query overlap across pages
gscdump analyze cannibalization --site example.com --period 90d --json

# Read saved URL inspections without spending Google quota
gscdump entities show https://example.com/blog/post --site example.com
gscdump indexing urls --site example.com --status not_indexed --json

# Refresh up to 10 hosted URL inspections (spends shared daily quota)
gscdump indexing inspect https://example.com/blog/post --site example.com --yes --json
```

## Visibility guides

| Guide | What you will finish |
| --- | --- |
| [Check page overlap before publishing](/gscdump-cli/guides/check-visibility/page-overlap) | Detect competing URLs for a query or topic using `cannibalization` and `pre-publish`. |
| [Check URL Indexing Evidence and sitemaps](/gscdump-cli/guides/check-visibility/indexing-evidence) | Inspect Google verdicts, check the Coverage ladder, verify sitemap membership, and manage Watched URLs. |
| [Compare Google and Bing Indexing Evidence](/gscdump-cli/guides/check-visibility/google-and-bing) | Read Google and Bing observations side by side without collapsing separate engine states. |

## References and next steps

See the [Commands reference](/gscdump-cli/api/commands) for `inspect`, `indexing`, `sitemaps`, and `entities` flags, and the [Bing reference](/gscdump-cli/api/bing) for Local and Hosted Bing commands. If clicks or impressions dropped on an already indexed page, move to [Investigate search traffic](/gscdump-cli/guides/investigate-traffic).
