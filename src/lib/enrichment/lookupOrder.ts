import { TRUST_RANK } from "../config/clusterLexicon.ts";
import type { Claim, SourceType } from "../types.ts";

/** What the ordering reads from a clustered story. Pre-lookup data only. */
export type LookupStory = {
  cves: readonly string[];
  claim: Claim | null;
  sourceType: SourceType;
  independentPublishers: number;
  publishedAt: string;
};

type Key = readonly [number, number, number, number, number];

const keyOf = (s: LookupStory, now: number): Key => {
  const t = Date.parse(s.publishedAt);
  return [
    s.claim === null ? 2 : s.claim.authority ? 0 : 1,
    TRUST_RANK[s.sourceType],
    -s.independentPublishers,
    s.cves.length,
    // A future time ranks as now; an unparseable one ranks after every parseable one.
    Number.isNaN(t) ? Number.POSITIVE_INFINITY : -Math.min(t, now),
  ];
};

const cmpKey = (a: Key, b: Key): number => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
};

/**
 * The edition's subject CVEs in lookup-priority order (ENR-15, D-10), so the
 * 100-lookup cap spends its budget on what matters. A story's key is, in order:
 * claim strength (authority claim, then other claim, then none), `TRUST_RANK`
 * of its lead source type, more independent publishers, fewer CVEs (fan-out
 * lowers each CVE's rank with no cutoff, D-12), newer `publishedAt`. A CVE named
 * by several stories keeps the best key among them (D-12); ties end on the CVE
 * id in code-unit order, so no input position, clock read or randomness decides.
 * Claim comes first because an exploited-in-the-wild report is the strongest
 * reason to spend a lookup; a claim-bearing roundup therefore still outranks a
 * no-claim single-CVE story, as locked. Takes no exploitation-catalogue input
 * and does no store access (D-11).
 */
export function orderCvesForLookup(stories: readonly LookupStory[], now: number): string[] {
  const best = new Map<string, Key>();
  for (const story of stories) {
    const key = keyOf(story, now);
    for (const id of story.cves) {
      const held = best.get(id);
      if (held === undefined || cmpKey(key, held) < 0) best.set(id, key);
    }
  }
  return [...best.keys()].sort((a, b) => cmpKey(best.get(a)!, best.get(b)!) || (a < b ? -1 : a > b ? 1 : 0));
}
