import { planCveChips } from "./cveChips.ts";
import { EPSS_EMPHASIS_THRESHOLD } from "./enrichment/config.ts";
import { kevRecentDate, kevYear, percentileLabel } from "./importance/why.ts";
import type { CveEnrichment, EnrichmentHealth } from "./types.ts";

/**
 * The signal-tag view-model (D-18 to D-24, ENR-14): which tag each CVE's KEV,
 * SSVC, EPSS and CVSS state renders on a row. Plain TypeScript, no React, no
 * `@/` alias (like `cveChips.ts`), so `node --test` exercises the honesty
 * matrix in `signalTags.test.ts` directly; the component only maps a tag to
 * JSX and classes. Every string is fixed vocabulary plus a validated date or a
 * number (T-27-04). An unavailable, stale or missing KEV or EPSS state renders
 * a `?` token, never nothing and never a safe-sounding word (D-03); CVSS and
 * SSVC render nothing when unavailable and the page's Data status notice is
 * their only disclosure (D-21).
 */

export type SignalName = "kev" | "ssvc" | "epss" | "cvss";
export type SignalKind = "exploited" | "poc" | "probability" | "not-scored" | "severity" | "unknown" | "none";
export type SignalShape = "filled" | "plain" | "outlined" | "dashed" | "none";

export type SignalTag = {
  signal: SignalName;
  kind: SignalKind;
  shape: SignalShape;
  label: string;
  value: string | null;
  /** The visible text: label, plus " " and value when there is one. */
  text: string;
  srText: string;
  title: string;
  strong: boolean;
};

export type SignalContext = { renderYear: string; kevStaleFetchedAt: string | null };
export type CveSignals = { id: string; href: string; tags: SignalTag[] };

const tag = (
  signal: SignalName,
  kind: SignalKind,
  shape: SignalShape,
  label: string,
  value: string | null,
  srText: string,
  title: string,
  strong = false
): SignalTag => ({
  signal,
  kind,
  shape,
  label,
  value,
  text: value === null ? label : `${label} ${value}`,
  srText,
  title,
  strong,
});

/** The output of every "nothing" cell, one frozen tag per signal. */
const NONE: Record<SignalName, SignalTag> = {
  kev: Object.freeze(tag("kev", "none", "none", "", null, "", "")),
  ssvc: Object.freeze(tag("ssvc", "none", "none", "", null, "", "")),
  epss: Object.freeze(tag("epss", "none", "none", "", null, "", "")),
  cvss: Object.freeze(tag("cvss", "none", "none", "", null, "", "")),
};

/** The render year comes from the edition's own timestamp, never the clock: the page is static. */
export function signalContext(health: EnrichmentHealth, generatedAt: string): SignalContext {
  return {
    renderYear: generatedAt.slice(0, 4),
    kevStaleFetchedAt: health.kev.status === "stale" ? health.kev.fetchedAt : null,
  };
}

function unknownTag(signal: "kev" | "epss"): SignalTag {
  const words = `${signal === "kev" ? "KEV" : "EPSS"} data unavailable, status unknown`;
  return tag(signal, "unknown", "dashed", `${signal === "kev" ? "KEV" : "EPSS"} ?`, null, words, words);
}

function kevCell(entry: CveEnrichment | null, ctx: SignalContext): SignalTag {
  const kev = entry?.kev;
  if (kev === undefined || kev.state === "unavailable") return unknownTag("kev");
  if (kev.state === "not-listed") return NONE.kev;
  const [day, month] = kevRecentDate(kev.added).split(" ");
  const year = kevYear(kev.added) === ctx.renderYear ? "" : `, ${kevYear(kev.added)}`;
  const label = `Exploited · KEV ${month} ${day}${year}`;
  const fetched = ctx.kevStaleFetchedAt === null ? NaN : Date.parse(ctx.kevStaleFetchedAt);
  const stale = Number.isFinite(fetched) ? ` (KEV data from ${new Date(fetched).toISOString().slice(0, 10)})` : "";
  return tag(
    "kev",
    "exploited",
    "filled",
    label,
    null,
    "",
    `Listed in the CISA Known Exploited Vulnerabilities catalog, added ${kev.added}${stale}`
  );
}

function ssvcCell(entry: CveEnrichment | null): SignalTag {
  const ssvc = entry?.ssvc;
  // Hidden beside a KEV Exploited tag (Phase 7.2 D-01).
  if (entry === null || ssvc === undefined || ssvc.state !== "assessed" || entry.kev.state === "listed") return NONE.ssvc;
  if (ssvc.exploitation === "active") {
    return tag("ssvc", "exploited", "filled", "Exploited · CISA SSVC", null, "", "CISA SSVC assessment: exploitation active");
  }
  if (ssvc.exploitation === "poc") {
    return tag("ssvc", "poc", "filled", "PoC public · CISA SSVC", null, "", "CISA SSVC assessment: public proof of concept");
  }
  return NONE.ssvc;
}

/** An EPSS score as a whole percent, floored (D-23); the epsilon keeps 0.29 and 0.57 from reading one percent low. */
export function epssPercent(score: number): number {
  return Math.floor(score * 100 + 1e-9);
}

function epssCell(entry: CveEnrichment | null): SignalTag {
  const epss = entry?.epss;
  if (epss === undefined || epss.state === "unavailable") return unknownTag("epss");
  if (epss.state === "no-row") {
    return tag("epss", "not-scored", "plain", "EPSS not yet scored", null, "", "FIRST has published no EPSS score for this CVE yet");
  }
  const percent = epssPercent(epss.score);
  return tag(
    "epss",
    "probability",
    "plain",
    "EPSS",
    percent < 1 ? "<1%" : `${percent}%`,
    "Exploitation probability, ",
    `FIRST EPSS: estimated probability of exploitation in the next 30 days, scored ${epss.date}; ${percentileLabel(epss.percentile)}`,
    epss.score >= EPSS_EMPHASIS_THRESHOLD
  );
}

function cvssCell(entry: CveEnrichment | null): SignalTag {
  const cvss = entry?.cvss;
  if (cvss === undefined || cvss.state !== "scored") return NONE.cvss;
  return tag(
    "cvss",
    "severity",
    "outlined",
    "CVSS",
    cvss.score.toFixed(1),
    "Technical severity, ",
    `CVSS v${cvss.version} base score from ${cvss.source}`
  );
}

/** One signal's tag for one CVE; a missing entry is unknown for KEV and EPSS, nothing for SSVC and CVSS. */
export function signalCell(signal: SignalName, entry: CveEnrichment | null, ctx: SignalContext): SignalTag {
  switch (signal) {
    case "kev":
      return kevCell(entry, ctx);
    case "ssvc":
      return ssvcCell(entry);
    case "epss":
      return epssCell(entry);
    case "cvss":
      return cvssCell(entry);
  }
}

/**
 * A CVE's tags in the fixed display order: exploitation (KEV listed, else SSVC
 * active or poc; SSVC is hidden beside a KEV tag), probability, severity, then
 * the KEV and EPSS unknown tokens. Nothing cells are dropped.
 */
export function cveTags(entry: CveEnrichment | null, ctx: SignalContext): SignalTag[] {
  const kev = signalCell("kev", entry, ctx);
  const epss = signalCell("epss", entry, ctx);
  return [
    kev.kind === "exploited" ? kev : signalCell("ssvc", entry, ctx),
    epss.kind === "unknown" ? NONE.epss : epss,
    signalCell("cvss", entry, ctx),
    kev.kind === "unknown" ? kev : NONE.kev,
    epss.kind === "unknown" ? epss : NONE.epss,
  ].filter((t) => t.kind !== "none");
}

/**
 * Tags for the strongest subject CVE and the others, in `planCveChips` order
 * (D-22): KEV, SSVC active, poc, EPSS, then extraction order. Ids that fail
 * the CVE shape never appear and hrefs only come from the chip plan.
 */
export function planSignalTags(
  cves: readonly string[],
  byCve: Readonly<Record<string, CveEnrichment>> | undefined,
  ctx: SignalContext
): { strongest: CveSignals | null; others: CveSignals[]; overflow: number } {
  const plan = planCveChips(cves, byCve);
  const signals = plan.visible.map((chip) => ({
    id: chip.id,
    href: chip.href,
    tags: cveTags(byCve !== undefined && Object.hasOwn(byCve, chip.id) ? byCve[chip.id] : null, ctx),
  }));
  return { strongest: signals[0] ?? null, others: signals.slice(1), overflow: plan.overflow };
}
