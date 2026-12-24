import { CVE_ID_SHAPE } from "../cveChips.ts";
import { kevRecentDate } from "../importance/why.ts";
import type { CveEnrichment, EnrichmentHealth, EnrichmentSnapshot, KevRead } from "../types.ts";
import { KEV_MAX_AGE_HOURS, SSVC_MAX_LOOKUPS } from "./config.ts";

/**
 * Pure helpers shared by the signal loader and the page: CVE de-duplication,
 * KEV health, the degraded-enrichment notice lines. Plain TypeScript, no React
 * import, never reads the clock: `now` is the caller's. Signals are joined
 * once, in the edition (`loadSignals`).
 */

const KEV_MAX_AGE_MS = KEV_MAX_AGE_HOURS * 60 * 60 * 1000;

/**
 * Every valid CVE ID across the articles, once each, in first-appearance
 * order. Only IDs matching the anchored `CVE_ID_SHAPE` survive, so a
 * malformed ID can never become an enrichment key.
 */
export function uniqueCves(articles: ReadonlyArray<{ cves: readonly string[] }>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const article of articles) {
    for (const id of article.cves) {
      if (typeof id === "string" && CVE_ID_SHAPE.test(id) && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
  }
  return out;
}

/**
 * KEV health for the page notice (D-10). `unavailable` (with a null
 * `fetchedAt`) unless a well-formed map was read. A map aged at most
 * `KEV_MAX_AGE_HOURS` is `ok`, any older one is `stale`: it is still used and
 * never dropped for age. A `fetchedAt` in the future counts as age 0 (the map
 * can be fetched after the edition's own timestamp).
 */
export function kevHealth(read: KevRead, now: number): EnrichmentHealth["kev"] {
  const unavailable = { status: "unavailable", fetchedAt: null } as const;
  if (read.status !== "ok") return unavailable;
  const map = read.map as unknown;
  if (typeof map !== "object" || map === null) return unavailable;
  const m = map as { version?: unknown; entries?: unknown; fetchedAt?: unknown };
  if (m.version !== 1 || typeof m.entries !== "object" || m.entries === null) return unavailable;
  if (typeof m.fetchedAt !== "string") return unavailable;
  const fetchedMs = Date.parse(m.fetchedAt);
  if (!Number.isFinite(fetchedMs)) return unavailable;
  const age = Math.max(0, now - fetchedMs);
  return { status: age <= KEV_MAX_AGE_MS ? "ok" : "stale", fetchedAt: m.fetchedAt };
}

export function unavailableSnapshot(ids: readonly string[]): EnrichmentSnapshot {
  const byCve: Record<string, CveEnrichment> = {};
  for (const id of ids) {
    byCve[id] = {
      kev: { state: "unavailable" },
      epss: { state: "unavailable" },
      ssvc: { state: "unavailable" },
      cvss: { state: "unavailable" },
    };
  }
  return {
    byCve,
    health: {
      kev: { status: "unavailable", fetchedAt: null },
      epss: { status: "unavailable", requested: ids.length, unavailable: ids.length },
      ssvc: { status: "unavailable", requested: ids.length, unavailable: ids.length },
    },
  };
}

/**
 * Subject CVEs of the edition whose CVSS the rows cannot show: no own
 * `byCve` entry, or a CVSS state of `unavailable`. CVSS renders nothing on a
 * row when unavailable (D-21), so the Data status notice is its only
 * disclosure (D-20). `health.ssvc` alone is not enough: a KEV-listed CVE has
 * SSVC `skipped`, so a failed CVE-record read for it never reaches the health.
 */
export function cvssUnavailableCount(
  articles: ReadonlyArray<{ cves: readonly string[] }>,
  byCve: Readonly<Record<string, CveEnrichment>>
): number {
  return uniqueCves(articles).filter(
    (id) => !Object.hasOwn(byCve, id) || byCve[id].cvss.state === "unavailable"
  ).length;
}

/**
 * The KEV part of the Data status lines: one line when KEV is stale or unavailable, none otherwise.
 * Shared by the front page's `enrichmentNoticeLines` and /advisories' `cveNoticeLines`, so both pages word it alike.
 */
export function kevNoticeLines(health: EnrichmentHealth): string[] {
  const kevUnavailable = "KEV data unavailable. Exploitation status may be missing.";
  if (health.kev.status === "unavailable") return [kevUnavailable];
  if (health.kev.status !== "stale") return [];
  const fetchedMs = typeof health.kev.fetchedAt === "string" ? Date.parse(health.kev.fetchedAt) : NaN;
  if (!Number.isFinite(fetchedMs)) return [kevUnavailable];
  const iso = new Date(fetchedMs).toISOString();
  const [d, mon] = kevRecentDate(iso.slice(0, 10)).split(" ");
  return [`KEV data last refreshed ${mon} ${d}, ${iso.slice(11, 16)} UTC. Newer exploitation listings may be missing.`];
}

/**
 * The Data status lines for degraded enrichment (D-20, D-21), one string per
 * affected source in the order KEV, EPSS, SSVC, CVSS; empty when every source
 * is healthy and every subject CVE's CVSS was read. Built from a fixed
 * vocabulary plus one date re-serialised by `toISOString`, so no upstream text
 * or error message reaches a visitor (T-07-22, T-27-05). The wording describes
 * the availability of a data source only and never implies a CVE is safe or
 * not listed (D-03). Pure and clock-free. CVSS and SSVC come from the same CVE
 * record, so the CVSS line follows `health.ssvc`; `cvssUnavailable` adds the
 * per-CVE misses that `health.ssvc` does not count. At most one CVSS line.
 *
 * `cveTotal` is the edition's distinct subject CVE count (ENR-17, D-13). Past
 * `SSVC_MAX_LOOKUPS` the surplus is never looked up and reads unavailable, so
 * one exact-count line names them and the generic SSVC and CVSS partial lines
 * show only when more CVEs than that failed for another reason.
 */
export function enrichmentNoticeLines(
  health: EnrichmentHealth,
  cvssUnavailable: number,
  cveTotal = 0
): string[] {
  const lines: string[] = kevNoticeLines(health);
  const notLookedUp = Math.max(0, cveTotal - SSVC_MAX_LOOKUPS);

  if (health.epss.status === "unavailable") {
    lines.push("EPSS data unavailable. Exploitation probability may be missing.");
  } else if (health.epss.status === "partial") {
    lines.push("EPSS unavailable for some CVEs. Those show EPSS ?, not a low probability.");
  }

  if (notLookedUp > 0) {
    lines.push(
      `${notLookedUp} of ${cveTotal} CVEs were not looked up because of the lookup limit; SSVC and CVSS are unavailable for them.`
    );
  }

  if (health.ssvc.status === "unavailable") {
    lines.push("CISA SSVC data unavailable. CISA exploitation assessments may be missing.");
    lines.push("CVSS data unavailable. Severity scores may be missing.");
  } else {
    const ssvcPartial = health.ssvc.status === "partial" && health.ssvc.unavailable > notLookedUp;
    if (ssvcPartial) {
      lines.push(
        "CISA SSVC unavailable for some CVEs. Their assessment is missing from the rows, not a finding of none."
      );
    }
    if (ssvcPartial || cvssUnavailable > notLookedUp) {
      lines.push(
        "CVSS unavailable for some CVEs. Their severity score is missing from the rows, not a low score."
      );
    }
  }

  return lines;
}
