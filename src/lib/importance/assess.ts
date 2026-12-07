import { EPSS_EMPHASIS_THRESHOLD } from "../enrichment/config.ts";
import type { Claim, CveEnrichment, Importance, IncidentKind, WhyPart } from "../types.ts";
import { buildWhy } from "./why.ts";

/**
 * The one band function (IMP-01, IMP-02, D-03): a pure decision from a story's
 * subject CVEs and their KEV, SSVC, EPSS and CVSS states. It has no input for
 * mentioned CVEs, so a CVE named only in the body can never promote a story
 * (D-02, IMP-05). Reads no clock: `now` is passed in.
 */

/** A KEV listing this recent makes a story Critical (D-01, D-17). */
export const KEV_RECENT_DAYS = 30;
/** CVSS at or above this makes a story High, never Critical (D-19). */
export const CVSS_HIGH_MIN = 9.0;

const DAY_MS = 86_400_000;
const UNKNOWN: CveEnrichment = {
  kev: { state: "unavailable" },
  epss: { state: "unavailable" },
  ssvc: { state: "unavailable" },
  cvss: { state: "unavailable" },
};

export type AssessInput = {
  /** Subject CVEs only (D-02). */
  cves: readonly string[];
  independentPublishers: number;
  claim: Claim | null;
  incident: IncidentKind | null;
};
export type Assessment = { importance: Importance; why: WhyPart[] | null };

/** A `dateAdded` is midnight UTC of its date; a date after `now` counts as recent. */
function kevIsRecent(added: string, now: number): boolean {
  return Date.parse(`${added}T00:00:00Z`) >= now - KEV_RECENT_DAYS * DAY_MS;
}

/** 1 Critical rule, 2 to 4 High rules, 5 none. */
function rankOf(e: CveEnrichment, now: number): 1 | 2 | 3 | 4 | 5 {
  if (e.kev.state === "listed") return kevIsRecent(e.kev.added, now) ? 1 : 2;
  if (
    e.epss.state === "scored" &&
    e.epss.score >= EPSS_EMPHASIS_THRESHOLD
  ) {
    return 3;
  }
  if (e.cvss.state === "scored" && e.cvss.version !== "2.0" && e.cvss.score >= CVSS_HIGH_MIN) return 4;
  return 5;
}

export function assessStory(
  input: AssessInput,
  byCve: Readonly<Record<string, CveEnrichment>>,
  now: number
): Assessment {
  const reads = [...new Set(input.cves)].map((id) => {
    const e = Object.hasOwn(byCve, id) ? byCve[id] : UNKNOWN;
    return { id, e, rank: rankOf(e, now) };
  });
  const strongest = reads.reduce<(typeof reads)[number] | null>((a, b) => (a === null || b.rank < a.rank ? b : a), null);
  const level = strongest === null || strongest.rank === 5 ? 0 : strongest.rank === 1 ? 2 : 1;
  if (level === 0) return { importance: "normal", why: null };
  return {
    importance: level === 2 ? "critical" : "high",
    why: buildWhy({
      strongest: strongest === null ? null : { id: strongest.id, e: strongest.e },
      cveCount: reads.length,
      kevRecent: strongest !== null && strongest.e.kev.state === "listed" && kevIsRecent(strongest.e.kev.added, now),
      independentPublishers: input.independentPublishers,
    }),
  };
}
