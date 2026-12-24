import { collectorEnabled } from "./ingest/collectorReader.ts";
import { withBudgetLine } from "./budgetLine.ts";
import { fixtureVariant } from "./config/fixtureMode.ts";
import { getFrontPage } from "./pipeline/getFrontPage.ts";
import { createStore } from "./state/kv.ts";
import type { Store } from "./state/store.ts";
import type { SectionedFrontPageResult } from "./types.ts";

/**
 * Schema version of the cached edition. The `-vN` suffix is the snapshot
 * schema version (cross-cutting rule 5): any phase that changes the shape of
 * the cached edition bumps it, because the key otherwise depends only on the
 * callback's source text and an old-shape entry would be served to new code
 * (RESEARCH Pitfall 5). The `havadis-` prefix keeps the entry apart from other
 * projects sharing the Hobby Data Cache (Pitfall 9b). Lives here, not in
 * `snapshot.ts`, so hermetic tests can import it (`snapshot.ts` cannot load
 * under `node --test`). v4 (Phase 25) adds the story fields `members`,
 * `independentPublishers` and `memberIds` to every article. v5 (Phase 26)
 * adds `why` to every article and `enrichment` to the edition. v6 retains vendor bulletins. v7 adds the available seven-day archive. v8 excludes future timestamps. v9 adds `changes` and `history` (Phase 31). v10 adds `cves`, the CVE collector status, and drops vendor bulletins (Phase 32). v11 records multi-vendor overlaps for unique home totals. v12 adds daily brief coverage and KEV actions.
 */
export const EDITION_SCHEMA_KEY = "havadis-snapshot-v12";

/**
 * The environment-scoped cache key (D-09). Deployments with the same key and
 * the same callback text share one `unstable_cache` entry (measured in Phase
 * 21, AR-03), so a preview or local edition, whose content depends on KV state
 * it does not have, must never be served by production. Production keeps the
 * bare schema key; every other environment appends its `VERCEL_ENV` value, or
 * `local` when it is unset.
 */
export function editionCacheKey(env: Record<string, string | undefined>): string {
  // Collector pilot previews use a fixed key without the VERCEL_ENV suffix; keep this in sync with the JSDoc above.
  if (collectorEnabled(env)) return EDITION_SCHEMA_KEY + "-preview-collector-v2";
  return env.VERCEL_ENV === "production"
    ? EDITION_SCHEMA_KEY
    : `${EDITION_SCHEMA_KEY}-${env.VERCEL_ENV ?? "local"}`;
}

export const EDITION_CACHE_KEY = editionCacheKey(process.env);

/** The publishable variant of the front-page result: at least one article. */
export type OkEdition = Extract<SectionedFrontPageResult, { status: "ok" }>;

/**
 * Pure edition policy (D-05, D-06, D-07). Loads the composed edition once,
 * with the caller's explicit `now`, and rejects it only when it errored or
 * composed zero articles. A partial outage that still yields at least one
 * article publishes normally: there is no source-count floor and no
 * article-count-drop rule.
 *
 * It THROWS instead of returning the error variant because `unstable_cache`
 * writes any returned value over the cached entry for a full window, whereas
 * a throw during a refresh keeps the last good entry (RESEARCH F1, F2).
 *
 * The accepted edition is returned as the very object the loader produced:
 * no copy and no added field, so nothing marks an edition as stale (D-06) and
 * `generatedAt` is always the time that edition was composed. There is no
 * maximum age (D-07): the last good edition is served until a non-empty
 * refresh succeeds, and its Updated time shows its age.
 *
 * The store is the persistence seam of Plan 23-05 and defaults to
 * `createStore(process.env)`: Upstash in production, the KV-down `NULL_STORE`
 * everywhere else (Plan 23-06); the budget line reports its command count on success and on
 * failure. Never reads the wall clock: `now` is the caller's (D-12). Elapsed time and
 * CPU are measured only inside `withBudgetLine`, and every call logs exactly
 * one budget line (a rejected edition logs ok 0 and rcW 0).
 */
export async function produceEdition(
  now: number,
  load: (now: number, store: Store) => Promise<SectionedFrontPageResult> = getFrontPage,
  store: Store = createStore(process.env)
): Promise<OkEdition> {
  return withBudgetLine("edition", async () => {
    const loaded = await load(now, store);
    if (loaded.status !== "ok") {
      throw new Error(`edition rejected: ${loaded.reason}`);
    }
    // Production policy is unchanged; only the guarded empty fixture variant may publish zero articles (D-37).
    if (loaded.articles.length === 0 && fixtureVariant() !== "empty") {
      throw new Error("edition rejected: zero articles");
    }
    return loaded;
  }, (edition) => ({
    n: edition.articles.length,
    bytes: Buffer.byteLength(JSON.stringify(edition), "utf-8"),
    rcW: 1,
    kvCmd: store.commands(),
    crit: edition.articles.filter((a) => a.importance === "critical").length,
    hEv: edition.changes.filter((c) => c.at === Date.parse(edition.generatedAt)).length,
    hSt:
      edition.history.status !== "ok" ? "unavailable"
      : edition.history.baselineAt === edition.generatedAt ? "baseline"
      : "ok",
  }), undefined, () => ({ kvCmd: store.commands() }));
}
