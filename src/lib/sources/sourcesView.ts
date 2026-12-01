import { GAP_REASON_LABEL, type CoverageGap, type RemovedSource } from "../config/sourceLog.ts";
import { formatUtcShortDateTime } from "../formatUtcTime.ts";
import { unknownSourceView } from "../ingest/health.ts";
import type { ErrorReason, SourceConfig, SourceStatus, SourceTier, SourceView } from "../types.ts";

/**
 * The /sources page's view model (SRC-15). Every decision and every reader-facing
 * string lives here so `node --test` can pin it; `src/app/sources/page.tsx` only
 * lays the result out. Pure: no clock (the edition time arrives as input), no
 * `@/` alias, relative `.ts` imports only.
 *
 * Only reader-facing fields are copied (D-02). Trust weight, priority, licence
 * policy, the redistribution flag and the feed url never enter the view.
 */

/** Fixed section order (UI-SPEC): the `SourceTier` declaration order. */
export const CATEGORY_ORDER: readonly SourceTier[] = [
  "Government",
  "Security Research",
  "Enterprise Security",
  "Threat Intelligence",
  "Tech & General",
  "Executive News",
];

export const STATUS_ORDER: readonly SourceStatus[] = ["healthy", "quiet", "backing-off", "degraded", "unknown"];

export const STATUS_LABEL: Record<SourceStatus, string> = {
  healthy: "Healthy",
  quiet: "Quiet",
  "backing-off": "Backing off",
  degraded: "Degraded",
  unknown: "Unknown",
};

export const STATUS_DEFINITION: Record<SourceStatus, string> = {
  healthy: "Fetched without problems and posting as usual.",
  quiet:
    "Fetched without problems, but nothing new for longer than this feed's usual gap. A slow feed is judged against its own pace.",
  "backing-off": "The last fetch failed or was refused, so Havadis waits longer before trying again.",
  degraded:
    "Three failures in a row, or no success for 72 hours. Havadis keeps trying and never switches a source off by itself.",
  unknown: "No health record yet, or health data is not available.",
};

/** Reader-facing failure reason; `other` is the fallback for any code outside the fixed five. */
export const REASON_LABEL: Record<ErrorReason, string> = {
  "rate-limited": "Rate-limited",
  "not-found": "Not found",
  "server-error": "Server error",
  timeout: "Timed out",
  "invalid-feed": "Invalid feed",
  other: "Fetch failed",
};

export const ALL_UNKNOWN_SENTENCE =
  "Health data is not available right now, so every source shows Unknown. The list of sources is complete.";

const NOT_RECORDED = "Not recorded";
const NONE_SEEN = "None seen";
const NEXT_UPDATE = "at the next update";
/** A time older than this before the edition prints as a date, so a missing year is never ambiguous. */
const MAX_SHORT_FORM_MS = 300 * 86_400_000;

export function introText(n: number): string {
  return `Havadis reads the public feeds of ${n} sources. This page shows how each feed is doing, which sources were removed, and which vendors have no feed to read.`;
}

/** Fixed vocabulary: never the title pattern itself. */
export function filterOrCapText(source: SourceConfig): string {
  const cap =
    source.maxItems === undefined ? null : `Capped at ${source.maxItems} ${source.maxItems === 1 ? "item" : "items"}`;
  const filter = source.titleInclude || source.titleExclude ? "Filtered by title" : null;
  if (cap && filter) return `${cap}. ${filter}.`;
  return cap ?? filter ?? "None";
}

export function formatSourceTime(iso: string, editionIso: string): string {
  if (Date.parse(editionIso) - Date.parse(iso) > MAX_SHORT_FORM_MS) return iso.slice(0, 10);
  return formatUtcShortDateTime(iso);
}

export type SourceRow = {
  id: string;
  name: string;
  href: string;
  publisher: string | null;
  status: SourceStatus;
  lastSuccess: { iso: string | null; text: string };
  lastNewItem: { iso: string | null; text: string };
  filterOrCap: string;
  detail: string | null;
};

export type SourcesPageView = {
  intro: string;
  asOf: string | null;
  allUnknown: boolean;
  counts: Record<SourceStatus, number>;
  sections: { tier: SourceTier; slug: string; countLabel: string; rows: SourceRow[] }[];
  removed: { name: string; date: string; reason: string }[];
  gaps: { name: string; reason: string }[];
};

const byName = (a: { name: string; id?: string }, b: { name: string; id?: string }) =>
  a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || (a.id ?? "").localeCompare(b.id ?? "");

function timeCell(iso: string | null, missing: string, editionIso: string) {
  return iso === null ? { iso: null, text: missing } : { iso, text: formatSourceTime(iso, editionIso) };
}

function detailLine(view: SourceView, editionIso: string): string | null {
  if (view.status !== "backing-off" && view.status !== "degraded") return null;
  const reason = REASON_LABEL[view.reason ?? "other"] ?? REASON_LABEL.other;
  const retry = view.nextTryAt !== null && Date.parse(view.nextTryAt) > Date.parse(editionIso);
  return `${reason}. Next try ${retry ? formatUtcShortDateTime(view.nextTryAt as string) : NEXT_UPDATE}.`;
}

function rowFor(source: SourceConfig, view: SourceView, editionIso: string): SourceRow {
  const unknown = view.status === "unknown";
  const publisher = source.publisher.trim();
  return {
    id: source.id,
    name: source.name,
    href: source.homepage,
    publisher: publisher.toLowerCase() === source.name.trim().toLowerCase() ? null : publisher,
    status: view.status,
    lastSuccess: unknown ? { iso: null, text: NOT_RECORDED } : timeCell(view.lastSuccessAt, NOT_RECORDED, editionIso),
    lastNewItem: unknown ? { iso: null, text: NOT_RECORDED } : timeCell(view.lastNewItemAt, NONE_SEEN, editionIso),
    filterOrCap: filterOrCapText(source),
    detail: detailLine(view, editionIso),
  };
}

export function buildSourcesView(input: {
  sources: readonly SourceConfig[];
  views: readonly SourceView[];
  removed: readonly RemovedSource[];
  gaps: readonly CoverageGap[];
  generatedAt: string;
}): SourcesPageView {
  const enabled = input.sources.filter((s) => s.enabled);
  const viewById = new Map<string, SourceView>();
  for (const v of input.views) if (!viewById.has(v.id)) viewById.set(v.id, v);

  const counts: Record<SourceStatus, number> = { healthy: 0, quiet: 0, "backing-off": 0, degraded: 0, unknown: 0 };
  const rows = enabled.map((s) => {
    // A source with no view is Unknown, never Healthy (SRC-14).
    const row = rowFor(s, viewById.get(s.id) ?? unknownSourceView(s.id), input.generatedAt);
    counts[row.status] += 1;
    return { tier: s.tier, row, name: s.name };
  });

  const sections = CATEGORY_ORDER.flatMap((tier) => {
    const inTier = rows.filter((r) => r.tier === tier).sort((a, b) => byName({ name: a.name, id: a.row.id }, { name: b.name, id: b.row.id }));
    if (inTier.length === 0) return [];
    return [
      {
        tier,
        slug: tier.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
        countLabel: inTier.length === 1 ? "1 source" : `${inTier.length} sources`,
        rows: inTier.map((r) => r.row),
      },
    ];
  });

  const allUnknown = rows.length > 0 && counts.unknown === rows.length;
  return {
    intro: introText(enabled.length),
    asOf: allUnknown ? null : formatUtcShortDateTime(input.generatedAt),
    allUnknown,
    counts,
    sections,
    removed: [...input.removed]
      .sort((a, b) => b.removedAt.localeCompare(a.removedAt) || byName(a, b))
      .map((r) => ({ name: r.name, date: r.removedAt, reason: r.reason })),
    gaps: [...input.gaps].sort(byName).map((g) => ({ name: g.name, reason: GAP_REASON_LABEL[g.reason] })),
  };
}
