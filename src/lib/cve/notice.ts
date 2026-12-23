import { kevNoticeLines } from "../enrichment/enrich.ts";
import { formatUtcDateTime, formatUtcDay } from "../formatUtcTime.ts";
import type { CveStatus, EnrichmentHealth } from "../types.ts";
import { CVE_LAG_THRESHOLD_MS } from "./release.ts";

/**
 * The Data status lines of /advisories (CVE-07): one line for each way the collector's data can be late,
 * partial or missing, built from fixed words and dates re-serialised by the formatters, so no feed text
 * reaches a visitor. Pure and clock-free: lag is measured against the edition's `generatedAt`. A late, skipped,
 * missing or failed read is a gap in the data, never an empty list, and no line states that nothing happened.
 * Order: failed read, unavailable state, lag, skipped, missing days, short window, then the KEV lines.
 */

/** "a", "a and b", "a, b and c", and for more than three the first three then "and {m} more". */
function listUpTo3(items: readonly string[]): string {
  if (items.length <= 3) return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
  return `${items.slice(0, 3).join(", ")} and ${items.length - 3} more`;
}

const hourLabel = (iso: string): string => `${new Date(iso).toISOString().slice(11, 13)}:00 UTC`;
const dayLabel = (day: string): string => formatUtcDay(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T00:00:00Z`);

export function cveNoticeLines(status: CveStatus, generatedAt: string, health: EnrichmentHealth): string[] {
  const lines: string[] = [];
  if (status.failAt !== null) {
    lines.push(
      status.okAt === null
        ? "The last read of the CVE List failed, and no earlier read is stored."
        : `The last read of the CVE List failed. This list is from ${formatUtcDateTime(status.okAt)}.`,
    );
  }
  if (status.state === "unavailable") {
    lines.push("CVE collector state is unavailable, so lag and skipped hours cannot be checked.");
  } else {
    if (status.lastReadAt !== null && Date.parse(generatedAt) - Date.parse(status.lastReadAt) > CVE_LAG_THRESHOLD_MS) {
      lines.push(`CVE records were last read ${formatUtcDateTime(status.lastReadAt)}. Newer records may be missing.`);
    }
    const k = status.skipped.length;
    if (k > 0) {
      lines.push(
        `${k} hourly ${k === 1 ? "release was" : "releases were"} skipped (${listUpTo3(status.skipped.map(hourLabel))}). ` +
          "Each release holds the whole day so far, so those records came with the next read and show its observed time.",
      );
    }
    const days = status.missingDays;
    if (days.length > 0) {
      const one = days.length === 1;
      lines.push(
        `The full-day ${one ? "release" : "releases"} for ${listUpTo3(days.map(dayLabel))} ${one ? "has" : "have"} not been read yet. ` +
          `Records from ${one ? "that day" : "those days"} may be missing.`,
      );
    }
  }
  if (status.windowDays < 7) {
    const n = `${status.windowDays} ${status.windowDays === 1 ? "day" : "days"}`;
    lines.push(`This edition holds ${n} of CVE records. Showing the last ${n}, the longest it carries.`);
  }
  return [...lines, ...kevNoticeLines(health)];
}

/**
 * True when the collector's data may be behind or partial: the state is unavailable, the last read failed, the newest read is
 * over the lag threshold, an hourly release was skipped or an end-of-day release is still missing. The empty states of
 * /advisories read this so "no CVEs" is never said while it could just be unread. The short-window note is not a gap.
 */
export function cveIncomplete(status: CveStatus, generatedAt: string): boolean {
  if (status.state === "unavailable" || status.failAt !== null) return true;
  const late = status.lastReadAt !== null && Date.parse(generatedAt) - Date.parse(status.lastReadAt) > CVE_LAG_THRESHOLD_MS;
  return late || status.skipped.length > 0 || status.missingDays.length > 0;
}
