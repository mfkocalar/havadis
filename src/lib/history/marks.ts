import { formatUtcDay } from "../formatUtcTime.ts";
import type { EditionHistory } from "../types.ts";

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
