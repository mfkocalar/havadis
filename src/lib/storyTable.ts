import { planCveChips } from "./cveChips.ts";
import type { CveEnrichment, Importance, Story } from "./types.ts";

/**
 * The story table's row model (UX-08, R3-6). Plain TypeScript, no React, no `@/`
 * alias (like `signalTags.ts`), so `node --test` covers order and score
 * extraction directly. The numbers are the only enrichment values that cross
 * into the client table (T-01-07); sorting by them arrives in plan 27-20.
 */

/** Band order for the table: Critical first, then High, then Normal. */
export const IMPORTANCE_RANK: Readonly<Record<Importance, number>> = { critical: 0, high: 1, normal: 2 };

/** The column the table is ordered by; Importance is the default order. */
export type SortKey = "importance" | "epss" | "cvss";

/** One story's id, band and the strongest subject CVE's scores; null when that CVE has none. */
export type TableRow = { id: string; importance: Importance; epss: number | null; cvss: number | null };

/**
 * Rows in importance order; a stable sort, so equal bands keep the edition's
 * order. The strongest CVE is the first visible chip, the same rule the signal
 * cells use (D-22).
 */
export function tableRows(
  stories: readonly Pick<Story, "id" | "importance" | "cves">[],
  byCve: Readonly<Record<string, CveEnrichment>> | undefined,
): TableRow[] {
  return stories
    .map((story): TableRow => {
      const id = planCveChips(story.cves, byCve).visible[0]?.id;
      const entry = id !== undefined && byCve !== undefined && Object.hasOwn(byCve, id) ? byCve[id] : null;
      return {
        id: story.id,
        importance: story.importance,
        epss: entry?.epss.state === "scored" ? entry.epss.score : null,
        cvss: entry?.cvss.state === "scored" ? entry.cvss.score : null,
      };
    })
    .sort((a, b) => IMPORTANCE_RANK[a.importance] - IMPORTANCE_RANK[b.importance]);
}
