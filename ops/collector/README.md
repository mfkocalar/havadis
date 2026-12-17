# Havadis collection pilot

This isolated Worker has no public HTTP handler. Only an explicitly configured Vercel Preview reads its results. The existing hourly freshness trigger, Vercel ISR, publishing pipeline and Redis configuration stay in place.

## Data flow

1. A [Cron Trigger](https://developers.cloudflare.com/workers/configuration/cron-triggers/) supplies the scheduled UTC timestamp every minute. The UTC minute modulo five selects one of five independent groups, each visited every five minutes. Sort by tier and ID, then distribute round-robin.
2. Read the private R2 object `collector/v2/group-{0..4}.json`. Use the enabled registry and check the last successful poll or failure deadline for each source. Replaying a committed tick or receiving an older one does no feed work.
3. Take up to eight due sources, prioritizing P0 and then the oldest deadline. Carry overflow to the next visit. Call the existing `runIngest` in batches of four. It retains the two-per-host limit, conditional requests, redirect checks, parser limits and per-source failure policy. Successful polls use the pilot intervals below. A missed tick collects overdue sources on the next run.
4. Save the latest health and item records together with an [R2 conditional write](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/). A race fails the losing write. Overlapping invocations can still make duplicate requests. A failed poll keeps the last usable items. A complete feed outage records backoff before reporting failure.

| Tier | Sources in current registry | Success interval | Nominal checks per day |
| --- | ---: | ---: | ---: |
| P0 | 12 | 5 minutes | 3,456 |
| P1 | 18 | 15 minutes | 1,728 |
| P2 | 38 | 60 minutes | 912 |
| P3 | 12 | 6 hours | 48 |

At steady state this gives 1,440 scheduled invocations and 6,144 source checks per day before errors, redirects and retries. A conditional 304 still costs one check. The selected group object is rewritten even when all due sources return 304. Measure bytes read and written before growing the registry.

One invocation uses at most eight feed requests with up to five redirect hops each. An unsolicited 304 without validators counts as a failure to avoid a second request chain. That gives at most 48 external calls plus one R2 read and one conditional write. The [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) also impose 10 ms CPU per Free invocation. The local Node sample exceeded 10 ms even with small groups. Treat Free feasibility as unproven.

## Local checks

Run `node --experimental-strip-types --test ops/collector/index.test.ts` from the repository root. For a bundle check, run `npx wrangler@4.173.1 deploy --dry-run --outdir /tmp/havadis-collector-build` from this directory. Neither check requires a live bucket.

The optional command `node --experimental-strip-types ops/collector/pilot.ts` contacts eight publishers once per run and stores data only in process memory. It simulates five timestamps, reads the resulting snapshots through the preview adapter and composes headlines without external enrichment. Node CPU includes networking and runtime overhead. It is not a Cloudflare billing metric.

On 2026-12-17 all eight feeds returned HTTP 200. The second sample yielded 55 current articles and 48 archive entries. The separate workerd simulation used mock RSS with all 80 configured sources. After 15 consecutive minute ticks, each replayed once, five objects held 16 source records each. Total outbound requests were 104. No replay issued a request.

## Preview handoff

The Worker and the app must use the same registry. Let all groups finish initial collection before enabling the reader. A clean local run took three rounds per group. Failed feeds may leave health records without items. The pilot command does not populate cloud storage.

The server-side Preview variable `HAVADIS_COLLECTOR_URLS` accepts a JSON array of five private [R2 presigned GET URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/) in numeric group order. Treat these URLs as temporary secrets. They expire in at most seven days. Do not commit them or use a public environment prefix. Leave the variable unset for normal previews. Production ignores it. The preview reader uses a separate edition cache key, validates each group and reapplies source windows before clustering. Missing coverage, groups older than 15 minutes or empty editions fail the refresh so the normal last-good cache policy applies. A cold build needs a valid snapshot. Remove the variable and redeploy the preview to revert.

## Before live use

- Review publisher polling constraints and the crawler notice. Avoid running two full pollers in parallel. Measure Worker CPU, memory, feed failure rate and publication-to-display lag under realistic load before choosing a plan.
- The 900-second page cache still affects visibility. Five-minute polling does not promise five-minute display. Consider refreshing affected routes only when the edition changes.
- Group objects hold bounded last-good feed records. Durable history still needs retention and deduplication independent of feed rotation.

See the [private Cloudflare probe and monthly budget](benchmark.md) for measured CPU and pilot limitations.
