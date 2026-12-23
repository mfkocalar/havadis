<div align="center">

<a href="https://havadis-news.vercel.app"><img src="docs/images/banner.png" alt="Havadis, daily security news for practitioners" width="100%"></a>

**[2.1.0 preview](CHANGELOG.md#210---2026-12-17)** · [Reader guide](#read-an-edition) · [Run locally](#quick-start)

[![Live site](https://img.shields.io/badge/live-havadis--news.vercel.app-2356cd?style=flat-square)](https://havadis-news.vercel.app)
[![CI](https://img.shields.io/github/actions/workflow/status/mfkocalar/havadis/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/mfkocalar/havadis/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-1c1917?style=flat-square)](LICENSE)
[![Next.js 16](https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs)](https://nextjs.org)
[![RSS + JSON Feed](https://img.shields.io/badge/feeds-RSS%20%2B%20JSON-2356cd?style=flat-square&logo=rss&logoColor=black)](#subscribe)

[Read the live edition →](https://havadis-news.vercel.app)

The screenshots and instructions below describe the 2.1.0 branch. The live site may show an earlier release.

</div>

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/screenshot-light.png">
  <img alt="Havadis in News view with a priority headline, vendor panel, topics, time range and newest stories" src="docs/images/screenshot-dark.png">
</picture>

Havadis brings together 80 curated cybersecurity feeds from national CERTs, government agencies, vendors, researchers and the security press. Related reports share a row. Open it to see the evidence, compare publishers and follow the original reporting.

## Read an edition

1. **Start with Morning Briefing.** Review up to five unread stories. Critical stories come first, followed by matches for your selected topics and vendors. Mark a story read to move through the briefing.
2. **Check What Changed.** The first visit saves a baseline in this browser. When the edition changes, this panel lists new stories and priority changes, newest first. Reloading the same edition keeps the comparison.
3. **Choose vendors.** Open **Vendor Advisories** at `/advisories` to follow CVE records from the public CVE List for the vendors you follow, with KEV, EPSS and CVSS signals (the vendor table is in [`src/lib/cve/vendors.ts`](src/lib/cve/vendors.ts)). **My vendors** on the home page counts the last 24 hours for your selection and links back to the advisories. Following a vendor leaves the general news feed intact.
4. **Scan the feed.** Use **News** for headlines or **Table** to compare signals. The lead story follows priority even when the list is sorted by publication time.

| Sort | What appears first |
| --- | --- |
| Latest (default) | Most recently published stories |
| Priority | Critical, High, then Normal. Within a band, topic order applies before source weight and freshness. |
| EPSS | Highest exploitation probability for the displayed CVE |
| CVSS | Highest severity score for the displayed CVE |

Unscored rows come last when sorting by a score. A missing signal means the evidence is unavailable. See the [priority rules](PRODUCT.md#positioning).

### Find a story

**Current edition** covers the last 24 hours of news and research and 72 hours of advisories, CERT, government and vendor notices. Narrow it to 1, 6, 12 or 24 hours. The [archive routes](docs/operations.md#edition-and-archive-routes) cover three or seven days, subject to publisher feed history. Ranges count back from **Updated**. Publication times switch from UTC to local time after the page loads.

Search titles, CVE IDs and publishers, including outlets under **Also reported by**. Save up to five searches. Use `/` to focus search, `j` and `k` to move between visible stories, `f` to flag and `r` to toggle read status. **Mark shown as read** applies to the filtered results.

No account is required. Flags, read marks, saved searches, vendor choices, display preferences and the last two editions’ story IDs, priorities and timestamps stay in the browser and are never sent to Havadis. Clearing site data removes them. Vercel Web Analytics counts page views using a request hash that is discarded after 24 hours.

## How it works

```mermaid
flowchart LR
  A[80 RSS/Atom feeds] --> B[Normalize and filter]
  B --> C[Classify and cluster]
  C --> D[Assess KEV, EPSS, SSVC and CVSS]
  D --> E[Cached edition]
  E --> F[News and feeds]
  L[Public CVE List] --> G[CVE records]
  B --> H[Available archive history]
```

The shared edition becomes eligible for refresh after 30 minutes ([`SNAPSHOT_REVALIDATE_SECONDS`](src/lib/snapshot.ts)). A request triggers regeneration. Source schedules and error backoff determine which publishers are polled. If regeneration fails, readers keep the last good edition. Check [source health](https://havadis-news.vercel.app/sources) or see the [operations guide](docs/operations.md).

## Subscribe

| Feed | RSS 2.0 | JSON Feed |
|------|---------|-----------|
| All stories | [`/feed.xml`](https://havadis-news.vercel.app/feed.xml) | [`/feed.json`](https://havadis-news.vercel.app/feed.json) |
| High and critical | [`/feed/high.xml`](https://havadis-news.vercel.app/feed/high.xml) | [`/feed/high.json`](https://havadis-news.vercel.app/feed/high.json) |
| Critical only | [`/feed/critical.xml`](https://havadis-news.vercel.app/feed/critical.xml) | [`/feed/critical.json`](https://havadis-news.vercel.app/feed/critical.json) |
| One section | `/feed/<section>.xml` | `/feed/<section>.json` |

Every item carries its section, importance, reason, CVE IDs and source. [`/feeds`](https://havadis-news.vercel.app/feeds) lists every endpoint.

```bash
curl -s https://havadis-news.vercel.app/feed/critical.json | jq '.items[] | {title, url, why: ._havadis.importance_reason}'
```

## Quick start

```bash
git clone https://github.com/mfkocalar/havadis.git && cd havadis
# For the 2.1.0 preview, run git switch feature/edition-home
npm ci
npm run dev                  # http://localhost:4000
npm run build && npm test    # tests read the production build
```

The default build fetches live feeds. For repeatable checks with sample news, use `npm run build:fixture && npm test`. See [testing](docs/operations.md#testing) for browser checks. Set `SITE_URL` to the public origin in production.

Vercel serves the app. The separate [Cloudflare collector pilot](ops/collector/README.md) is disabled by default. Local development needs no Cloudflare credentials.

**Stack:** Next.js 16 · React 19 · TypeScript · Tailwind CSS 4 · Upstash Redis · Vercel. Design tokens are in [DESIGN.md](DESIGN.md), and product principles in [PRODUCT.md](PRODUCT.md).

## Contributing

Bug reports and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first. To suggest a feed, open a [source request](https://github.com/mfkocalar/havadis/issues/new?template=source_request.yml). Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). Headlines and summaries belong to their publishers, and every story links to its original source.
