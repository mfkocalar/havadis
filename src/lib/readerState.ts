import { CVE_ID_SHAPE } from "./cveChips.ts";
import type { Importance, Section } from "./types.ts";

/**
 * Pure logic for the reader's own triage state: view preferences (section
 * pills, minimum importance, unread-only, flagged-only) and per-article read
 * and flag marks. The client store in `useReaderState.ts` persists these in
 * localStorage; everything here is storage-free so `node --test` can load it.
 *
 * Like `sectionFilter.ts`, this module is browser-safe. Story identity is the opaque story id
 * and member ids (`memberIds`) from the edition, never a feed URL or title (T-01-07).
 */

export type ImportanceFilter = "all" | "high-only" | "critical";

export type ReaderPrefs = {
  sections: readonly Section[];
  /** Existing storage field. The `high-only` value matches one band, not a minimum. */
  minImportance: ImportanceFilter;
  unreadOnly: boolean;
  flaggedOnly: boolean;
  /** j / k / f / r triage shortcuts; on unless the reader turned them off (WCAG 2.1.4). */
  keyShortcuts: boolean;
};

/** Article id -> epoch ms when it was marked. */
export type Marks = Readonly<Record<string, number>>;

/**
 * Only what a client component needs to decide one card's visibility. `id` is
 * the story id (what mark-all-read marks); `ids` are its `memberIds` (D-21).
 */
export type ArticleMeta = { id: string; ids: readonly string[]; importance: Importance };

export const DEFAULT_PREFS: ReaderPrefs = {
  sections: [],
  minImportance: "all",
  unreadOnly: false,
  flaggedOnly: false,
  keyShortcuts: true,
};

/**
 * Marks older than this are dropped on load. The page only ever shows the last
 * 24 hours, so a week keeps every on-page mark with room for a cached page,
 * while storage stays bounded however long the reader uses the site.
 */
export const MARK_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export const MAX_SAVED_SEARCHES = 5;
export const MAX_SAVED_SEARCH_LENGTH = 120;

/** Use the same literal, case-insensitive comparison for typed and saved searches. */
export function searchKey(query: string): string {
  return query.trim().toLowerCase();
}

/** Preserve the original spelling, and never replace or evict an existing search. */
export function addSavedSearch(searches: readonly string[], query: string): readonly string[] {
  const term = query.trim();
  const key = searchKey(term);
  if (
    term === "" || term.length > MAX_SAVED_SEARCH_LENGTH || searches.length >= MAX_SAVED_SEARCHES ||
    searches.some((search) => searchKey(search) === key)
  ) return searches;
  return [...searches, term];
}

/** Tolerates missing, edited, or corrupted browser storage. */
export function parseSavedSearches(raw: string | null): readonly string[] {
  let value: unknown;
  try {
    value = raw === null ? null : JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  let searches: readonly string[] = [];
  for (const term of value) {
    if (typeof term === "string") searches = addSavedSearch(searches, term);
    if (searches.length === MAX_SAVED_SEARCHES) break;
  }
  return searches;
}

export function removeSavedSearch(searches: readonly string[], query: string): readonly string[] {
  const key = searchKey(query);
  return searches.filter((search) => searchKey(search) !== key);
}

const SECTIONS: ReadonlySet<string> = new Set<Section>([
  "Vulnerabilities",
  "Advisories",
  "Ransomware",
  "Breaches",
  "Threat Intelligence",
  "Tools/Techniques",
  "Industry/Policy",
]);
// Old `high` meant High+. Fall back to All for those readers so Critical
// stories do not silently disappear on their next visit.
const IMPORTANCE_FILTERS: ReadonlySet<string> = new Set<ImportanceFilter>(["all", "high-only", "critical"]);

/** Parses stored prefs, falling back field by field to defaults on anything unexpected. Never throws. */
export function parsePrefs(raw: string | null): ReaderPrefs {
  let value: unknown;
  try {
    value = raw === null ? null : JSON.parse(raw);
  } catch {
    return DEFAULT_PREFS;
  }
  if (typeof value !== "object" || value === null) return DEFAULT_PREFS;
  const v = value as Record<string, unknown>;
  return {
    sections: Array.isArray(v.sections)
      ? [...new Set(v.sections.filter((s): s is Section => typeof s === "string" && SECTIONS.has(s)))]
      : DEFAULT_PREFS.sections,
    minImportance:
      typeof v.minImportance === "string" && IMPORTANCE_FILTERS.has(v.minImportance)
        ? (v.minImportance as ImportanceFilter)
        : DEFAULT_PREFS.minImportance,
    unreadOnly: v.unreadOnly === true,
    flaggedOnly: v.flaggedOnly === true,
    keyShortcuts: v.keyShortcuts !== false,
  };
}

/** Parses stored marks, dropping malformed and expired entries. Never throws. */
export function parseMarks(raw: string | null, now: number): Marks {
  let value: unknown;
  try {
    value = raw === null ? null : JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const marks: Record<string, number> = {};
  for (const [id, at] of Object.entries(value)) {
    if (typeof at === "number" && Number.isFinite(at) && now - at < MARK_RETENTION_MS) {
      marks[id] = at;
    }
  }
  return marks;
}

/**
 * True when any of a story's ids is marked: its story id or any member's
 * canonical or legacy id, so marks saved before Phase 25 keep working without
 * a migration (D-21).
 */
export function isMarked(marks: Marks, ids: readonly string[]): boolean {
  return ids.some((id) => id in marks);
}

/**
 * Returns NEW marks: when the story is marked under any of `ids`, every one of
 * them is cleared (D-21); otherwise one mark is added under `ids[0]`, the story
 * id (D-07).
 */
export function toggleMark(marks: Marks, ids: readonly string[], now: number): Marks {
  const next = { ...marks };
  if (isMarked(marks, ids)) {
    for (const id of ids) delete next[id];
  } else {
    next[ids[0]] = now;
  }
  return next;
}

/** Returns NEW marks with every id in `ids` marked (existing timestamps kept). */
export function addMarks(marks: Marks, ids: readonly string[], now: number): Marks {
  const next = { ...marks };
  for (const id of ids) next[id] ??= now;
  return next;
}

const RANK: Record<Importance, number> = { normal: 0, high: 1, critical: 2 };

/** Feed variants use an inclusive minimum; the on-page filter does not. */
export function meetsImportance(importance: Importance, min: "all" | "high" | "critical"): boolean {
  return min === "all" || RANK[importance] >= RANK[min];
}

export function matchesImportanceFilter(importance: Importance, filter: ImportanceFilter): boolean {
  return filter === "all" || importance === (filter === "high-only" ? "high" : filter);
}

/** True when any filter beyond section selection is narrowing individual cards. */
export function hasArticleFilters(prefs: ReaderPrefs): boolean {
  return prefs.minImportance !== "all" || prefs.unreadOnly || prefs.flaggedOnly;
}

export function isArticleVisible(
  article: Pick<ArticleMeta, "ids" | "importance">,
  prefs: ReaderPrefs,
  read: Marks,
  flags: Marks,
): boolean {
  if (!matchesImportanceFilter(article.importance, prefs.minImportance)) return false;
  if (prefs.unreadOnly && isMarked(read, article.ids)) return false;
  if (prefs.flaggedOnly && !isMarked(flags, article.ids)) return false;
  return true;
}

export function countVisible(
  articles: readonly ArticleMeta[],
  prefs: ReaderPrefs,
  read: Marks,
  flags: Marks,
): number {
  let n = 0;
  for (const a of articles) if (isArticleVisible(a, prefs, read, flags)) n++;
  return n;
}

/** The /advisories filter choices, saved in this browser (ADV-02). `window` is "24h" or a number of UTC days. */
export type AdvisoryFilters = { window: "24h" | number; cvss: "any" | "7" | "9"; kev: boolean; epss: "any" | "10" | "50"; own: boolean };

export const DEFAULT_ADVISORY_FILTERS: AdvisoryFilters = { window: 7, cvss: "any", kev: false, epss: "any", own: false };

const ADVISORY_KEYS = ["window", "cvss", "kev", "epss", "own"];

/** Strict: exactly the five keys, each in range; anything else is the defaults. Never throws. */
export function parseAdvisoryFilters(raw: string | null): AdvisoryFilters {
  let v: unknown;
  try {
    v = raw === null ? null : JSON.parse(raw);
  } catch {
    return DEFAULT_ADVISORY_FILTERS;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return DEFAULT_ADVISORY_FILTERS;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o);
  if (keys.length !== ADVISORY_KEYS.length || !ADVISORY_KEYS.every((k) => keys.includes(k))) return DEFAULT_ADVISORY_FILTERS;
  const window = o.window === "24h" || (typeof o.window === "number" && Number.isInteger(o.window) && o.window >= 1 && o.window <= 31) ? o.window : null;
  if (window === null || !["any", "7", "9"].includes(o.cvss as string) || !["any", "10", "50"].includes(o.epss as string)) return DEFAULT_ADVISORY_FILTERS;
  if (typeof o.kev !== "boolean" || typeof o.own !== "boolean") return DEFAULT_ADVISORY_FILTERS;
  return { window, cvss: o.cvss as AdvisoryFilters["cvss"], kev: o.kev, epss: o.epss as AdvisoryFilters["epss"], own: o.own };
}

/** Flag IDs own their CVE associations, even after the story leaves the front page. */
export type Follows = Readonly<Record<string, readonly string[]>>;

export function followStories(flags: Marks, saved: Follows, items: readonly { ids: readonly string[]; cves?: readonly string[] }[]): Follows {
  const next: Record<string, readonly string[]> = {};
  for (const id of Object.keys(flags)) {
    const ids = new Set(saved[id] ?? []);
    for (const item of items) {
      if (item.ids.includes(id)) for (const cve of item.cves ?? []) ids.add(cve);
    }
    if (ids.size) next[id] = [...ids];
  }
  return next;
}

export function parseFollows(raw: string | null, flags: Marks): Follows {
  try {
    const saved = JSON.parse(raw ?? "{}");
    const result: Record<string, string[]> = {};
    for (const id of Object.keys(flags)) {
      if (Array.isArray(saved[id])) result[id] = saved[id].filter((v: unknown) => typeof v === "string" && CVE_ID_SHAPE.test(v));
    }
    return result;
  } catch {
    return {};
  }
}

export type BriefReview = { since: number | null; completed: number | null; seen: Marks };

export function parseReview(raw: string | null): BriefReview {
  const empty = { since: null, completed: null, seen: {} };
  try {
    const value = JSON.parse(raw ?? "null");
    if (!value || !Number.isSafeInteger(value.since) || value.since < 0 ||
        (value.completed !== null && (!Number.isSafeInteger(value.completed) || value.completed < 0)) ||
        !value.seen || typeof value.seen !== "object" || Array.isArray(value.seen)) return empty;
    const seen: Record<string, number> = {};
    for (const [id, at] of Object.entries(value.seen)) {
      if (/^[a-f0-9]{16}$/.test(id) && typeof at === "number" && Number.isSafeInteger(at) && at >= value.since) seen[id] = at;
    }
    return { since: value.since, completed: value.completed, seen };
  } catch {
    return empty;
  }
}

export const LABELS = ["relevant", "irrelevant", "uncertain"] as const;
export type Label = typeof LABELS[number];
export type Labels = Readonly<Record<string, { label: Label; at: number }>>;

export function parseLabels(raw: string | null): Labels {
  try {
    const saved = JSON.parse(raw ?? "{}");
    const result: Record<string, Labels[string]> = {};
    for (const id of Object.keys(saved)) {
      const row = saved[id];
      if (/^[a-f0-9]{16}$/.test(id) && LABELS.includes(row?.label) && Number.isSafeInteger(row.at) && row.at >= 0) {
        result[id] = { label: row.label, at: row.at };
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function labelExport(labels: Labels) {
  const decisions = Object.keys(labels).sort().map(id => ({ id, label: labels[id].label, at: labels[id].at }));
  const counts = { relevant: 0, irrelevant: 0, uncertain: 0, total: decisions.length };
  for (const decision of decisions) counts[decision.label]++;
  return { version: 1, decisions, counts };
}
