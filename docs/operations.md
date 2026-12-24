# Havadis operations guide

How the edition is built, configured, tested and deployed. The [README](../README.md) is the short overview.

## How it works

```
29 RSS/Atom feeds
   → fetchSource (validated redirects, size cap, per-source timeout)
   → normalize → per-source lookback (72h cert/government/vendor/advisory, 24h news/research) → subject CVEs
   → classify → cluster
   → order the subject CVEs for lookup (claim, authority, corroboration, fan-out, recency)
   → signals from KV, refreshed when due: CISA KEV (hourly check), FIRST EPSS (daily bulk file), CVE Program record per CVE (SSVC + CVSS, 6 h)
   → importance → rank → group by section
   → one cached edition with its signals (src/lib/snapshot.ts, 1800 s) → static, server-rendered page
```

The shared edition uses Next’s `unstable_cache` in [snapshot.ts](../src/lib/snapshot.ts). After 1800 seconds, a request can trigger regeneration. The Updated time records when Havadis composed the edition. Each story uses the publisher’s timestamp. The ingest window excludes timestamps later than the edition.

With production state available, P0 sources are eligible at each refresh. P1, P2 and P3 use nominal intervals of about one, three and twelve hours. Jitter, retry deadlines and request timing affect actual polling. The [ingest pipeline](../src/lib/ingest/runIngest.ts) uses validators and can reuse last-good items on a skipped check, a 304 or a failed fetch. It reapplies time windows before display. Without a readable store, the normal ingest path attempts all enabled sources and reports unknown health. A single failure can then leave that source absent.

Exploitation signals are loaded inside the edition callback: `buildEdition` in `src/lib/pipeline/getFrontPage.ts` awaits `loadSignals` (`src/lib/enrichment/signals.ts`) before the stories are composed, so the edition carries its own signal snapshot and the page stays static. They live in the same Upstash store as feed health, read with one batched call and written back with at most one; with no store (previews, CI, local runs, or KV down) nothing is kept and each regeneration fetches them again. KEV: the CISA catalogue is validated, slimmed to each CVE's date added, due date and ransomware flag, kept in KV and re-checked by conditional GET at most once per `KEV_CHECK_INTERVAL_MS` (1 hour). EPSS: FIRST's daily bulk file from `epss.empiricalsecurity.com` is scanned in full and only the rows for the edition's CVEs are kept in KV as a watch set, where a CVE the file has no row for is recorded as such, so "EPSS not yet scored" is provable and never read as low; the file is downloaded again when the stored scores are more than 26 hours old or the edition has a CVE the watch set lacks, at most once an hour, and scores older than 36 hours read unavailable. SSVC and CVSS: one CVE Program record per CVE from `cveawg.mitre.org` answers both (CVSS from the CNA container first; SSVC from the CISA-ADP container, which carries CISA's Vulnrichment decision points); it is kept per CVE in KV and refreshed once it is older than `CVE_RECORD_TTL_MS` (6 hours). KEV-listed CVEs are looked up like the rest. At most `SSVC_MAX_LOOKUPS` (100) CVEs per edition are looked up, in the priority order `orderCvesForLookup` in `src/lib/enrichment/lookupOrder.ts` computes from the clustered stories before any lookup. The key order is: an exploitation or zero-day claim first (an authority claim before a news claim), then source authority, then corroboration by independent publishers, then fewer CVEs per story, then recency, with the CVE id as the final tiebreak (a CVE named by several stories keeps its best story's key). KEV status is not an input, because KEV arrives in the same single read as everything else. The rest read unavailable, never low, and on a crowded day the Data status section says how many and why, for example "37 of 137 CVEs were not looked up because of the lookup limit; SSVC and CVSS are unavailable for them." The generic "unavailable for some CVEs" lines appear only when more CVEs failed than the limit explains.

Failure policy, one sentence each. Edition: the last good edition is kept, and a cold build (or the first build after a cache-key bump) fails during a total feed outage while Vercel keeps the previous deployment live. Enrichment: a stale KEV map beats an empty one, otherwise KEV, EPSS and SSVC degrade to "unavailable", every article still renders, and unavailable is never shown as "not in KEV". The reasoning is written once in the header of `src/lib/snapshot.ts`.

## Edition and archive routes

| Route | Data and checks |
| --- | --- |
| `/` | Latest sorts by publication time. Check that the lead still follows priority. Morning Briefing and What Changed use browser state. |
| `/advisories` | CVE rows load from `/advisories/cves/[day]` (CDN-cached); the vendor table is `src/lib/cve/vendors.ts`. Check vendor selection and filters across reloads. |
| `/archive/3d`, `/archive/7d` | Statically generated ranges combine current stories with older items from the same snapshot. Check that no known cluster member appears twice. |
| `/sources` | Feed health reflects the available source records. Unknown is expected on ordinary previews. |
| `/feeds`, `/about` | Feed directory and reader documentation. The XML and JSON endpoints serve the current edition. |

The archive retains available older headlines within 168 hours, strips summaries and mentioned CVEs from those records, and respects publisher history and per-source caps. Stored item records are bounded to 64 KiB per source. A feed that rotates items out can shorten the visible history. Archive scores reuse the current enrichment snapshot. An older CVE can lack a score. Archive navigation leaves the home page comparison baseline intact.

The first visible home visit saves story IDs and priorities with the edition timestamp. A later edition moves that snapshot into the previous slot. A reload of the same edition preserves the comparison. To test, open the same origin across two distinct editions. Different preview hostnames have separate browser storage.

### Cloudflare pilot

The hourly freshness trigger described below is separate from the [experimental collector](../ops/collector/README.md). Leave `HAVADIS_COLLECTOR_URLS` unset for ordinary deployments. Only a Vercel Preview with this variable set reads the five signed R2 objects. It uses a separate cache key. Missing coverage, malformed data, groups older than 15 minutes or empty editions reject the refresh. Remove the variable and redeploy that preview to return to direct collection. Production ignores the variable. See the [pilot measurements](../ops/collector/benchmark.md) for limitations.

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

## Change history

Havadis keeps 90 days of story and CVE change history in the existing Upstash database.

### Storage decision

Approved layout: hash-hsetex

The maintainer approved this layout on 2026-12-21 because it is the cheapest, writes the TTL atomically, and Redis 8.4 supports it.

Key families, each under the `KV_NAMESPACE` prefix:

| Key | Type | Content |
|-----|------|---------|
| `h:meta` | string | JSON with the schema version and the time history began |
| `h:i` | hash | One field per story, keyed by the 12-character story id |
| `h:c` | hash | One field per CVE, keyed by the CVE id |
| `h:ev:<YYYYMMDD>` | hash | One field per event, keyed by the 16-hex event id, one key per UTC day |

State expires after 90 days: HSETEX sets a 7,776,000 second TTL on each field it writes. Event day buckets are written with HSETEX too, with a 91-day TTL (7,862,400 seconds) on each event, so a write and its expiry can never come apart. `h:meta` has no TTL, because it records when history began.

A regeneration sends 7 history reads and up to 3 writes, so 7 to 10 commands. At 3,795 regenerations a month that is 26,565 to 37,950 commands, 5.3% to 7.6% of the 500,000-command Free allotment. With the existing 5 to 6 commands per regeneration the total is 45,540 to 60,720 a month, 9.1% to 12.1% of the allotment.

### Where history is written

Only production writes the history keys (`src/lib/history/record-history.ts` through the store in `src/lib/state/kv.ts`). A Vercel preview uses no store, so its Briefing shows "History unavailable right now. Change marks are paused." CI and fixture builds also use no store and show the fixture history instead. A history failure never blocks publishing: the edition goes out with the unavailable line and the next regeneration tries again. The log then carries one fixed `kv {"op":"history","class":...}` line and no id or value.

The first production regeneration is the first time HSETEX runs against the real database (the layout probe skipped the write test). If it errors, the page still publishes, no `h:meta` is written, history stays in the baseline state and the next regeneration retries; the log shows `kv {"op":"history","class":"other"}`.

### The baseline rule

The first run, and the first run after the history keys are wiped, records state only: no change events are written and the Briefing says "History since <date>", the day the baseline was recorded. Marks appear for changes observed after that day, never for the stories that were already there.

### CVE record changes and daily brief

The collector compares published and rejected records before the seven-day advisory filter. A first comparison of an older record establishes its baseline. The history writer combines news and collector evidence, writes events before state and only then allows the release cursor to advance. On failure check history availability and retry the release. The same event ID survives retries. The raw history export includes revision state and evidence.

The edition lists nonempty UTC days and counts for the last 72 hours. Fetch each listed day at `/brief/YYYYMMDD`. The CDN caches today for 30 minutes and earlier days for six hours. Treat a failed read or incomplete coverage as unavailable. Filter to the edition time and deduplicate by event ID before comparing counts. If neither a KEV instruction nor CNA guidance is available, check the linked record before acting. Recent KEV instructions take priority over English CNA guidance. The source link falls back to the CVE record.

The recorded Patch Tuesday test in `src/lib/cve/budget.test.ts` measured 1,594,658 bytes of state, 743,384 bytes of stored events, a 633,371-byte day response and 122 bytes of edition history without news. The monthly model projects 72,615 commands and 5.89 GB against the 6 GB warning threshold. It assumes one CDN region, 20,887 new entries and 1% of 65,096 updates producing events. Check actual bandwidth, cache misses and history timeouts after rollout. A second region with the same cache miss rate brings the model to 6.24 GB, above the warning threshold. Check regional cache misses before widening the rollout.

### Evaluating Daily Brief

Use the default fixture for the automated review workflow in `npm run verify:viewports`. It exercises keyboard navigation, copying with and without clipboard access, relabelling, JSON export, reload, a failed day request, retry and blocked storage. The outage fixture checks the history warning. Synthetic labels and automated timings are excluded from reader results.

For each real session record the edition time and coverage in UTC, the first relevant event ID, seconds until the reader found it, seconds until a sourced note was shared, and any missing sources. Record incomplete tasks explicitly. Keep the three baseline mornings separate. The usability target is four of five readers completing both tasks within 60 and 300 seconds respectively.

Use **Export labels (JSON)** in Morning Briefing. Version 1 stores one current decision per event in each browser, with `at` in epoch milliseconds. Repeated exports from the same browser overlap. Use the latest decision per reader and event. Divide relevant decisions by all decisions, including uncertain. Report the sample size and leave the rate blank at zero. The relevance target is at least 80% across at least 100 decisions.

Each week compare the same sources and UTC window with the displayed findings. Log missed important changes with the source URL, expected match, observation time, coverage gaps and follow-up. Resolve serious misses before release. Missing samples leave recall unverified.

### Measured cost

The re-run on the recorded real day of 2026-12-05, a stand-in for the Phase 32 Patch Tuesday fixture, is the `budget re-run` test in `src/lib/state/kv.test.ts`. A regeneration that records changes costs 10 history commands (7 reads and 3 writes), a replay 7, so with the existing 6 worst-case commands the month is 60,720 commands (12.1% of 500,000, 20.2% of the 300,000 tripwire). Plan on the higher estimate of 49,000 to 70,000 history commands a month. The edition stays 18 Runtime Cache write units (68,310 a month, 34.2% of 200,000) and news and history reads together account for about 728 MB a month of Upstash bandwidth (7.3% of 10 GB). `.planning/docs/platform-budget.md` holds the full "Phase 31 re-check" and its tripwires.

After the first production regeneration, compare the edition budget line's `kvCmd` and `hSt` with the Upstash console's daily command count. `kvCmd` should be 15 to 16 on a regeneration that recorded changes and 12 to 13 on one that did not, and `hSt` is `baseline` on the very first run, then `ok`.

### Backup and export

The Upstash Backups tab is missing for this Free-plan database, so history has no database-side backup. The export is the recovery path. It reads every stored history record with the read-only token (`src/lib/history/export.ts`) and writes one JSON file:

```bash
HAVADIS_KV_READ=1 KV_REST_API_URL=... KV_REST_API_READ_ONLY_TOKEN=... node --experimental-strip-types scripts/history-export.ts --out <file>
```

It costs about one command per stored day plus the state listing, never overwrites an existing file, writes the file with mode 0600, and prints counts only. Keep the file out of the repository. The read-only token's permission to list hashes (HSCAN) and read event buckets (HGETALL) has not been verified against production: run the export once after the first production HSETEX has written state. If the token refuses, the script exits 1 without a file; do not fall back to the read-write token without a decision.

## CVE collector (Phase 32)

The collector (`src/lib/cve/collect.ts`) reads one cvelistV5 delta release zip per regeneration (`src/lib/cve/release.ts`) through the SSRF-safe redirect fetch (github.com to `release-assets.githubusercontent.com`, exact host match). It logs one `vcve` line and one `budget {"p":"vcve"...}` line. Neither holds a URL.

### Preview measurements on 2026-12-24

Vercel preview `32c31ab` read the 08:00 UTC hourly release at 08:30 UTC. The collector reported `http=ok`, `fail=none`, 120 entries, 213,130 bytes, no bad records and `ageMin=30`.

The first requests at 08:31 UTC returned HTTP 200 with `PRERENDER` and Age 0 for `/`, `/advisories` and `/sources`. A repeat at 08:32 UTC returned `HIT` and Age 61 for all three. The first two pages retained their 08:30:32 UTC edition timestamps. Another read occurred one second after the initial requests. Repeat this check on production after an idle period.

Preview uses no persistent store. All source statuses were Unknown, so `/sources` omitted its timestamp. Both reads of `/advisories/cves/20261224` returned HTTP 503 with `MISS` and Age 0. Verify source health and a recent day response in production.

### Caps

| Cap | Value | Headroom |
|-----|-------|----------|
| `ZIP_MAX_BYTES` | 24 MiB (25,165,824) | 1.7x the measured 14,801,686 bytes |
| `ZIP_BUDGET_MS` | 20 s | 7.126 s observed on the peak read |
| `ZIP_MAX_ENTRIES` | 20,000 | 2.4x the measured 8,235 entries |
| `ZIP_MAX_TOTAL_BYTES` | 256 MiB | not measured |
| `ZIP_MAX_FILE_BYTES` | 1 MiB | not measured |

The peak is the end-of-day release `cve_2026-12-15_at_end_of_day`. A separate Vercel preview on 2026-12-24 read this release with `http=ok`, `fail=none` and zero bad records. One build log reported 7,126 ms elapsed and 9,237 ms CPU. The preview does not exercise production storage.

### Preview probe

`HAVADIS_CVE_PROBE_TAG` is preview-only. It is read only when `VERCEL_ENV` is exactly `preview` and the value is a release tag the parser accepts. Production, local and CI ignore it. A preview runs on the null store, so no Upstash command is sent. To run the D-06 check later, from the repo root:

```bash
vercel deploy
vercel inspect <deployment-url> --logs 2>&1 | grep -E '^(budget \{"p":"vcve"|vcve )'
vercel deploy --build-env HAVADIS_CVE_PROBE_TAG=cve_2026-12-15_at_end_of_day --env HAVADIS_CVE_PROBE_TAG=cve_2026-12-15_at_end_of_day
vercel inspect <deployment-url> --logs 2>&1 | grep -E '^(budget \{"p":"vcve"|vcve )'
```

The flags apply to the one deployment only. Both `vcve` lines should show `fail "none"` and `http "ok"`, and the second `kind "eod"`.

### Lag threshold

`CVE_LAG_THRESHOLD_MS` (`src/lib/cve/release.ts`) remains 10,800,000 ms (3 hours). The measured hourly release age of 30 minutes plus 90 minutes fits within the default. If that sum exceeds 3 hours, round it up to the next 30 minutes. The floor is 2.5 hours.

### Coverage comparison before the vendor feeds were retired

On 2026-12-23 the 12 vendor advisory feeds (the ones the CVE rows replace) were compared with the CVE List for the items dated 2026-12-09 to 2026-12-23: 151 items. Each CVE id in an item was looked up in the public cvelistV5 `main` branch and run through the production record parser and vendor mapping. This was a 14-day comparison against cvelistV5 as it stood that day. It is not a production measurement and not a record of what the collector stored or showed.

- **Items:** 88 first-party items with CVE ids from 9 feeds (85 distinct advisories; Siemens revises the same advisory several times). Ivanti and Splunk had no item in the window, so they show nothing either way. The ZDI feed (third party) had 63 items: 2 had no CVE id yet, and 18 named CVEs the CVE List had not published.
- **No CVE-free notice** appeared among the first-party items.
- **Multi-CVE advisories** were fully covered where the CVEs are the publisher's own (Chrome 236 CVEs, Node.js 25, Jenkins 18, GitLab 30, most of AWS).
- **Timing:** the largest delay from the publisher's item to the CVE's publication was 22 hours (GitLab); none exceeded 24 hours.
- **Fixed in this phase:** Cisco, Fortinet and Siemens records link their own advisory page without a tag, so rows lost that link (0 of 28 such items had one); a link on the publisher's own advisory host is now kept when the assigning CNA owns the vendor (28 of 28 on a re-run). AWS records that name FreeRTOS now map to aws, which moved one AWS advisory out of the gaps below.

#### Accepted coverage gaps

15 of the 85 distinct advisories had no CVE under their publisher's own vendor key (16 before the FreeRTOS alias above). They fall into two gaps, accepted by the maintainer on 2026-12-23:

1. **A critical patch whose only CVE sits in a third-party component that never names the vendor.** GitLab's critical patch release of 2026-12-15 fixes only CVE-2026-151084 (ExifTool, assigned by CPANSec); that record names no vendor, so the row is under Unmapped and a reader following GitLab does not see it.
2. **Vendor impact notices for third-party CVEs.** Palo Alto, Cisco, AWS and Siemens publish notices saying their products are affected by nginx, PHP, Java, IIS and similar CVEs (the other 14: Palo Alto 4, Cisco 3, AWS 2, Siemens 4, and one Fortinet notice about an OpenSSH CVE assigned by mitre). The CVEs appear under the owning vendors, but the statement that the publisher is affected is not in any CVE record and is lost.

Neither is fixable from CVE records alone. Rows carry no fix or workaround text, only the reference links.

### Stored rows and the cursor

Production regenerations store what the collector reads in Upstash, on its own client with a 5 s timeout (the history client keeps 1.5 s). Previews, CI, fixture and local builds never write: only a writable (production) store receives collector writes.

| Key | Holds | TTL |
|-----|-------|-----|
| `prod:v1:v:cur` | the cursor: newest hourly cut read, end-of-day days read, `lastReadAt`, `okAt`, skipped hours, per-day counts, vendor counts | none |
| `prod:v1:v:j:<YYYYMMDD>` | one base64 gzip blob of the compact rows observed on that UTC day | window + 2 days (9 days) |
| `prod:v1:v:epss`, `prod:v1:v:epss:chk` | the collector's own EPSS watch set and its check record, separate from the story keys `prod:v1:epss` | none |

A regeneration reads the cursor with one command. When a newer hourly release is due, or a window day before today has no end-of-day release read yet (one per regeneration, newest day first), it reads one zip, then one MGET for the window blobs, the stored KEV record and the EPSS keys, then one SET per changed blob, per EPSS key and the cursor last. A blob is written only when its bytes changed, so a replay of the same release writes the cursor only. If any write fails, the cursor is not written and the next run reads the same release again. KEV is read from the stored record and never downloaded here. EPSS is refreshed only when its record is missing or older than 26 hours, never because new ids appeared. Collector ids never enter the SSVC lookup queue.

`lastReadAt` moves only on an hourly read, so an end-of-day catch-up cannot hide a stalled hourly stream. A skipped hour is a delay, not a loss: every hourly zip is cumulative. A cut on a new UTC day records no skipped hour; the previous day stays in `missingDays` until its end-of-day release is read.

Two concurrent regenerations that read different releases both end with the newest release's rows on the following read. A row's `observedAt` may then differ by one release cut between the two orders. That is accepted.

### Budget re-run on the Patch Tuesday fixture

`src/lib/cve/budget.test.ts` runs the real collector on the recorded 2026-12-08 records (`test/fixtures/cve/`, attribution in its README) and prints one `cve-budget` line. This fixture replaces the 2026-12-05 stand-in for the CVE side of the D-19 re-run. Locally (Node 26.3.1, Apple silicon), 2026-12-23:

    cve-budget {"rows":2755,"blobBytes":356784,"responseBytes":2173771,"allRowsKeys":{"response2":2251313,"response3":2276108,"response64":3802378,"blob2":358544,"blob3":359136,"blob64":397868},"largestWrite":356784,"cmdFirst":6,"cmdReplay":3,"cpuMs":369,"statusBytes":1782,"statusBytesMax":10794,"kvMonth":69015,"bandwidthMonth":2820704000,"windowDays":7,"maxWindowDays":18}

| Meter | Figure | Limit |
|-------|--------|-------|
| Rows for the day | 2,755 (2,752 new, 3 re-touches inside the window; 297 older re-touches are not rows) | none |
| Day blob in Upstash | 356,784 bytes | 10,000,000 per request |
| Day response to the browser | 2,173,771 bytes (3.80 MB if every row had 64 vendor keys) | 4,500,000 (function response) |
| Commands, first run | 6 (2 reads, blob, EPSS record, EPSS check, cursor) | |
| Commands, replay | 3 (2 reads, cursor) | |
| Collector CPU, one run | 469 ms plus 226 ms for revision history | 1,500 ms |
| ISR writes | 0 | the edition grows only by the status object |
| Status object | 1,796 bytes on this day, 10,808 bytes if every one of the 505 vendors had rows | 8,192 (one write unit) |
| Commands a month | 69,015 (Phase 31's 16 per regeneration, a cursor read on each, and 750 release reads at 6) | 300,000 tripwire |
| Bandwidth a month | 2.87 GB before Daily Brief event reads (728 MB of news and history, then 750 reads of the 7 window blobs at the Patch Tuesday size, and 750 blob writes) | 6 GB tripwire |

The CPU figure leaves out the real EPSS file scan (about 130 ms, once a day), which the test replaces with a five-row file. The status object is the one place the figure is a fixture day: a week in which most of the 505 vendors have rows passes one write unit and stays under two, which the test also asserts. The edition entry has 108 KB of headroom.

### Fail-closed behaviour

The collector and the day route refuse to guess. These are expected stops, not bugs:

- **A stored day blob that does not parse** fails every run until the blob's 9-day TTL ends or someone deletes the key `prod:v1:v:j:<YYYYMMDD>`. Rebuilding it would drop its rows and their observed times.
- **A day over the 8 MiB blob cap** fails (`fail "cap"`) until that day leaves the 7-day window.
- **A day response over 4.5 MB** is answered by the day route with a 500 and `too-large`.

### Window length

`CVE_WINDOW_DAYS` is 7 (D-12). The bandwidth tripwire allows at most 18 days with every read at the Patch Tuesday size, so 7 is confirmed and a change needs only the constant. The commands and the response size do not depend on it: a response is one day.

## Development

| Command | What it does |
|---------|--------------|
| `npm run dev` | Start the development server |
| `npm run build` | Production build |
| `npm start` | Serve the production build |
| `npm run lint` | ESLint |
| `npm test` | Unit and production-page tests (build first: `npm run build && npm test`) |

### Testing

`npm test` runs hermetic tests plus production-build tests that read the last build in `.next`, so run `npm run build && npm test`. The static-route gate fails when `/` is no longer prerendered with a 1800-second window, and fails with a stale-build message when any non-test file under `src/`, any file under `public/`, `next.config.ts`, `package.json`, `package-lock.json`, `tsconfig.json` or `postcss.config.mjs` is newer than `.next/BUILD_ID`. The route inventory fails when a built route, or a page or route file under `src/app`, has no row in `test/fixtures/routeTable.ts`. Enrichment tests run against a local fixture server on 127.0.0.1 and never call CISA, FIRST or MITRE. Live-network end-to-end tests are opt-in:

```bash
E2E=1 node --test src/lib/pipeline/frontpage.e2e.test.ts
```

Responsive layout is checked at six widths (360, 390, 768, 1024, 1280, 1440px) with Playwright. The lockfile pins Playwright. Install the browser once with `npx playwright install --only-shell chromium`. `npm run build:fixture` builds from the committed fixture edition (clean `.next`, no upstream request), and `npm run verify:viewports` runs the six-width check against it:

```bash
npx playwright install --only-shell chromium
npm run build:fixture
npm run verify:viewports
```

`HAVADIS_FIXTURE_EDITION=1` is honoured only in GitHub Actions or with `HAVADIS_FIXTURE_LOCAL=1`, which only the local npm scripts set, and is refused everywhere else (Vercel included). Never put either variable in a `.env` file or in the Vercel project settings.

## Deployment

Hosted on Vercel (Hobby) at https://havadis-news.vercel.app. Vercel's Git integration builds every push to `main` with `npm run build` for production and builds pull requests as preview deployments. A failed build is not published, so the previous deployment stays live.

Vercel regenerates an expired page only when a request arrives, and Hobby's own cron runs at most once a day. So the front page and the feeds are warmed from outside: an UptimeRobot monitor requests `/` every 5 minutes (the primary warm-up), and `.github/workflows/warm-front-page.yml` requests `/`, `/feed.xml` and `/feed.json` on a GitHub Actions schedule as a backup. GitHub schedules are best-effort and were measured delivering only about 1% of the 5-minute runs, so the monitors are the ones that count. Readers usually see an edition about 15 to 30 minutes old at most while the monitors are running, and older if requests are missed.

Two cache layers explain why the feeds need their own requests. The shared edition entry (`getSnapshot` in `src/lib/snapshot.ts`) is read by `/` and by every feed, so a feed regeneration never crawls the sources, and whichever route regenerates after the window refreshes it. Each route's rendered response is a separate ISR entry (`revalidate = 1800` in each route file), regenerated only when that route is requested and served stale-while-revalidate. Keeping `/` fresh keeps the shared data fresh, not a feed's stored response.

Measured on 2026-12-14 against production (cause: an unwarmed route entry, measured). Nine scoped JSON feeds were read twice, 60 seconds apart, before any other request. Seven of them had not been requested since the deploy: the first read returned `x-vercel-cache: PRERENDER` with an edition 26285 seconds (7.3 hours) old, and the same feeds read 60 seconds later were fresh (edition 60 seconds old, a cache hit), so the background regeneration landed inside the 60 second retry window. The other two (`/feed/high.json`, `/feed/critical.json`) were 1176 seconds old, served stale and fresh on the second read. Seven check runs over `/`, `/feed.json` and `/feed.xml` followed, the first three about 30 minutes apart (a stretched sleep) and the last four 10 minutes apart. Every reading was fresh. The oldest edition seen on `/` was 829 seconds; on the feeds, 1880 seconds (`/feed.json`) and 3057 seconds (`/feed.xml`), so an unrequested feed can approach the 1 hour limit.

After the change, the warm step run from a developer machine every 5 minutes for 30 minutes, with no external monitor involved, left every check reading of `/`, `/feed.json` and `/feed.xml` fresh on the first attempt (3 readings per path, oldest edition 700 seconds on `/`, 718 seconds on `/feed.json`, 719 seconds on `/feed.xml`).

Both the warm workflow and the UptimeRobot monitors request `/feed.xml` and `/feed.json` alongside `/`; the monitor entries are a maintainer step (see Freshness check). The UptimeRobot feed monitors are required for the feeds to stay fresh; the GitHub schedule alone is not enough. The scoped feeds under `/feed/` (one per section, plus `high` and `critical`) are not warmed and behave the same way: the first request after a quiet spell returns the old copy, and the next one is fresh.

The monitor is a manual dependency outside this repository: keep it enabled, or the front page refreshes only on reader requests. GitHub also disables scheduled workflows in a public repository after 60 days without repository activity; re-enable the workflow on the Actions tab if that happens. A failed request is retried within the run and leaves a warning on every run, but the job fails only for a run that starts in the first five minutes of a UTC hour. During an outage, that sends at most about one failure email an hour, because GitHub's schedule delay can move a run into or out of that window.

Feed health (poll state, validators, backoff and each source's last good items) lives in Upstash Redis from the Vercel Marketplace (`KV_REST_API_URL`, `KV_REST_API_TOKEN`). By default only production reads and writes it, under `prod:v1:` keys, in at most four commands per regeneration. Previews, CI and local runs have no health store: they fetch every source on every regeneration and show every status as Unknown on `/sources`. If the store is down or unconfigured, production does the same. To read production health locally without writing, set `HAVADIS_KV_READ=1`, `KV_REST_API_URL` and `KV_REST_API_READ_ONLY_TOKEN` in `.env.local`.

Set `SITE_URL=https://havadis-news.vercel.app` in the Vercel project's environment variables for Production and Preview; without it a production build fails (`siteUrl()` refuses to emit localhost URLs), and a preview falls back to `http://localhost:4000` links. The warm-up workflow's `SITE_URL`, the job-level `SITE_URL` in `.github/workflows/ci.yml`, the crawler's contact URL (`src/lib/config/crawler.ts`) and the host line baked into `src/app/opengraph-image.png` (re-render with `node scripts/render-brand-art.mjs og`) name the same host, and `npm test` checks that the workflow and the contact URL match, so update all of them if the domain changes.

## Security headers

The headers come from `src/lib/config/securityHeaders.ts` through `headers()` in `next.config.ts`. They are sent in production builds only; `next dev` sends none. Every response carries the same set: the Content-Security-Policy (enforcing since Phase 29), X-Content-Type-Options, Referrer-Policy, Permissions-Policy, X-Frame-Options and Cross-Origin-Opener-Policy. The app sets no Cache-Control, which would change the ISR caching, and no HSTS, which Vercel sends itself.

The policy is one fixed string:

```
default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
```

Analytics (`/_vercel/insights`) and `next/font` files are same-origin, so `'self'` covers them.

**Why `script-src` keeps `'unsafe-inline'`.** Next's inline bootstrap script and the `self.__next_f.push` payloads cannot carry a nonce on a static page: a nonce would make `/` dynamic. A hash does not work either, because the payload changes every time ISR regenerates the page. So there is no nonce and no hash.

**No new inline styles.** `style-src 'self'` has no `'unsafe-inline'` and there is no `style-src-attr` allowance. Use classes instead of a `style` attribute, as the EPSS bar does with `w-[N%]`. `npm test` fails if a built page carries an inline style.

**Error-fallback exception.** Two root-error pages need inline styles: `src/app/global-error.tsx` (a style element) and Next's own `/_global-error` page (style attributes). Both are blocked, so they render unstyled; the text and the "Try again" button still work. They show only when the root layout itself fails.

**No reporting endpoint.** There is no `report-uri` or `report-to`, and no third-party collector. Violations are found by the viewport check, which fails on any `securitypolicyviolation` (look for `PASS all csp-violations` in its log, one line per fixture build), and by the browser console. On Vercel previews the toolbar loads from `vercel.live` and is reported or blocked. That is expected, and `vercel.live` is never added to the policy.

**To roll back,** set `CSP_MODE` in `securityHeaders.ts` to `"report-only"` and update the two tests that pin it.

**security.txt.** `/.well-known/security.txt` has `Expires` set to the build time plus 330 days. Every deploy renews it, so redeploy at least every 330 days or it lapses.

**Required CI jobs.** The `main` ruleset requires the jobs `Lint, build and test` and `Viewport check at six widths (fixture edition)` by exact name. Renaming either job, or adding a `paths` filter to `ci.yml`, blocks every PR until the ruleset is changed. `test/workflows.test.ts` pins the names. CodeQL and dependency review are deliberately not required.

## Freshness check

`.github/workflows/check-freshness.yml` runs `scripts/check-freshness.mjs`, which reads the edition timestamp of `/feed.json` (`_havadis.generated_at`), `/feed.xml` (`lastBuildDate`) and `/` (the Updated time element) and compares it with the time of the check.

Thresholds are the constants in `src/lib/freshness.ts`:

- fresh: at most `FRESH_MAX_AGE_MS` (1 hour);
- stale: up to `STALE_MAX_AGE_MS` (3 hours);
- failed: older than that;
- unknown: a missing, unreadable or future-dated timestamp, an HTTP error or an oversized body. Unknown is never fresh.

A URL that is not fresh is read once more after 60 seconds, and that second read decides.

**Alert channel.** Any final verdict other than fresh fails the job, and GitHub's failed-workflow email is the alert. For a run started by the Worker the email goes to the token's owner; for a scheduled run it goes to the account that last edited the cron line. Turn on email for failed workflows once under GitHub Settings, Notifications, Actions. No issue or chat message is created. Unlike the warm workflow, the check has no hour-window limiter, so an outage can send about two emails an hour.

**Trigger chain.** The Cloudflare Worker `havadis-freshness-trigger` (source in `ops/freshness-trigger/`, cron `7 * * * *` UTC) calls `workflow_dispatch` for `check-freshness.yml` on `main`. The workflow's own `17 * * * *` schedule is a best-effort backup. The Worker holds no check logic. The check reads only public URLs, so a host move does not change it.

**Testing the alert.** Dispatch the workflow with `alert_test` set to true (the Actions tab "Run workflow" checkbox, or the API with the Worker's token). The run fails on purpose and should send the email.

**When it fires,** open the failed run's step summary (verdict, edition age, `x-vercel-cache` and `age` per URL):

- stale or failed on `/` too: the edition refresh is failing and the last good edition is being served. Check the Vercel function logs for `getFrontPage` failures and budget lines, the UptimeRobot `/` monitor, and upstream status;
- only a feed is stale while `/` is fresh: that feed is not being warmed. Check the UptimeRobot feed monitors and the warm workflow;
- unknown: the URL errored or the markup changed. A changed producer should already have failed the contract tests in `src/lib/feeds/buildFeed.test.ts` and the production page test. Fix the producer or the extractor in `src/lib/freshness.ts`;
- a single failure that clears on the next run needs no action.

**When the Worker stops triggering.** The symptom is no `workflow_dispatch` runs of Check freshness for more than two hours. Look at the Worker's cron events and errors in the Cloudflare dashboard; the error text carries only the HTTP status:

- 401 means the token expired or was revoked. Create a new one and run `npx wrangler@4.173.1 secret put GITHUB_TOKEN`;
- 404 or 422 means the workflow was renamed or disabled. GitHub disables scheduled workflows in a public repository after 60 days without repository activity; re-enable it on the Actions tab, or update `WORKFLOW_FILE` and redeploy.

**Manual setup,** done by the maintainer only:

- create a free Cloudflare account;
- create a fine-grained GitHub token with resource owner `mfkocalar`, access to only the `mfkocalar/havadis` repository and repository permission Actions: write. Nothing else is granted; GitHub adds Metadata read automatically. Set an expiry and note the date for rotation;
- from `ops/freshness-trigger/`, run `npx wrangler@4.173.1 login`, then `npx wrangler@4.173.1 deploy`, then `npx wrangler@4.173.1 secret put GITHUB_TOKEN`, and paste the token at the prompt. The token is never written to a file. `.dev.vars` and `.wrangler/` are gitignored. wrangler is never added to `package.json`, and the pinned version is the one verified on npm at go-live;
- add UptimeRobot monitors for `/feed.xml` and `/feed.json` at 5 minutes, the same as `/`. These monitors are required for the feeds to stay fresh: without them only the best-effort GitHub schedule requests the feeds.

**Removing it.** Delete the Worker in Cloudflare and revoke the token. The workflow keeps its best-effort hourly schedule.

## Releases

The version rule (major, minor, patch) is at the top of `CHANGELOG.md`. `npm test` fails if the first released heading in `CHANGELOG.md` differs from the version in `package.json` and `package-lock.json`.

**Cutting a release.**

1. Open a PR that runs `npm version X.Y.Z --no-git-tag-version`, moves the `[Unreleased]` entries under `## [X.Y.Z] - date` and leaves `[Unreleased]` empty. Never run plain `npm version`: it creates a tag.
2. After the merge, tag the merge commit and push the tag: `git tag -a vX.Y.Z -m vX.Y.Z <merge commit>`, then `git push origin vX.Y.Z`.

**Tag rule.** From v2.1.0 on, tags have three parts (`vMAJOR.MINOR.PATCH`) and must equal `v` plus the `package.json` version. `v1.0` and `v2.0` have two parts, so they never trigger the workflow. The v2.0 release is created by hand from its existing tag with `gh release create v2.0 --verify-tag`.

**What `release.yml` does,** in step order:

1. Version guard: on a tag, fails before anything is built if the tag is not `v` plus the `package.json` version.
2. Builds `havadis-X.Y.Z.tar.gz` with `git archive`, a CycloneDX SBOM of all lockfile packages (`npm sbom --sbom-format cyclonedx --package-lock-only --legacy-peer-deps`, build tooling included), and the release notes from the matching `CHANGELOG.md` section. It fails if the SBOM format or version is wrong or the notes are empty.
3. Attests the archive with `actions/attest`.
4. Saves the attestation bundle and verifies it twice with `gh attestation verify`, online and through the saved bundle.
5. Tag push only: creates a draft release with `--verify-tag`, uploads the archive, the SBOM and the bundle, publishes it with `gh release edit --draft=false`, then runs `gh release verify`. Publishing is the last write.

A second run for the same ref waits for the first; it never cancels a half-published release.

**Immutable releases** (enabled in this phase). A published release's tag and assets cannot change, its tag name cannot be reused, and the tag cannot be deleted while the release exists. Never push a test tag: its name is lost for good.

**If a run fails.**

- Before publishing: delete the draft release and the unpublished tag, fix by PR, and tag again. This relies on a deleted draft leaving its tag name reusable, which has not been confirmed.
- Only `gh release verify` fails: the release is already published. Rerun `gh release verify vX.Y.Z` by hand.

**Dry run.** `gh workflow run release.yml --ref main`, or the Actions tab. Every step runs except the tag-only publish step, and the files are named `havadis-X.Y.Z-dryrun`. The attestation step does run, so each dry run leaves one permanent public attestation record for the `-dryrun` archive. It is not a release asset.

**Verifying a release.**

- `gh release verify vX.Y.Z --repo mfkocalar/havadis`
- `gh attestation verify havadis-X.Y.Z.tar.gz --repo mfkocalar/havadis`, optionally with `--bundle havadis-X.Y.Z.attestation.jsonl`
