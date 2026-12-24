import { CVE_ID_SHAPE } from "../cveChips.ts";
import { formatUtcDay, formatUtcShortDateTime } from "../formatUtcTime.ts";
import type { ChangeEvent, EditionHistory } from "../types.ts";

export type HistoryLineView = { text: string; title: string | null; available: boolean };

/** The Briefing's permanent quiet history line (D-02, D-03, D-23). */
export function historyLine(history: EditionHistory): HistoryLineView {
  if (history.status === "ok" && typeof history.baselineAt === "string" && Number.isFinite(Date.parse(history.baselineAt))) {
    return {
      text: `History since ${formatUtcDay(history.baselineAt)}`,
      title: "Havadis has recorded changes since this date. First-seen times are not earlier than this.",
      available: true,
    };
  }
  return { text: "History unavailable right now. Change marks are paused.", title: null, available: false };
}

export type ChangeMarkView = { kind: "kev" | "ssvc-active" | "ssvc-poc" | "claim"; text: string; title: string; key: string };
/** `rest` is the marks past the visible two, for text that cannot see the "+N more" count (WR-03). */
export type RowMarks = { marks: ChangeMarkView[]; more: number; rest: ChangeMarkView[] };

/** No marks: unavailable history, no events, or a row with none in the window. */
export const NO_MARKS: RowMarks = Object.freeze({ marks: Object.freeze([]) as unknown as ChangeMarkView[], more: 0, rest: Object.freeze([]) as unknown as ChangeMarkView[] });

/** Most visible characters of a speaker in a mark, ellipsis included. */
export const MARK_SPEAKER_MAX = 40;

const WINDOW_MS = 72 * 3_600_000;
const MAX_SHOWN = 2;
const KIND_ORDER = ["kev", "ssvc-active", "ssvc-poc"] as const;
const KIND_LABEL = { kev: "KEV", "ssvc-active": "SSVC active", "ssvc-poc": "SSVC PoC" } as const;

/**
 * The "Newly exploited" marks for one home-page row (D-04, D-05). The window is
 * measured from the edition's `generatedAt`, never the clock, so a mark is a
 * pure function of the built edition. Text is returned unescaped: React escapes
 * text children (T-31-13).
 */
export function changeMarks(
  history: EditionHistory,
  changes: readonly ChangeEvent[],
  story: { id: string; cves: readonly string[]; memberIds: readonly string[] },
  generatedAt: string,
): RowMarks {
  const gen = Date.parse(generatedAt);
  if (history.status !== "ok" || !Number.isFinite(gen)) return NO_MARKS;
  const subjects = new Set<string>([story.id, ...story.cves, ...story.memberIds]);
  // One group per kind, or per cleaned speaker for claims; keep each group's earliest event.
  const groups = new Map<string, { kind: ChangeMarkView["kind"]; speaker: string; e: ChangeEvent }>();
  for (const e of changes) {
    if ((e.t !== "kev" && e.t !== "ssvc-active" && e.t !== "ssvc-poc" && e.t !== "claim") || e.at < gen - WINDOW_MS || e.at > gen || !subjects.has(e.s)) continue;
    const speaker = e.t === "claim" ? e.f.replace(/\s+/g, " ").trim() : "";
    const key = e.t === "claim" ? `claim:${speaker}` : e.t;
    const cur = groups.get(key);
    if (cur === undefined || e.at < cur.e.at || (e.at === cur.e.at && e.s < cur.e.s)) groups.set(key, { kind: e.t, speaker, e });
  }
  const all = [...groups.entries()]
    .map(([key, g]) => ({ key, ...g }))
    .sort((a, b) => {
      const ra = a.kind === "claim" ? KIND_ORDER.length : KIND_ORDER.indexOf(a.kind);
      const rb = b.kind === "claim" ? KIND_ORDER.length : KIND_ORDER.indexOf(b.kind);
      if (ra !== rb) return ra - rb;
      return b.e.at - a.e.at || (a.speaker < b.speaker ? -1 : a.speaker > b.speaker ? 1 : 0);
    });
  if (all.length === 0) return NO_MARKS;
  const view = (g: (typeof all)[number]): ChangeMarkView => {
    const chars = [...g.speaker];
    const shown = chars.length === 0 ? "reported by source" : chars.length > MARK_SPEAKER_MAX ? `${chars.slice(0, MARK_SPEAKER_MAX - 1).join("")}…` : g.speaker;
    const label = g.kind === "claim" ? shown : KIND_LABEL[g.kind];
    const when = formatUtcShortDateTime(new Date(g.e.at).toISOString());
    return {
      kind: g.kind,
      text: `Newly exploited · ${label}`,
      title: `First recorded ${when}${CVE_ID_SHAPE.test(g.e.s) ? ` for ${g.e.s}` : ""}`,
      key: g.key,
    };
  };
  const rest = all.slice(MAX_SHOWN).map(view);
  return { marks: all.slice(0, MAX_SHOWN).map(view), more: rest.length, rest };
}
