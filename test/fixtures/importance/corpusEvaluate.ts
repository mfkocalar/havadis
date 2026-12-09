import { detectClaim, detectIncident } from "../../../src/lib/importance/claims.ts";
import { assessStory } from "../../../src/lib/importance/assess.ts";
import { whyText } from "../../../src/lib/importance/why.ts";
import type { CveEnrichment, Importance, IncidentKind } from "../../../src/lib/types.ts";
import { CORPUS, type CorpusRow, type CorpusSignals } from "./corpus.ts";

/**
 * Runs one corpus row through the claim and incident rules and `assessStory`
 * (IMP-08, D-27). Test-only, shared by `corpus.test.ts` and `corpusTable.ts`;
 * it holds no label and no rule, so a row is only ever compared with the
 * approved `expect`. Recorded signals follow the plan 26-03 input convention:
 * an omitted field means the source was read and holds nothing.
 */

export type Detected = {
  band: Importance;
  claim: "authority" | "news" | null;
  incident: IncidentKind | null;
  sentence: string | null;
};

function enrichmentOf(s: CorpusSignals = {}): CveEnrichment {
  const down = (source: "kev" | "epss" | "ssvc" | "cvss") => s.unavailable?.includes(source) === true;
  const assessed = (exploitation: "none" | "poc" | "active") =>
    ({ state: "assessed", exploitation, automatable: "no", technicalImpact: "partial" }) as const;
  return {
    kev: down("kev")
      ? { state: "unavailable" }
      : s.kev
        ? { state: "listed", added: s.kev.added, due: "", ransomware: false }
        : { state: "not-listed" },
    epss: down("epss")
      ? { state: "unavailable" }
      : s.epss
        ? { state: "scored", score: s.epss.score, percentile: s.epss.percentile, date: CORPUS.now.slice(0, 10) }
        : { state: "no-row" },
    ssvc: down("ssvc") ? { state: "unavailable" } : s.ssvc ? assessed(s.ssvc) : { state: "not-assessed" },
    cvss: down("cvss") ? { state: "unavailable" } : s.cvss ? { state: "scored", ...s.cvss } : { state: "unscored" },
  };
}

export function evaluateRow(row: CorpusRow): Detected {
  const article = { title: row.title, summary: row.summary ?? "", source: row.source, sourceType: row.sourceType, cves: row.cves };
  const claim = detectClaim(article);
  const incident = detectIncident(article);
  const byCve = Object.fromEntries(row.cves.map((id) => [id, enrichmentOf(row.signals?.[id])]));
  const { importance, why } = assessStory(
    { cves: row.cves, independentPublishers: row.independentPublishers ?? 1, claim, incident },
    byCve,
    Date.parse(CORPUS.now)
  );
  return {
    band: importance,
    claim: claim === null ? null : claim.authority ? "authority" : "news",
    incident,
    sentence: why === null ? null : whyText(why),
  };
}

/** The ways a row's detected result disagrees with its approved label; empty when it agrees. */
export function mismatches(row: CorpusRow, got: Detected): string[] {
  const want = row.expect;
  const out: string[] = [];
  if (got.band !== want.band) out.push(`band expected ${want.band} actual ${got.band}`);
  if (got.claim !== want.claim) out.push(`claim expected ${want.claim} actual ${got.claim}`);
  if (got.incident !== want.incident) out.push(`incident expected ${want.incident} actual ${got.incident}`);
  if (want.sentence !== undefined && got.sentence !== want.sentence) {
    out.push(`sentence expected ${JSON.stringify(want.sentence)} actual ${JSON.stringify(got.sentence)}`);
  }
  return out;
}
