<div align="center">

<a href="https://havadis-news.vercel.app"><img src="docs/images/banner.png" alt="Havadis: the day's security news, triaged by importance" width="100%"></a>

### The day's security news on one page, sorted by what to act on first.

[![Live site](https://img.shields.io/badge/live-havadis--news.vercel.app-f97316?style=flat-square)](https://havadis-news.vercel.app)
[![CI](https://img.shields.io/github/actions/workflow/status/mfkocalar/havadis/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/mfkocalar/havadis/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-1c1917?style=flat-square)](LICENSE)
[![Next.js 16](https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs)](https://nextjs.org)
[![RSS + JSON Feed](https://img.shields.io/badge/feeds-RSS%20%2B%20JSON-facc15?style=flat-square&logo=rss&logoColor=black)](#subscribe)

[**Read today's edition →**](https://havadis-news.vercel.app)

</div>

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/screenshot-light.png">
  <img alt="The Havadis front page: a topic rail, a count strip and one sortable story table with Critical and High edges and KEV, EPSS and CVSS columns" src="docs/images/screenshot-dark.png">
</picture>

Havadis reads 80 curated feeds every few minutes and prints one front page. Sources include government and national CERTs, vendor advisories, research labs and the security press. Each story appears once and is ranked by real exploitation evidence. The reason for its rank is shown next to it.

## Features

<table>
<tr>
<td width="33%" valign="top">

**🔴 Know what to act on**<br>
Each story is rated **Critical**, **High** or **Normal** from CISA KEV, EPSS, SSVC, CVSS and authority claims. Raised stories show one sentence explaining why.

</td>
<td width="33%" valign="top">

**🧹 One row per story**<br>
When several outlets cover the same story, it appears once. The most trusted copy leads, and the row shows how many independent publishers reported it.

</td>
<td width="33%" valign="top">

**🎯 Signals kept apart**<br>
KEV (known exploitation), EPSS (exploitation probability) and CVSS (severity) each get their own column. A missing signal shows as unavailable, never as safe.

</td>
</tr>
<tr>
<td valign="top">

**🩺 Source health in public**<br>
[`/sources`](https://havadis-news.vercel.app/sources) shows each feed as Healthy, Quiet, Backing off, Degraded or Unknown. Havadis never switches a feed off on its own.

</td>
<td valign="top">

**⌨️ Fast morning triage**<br>
Filter by topic or importance, then search, flag and mark stories read. A source search matches both the lead outlet and outlets listed under **Also reported by**. Keyboard shortcuts: `j` `k` `f` `r` `/`. Flags and read marks are never sent to Havadis. Choose **Save search** to keep a query in your browser and reuse it on later editions.

</td>
<td valign="top">

**📡 Subscribe anywhere**<br>
RSS 2.0 and JSON Feed for the whole page, by importance or by section. No key is needed, and other sites can request the feeds directly (CORS is open).

</td>
</tr>
</table>

No accounts and no database. Page views are counted with Vercel Web Analytics. It uses no third-party cookies: each visit is counted with a hash made from the request, and the hash is discarded after 24 hours.

## How it works

```mermaid
flowchart LR
  A[80 RSS/Atom feeds] --> B[Fetch and normalize]
  B --> C[KEV · EPSS · SSVC · CVSS]
  C --> D[Classify → cluster → rank]
  D --> E[(Cached edition<br>every 15 min)]
  E --> F[Static page + feeds]
```

The whole edition is built once and cached for 15 minutes (`SNAPSHOT_REVALIDATE_SECONDS` in `src/lib/snapshot.ts`), and every reader gets the same cached copy. If a refresh fails, the previous good edition stays up. For the full pipeline, configuration, tests and deployment, see [docs/operations.md](docs/operations.md).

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
npm install
npm run dev                  # http://localhost:4000
npm run build && npm test    # tests read the production build
```

The build fetches live feeds, so it needs network access. In production, set `SITE_URL` to the public origin.

**Stack:** Next.js 16 · React 19 · TypeScript · Tailwind CSS 4 · Upstash Redis · Vercel. Design tokens are in [DESIGN.md](DESIGN.md), and product principles in [PRODUCT.md](PRODUCT.md).

## Roadmap

See the [public roadmap](ROADMAP.md) for current priorities, planned technology tracking and changes, and the conditions for a future team edition.

## Contributing

Bug reports and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first. To suggest a feed, open a [source request](https://github.com/mfkocalar/havadis/issues/new?template=source_request.yml). Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). Headlines and summaries belong to their publishers, and every story links to its original source.
