import { CVE_ID_SHAPE } from "../cveChips.ts";
import type { CveEnrichment, EnrichmentHealth, EnrichmentSnapshot, KevRead } from "../types.ts";
import { KEV_MAX_AGE_HOURS } from "./config.ts";

/**
 * Pure helpers shared by the signal loader and the page: CVE de-duplication,
 * KEV health, the degraded-enrichment notice. Plain TypeScript, no React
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
 * The page's one-line notice about degraded enrichment (ENR-05, D-08, D-10,
 * D-11), or null when every provider is healthy. Built from a fixed
 * vocabulary plus one date re-serialised by `toISOString`, so no upstream text
 * or error message can reach a visitor. The parts come in the order KEV, EPSS,
 * SSVC, joined with " · ". Pure and clock-free.
 *
 * The wording describes the availability of a data source only. It never says
 * or implies anything about a CVE's KEV membership or safety (D-09): a CVE
 * that is simply not listed has no visual at all.
 */
export function enrichmentNotice(health: EnrichmentHealth): string | null {
  const parts: string[] = [];

  if (health.kev.status === "unavailable") {
    parts.push("KEV data unavailable");
  } else if (health.kev.status === "stale") {
    const fetchedMs =
      typeof health.kev.fetchedAt === "string" ? Date.parse(health.kev.fetchedAt) : NaN;
    parts.push(
      Number.isFinite(fetchedMs)
        ? `KEV data from ${new Date(fetchedMs).toISOString().slice(0, 10)}`
        : "KEV data unavailable"
    );
  }

  if (health.epss.status === "unavailable") {
    parts.push("EPSS data unavailable");
  } else if (health.epss.status === "partial") {
    parts.push("EPSS partially unavailable");
  }

  if (health.ssvc.status === "unavailable") {
    parts.push("SSVC data unavailable");
  } else if (health.ssvc.status === "partial") {
    parts.push("SSVC partially unavailable");
  }

  return parts.length === 0 ? null : parts.join(" · ");
}
