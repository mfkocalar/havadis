import type { CveEnrichment, CvssState, WhyPart, WhyRun } from "../types.ts";

/**
 * The "why it matters" sentence (IMP-04, D-21, D-25). Parts are built in the
 * fixed UI-SPEC order and joined with " · "; value tokens (dates, scores,
 * counts) are mono runs. Known-absent signals print nothing, unknown ones are
 * stated, and no part ever words missing data as safety (D-07).
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const ORDINAL_SUFFIX: Record<string, string> = { one: "st", two: "nd", few: "rd", other: "th" };
const ORDINALS = new Intl.PluralRules("en", { type: "ordinal" });

const m = (text: string): WhyRun => ({ text, mono: true });
const t = (text: string): WhyRun => ({ text });

/** "2 Dec" from a `YYYY-MM-DD` string; read as text so no time zone applies. */
export function kevRecentDate(added: string): string {
  return `${Number(added.slice(8, 10))} ${MONTHS[Number(added.slice(5, 7)) - 1]}`;
}

/** The four-digit year of a `YYYY-MM-DD` string. */
export function kevYear(added: string): string {
  return added.slice(0, 4);
}

/** Two decimals, `<0.01` below 0.01 (the same rule as the chip label). */
export function epssLabel(score: number): string {
  return score < 0.01 ? "<0.01" : score.toFixed(2);
}

function ordinal(p: number): string {
  const n = Math.min(99, Math.max(1, Math.round(p * 100)));
  return `${n}${ORDINAL_SUFFIX[ORDINALS.select(n)]}`;
}

/** "97th percentile", clamped to 1st..99th. */
export function percentileLabel(p: number): string {
  return `${ordinal(p)} percentile`;
}

export function cvssLabel(c: Extract<CvssState, { state: "scored" }>): string {
  return `CVSS ${c.score.toFixed(1)} (${c.source}, v${c.version})`;
}

/** Each part's runs concatenated, parts joined with " · ". */
export function whyText(parts: readonly WhyPart[]): string {
  return parts.map((p) => p.map((r) => r.text).join("")).join(" · ");
}

export type WhyInput = {
  /** The strongest subject CVE and its signals; null for a CVE-less story. */
  strongest: { id: string; e: CveEnrichment } | null;
  /** How many subject CVEs the story has (the lead part appears at 2 or more). */
  cveCount: number;
  /** The strongest CVE's KEV listing is within the recent window (prints as a date, not a year). */
  kevRecent: boolean;
  independentPublishers: number;
};

export function buildWhy(i: WhyInput): WhyPart[] {
  const parts: WhyPart[] = [];
  const corroboration: WhyPart | null =
    i.independentPublishers >= 2 ? [m(String(i.independentPublishers)), t(" independent publishers")] : null;
  if (i.strongest === null) {
    if (corroboration) parts.push(corroboration);
    return parts;
  }
  const { e } = i.strongest;
  const unavailable: WhyPart[] = [];

  if (e.kev.state === "listed") {
    parts.push([t("In CISA KEV since "), m(i.kevRecent ? kevRecentDate(e.kev.added) : kevYear(e.kev.added))]);
  } else if (e.kev.state === "unavailable") {
    unavailable.push([t("KEV data unavailable")]);
  }

  if (e.epss.state === "scored") {
    parts.push([t("EPSS "), m(epssLabel(e.epss.score)), t(" ("), m(ordinal(e.epss.percentile)), t(" percentile)")]);
  } else if (e.epss.state === "unavailable") {
    unavailable.push([t("EPSS data unavailable")]);
  }

  if (e.cvss.state === "scored") {
    parts.push([t("CVSS "), m(e.cvss.score.toFixed(1)), t(` (${e.cvss.source}, v${e.cvss.version})`)]);
  } else if (e.cvss.state === "unscored") {
    parts.push([t("CVSS not yet scored")]);
  } else {
    unavailable.push([t("CVSS data unavailable")]);
  }

  if (corroboration) parts.push(corroboration);
  return [...parts, ...unavailable];
}
