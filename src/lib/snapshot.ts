import { unstable_cache } from "next/cache";
import { withBudgetLine } from "./budgetLine.ts";
import { fixtureCacheKey } from "./config/fixtureMode.ts";
import { EDITION_CACHE_KEY, produceEdition, type OkEdition } from "./edition.ts";
import type { EnrichmentSnapshot } from "./types.ts";

/**
 * The single read path the front page and the feed routes use (feeds since
 * 08-CONTEXT D-25), and that `/cve/[id]` and the KEV map will reuse (D-01).
 * This is the ONLY file under
 * `src` that imports `next/cache` (D-03).
 *
 * The snapshot holds only feed-derived public content, never anything
 * derived from a request or a visitor (cookies, headers, query parameters,
 * IP addresses).
 *
 * Verified behaviour (Next 16.3.6, Cache Components off), measured by the
 * Phase 6 spike on a local production build and on a Vercel preview (the
 * preview was removed afterwards):
 *
 * 1. A throw inside `produce` during a refresh serves the stale entry and
 *    leaves it stale, so the next window retries. Verified on a local
 *    production build on 2026-10-07 (frozen value served for 16 windows) and
 *    on a Vercel preview on 2026-10-07 (frozen for 8 windows while the page
 *    kept regenerating).
 * 2. A returned value always overwrites the entry, even an empty one. This is
 *    why `produceEdition` throws on an errored or zero-article edition (D-05).
 * 3. The `revalidate` option alone sets the route's ISR window: no segment
 *    config is needed, and `/` reports 1800 in the prerender manifest.
 * 4. Every fetch inside `produce` runs uncached, so a feed that fails during
 *    a refresh is missing from that edition instead of being served from a
 *    stale per-source body (local fetch cache: 3 entries instead of about
 *    58). Accepted by the user on 2026-10-07 (Open Question 1).
 * 5. The cache key is EDITION_CACHE_KEY plus the callback's source text, and
 *    Vercel's Runtime Cache (formerly Data Cache) survives deployments, so a
 *    shape change must bump the key. src/lib/edition.test.ts pins the shape
 *    per key version.
 * 6. The feed routes also read the entry (08-CONTEXT D-25), and `/cve/[id]`
 *    will. When another reader refreshed the entry, a route regenerates from
 *    it as is, so its edition can be up to about two windows old; the page's
 *    Updated time and a feed's generated time are always the edition's compose
 *    time (RESEARCH Pitfall 8).
 * 7. One failure policy for the edition and the KEV map (Phase 7 D-16, which
 *    closes Phase 6 review warning WR-03):
 *    (1) A refresh is rejected by throwing, and any returned value, even an
 *        empty one, overwrites the entry for its whole window.
 *    (2) With a previous entry, a failed refresh is invisible: the stale
 *        edition or map is served (verified in Phase 6 and Plan 07-01).
 *    (3) With no entry, the edition rethrows. ISR keeps serving the last good
 *        HTML and retries on the next request. A cold build, the first build
 *        after a cache-key bump, or a build after Runtime Cache eviction fails
 *        loudly during a total feed outage, and Vercel keeps the previous
 *        deployment live. Proven locally and on a Vercel preview in Plan
 *        07-01. This replaces v1.0 D-03's quiet empty state at build time.
 *    (4) KEV and EPSS are non-fatal: with no entry or a failed request they
 *        degrade to unavailable, every article still renders, and unavailable
 *        is never presented as absence from KEV.
 *    (5) Every non-edition key passes its own tag, so purging one tag never
 *        purges another entry (Phase 6 IN-03).
 * 8. One regeneration costs about 373 ms of CPU. That is a local cold-compose
 *    upper-bound proxy (user plus system time, 2026-10-07), not a Vercel
 *    measurement: Vercel's CPU metric needed a paid add-on. The worst case of
 *    one regeneration per window all month is about 7.5% of the Hobby plan's
 *    4 hours of Active CPU (D-11).
 * 9. The edition carries its own signal snapshot (`enrichment`, Phase 26 D-03),
 *    so the page, the chips and the feeds read one entry and there is no
 *    render-time join. The KEV and per-CVE SSVC Runtime Cache entries are gone
 *    (ENR-13); `getFrontPageData` reads the one edition entry and logs one
 *    render budget line.
 * 10. In fixture mode (Phase 22) every key gets the -fixture suffix, plus the
 *    variant name for the empty and outage variants, applied in
 *    `cachedSnapshot`, so a fixture entry can never be served under a live key
 *    (or the reverse), nor under another variant's key, in `.next/cache` or a
 *    shared Runtime Cache; `npm run build:fixture` also starts from an empty
 *    `.next`.
 */

/** The shared cache window, and so the route's ISR window, in seconds. */
export const SNAPSHOT_REVALIDATE_SECONDS = 1800;

/** Cache tag carried by every snapshot entry. */
export const SNAPSHOT_TAG = "havadis-snapshot";

/**
 * Generic seam over `unstable_cache`. `produce` must THROW to reject a
 * refresh: a returned value, even an empty one, overwrites the last good
 * entry for a full window, while a throw keeps it. Call arguments must never carry the clock
 * (they become part of the cache key and the cache would never hit), and it
 * must never be called from inside another `cachedSnapshot` callback (a
 * nested call bypasses the cache).
 */
export function cachedSnapshot<T>(
  key: string,
  produce: () => Promise<T>,
  opts: { revalidate?: number; tags?: string[] } = {}
): () => Promise<T> {
  return unstable_cache(produce, [fixtureCacheKey(key)], {
    revalidate: opts.revalidate ?? SNAPSHOT_REVALIDATE_SECONDS,
    tags: opts.tags ?? [SNAPSHOT_TAG],
  });
}

// The clock is sampled here, once per refresh, inside the cached callback: a
// `now` argument would become part of the cache key.
const readEdition = cachedSnapshot(EDITION_CACHE_KEY, () => produceEdition(Date.now()));

/**
 * Returns the shared cached edition. Per the failure policy in the header
 * (item 7), it THROWS when a refresh is rejected and there is no previous
 * edition to fall back on: ISR then keeps the last good HTML, and a cold build
 * during a total feed outage fails instead of publishing an empty page. It
 * logs the error's message only, then rethrows the same error.
 */
export async function getSnapshot(): Promise<OkEdition> {
  try {
    return await readEdition();
  } catch (err) {
    console.error(
      "getSnapshot failed (no previous edition to serve):",
      err instanceof Error ? err.message : "unknown"
    );
    throw err;
  }
}

/** What the front page renders: the cached edition and the signal snapshot it carries. */
export type FrontPageData = {
  result: OkEdition;
  enrichment: EnrichmentSnapshot;
};

/**
 * The one read the page makes: the cached edition, whose own `enrichment` the
 * chips and the notice use (Phase 26 D-03, IMP-06). One render line (p render)
 * carries the modelled Runtime Cache read (the edition, 1); it is not a
 * producer line.
 */
export async function getFrontPageData(): Promise<FrontPageData> {
  return withBudgetLine("render", async () => {
    const result = await getSnapshot();
    return { result, enrichment: result.enrichment };
  }, (data) => ({
    n: Object.keys(data.enrichment.byCve).length,
    bytes: 0,
    rcW: 0,
    rcR: 1,
  }));
}
