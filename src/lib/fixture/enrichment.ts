import { CVE_ID_SHAPE } from "../cveChips.ts";
import type { CacheableSsvcState, CvssState, EnrichmentSnapshot, EpssState, KevMap, KevState } from "../types.ts";

/**
 * Committed KEV, EPSS and SSVC data for the fixture edition (Phase 22, D-01),
 * keyed by fictional CVE IDs in 2099 and read only behind the fixture switch
 * (`src/lib/config/fixtureMode.ts`). Hand-written, never a live capture.
 */

const DAY_MS = 86_400_000;
const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/**
 * A `KevMap` literal for the fixture stories. It never goes through
 * `parseKev`, which rejects fewer than `KEV_MIN_ENTRIES` entries. `fetchedAt`
 * comes from `now`, so the map reads `ok` and never `stale`. The listing dates
 * derive from `now` as well (Pitfall 8): the first ID was added 5 days ago (a
 * recent listing, Critical) and the second 3 years ago (older, High), so the
 * fixture edition keeps both bands whatever the clock.
 */
export function fixtureKevMap(now: number): KevMap {
  return {
    version: 1,
    fetchedAt: new Date(now).toISOString(),
    catalogVersion: "fixture",
    entries: {
      "CVE-2099-10001": { added: isoDay(now - 5 * DAY_MS), due: isoDay(now + 16 * DAY_MS), ransomware: true },
      "CVE-2099-10003": { added: isoDay(now - 3 * 365 * DAY_MS), due: "", ransomware: false },
      // The 2026-11-10 critique case: attackers exploit it, so it is recent and Critical (D-09).
      "CVE-2099-10101": { added: isoDay(now - 2 * DAY_MS), due: isoDay(now + 19 * DAY_MS), ransomware: false },
      // The every-part story's strongest CVE.
      "CVE-2099-10201": { added: isoDay(now - 9 * DAY_MS), due: isoDay(now + 12 * DAY_MS), ransomware: false },
    },
  };
}

const FIXTURE_EPSS: Readonly<Record<string, { score: number; percentile: number }>> = {
  "CVE-2099-10002": { score: 0.42, percentile: 0.97 },
  "CVE-2099-10004": { score: 0.03, percentile: 0.62 },
  "CVE-2099-10201": { score: 0.42, percentile: 0.97 },
  "CVE-2099-10301": { score: 0.18, percentile: 0.88 },
};

/** Scored CVSS for some fixture IDs; an ID outside the table reads `unscored`. */
const FIXTURE_CVSS: Readonly<Record<string, Extract<CvssState, { state: "scored" }>>> = {
  "CVE-2099-10001": { state: "scored", score: 9.8, source: "CNA", version: "3.1" },
  "CVE-2099-10002": { state: "scored", score: 8.1, source: "CISA-ADP", version: "3.1" },
  "CVE-2099-10004": { state: "scored", score: 6.5, source: "CNA", version: "3.1" },
  // The CVSS-only critique case: High, never "Critical severity" (D-09).
  "CVE-2099-10102": { state: "scored", score: 10, source: "CNA", version: "3.1" },
  "CVE-2099-10201": { state: "scored", score: 9.8, source: "CNA", version: "3.1" },
};

/**
 * Per-ID sources that read `unavailable` in `fixtureSignals`, over any other
 * table. The one entry has EPSS raising the story, so its sentence ends
 * `CVSS data unavailable`.
 */
export const FIXTURE_UNAVAILABLE: Readonly<Record<string, readonly ("kev" | "ssvc" | "epss" | "cvss")[]>> = {
  "CVE-2099-10301": ["cvss"],
};

/**
 * A state for every input ID that matches `CVE_ID_SHAPE`, each ID once:
 * `scored` for the IDs in the table (one score at or above 0.1, one below),
 * `no-row` for every other valid ID. Never `unavailable`, so the page shows no
 * EPSS notice. `now` stamps the score date (a fictional day when omitted).
 */
export function fixtureEpssStates(ids: readonly string[], now: number = Date.UTC(2099, 0, 15)): Record<string, EpssState> {
  const date = isoDay(now);
  const out: Record<string, EpssState> = {};
  for (const id of ids) {
    if (typeof id !== "string" || !CVE_ID_SHAPE.test(id) || Object.hasOwn(out, id)) continue;
    const row = Object.hasOwn(FIXTURE_EPSS, id) ? FIXTURE_EPSS[id] : undefined;
    out[id] = row ? { state: "scored", score: row.score, percentile: row.percentile, date } : { state: "no-row" };
  }
  return out;
}

/**
 * `assessed` with exploitation `active` for CVE-2099-10002 and CVE-2099-10201,
 * `assessed` with `poc` for CVE-2099-10004, and `not-assessed` for every other
 * ID.
 */
export function fixtureSsvcState(id: string): CacheableSsvcState {
  if (id === "CVE-2099-10002" || id === "CVE-2099-10201") {
    return { state: "assessed", exploitation: "active", automatable: "yes", technicalImpact: "total" };
  }
  if (id === "CVE-2099-10004") {
    return { state: "assessed", exploitation: "poc", automatable: "no", technicalImpact: "partial" };
  }
  return { state: "not-assessed" };
}

/**
 * The whole snapshot for the fixture edition, built from the tables above and
 * `now` with no request and no KV call. An ID in no table follows the signal
 * input convention: KEV not-listed, EPSS no-row, SSVC not-assessed (each prints
 * nothing) and CVSS unscored (prints "CVSS not yet scored"). A source listed
 * for the ID in `FIXTURE_UNAVAILABLE` reads `unavailable` over any table.
 * Health is ok, so the fixture page shows no enrichment notice.
 */
export function fixtureSignals(ids: readonly string[], now: number): EnrichmentSnapshot {
  const unique = [...new Set(ids.filter((id) => typeof id === "string" && CVE_ID_SHAPE.test(id)))];
  const kevMap = fixtureKevMap(now);
  const epss = fixtureEpssStates(unique, now);
  const byCve: EnrichmentSnapshot["byCve"] = {};
  for (const id of unique) {
    const down = Object.hasOwn(FIXTURE_UNAVAILABLE, id) ? FIXTURE_UNAVAILABLE[id] : [];
    const entry = Object.hasOwn(kevMap.entries, id) ? kevMap.entries[id] : undefined;
    const kev: KevState = entry ? { state: "listed", ...entry } : { state: "not-listed" };
    byCve[id] = {
      kev: down.includes("kev") ? { state: "unavailable" } : kev,
      epss: down.includes("epss") ? { state: "unavailable" } : epss[id],
      ssvc: down.includes("ssvc") ? { state: "unavailable" } : fixtureSsvcState(id),
      cvss: down.includes("cvss")
        ? { state: "unavailable" }
        : Object.hasOwn(FIXTURE_CVSS, id)
          ? FIXTURE_CVSS[id]
          : { state: "unscored" },
    };
  }
  return {
    byCve,
    health: {
      kev: { status: "ok", fetchedAt: kevMap.fetchedAt },
      epss: { status: "ok", requested: unique.length, unavailable: 0 },
      ssvc: { status: "ok", requested: unique.length, unavailable: 0 },
    },
  };
}
