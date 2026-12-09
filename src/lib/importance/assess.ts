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

const ssvcActive = (e: CveEnrichment) => e.ssvc.state === "assessed" && e.ssvc.exploitation === "active";

/**
 * 1 the Critical rules (recent KEV; SSVC active when KEV proves not-listed, D-28),
 * 2 older KEV, SSVC poc, SSVC active with KEV unavailable (D-33: an outage never
 * floods Critical), 3 the EPSS cut, 4 the CVSS cut (v2.0 never counts, A5), 5 none.
 */
function rankOf(e: CveEnrichment, now: number): 1 | 2 | 3 | 4 | 5 {
  if (e.kev.state === "listed") return kevIsRecent(e.kev.added, now) ? 1 : 2;
  if (ssvcActive(e)) return e.kev.state === "not-listed" ? 1 : 2;
  if (e.ssvc.state === "assessed" && e.ssvc.exploitation === "poc") return 2;
  if (e.epss.state === "scored" && e.epss.score >= EPSS_EMPHASIS_THRESHOLD) return 3;
  if (e.cvss.state === "scored" && e.cvss.version !== "2.0" && e.cvss.score >= CVSS_HIGH_MIN) return 4;
  return 5;
}

type Read = { id: string; e: CveEnrichment; rank: number; epss: number; cvss: number };

/** Higher rule rank first, then higher EPSS, then higher CVSS; the earlier CVE wins a full tie. */
function stronger(a: Read, b: Read): boolean {
  if (a.rank !== b.rank) return a.rank < b.rank;
  if (a.epss !== b.epss) return a.epss > b.epss;
  return a.cvss > b.cvss;
}

export function assessStory(
  input: AssessInput,
  byCve: Readonly<Record<string, CveEnrichment>>,
  now: number
): Assessment {
  const reads: Read[] = [...new Set(input.cves)].map((id) => {
    const e = Object.hasOwn(byCve, id) ? byCve[id] : UNKNOWN;
    return {
      id,
      e,
      rank: rankOf(e, now),
      epss: e.epss.state === "scored" ? e.epss.score : -1,
      cvss: e.cvss.state === "scored" ? e.cvss.score : -1,
    };
  });
  const strongest = reads.reduce<Read | null>((a, b) => (a === null || stronger(b, a) ? b : a), null);

  // 0 normal, 1 high, 2 critical
  let level = strongest === null || strongest.rank === 5 ? 0 : strongest.rank === 1 ? 2 : 1;

  // D-12, D-13: a claim raises a story only when KEV and SSVC do not already speak for it.
  const claimApplies =
    input.claim !== null && !reads.some((r) => r.e.kev.state === "listed" || ssvcActive(r.e));
  if (input.claim !== null && claimApplies) {
    // D-34: Critical needs KEV to have been read for every subject CVE (none to read is vacuously fine).
    const critical = input.claim.authority && reads.every((r) => r.e.kev.state === "not-listed");
    level = Math.max(level, critical ? 2 : 1);
  }
  // D-14: CVE-less incident stories need two independent publishers.
  if (reads.length === 0 && input.incident !== null && input.independentPublishers >= 2) level = Math.max(level, 1);

  if (level === 0) return { importance: "normal", why: null };
  return {
    importance: level === 2 ? "critical" : "high",
    why: buildWhy({
      strongest: strongest === null ? null : { id: strongest.id, e: strongest.e },
      cveCount: reads.length,
      kevRecent: strongest !== null && strongest.e.kev.state === "listed" && kevIsRecent(strongest.e.kev.added, now),
      cvssOnly: level === 1 && strongest !== null && strongest.rank === 4 && !claimApplies,
      claim: input.claim,
      incident: input.incident,
      independentPublishers: input.independentPublishers,
    }),
  };
}
