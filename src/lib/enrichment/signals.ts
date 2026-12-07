import { fixtureEditionEnabled } from "../config/fixtureMode.ts";
import { CVE_ID_SHAPE } from "../cveChips.ts";
import { fixtureSignals } from "../fixture/enrichment.ts";
import type { fetchWithValidatedRedirect } from "../pipeline/fetchWithValidatedRedirect.ts";
import { KV_CVE_CHECK_KEY, KV_EPSS_CHECK_KEY, KV_EPSS_KEY, KV_KEV_CHECK_KEY, KV_KEV_KEY, kvCveKey } from "../state/kv.ts";
import type { Store } from "../state/store.ts";
import type { EnrichmentSnapshot, KevState } from "../types.ts";
import { SSVC_MAX_LOOKUPS } from "./config.ts";
import { loadCveRecords, type CveLoadDeps } from "./cveRecord.ts";
import { kevHealth, unavailableSnapshot } from "./enrich.ts";
import { loadEpss, type EpssLoadDeps } from "./epss.ts";
import { loadKev } from "./kev.ts";

export type SignalDeps = {
  fetcher?: typeof fetchWithValidatedRedirect;
  kevUrl?: string;
  /** Test-only EPSS url, floors and caps (the production floor is far too large for a hermetic file). */
  epss?: EpssLoadDeps;
  /** Test-only CVE record url, timeouts and pool limits. */
  cve?: CveLoadDeps;
};

/**
 * The exploitation signals for one regeneration, read from KV and refreshed
 * by conditional requests (ENR-10, D-03). One `getMany` and at most one
 * `setMany`. Never throws: any failure is the tri-state `unavailable`, never
 * `not-listed` (D-07). SSVC and CVSS come from one CVE record per CVE, stored
 * in KV (ENR-12, ENR-13); KEV-listed CVEs are looked up like the rest (D-32).
 * It calls no cache wrapper: it runs inside the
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
    const got = await store.getMany([
      KV_KEV_KEY,
      KV_KEV_CHECK_KEY,
      KV_EPSS_KEY,
      KV_EPSS_CHECK_KEY,
      KV_CVE_CHECK_KEY,
      ...unique.slice(0, SSVC_MAX_LOOKUPS).map(kvCveKey),
    ]);
    const [{ read, writes: kevWrites }, epss, cve] = await Promise.all([
      loadKev({ kev: got?.[0] ?? null, chk: got?.[1] ?? null }, now, { fetcher: deps.fetcher, url: deps.kevUrl }),
      loadEpss({ epss: got?.[2] ?? null, chk: got?.[3] ?? null }, unique, now, {
        fetcher: deps.fetcher,
        ...deps.epss,
      }),
      loadCveRecords({ records: got?.slice(5) ?? [], chk: got?.[4] ?? null }, unique, now, {
        fetcher: deps.fetcher,
        ...deps.cve,
      }),
    ]);
    const writes = { ...kevWrites, ...epss.writes, ...cve.writes };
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
      if (Object.hasOwn(cve.states, id)) {
        base.byCve[id].ssvc = cve.states[id].ssvc;
        base.byCve[id].cvss = cve.states[id].cvss;
      }
    }
    base.health.kev = health;
    base.health.epss = epss.health;
    base.health.ssvc = cve.health;
    return base;
  } catch {
    return unavailableSnapshot(unique);
  }
}
