import { LOOKBACK_HOURS } from "./config/sourceTypes.ts";
import type { SourceType } from "./types.ts";

/**
 * The empty state's one-sentence lookback, built from `LOOKBACK_HOURS` so the
 * numbers are never hard-coded (D-29). The wording names news and research as
 * the short window and the other four types (cert, government, vendor,
 * advisory) as the long one; lookback.test.ts fails if the config stops
 * matching that grouping. When every type shares one value it collapses to a
 * single window.
 */
export function lookbackSentence(hours: Readonly<Record<SourceType, number>> = LOOKBACK_HOURS): string {
  const values = Object.values(hours);
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (min === max) return `Havadis shows stories from the last ${min} hours.`;
  return `Havadis shows news and research from the last ${min} hours, and advisories and notices from CERTs, governments and vendors from the last ${max} hours.`;
}
