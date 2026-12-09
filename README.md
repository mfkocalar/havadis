<div align="center">

<a href="https://havadis-news.vercel.app"><img src="docs/images/banner.png" alt="Havadis: the day's security news, triaged by importance" width="100%"></a>

**A public, source-independent daily security newspaper for security practitioners.**<br>
80 curated feeds, deduplicated, scored and sorted into seven urgency-ordered sections. No accounts and no database. Page views are counted with Vercel Web Analytics, which uses no third-party cookies: a visit is counted with a hash created from the request, and that hash is discarded after 24 hours.

[![Live site](https://img.shields.io/badge/live-havadis--news.vercel.app-f97316?style=flat-square)](https://havadis-news.vercel.app)
[![CI](https://img.shields.io/github/actions/workflow/status/mfkocalar/havadis/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/mfkocalar/havadis/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-1c1917?style=flat-square)](LICENSE)
[![Next.js 16](https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs)](https://nextjs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![RSS + JSON Feed](https://img.shields.io/badge/feeds-RSS%20%2B%20JSON-facc15?style=flat-square&logo=rss&logoColor=black)](#subscribe)

[**Read today's edition**](https://havadis-news.vercel.app) · [Quick start](#quick-start) · [Subscribe](#subscribe) · [How it works](#how-it-works) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

</div>

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/screenshot-light.png">
  <img alt="The Havadis front page: an analyst console on a framed dark page: a topic rail, a count strip and one sortable story table with Critical and High edges and KEV, EPSS and CVSS columns" src="docs/images/screenshot-dark.png">
</picture>

## Why Havadis

Security news is scattered across vendor blogs, CERTs, government advisories and trade press, and the same story shows up five times. Havadis reads all of it every few minutes and prints **one front page**: each story once, sorted by how urgently you need to act, with the reason it was ranked that way printed next to it.

- 🔴 **Know what to act on today.** Every story is scored **Critical**, **High** or **Normal** by transparent rules (actively exploited, zero-day, CISA KEV, emergency patch, …), and the reason is shown.
- 🧭 **Seven sections.** Vulnerabilities, Advisories, Ransomware, Breaches, Threat Intelligence, Tools/Techniques and Industry/Policy, in urgency order.
- 🎯 **Exploitation signals in their own columns.** Each story's strongest CVE fills a KEV column (the date CISA added it to its Known Exploited Vulnerabilities catalog), an EPSS column (FIRST's exploitation probability) and a CVSS column (technical severity). CVE IDs link to NVD, and an opened row adds CISA's SSVC status ("Exploited · CISA SSVC" or "PoC public · CISA SSVC").
- 🧹 **One row per story.** The same story from several outlets appears once, led by the most trusted copy. The row shows "+N sources", and opening it lists the other outlets under "Also reported by" with a count of independent publishers.
- ⌨️ **Built for a fast morning pass.** Filter by importance or section, flag and mark read, and move with `j` / `k` / `f` / `r`. Everything stays in your browser.
- 📡 **Subscribe anywhere.** RSS 2.0 and JSON Feed for the whole page, by importance, or by section.
- ♿ **Accessible by default.** Light and dark themes, no meaning carried by colour alone, contrast gated in tests, 360px to 1440px.

<details>
<summary><b>Full feature reference</b></summary>


- **80 curated sources** (government, national and EU CERT advisories, vendor security advisories, threat-research labs, security research, enterprise security, threat intelligence, tech and executive news), fetched in parallel. One failing feed never takes the page down.
- **Source-type label** on every story (News, Research, Vendor, CERT, Government, Advisory), set per source in config.
- **Per-type lookback:** CERT, government, vendor and advisory items stay for 72 hours; news and research items for 24 hours. Low-cadence advisory feeds (CERT-EU, NCSC-UK) often have nothing inside the window on a given day, which is expected.
- **Story clustering:** copies of one story, matched by canonical URL, a shared subject CVE or similar headlines within 48 hours, each compared with the story's earliest copy, become one story, shown as one row in the story table. The most trusted copy leads (advisory or CERT, then research or vendor, then news; ties go to the earliest; a rewriter site never leads while another source has the story). The others are listed as "also reported by" with the number of independent publishers, where one publisher's several feeds count once and rewriter sites are not counted. Roundups (more than 3 named CVEs, or a roundup-shaped title such as a count of fixes or a dated "December 2026 Patch Tuesday" release) never join or lead a story, while a single-flaw story that mentions Patch Tuesday still clusters. A story keeps one id, from its earliest copy, as its RSS/JSON guid and its read/flag key. That id changes (so the item re-posts once in feed readers) only when the earliest copy leaves the lookback window or when a copy with an earlier publication time joins the story later and becomes its earliest copy.
- **Seven urgency-ordered sections:** Vulnerabilities, Advisories, Ransomware, Breaches, Threat Intelligence, Tools/Techniques, Industry/Policy. Classification is deterministic and keyword-based (see `src/lib/config/sections.ts`).
- **Ranking** within a section by source tier weight and recency.
- **Importance bands:** Critical is known exploitation (a CISA KEV listing from the last 30 days, or an authority saying the flaw is exploited), High is a strong signal (an older KEV listing, a public proof of concept, an EPSS probability of 10% or more, or CVSS 9.0 or higher), and Normal is everything else; Critical and High rows carry a one-sentence reason, shown when you open the row.
- **Source health:** each source on `/sources` shows one of five states: Healthy, Quiet (nothing new for longer than the feed's own usual gap), Backing off (the last fetch failed or was refused), Degraded (three failures in a row, or no success for 72 hours) or Unknown (no health record). Havadis never switches a source off by itself.
- **Privacy:** flags and read marks live in your own browser storage and are never sent to Havadis. Page views are counted with Vercel Web Analytics, which uses no third-party cookies; a visit is counted with a hash created from the request, and that hash is discarded after 24 hours.
- **CVE links:** every CVE ID a story names is a monospace link to its NVD entry, the strongest one in the story's sub line, and every visible one in the opened row's "CVEs in this story:" line followed by its signal tags, ending with "and N more" when the story names more CVEs than are shown (D-39).
- **Exploitation signals:** the KEV column shows "Exploited · KEV" with the date CISA added the CVE; the EPSS column shows the FIRST probability as a percent with a small bar, and "EPSS not yet scored" for a brand-new CVE (D-21); the CVSS column shows the base score. The opened row repeats the tags for every visible CVE and adds CISA's Vulnrichment SSVC status: "Exploited · CISA SSVC" for active exploitation and "PoC public · CISA SSVC" for a public proof of concept. SSVC is not shown for a KEV-listed CVE (the KEV tag already shows exploitation), and nothing is shown for "none" or for a CVE CISA has not assessed (D-19). When KEV, EPSS, SSVC or CVSS data is unavailable, stale or partial, a Data status section at the top of the page says so, for example "KEV data unavailable. Exploitation status may be missing."; the affected KEV or EPSS cell shows a dashed "KEV ?" or "EPSS ?", and the count of new KEV entries shows "?" (D-20). Nothing on the page ever says a CVE is safe or not exploited (D-03).
- **Client-side topic filter:** a topic rail with per-topic counts (one topic at a time, or All stories), which becomes one sideways-scrolling row on narrow screens. Filtering never triggers a network request.
- **Reader triage:** show All, High+ or Critical only, unread only or flagged only; flag or mark any story read, or mark everything shown as read. Choices and marks are kept in the browser's localStorage (marks for a week); nothing is sent to a server.
- **Keyboard triage:** `/` focuses search, `j` / `k` move to the next or previous visible story, `f` flags it and `r` marks it read (pressing the story's own Flag and Read buttons). Hidden or collapsed stories are skipped, and with "Unread only" on, `r` moves on to the next story. Shortcuts never fire in text fields or with a modifier key, and "Turn shortcuts off" in the keys line below the table disables them (WCAG 2.2 SC 2.1.4); that setting is kept in localStorage and survives "Reset filters".
- **Outbound feeds:** RSS 2.0 and JSON Feed for the whole front page, by importance, or by section (see [Subscribe](#subscribe)).
- **Freshness:** the console header shows when the snapshot was built ("Updated 14:05 UTC") with the source count, and each story its publication time; both switch to relative ages after load and tick every minute.
- **Triage layout:** one analyst console: a count strip (Critical, High, new KEV entries, stories in the last 24 hours), search, and one story table that sorts by importance, EPSS or CVSS, with one row per story and a detail row that opens in place. Dark is the default theme and a light theme follows the OS. Verified from 360px phones to 1440px desktops.


</details>

## Quick start

Requires a current Node.js LTS.

```bash
git clone https://github.com/mfkocalar/havadis.git
cd havadis
npm install
npm run dev        # http://localhost:4000
```

Production build:

```bash
npm run build
npm start
```

The build prerenders from live feeds, so it needs outbound network access, including to `www.cisa.gov` (KEV), `epss.empiricalsecurity.com` (EPSS) and `cveawg.mitre.org` (SSVC, the CVE Program record that carries CISA's Vulnrichment data).

## Subscribe

Other services and agents can subscribe to the front page. Every feed carries the same edition as the front page (24 hours for news and research, 72 hours for CERT, government, vendor and advisory items), newest first, is prerendered and refreshed every 15 minutes, needs no key, and allows cross-origin requests.

| Feed | RSS 2.0 | JSON Feed 1.1 |
|------|---------|---------------|
| All stories | [`/feed.xml`](https://havadis-news.vercel.app/feed.xml) | [`/feed.json`](https://havadis-news.vercel.app/feed.json) |
| High and critical | [`/feed/high.xml`](https://havadis-news.vercel.app/feed/high.xml) | [`/feed/high.json`](https://havadis-news.vercel.app/feed/high.json) |
| Critical only | [`/feed/critical.xml`](https://havadis-news.vercel.app/feed/critical.xml) | [`/feed/critical.json`](https://havadis-news.vercel.app/feed/critical.json) |
| One section | `/feed/<section>.xml` | `/feed/<section>.json` |

Section slugs: `vulnerabilities`, `advisories`, `ransomware`, `breaches`, `threat-intelligence`, `tools-techniques`, `industry-policy`.

Each item carries Havadis's triage fields: section, importance, importance reason, CVE IDs, source and source tier. JSON Feed items have them in a `_havadis` object; RSS items have them as `havadis:` namespaced elements and `<category>` tags. The site's HTML advertises the feeds via `<link rel="alternate">`, and [`/feeds`](https://havadis-news.vercel.app/feeds) lists every endpoint.

```bash
curl -s https://havadis-news.vercel.app/feed/critical.json | jq '.items[] | {title, url, why: ._havadis.importance_reason}'
```

## How it works

```
80 RSS/Atom feeds
   → fetchSource (validated redirects, size cap, per-source timeout)
   → normalize → per-source lookback (72h cert/government/vendor/advisory, 24h news/research) → subject CVEs
   → signals from KV, refreshed when due: CISA KEV (hourly check), FIRST EPSS (daily bulk file), CVE Program record per CVE (SSVC + CVSS, 6 h)
   → classify → cluster → importance → rank → group by section
   → one cached edition with its signals (src/lib/snapshot.ts, 900 s) → static, server-rendered page
```

The whole composed edition is cached once through Next's `unstable_cache` in `src/lib/snapshot.ts` (`getSnapshot`, `SNAPSHOT_REVALIDATE_SECONDS` = 900 seconds) and shared by every reader. Inside it each feed is fetched uncached, so a feed that fails during a refresh is missing from that edition until the next good refresh. A refresh that errors or composes zero articles keeps the previous edition, whose "Updated" time then shows its age. Parsing uses `rss-parser` on the fetched XML text. The front page is a static route. Client code is limited to the filters, triage controls, read and flag marks, and clocks; it receives only opaque article ids, closed enums, counts and timestamps, never feed text.

Exploitation signals are loaded inside the edition callback: `buildEdition` in `src/lib/pipeline/getFrontPage.ts` awaits `loadSignals` (`src/lib/enrichment/signals.ts`) before the stories are composed, so the edition carries its own signal snapshot and the page stays static. They live in the same Upstash store as feed health, read with one batched call and written back with at most one; with no store (previews, CI, local runs, or KV down) nothing is kept and each regeneration fetches them again. KEV: the CISA catalogue is validated, slimmed to each CVE's date added, due date and ransomware flag, kept in KV and re-checked by conditional GET at most once per `KEV_CHECK_INTERVAL_MS` (1 hour). EPSS: FIRST's daily bulk file from `epss.empiricalsecurity.com` is scanned in full and only the rows for the edition's CVEs are kept in KV as a watch set, where a CVE the file has no row for is recorded as such, so "EPSS not yet scored" is provable and never read as low; the file is downloaded again when the stored scores are more than 26 hours old or the edition has a CVE the watch set lacks, at most once an hour, and scores older than 36 hours read unavailable. SSVC and CVSS: one CVE Program record per CVE from `cveawg.mitre.org` answers both (CVSS from the CNA container first; SSVC from the CISA-ADP container, which carries CISA's Vulnrichment decision points); it is kept per CVE in KV and refreshed once it is older than `CVE_RECORD_TTL_MS` (6 hours). KEV-listed CVEs are looked up like the rest. At most `SSVC_MAX_LOOKUPS` (100) CVEs per edition are served, the first distinct subject CVEs in the order the ingested articles name them; the rest read unavailable, so on a Patch-Tuesday-sized day the Data status section says "CISA SSVC unavailable for some CVEs" and "CVSS unavailable for some CVEs", by design.

Failure policy, one sentence each. Edition: the last good edition is kept, and a cold build (or the first build after a cache-key bump) fails during a total feed outage while Vercel keeps the previous deployment live. Enrichment: a stale KEV map beats an empty one, otherwise KEV, EPSS and SSVC degrade to "unavailable", every article still renders, and unavailable is never shown as "not in KEV". The reasoning is written once in the header of `src/lib/snapshot.ts`.


## Configuration

| What | Where |
|------|-------|
| Sources, tiers and source types (adding or removing a source is a code change) | `src/lib/config/sources.ts` |
| Source registry fields (publisher, homepage, poll tier and reason, region, dates) and the removed-source and coverage-gap logs | `src/lib/config/sources.ts` and `src/lib/config/sourceLog.ts` |
| Source-type labels and lookback windows | `src/lib/config/sourceTypes.ts` |
| Source health policy (poll tier intervals, backoff caps, Degraded and Quiet thresholds, forced full fetch) | `src/lib/ingest/health.ts` |
| Health store (Upstash Redis keys, mode gate, command batching, failure logging) | `src/lib/state/kv.ts` |
| Crawler identity (User-Agent, public contact URL and opt-out channel) | `src/lib/config/crawler.ts` |
| Section keywords | `src/lib/config/sections.ts` |
| Ranking weights | `src/lib/config/ranking.ts` |
| KEV, EPSS and SSVC tunables (feed URLs, check intervals, freshness windows, lookup cap, size caps, timeouts) | `src/lib/enrichment/config.ts` |
| Importance rules (critical / high / normal) | `src/lib/importance/assess.ts` |

`SITE_URL` sets the public origin used for absolute links in feeds and metadata (e.g. `https://havadis-news.vercel.app`). It falls back to `http://localhost:4000`; set it in production. The crawler's contact URL points at this site's `/about` page.

## Development

| Command | What it does |
|---------|--------------|
| `npm run dev` | Start the development server |
| `npm run build` | Production build |
| `npm start` | Serve the production build |
| `npm run lint` | ESLint |
| `npm test` | Unit and production-page tests (build first: `npm run build && npm test`) |

### Testing

`npm test` runs hermetic tests plus production-build tests that read the last build in `.next`, so run `npm run build && npm test`. The static-route gate fails when `/` is no longer prerendered with a 900-second window, and fails with a stale-build message when any non-test file under `src/`, any file under `public/`, `next.config.ts`, `package.json`, `package-lock.json`, `tsconfig.json` or `postcss.config.mjs` is newer than `.next/BUILD_ID`. The route inventory fails when a built route, or a page or route file under `src/app`, has no row in `test/fixtures/routeTable.ts`. Enrichment tests run against a local fixture server on 127.0.0.1 and never call CISA, FIRST or MITRE. Live-network end-to-end tests are opt-in:

```bash
E2E=1 node --test src/lib/pipeline/frontpage.e2e.test.ts
```

Responsive layout is checked at six widths (360, 390, 768, 1024, 1280, 1440px) with Playwright. Playwright 1.65.0 is a pinned devDependency; install the browser once with `npx playwright install --only-shell chromium`. `npm run build:fixture` builds from the committed fixture edition (clean `.next`, no upstream request), and `npm run verify:viewports` runs the six-width check against it:

```bash
npx playwright install --only-shell chromium
npm run build:fixture
npm run verify:viewports
```

`HAVADIS_FIXTURE_EDITION=1` is honoured only in GitHub Actions or with `HAVADIS_FIXTURE_LOCAL=1`, which only the local npm scripts set, and is refused everywhere else (Vercel included). Never put either variable in a `.env` file or in the Vercel project settings.


## Design

The front page is an obsidian bulletin laid out as an analyst console for a fast morning triage pass: a near-black blue ground with a thin cyan frame, a topic rail beside one sortable story table, 4px corners, and colour used only where it means something (coral for Critical, blue for High, cyan for identity). UI-SPEC R3-0 records the per-section containers of D-07 as superseded. Type is Barlow for headings and reading and JetBrains Mono for IDs and figures, loaded through `next/font`. Dark is the default and a light theme follows the OS. Tokens and rules are documented in [`DESIGN.md`](DESIGN.md); the audience and product principles behind them are in [`PRODUCT.md`](PRODUCT.md). Contrast for every token pair is gated by `npm test` in both themes.

**Tech stack:** Next.js 16 (App Router, TypeScript), React 19, Tailwind CSS 4, `rss-parser`. Hosted on Vercel's Hobby plan with no database; a 5-minute uptime monitor, backed up by a GitHub Actions schedule, keeps the front page fresh.

## Deployment

Hosted on Vercel (Hobby) at https://havadis-news.vercel.app. Vercel's Git integration builds every push to `main` with `npm run build` for production and builds pull requests as preview deployments. A failed build is not published, so the previous deployment stays live.

Vercel regenerates an expired page only when a request arrives, and Hobby's own cron runs at most once a day. So the front page is warmed from outside: an UptimeRobot monitor requests `/` every 5 minutes (the primary warm-up), and `.github/workflows/warm-front-page.yml` requests `/` on a GitHub Actions schedule as a backup. GitHub schedules are best-effort and were measured delivering only about 1% of the 5-minute runs, so the monitor is the one that counts. Readers usually see an edition about 15 to 30 minutes old at most while the monitor is running, and older if requests are missed. Feeds are not warmed: they read the same cached edition as `/`, so a feed rebuild never crawls the sources, but a feed can still be stale until its first request after a quiet spell.

The monitor is a manual dependency outside this repository: keep it enabled, or the front page refreshes only on reader requests. GitHub also disables scheduled workflows in a public repository after 60 days without repository activity; re-enable the workflow on the Actions tab if that happens. A failed request is retried within the run and leaves a warning on every run, but the job fails only for a run that starts in the first five minutes of a UTC hour. During an outage, that sends at most about one failure email an hour, because GitHub's schedule delay can move a run into or out of that window.

Feed health (poll state, validators, backoff and each source's last good items) lives in Upstash Redis from the Vercel Marketplace (`KV_REST_API_URL`, `KV_REST_API_TOKEN`). Only production reads and writes it, under `prod:v1:` keys, in at most four commands per regeneration. Previews, CI and local runs have no health store: they fetch every source on every regeneration and show every status as Unknown on `/sources`. If the store is down or unconfigured, production does the same. To read production health locally without writing, set `HAVADIS_KV_READ=1`, `KV_REST_API_URL` and `KV_REST_API_READ_ONLY_TOKEN` in `.env.local`.

Set `SITE_URL=https://havadis-news.vercel.app` in the Vercel project's environment variables for Production and Preview; without it a production build fails (`siteUrl()` refuses to emit localhost URLs), and a preview falls back to `http://localhost:4000` links. The warm-up workflow's `SITE_URL`, the job-level `SITE_URL` in `.github/workflows/ci.yml`, the crawler's contact URL (`src/lib/config/crawler.ts`) and the host line baked into `src/app/opengraph-image.png` (re-render with `node scripts/render-brand-art.mjs og`) name the same host, and `npm test` checks that the workflow and the contact URL match, so update all of them if the domain changes.


## Contributing

Source suggestions, bug reports and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first; to suggest a feed, open a [source request](https://github.com/mfkocalar/havadis/issues/new?template=source_request.yml).

## Security

Please don't report vulnerabilities in public issues. See [SECURITY.md](SECURITY.md) for how to report one privately.

## License

[MIT](LICENSE). Headlines and summaries belong to their publishers; Havadis links every story to its original source.
