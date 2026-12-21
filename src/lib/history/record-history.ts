import type { CveEnrichment, EditionHistory, ChangeEvent, Story } from "../types.ts";
import type { Detected } from "../importance/claims.ts";
import { CVE_ID_SHAPE } from "../cveChips.ts";
import { STORY_ID_SHAPE, type Store } from "../state/store.ts";
import { historyDays, parseMeta, serializeMeta } from "./record.ts";

export type HistoryInput = {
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

/**
 * Reads history and records the baseline on the first run (D-17, HIST-06). Never throws:
 * any failure is "unavailable", and the edition publishes anyway (D-16).
 */
export async function recordHistory(store: Store, now: number, input: HistoryInput): Promise<HistoryResult> {
  try {
    const stories = [...new Set(input.stories.flatMap((s) => s.memberIds))].filter((id) => STORY_ID_SHAPE.test(id));
    const cves = [...new Set(input.stories.flatMap((s) => s.cves))].filter((id) => CVE_ID_SHAPE.test(id));
    const read = await store.history.read({ stories, cves, days: historyDays(now) });
    if (read === null) return unavailableHistory();
    if (read.meta === null) {
      // SET NX: a second baseline never overwrites the first (HIST-06).
      if (!(await store.history.commitMeta(serializeMeta(now)))) return unavailableHistory();
      return { changes: [], history: { status: "ok", baselineAt: new Date(now).toISOString() } };
    }
    const meta = parseMeta(read.meta);
    if (meta === null) return unavailableHistory();
    return { changes: [], history: { status: "ok", baselineAt: new Date(meta.baselineAt).toISOString() } };
  } catch {
    console.warn(`history ${JSON.stringify({ op: "record", class: "other" })}`);
    return unavailableHistory();
  }
}
