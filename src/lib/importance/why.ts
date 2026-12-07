import { CVE_ID_SHAPE } from "../cveChips.ts";
import type { Claim, CveEnrichment, CvssState, IncidentKind, WhyPart, WhyRun } from "../types.ts";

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

const INCIDENT_LABEL: Record<IncidentKind, string> = {
  ransomware: "Ransomware incident",
  breach: "Data breach",
  "supply-chain": "Supply-chain incident",
};

export type WhyInput = {
  /** The strongest subject CVE and its signals; null for a CVE-less story. */
  strongest: { id: string; e: CveEnrichment } | null;
  /** How many subject CVEs the story has (the lead part appears at 2 or more). */
  cveCount: number;
  /** The strongest CVE's KEV listing is within the recent window (prints as a date, not a year). */
  kevRecent: boolean;
  /** CVSS is the only reason for the band, so its part moves to the front (D-29). */
  cvssOnly: boolean;
  claim: Claim | null;
  incident: IncidentKind | null;
  independentPublishers: number;
};

/** Parts in the IMP-04 order, then the unavailable sources after corroboration (D-35). */
export function buildWhy(i: WhyInput): WhyPart[] {
  const parts: WhyPart[] = [];
  const n = i.independentPublishers;
  const claim: WhyPart | null = i.claim === null ? null : [t(`${i.claim.speaker} reports exploitation`)];
  const corroboration: WhyPart | null = n >= 2 ? [m(String(n)), t(" independent publishers")] : null;

  if (i.strongest === null) {
    if (claim) {
      parts.push(claim);
      if (corroboration) parts.push(corroboration);
    } else if (i.incident !== null) {
      parts.push([t(INCIDENT_LABEL[i.incident])], [t("reported by "), m(String(n)), t(" independent publishers")]);
    }
    return parts;
  }

  const { id, e } = i.strongest;
  const unavailable: WhyPart[] = [];

  if (i.cveCount >= 2) {
    const more = i.cveCount - 1;
    parts.push([
      CVE_ID_SHAPE.test(id) ? { text: id, mono: true, cve: id } : m(id),
      m(` (+${more} more CVE${more > 1 ? "s" : ""})`),
    ]);
  }

  let cvss: WhyPart | null = null;
  if (e.cvss.state === "scored") {
    cvss = [t("CVSS "), m(e.cvss.score.toFixed(1)), t(` (${e.cvss.source}, v${e.cvss.version})`)];
  } else if (e.cvss.state === "unscored") {
    cvss = [t("CVSS not yet scored")];
  }
  if (i.cvssOnly && cvss) parts.push([t("Severity: "), ...cvss]);

  if (e.kev.state === "listed") {
    parts.push([t("In CISA KEV since "), m(i.kevRecent ? kevRecentDate(e.kev.added) : kevYear(e.kev.added))]);
  } else if (e.kev.state === "unavailable") {
    unavailable.push([t("KEV data unavailable")]);
  }

  // A skipped lookup is not an answer, so it reads as unavailable.
  if (e.ssvc.state === "assessed" && e.ssvc.exploitation === "active") {
    parts.push([t("CISA SSVC: exploitation active")]);
  } else if (e.ssvc.state === "assessed" && e.ssvc.exploitation === "poc") {
    parts.push([t("CISA SSVC: public proof of concept")]);
  } else if (e.ssvc.state === "unavailable" || e.ssvc.state === "skipped") {
    unavailable.push([t("SSVC data unavailable")]);
  }

  if (claim) parts.push(claim);

  if (e.epss.state === "scored") {
    parts.push([t("EPSS "), m(epssLabel(e.epss.score)), t(" ("), m(ordinal(e.epss.percentile)), t(" percentile)")]);
  } else if (e.epss.state === "unavailable") {
    unavailable.push([t("EPSS data unavailable")]);
  }

  if (!i.cvssOnly && cvss) parts.push(cvss);
  else if (e.cvss.state === "unavailable") unavailable.push([t("CVSS data unavailable")]);

  if (corroboration) parts.push(corroboration);
  return [...parts, ...unavailable];
}
