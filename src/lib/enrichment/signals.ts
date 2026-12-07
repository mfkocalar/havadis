import { fixtureEditionEnabled } from "../config/fixtureMode.ts";
import { CVE_ID_SHAPE } from "../cveChips.ts";
import { fixtureSignals } from "../fixture/enrichment.ts";
import type { fetchWithValidatedRedirect } from "../pipeline/fetchWithValidatedRedirect.ts";
import { KV_EPSS_CHECK_KEY, KV_EPSS_KEY, KV_KEV_CHECK_KEY, KV_KEV_KEY } from "../state/kv.ts";
import type { Store } from "../state/store.ts";
import type { EnrichmentSnapshot, KevState } from "../types.ts";
import { kevHealth, unavailableSnapshot } from "./enrich.ts";
import { loadEpss, type EpssLoadDeps } from "./epss.ts";
import { loadKev } from "./kev.ts";

export type SignalDeps = {
  fetcher?: typeof fetchWithValidatedRedirect;
  kevUrl?: string;
  /** Test-only EPSS url, floors and caps (the production floor is far too large for a hermetic file). */
  epss?: EpssLoadDeps;
};

/**
 * The exploitation signals for one regeneration, read from KV and refreshed
 * by conditional requests (ENR-10, D-03). One `getMany` and at most one
 * `setMany`. Never throws: any failure is the tri-state `unavailable`, never
 * `not-listed` (D-07). KEV and EPSS are real; SSVC stays `unavailable` until
 * plan 26-10. It calls no cache wrapper: it runs inside the
 * edition callback, and a nested one would be bypassed (Phase 21 S1).
 *
 * Cut point (Phase 22, D-01): with no injected `fetcher`, the fixture switch
 * returns `fixtureSignals(ids, now)` with no request and no KV call.
 *
 * A listed CVE reads listed whatever the copy's age; an absent one reads
 * `not-listed` only while the last successful check is within `kevHealth`'s
 * 72 h window (D-31).
 */
export async function loadSignals(
  ids: readonly string[],
  store: Store,
  now: number,
  deps: SignalDeps = {}
): Promise<EnrichmentSnapshot> {
  if (deps.fetcher === undefined && fixtureEditionEnabled()) return fixtureSignals(ids, now);
  const unique = [...new Set(ids.filter((id) => typeof id === "string" && CVE_ID_SHAPE.test(id)))];
  try {
    const got = await store.getMany([KV_KEV_KEY, KV_KEV_CHECK_KEY, KV_EPSS_KEY, KV_EPSS_CHECK_KEY]);
    const [{ read, writes: kevWrites }, epss] = await Promise.all([
      loadKev({ kev: got?.[0] ?? null, chk: got?.[1] ?? null }, now, { fetcher: deps.fetcher, url: deps.kevUrl }),
      loadEpss({ epss: got?.[2] ?? null, chk: got?.[3] ?? null }, unique, now, {
        fetcher: deps.fetcher,
        ...deps.epss,
      }),
    ]);
    const writes = { ...kevWrites, ...epss.writes };
    // With KV down nothing was read, so nothing is written: a failed check must not overwrite a good record.
    if (got !== null && Object.keys(writes).length > 0) await store.setMany(writes);

    const base = unavailableSnapshot(unique);
    const health = kevHealth(read, now);
    const entries = read.status === "ok" ? read.map.entries : {};
    for (const id of unique) {
      let kev: KevState = { state: "unavailable" };
      if (Object.hasOwn(entries, id)) {
        const e = entries[id];
        kev = { state: "listed", added: e.added, due: e.due, ransomware: e.ransomware };
      } else if (health.status === "ok") {
        kev = { state: "not-listed" };
      }
      base.byCve[id].kev = kev;
      base.byCve[id].epss = epss.states[id];
    }
    base.health.kev = health;
    base.health.epss = epss.health;
    return base;
  } catch {
    return unavailableSnapshot(unique);
  }
}
