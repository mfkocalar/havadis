import type { CveEnrichment, EditionHistory, ChangeEvent, Story } from "../types.ts";
import type { RevisionBatch } from "../cve/collect.ts";
import { attachEvidence, includeRevisions } from "./revisions.ts";
import type { Detected } from "../importance/claims.ts";
import { CVE_ID_SHAPE } from "../cveChips.ts";
import { STORY_ID_SHAPE, type Store } from "../state/store.ts";
import { deriveEvents, type Derived, type Observed } from "./diff.ts";
import {
  briefDays,
  dayKey,
  historyDays,
  isRevision,
  parseChangeEvent,
  parseCveState,
  parseMeta,
  parseStoryState,
  serializeChangeEvent,
  serializeCveState,
  serializeMeta,
  serializeStoryState,
  type CveState,
  type StoryState,
} from "./record.ts";

export type HistoryInput = {
  batch?: RevisionBatch;
  stories: readonly Story[];
  detected: ReadonlyMap<string, Detected>;
  byCve: Readonly<Record<string, CveEnrichment>>;
};
export type HistoryResult = { changes: ChangeEvent[]; history: EditionHistory };

/** The edition's history when the store could not answer: row marks are paused, nothing is written (D-16). */
export const unavailableHistory = (): HistoryResult => ({
  changes: [],
  history: { status: "unavailable", baselineAt: null },
});

/** A run that derives more `first` events than this share of its subjects is logged as a flood (D-26, RESEARCH A7). */
const FLOOD_MIN_FIRST = 50;
const FLOOD_SHARE = 0.6;
const WINDOW_MS = 72 * 3_600_000;

const hasState = (d: Derived) => Object.keys(d.stories).length + Object.keys(d.cves).length > 0;
const serializedState = (d: Derived) => ({
  stories: Object.fromEntries(Object.entries(d.stories).map(([id, s]) => [id, serializeStoryState(s)])),
  cves: Object.fromEntries(Object.entries(d.cves).map(([id, c]) => [id, serializeCveState(c)])),
});

/**
 * Reads history, derives the new events and state, and commits events, then state (D-15); the
 * first run records the baseline instead: state, then `h:meta` with SET NX, zero events (D-17,
 * HIST-06). Never throws: any failure is "unavailable", and the edition publishes anyway (D-16).
 */
export async function recordHistory(store: Store, now: number, input: HistoryInput): Promise<HistoryResult> {
  try {
    const stories = [...new Set(input.stories.flatMap((s) => s.memberIds))].filter((id) => STORY_ID_SHAPE.test(id));
    const cves = [...new Set([...input.stories.flatMap((s) => s.cves), ...(input.batch?.records.keys() ?? [])])].filter((id) => CVE_ID_SHAPE.test(id));
    const day = dayKey(now);
    const read = await store.history.read({ stories, cves, days: historyDays(now) });
    if (read === null) return unavailableHistory();
    const baseline = read.meta === null;
    const baselineAt = baseline ? now : parseMeta(read.meta ?? "")?.baselineAt;
    if (baselineAt === undefined) return unavailableHistory();
    const ok = (changes: ChangeEvent[]): HistoryResult => ({ changes, history: { status: "ok", baselineAt: new Date(baselineAt).toISOString() } });

    // Invalid stored values count as absent (T-31-09).
    const prev = {
      stories: new Map(stories.flatMap((id, i) => { const v = parseStoryState(read.stories[i] ?? null); return v ? [[id, v] as [string, StoryState]] : []; })),
      cves: new Map(cves.flatMap((id, i) => { const v = parseCveState(read.cves[i] ?? null); return v ? [[id, v] as [string, CveState]] : []; })),
    };
    for (const [i, id] of cves.entries()) {
      const state = prev.cves.get(id);
      if (state?.revision && state.revision.id !== id) return unavailableHistory();
      if (!state && input.batch?.records.has(id) && read.cves[i] != null) return unavailableHistory();
    }
    const observed: Observed = {
      at: now,
      stories: input.stories
        .filter((s) => STORY_ID_SHAPE.test(s.id))
        .map((s) => {
          const memberIds = s.memberIds.filter((id) => STORY_ID_SHAPE.test(id));
          return {
            id: s.id,
            memberIds,
            cves: s.cves.filter((id) => CVE_ID_SHAPE.test(id)),
            claims: memberIds.flatMap((id) => input.detected.get(id)?.claim ?? []),
          };
        }),
      cves: Object.fromEntries(
        cves.map((id) => [id, { kev: input.byCve[id]?.kev ?? { state: "unavailable" }, ssvc: input.byCve[id]?.ssvc ?? { state: "unavailable" } }])
      ),
    };
    const derived = deriveEvents(prev, observed, baseline);

    if (input.batch) includeRevisions(derived, prev.cves, input.batch, now, baselineAt, baseline);
    if (baseline) {
      // State first, then meta with SET NX: an interrupted baseline simply baselines again (HIST-06).
      if (hasState(derived) && !(await store.history.commitState(day, serializedState(derived)))) return unavailableHistory();
      if (!(await store.history.commitMeta(serializeMeta(now)))) return unavailableHistory();
      return ok([]);
    }

    attachEvidence(derived, prev.cves, input);
    const firsts = derived.events.filter((e) => e.t === "first").length;
    const flooded = firsts > Math.max(FLOOD_MIN_FIRST, Math.ceil(FLOOD_SHARE * (observed.stories.length + cves.length)));
    // D-26: nothing is discarded; the warning is the only effect and the cap is on this edition's `changes` below.
    if (flooded) console.warn(`history ${JSON.stringify({ op: "flood", n: firsts })}`);

    const stored = read.events.flatMap((raw) => parseChangeEvent(raw) ?? []);
    const storedIds = new Set(stored.map((e) => e.id));
    const newEvents = derived.events.filter((e) => !storedIds.has(e.id));

    // shortcut: two concurrent runs keep the last writer's first/at (at most one edition build apart); exact earliest values need Lua or one HSETNX per event, so upgrade only if Phase 33 needs exact first-seen times.
    const recorded =
      newEvents.length === 0 ||
      (await store.history.commitEvents(day, Object.fromEntries(newEvents.map((e) => [e.id, serializeChangeEvent(e)]))));
    // D-25: only changed subjects are in the derived state, so an unchanged sighting never refreshes a TTL.
    if (!recorded || (hasState(derived) && !(await store.history.commitState(day, serializedState(derived))))) return unavailableHistory();

    const earliest = new Map<string, ChangeEvent>();
    for (const e of [...stored, ...newEvents]) {
      const have = earliest.get(e.id);
      if (!have || e.at < have.at) earliest.set(e.id, e);
    }
    const recent = [...earliest.values()].filter(e => e.at >= now - WINDOW_MS && e.at <= now);
    const changes = recent.filter(e => e.t !== "first" && !isRevision(e.t) && (!flooded || storedIds.has(e.id)))
      .map(({ id, t, s, f, at }) => ({ id, t, s, f, at }))
      .sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const result = ok(changes);
    if (recent.length) result.history.briefDays = briefDays(recent, now);
    return result;
  } catch {
    console.warn(`history ${JSON.stringify({ op: "record", class: "other" })}`);
    return unavailableHistory();
  }
}
