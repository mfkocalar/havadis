import { planCveChips } from "./cveChips.ts";
import type { CveEnrichment, EnrichmentHealth, Importance, Story } from "./types.ts";

/**
 * The story table's row model (UX-08, R3-6). Plain TypeScript, no React, no `@/`
 * alias (like `signalTags.ts`), so `node --test` covers order and score
 * extraction directly. The numbers are the only enrichment values that cross
 * into the client table (T-01-07); `sortRows` orders by them.
 */

/** Band order for the table: Critical first, then High, then Normal. */
export const IMPORTANCE_RANK: Readonly<Record<Importance, number>> = { critical: 0, high: 1, normal: 2 };

/** The column the table is ordered by; Latest is the default order. */
export type SortKey = "latest" | "importance" | "epss" | "cvss";

/** One story's id, band and the strongest subject CVE's scores; null when that CVE has none. */
export type TableRow = { published?: number; id: string; importance: Importance; epss: number | null; cvss: number | null };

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

/**
 * A copy of `rows` ordered by `key`. Importance keeps the input order (already
 * importance order); EPSS and CVSS put the highest score first and unscored
 * rows last, never as zero (ENR-14). The sort is stable, so ties keep the
 * input order.
 */
export function sortRows(rows: readonly TableRow[], key: SortKey): TableRow[] {
  if (key === "latest") return [...rows].sort((a, b) => (b.published ?? 0) - (a.published ?? 0));
  if (key === "importance") return [...rows];
  return [...rows].sort((a, b) => {
    const x = a[key];
    const y = b[key];
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return y - x;
  });
}

/** The count strip's four numbers; `kev` is null when the KEV data cannot support a count (ENR-14). */
export type StripCounts = { critical: number; high: number; kev: number | null; recent: number };

const DAY_MS = 86_400_000;

/**
 * Edition-wide totals for the count strip (R3-4). `kev` counts distinct subject
 * CVEs listed with an added date from the edition's UTC date minus 6 days (parsed
 * like `assess.ts` parses KEV dates); it is null, never 0, when KEV health is not
 * ok or any subject CVE's KEV state is unknown.
 */
export function countStrip(
  stories: readonly Pick<Story, "importance" | "cves" | "publishedAt">[],
  byCve: Readonly<Record<string, CveEnrichment>> | undefined,
  health: Pick<EnrichmentHealth, "kev">,
  generatedAt: string,
): StripCounts {
  const now = Date.parse(generatedAt);
  const kevSince = Date.parse(`${new Date(now).toISOString().slice(0, 10)}T00:00:00Z`) - 6 * DAY_MS;
  const subjects = new Set(stories.flatMap((story) => story.cves));
  let kev: number | null = health.kev.status === "ok" ? 0 : null;
  for (const id of subjects) {
    const state = byCve !== undefined && Object.hasOwn(byCve, id) ? byCve[id].kev : null;
    if (state === null || state.state === "unavailable") kev = null;
    else if (kev !== null && state.state === "listed" && Date.parse(`${state.added}T00:00:00Z`) >= kevSince) kev++;
    if (kev === null) break;
  }
  return {
    critical: stories.filter((s) => s.importance === "critical").length,
    high: stories.filter((s) => s.importance === "high").length,
    kev,
    recent: stories.filter((s) => Date.parse(s.publishedAt) >= now - DAY_MS).length,
  };
}
