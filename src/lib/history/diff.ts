import { createHash } from "node:crypto";
import type { ChangeEvent, ChangeType, Claim, KevState, SsvcState } from "../types.ts";
import { type CveState, type StoryState, cleanSpeaker, eventId, isDateAdded } from "./record.ts";

/** One story of the edition. Story ids arrive here from the clustered stories; this module never derives one (HIST-05). */
export type ObservedStory = { id: string; memberIds: readonly string[]; cves: readonly string[]; claims: readonly Claim[] };
/** This regeneration's facts. EPSS is deliberately absent: it cannot move state or record an event (D-09). */
export type Observed = {
  at: number;
  stories: readonly ObservedStory[];
  cves: Readonly<Record<string, { kev: KevState; ssvc: SsvcState }>>;
};
export type Prev = { stories: ReadonlyMap<string, StoryState>; cves: ReadonlyMap<string, CveState> };
/** The new events, and only the subjects whose stored record changes. */
export type Derived = { events: ChangeEvent[]; stories: Record<string, StoryState>; cves: Record<string, CveState> };

const RECENT_KEV_MS = 72 * 3_600_000;
const RANK = { none: 0, poc: 1, active: 2 } as const;
const UNAVAILABLE = { kev: { state: "unavailable" }, ssvc: { state: "unavailable" } } as const;

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const union = (...lists: readonly (readonly string[])[]) => [...new Set(lists.flat())].sort();
const storySig = (ids: readonly string[]) => createHash("sha256").update(union(ids).join(",")).digest("base64url").slice(0, 12);

/**
 * Pure: reads no clock and does no I/O. Stored state is a ratchet, so a missing or failed signal
 * never moves it and never records an event (D-16); every event id ignores the time (D-15).
 */
export function deriveEvents(prev: Prev, observed: Observed, baseline: boolean): Derived {
  const { at } = observed;
  const out: Derived = { events: [], stories: {}, cves: {} };
  const emit = (t: ChangeType, s: string, f: string) => void out.events.push({ id: eventId(t, s, f), t, s, f, at });
  const cveSpeakers = new Map<string, Set<string>>();
  const seen = new Set<string>();

  for (const st of observed.stories) {
    // Authority speakers only: a news-outlet claim records nothing (D-06).
    const speakers = union(st.claims.filter((c) => c.authority).map((c) => cleanSpeaker(c.speaker)).filter((s) => s !== ""));
    for (const cve of st.cves) cveSpeakers.set(cve, new Set([...(cveSpeakers.get(cve) ?? []), ...speakers]));
    if (seen.has(st.id)) continue;
    seen.add(st.id);

    const noCve = st.cves.length === 0;
    const sig = storySig(st.memberIds);
    const priors = union([st.id], st.memberIds).flatMap((id) => prev.stories.get(id) ?? []);
    let next: StoryState;
    if (baseline) {
      next = { v: 1, first: at, last: at, sig, cl: noCve ? speakers : [] };
    } else if (priors.length === 0) {
      emit("first", st.id, "");
      if (noCve) for (const sp of speakers) emit("claim", st.id, sp);
      next = { v: 1, first: at, last: at, sig, cl: noCve ? speakers : [] };
    } else {
      // A merge keeps the earliest first-observed time of any member and never records `first` (D-12).
      const known = union(...priors.map((p) => p.cl));
      const fresh = noCve ? speakers.filter((sp) => !known.includes(sp)) : [];
      for (const sp of fresh) emit("claim", st.id, sp);
      next = { v: 1, first: Math.min(...priors.map((p) => p.first)), last: at, sig, cl: union(known, fresh) };
      const cur = prev.stories.get(st.id);
      if (cur && cur.first === next.first && cur.sig === sig && sameList(union(cur.cl), next.cl)) continue;
    }
    out.stories[st.id] = next;
  }

  for (const cve of [...cveSpeakers.keys()].sort()) {
    const cur = baseline ? null : (prev.cves.get(cve) ?? null);
    const o = observed.cves[cve] ?? UNAVAILABLE;

    const kevStored = cur?.kev ?? null;
    let kev = kevStored;
    let kevEvent: string | null = null;
    if (o.kev.state === "listed" && isDateAdded(o.kev.added)) {
      if (typeof kevStored !== "string") {
        kev = o.kev.added;
        // D-20: a first sight that is already old records nothing; a stored not-listed always records (D-08).
        if (!baseline && (kevStored === false || Date.parse(`${o.kev.added}T00:00:00.000Z`) >= at - RECENT_KEV_MS)) kevEvent = o.kev.added;
      }
    } else if (o.kev.state === "not-listed" && kevStored === null) {
      kev = false;
    }

    const ssvcStored = cur?.ssvc ?? null;
    let ssvc = ssvcStored;
    let ssvcEvent: "poc" | "active" | null = null;
    if (o.ssvc.state === "assessed") {
      const x = o.ssvc.exploitation;
      if (ssvcStored === null) ssvc = x;
      else if (RANK[x] > RANK[ssvcStored]) {
        ssvc = x;
        if (!baseline && x !== "none") ssvcEvent = x;
      }
    } else if (o.ssvc.state === "not-assessed" && ssvcStored === null) {
      ssvc = "none";
    }

    const speakers = [...(cveSpeakers.get(cve) ?? [])].sort();
    const known = cur?.cl ?? [];
    const fresh = speakers.filter((sp) => !known.includes(sp));

    if (!baseline) {
      if (!cur) emit("first", cve, "");
      if (kevEvent !== null) emit("kev", cve, kevEvent);
      if (ssvcEvent !== null) emit(ssvcEvent === "poc" ? "ssvc-poc" : "ssvc-active", cve, ssvcEvent);
      for (const sp of fresh) emit("claim", cve, sp);
    }
    if (!cur || kev !== kevStored || ssvc !== ssvcStored || fresh.length > 0) {
      out.cves[cve] = { v: 1, first: cur?.first ?? at, last: at, kev, ssvc, cl: union(known, fresh), ...(cur?.revision && { revision: cur.revision }) };
    }
  }
  return out;
}
