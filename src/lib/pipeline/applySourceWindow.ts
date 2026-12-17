import { LOOKBACK_HOURS } from "../config/sourceTypes.ts";
import type { Article, SourceConfig } from "../types.ts";
import { filterLookback } from "./filterLookback.ts";

/**
 * Applies one source's lookback window, resolved from its `sourceType`
 * (`LOOKBACK_HOURS`, D-05), to the articles that source produced.
 *
 * The order is: title include and exclude, then lookback, then cap. When
 * `source.titleInclude` is set, articles whose title does not match it are
 * dropped first, so the cap counts only matching items (Phase 7.1 D-14).
 * `source.titleExclude` drops matching titles at the same step; if a title
 * matches both, the exclude wins (Phase 24 D-07).
 * When `source.maxItems` is a positive integer, the in-window articles are
 * then capped to the newest `maxItems` (D-07, T-05-12). The lookback
 * runs before the cap, because capping first would let old stragglers
 * occupy the cap (RESEARCH anti-pattern). The input is never mutated.
 *
 * Needs per-source grouping, which only exists inside `runIngest` before it
 * flattens the results. Never reads the wall clock: the caller passes `now`.
 */
export function applySourceWindow(
  articles: Article[],
  source: SourceConfig,
  now: number,
  hours = LOOKBACK_HOURS[source.sourceType]
): Article[] {
  const include = source.titleInclude;
  const exclude = source.titleExclude;
  const included = articles.filter(
    (a) => (!include || include.test(a.title)) && (!exclude || !exclude.test(a.title))
  );
  const kept = filterLookback(included, hours, now);
  const cap = source.maxItems;
  if (cap === undefined || !Number.isInteger(cap) || cap <= 0) return kept;
  return [...kept]
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
    .slice(0, cap);
}
