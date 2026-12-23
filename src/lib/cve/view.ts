import { EPSS_EMPHASIS_THRESHOLD } from "../enrichment/config.ts";
import { assessStory, type Assessment } from "../importance/assess.ts";
import type { AdvisoryFilters } from "../readerState.ts";
import type { CveEnrichment } from "../types.ts";
import { formatUtcDay } from "../formatUtcTime.ts";
import { compareCveId, type CveRow, type DayPayload } from "./row.ts";

/**
 * The /advisories view model (ADV-01 to ADV-05): pure functions over day rows, importable from the
 * browser (no node: import) and clock-free. Every window, range and KEV-recency check takes its time
 * from the edition's `generatedAt`, so the server render and the hydrated page agree.
 */

const DAY_MS = 86_400_000;
const dayKey = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const dayStart = (day: string): number => Date.parse(`${day}T00:00:00Z`);

/** The row's own signals as the existing importance rules read them. SSVC is not read on this page. */
export function rowEnrichment(row: CveRow, epssDate: string | null): CveEnrichment {
  return {
    kev: row.kv === undefined ? { state: "unavailable" } : row.kv === 0 ? { state: "not-listed" } : { state: "listed", added: row.kv, due: "", ransomware: false },
    epss:
      row.e === undefined
        ? { state: "unavailable" }
        : row.e === 0
          ? { state: "no-row" }
          : { state: "scored", score: row.e[0], percentile: row.e[1], date: epssDate ?? "an unknown date" },
    ssvc: { state: "not-assessed" },
    cvss: row.s === 0 ? { state: "unscored" } : { state: "scored", score: row.s[0], source: row.s[2], version: row.s[1] },
  };
}

/** The importance band and why line from the existing rules; a withdrawn row is normal with no why line. */
export function rowAssessment(row: CveRow, generatedAt: string, epssDate: string | null = null): Assessment {
  if (row.w === 1) return { importance: "normal", why: null };
  return assessStory(
    { cves: [row.i], independentPublishers: 0, claim: null, incident: null },
    { [row.i]: rowEnrichment(row, epssDate) },
    Date.parse(generatedAt)
  );
}

/** Rows of day payloads, one per CVE id; the row from the newer day wins. */
export function mergeDays(payloads: DayPayload[]): CveRow[] {
  const byId = new Map<string, CveRow>();
  for (const p of [...payloads].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))) for (const r of p.rows) byId.set(r.i, r);
  return [...byId.values()];
}

const inWindow = (row: CveRow, window: AdvisoryFilters["window"], generatedAt: string): boolean => {
  const gen = Date.parse(generatedAt);
  if (window === "24h") return row.ob >= gen - DAY_MS;
  return row.ob >= dayStart(dayKey(gen)) - (window - 1) * DAY_MS;
};

const cvssPasses = (row: CveRow, min: number): boolean => row.s !== 0 && row.s[1] !== "2.0" && row.s[0] >= min;
const epssPasses = (row: CveRow, min: number): boolean => row.e !== undefined && row.e !== 0 && row.e[0] >= min;

/**
 * The window and the signal filters. Thresholds compare the stored numbers with >=, unrounded.
 * `hiddenCvss` and `hiddenEpss` count rows that pass every other filter but have no such signal.
 */
export function filterRows(
  rows: readonly CveRow[],
  filters: AdvisoryFilters,
  generatedAt: string
): { rows: CveRow[]; hiddenCvss: number; hiddenEpss: number } {
  const cvssMin = filters.cvss === "any" ? null : Number(filters.cvss);
  const epssMin = filters.epss === "any" ? null : filters.epss === "10" ? EPSS_EMPHASIS_THRESHOLD : 0.5;
  const out: CveRow[] = [];
  let hiddenCvss = 0;
  let hiddenEpss = 0;
  for (const row of rows) {
    if (!inWindow(row, filters.window, generatedAt)) continue;
    const withdrawn = row.w === 1;
    const kevOk = !filters.kev || (!withdrawn && typeof row.kv === "string");
    const ownOk = !filters.own || row.own === 1;
    const cvssOk = cvssMin === null || (!withdrawn && cvssPasses(row, cvssMin));
    const epssOk = epssMin === null || (!withdrawn && epssPasses(row, epssMin));
    if (kevOk && ownOk && epssOk && !cvssOk && !withdrawn && row.s === 0) hiddenCvss += 1;
    if (kevOk && ownOk && cvssOk && !epssOk && !withdrawn && (row.e === undefined || row.e === 0)) hiddenEpss += 1;
    if (kevOk && ownOk && cvssOk && epssOk) out.push(row);
  }
  return { rows: out, hiddenCvss, hiddenEpss };
}

export type DayItem = { kind: "row"; row: CveRow; a: Assessment };

/** 0 KEV listed, 1 Critical band, 2 the rest. */
const rank = (row: CveRow, a: Assessment): number => (typeof row.kv === "string" ? 0 : a.importance === "critical" ? 1 : 2);

const byBest = (x: { row: CveRow; a: Assessment }, y: { row: CveRow; a: Assessment }): number =>
  rank(x.row, x.a) - rank(y.row, y.a) || y.row.ob - x.row.ob || (x.row.k < y.row.k ? -1 : x.row.k > y.row.k ? 1 : 0) || compareCveId(x.row.i, y.row.i);

/** Days newest first; within a day, rows by KEV, then Critical band, then newest, then vendor key, then id. */
export function layoutDays(rows: readonly CveRow[], generatedAt: string): { day: string; label: string; count: string; items: DayItem[] }[] {
  const byDay = new Map<string, CveRow[]>();
  for (const r of rows) byDay.set(dayKey(r.ob), [...(byDay.get(dayKey(r.ob)) ?? []), r]);
  return [...byDay.keys()]
    .sort()
    .reverse()
    .map((day) => {
      const rowsOfDay = byDay.get(day)!;
      const items: DayItem[] = rowsOfDay.map((row) => ({ kind: "row" as const, row, a: rowAssessment(row, generatedAt) })).sort(byBest);
      return { day, label: formatUtcDay(`${day}T00:00:00Z`), count: rowsOfDay.length === 1 ? "1 CVE" : `${rowsOfDay.length} CVEs`, items };
    });
}
