import { readFileSync } from "node:fs";
import type { Importance, SourceType } from "../../../src/lib/types.ts";

/**
 * Negation corpus for the importance text rules (IMP-08, IMP-03).
 *
 * Test-only module: no file under `src/app`, `src/components`, or non-test
 * `src/lib` may import it (same convention as the golden set). Every row's
 * `expect` is a label a human read in the plan 26-01 review table and
 * approved before any claim rule, negation window or threshold exists (D-27),
 * so the rules are held to the labels and never the other way round. Real rows
 * carry title, source, source type and CVE ids only, never publisher text; a
 * `summary` appears only on rows whose `origin` starts with `synthetic:`, as
 * text written for the corpus (T-26-02).
 *
 * Label semantics: `band` is the band the assembled rules must give the story;
 * `claim` is the exploitation claim a text rule must detect (`authority` when a
 * vendor, advisory, CERT or government source makes it, `news` when a news or
 * research source does, D-12, D-13, D-15) or null; `incident` is the CVE-less
 * incident kind the wording names (D-14) or null; `reason` is the human
 * explanation shown in the review table; `sentence` is the exact "why it
 * matters" text, set only where the row pins it.
 */

/**
 * Recorded signals for one CVE of a row. Signal input convention (plan 26-03):
 * a CVE with no entry, or a missing field, means the source was read and holds
 * nothing for it: an omitted `kev` reads not-listed, an omitted `epss` no-row
 * and an omitted `ssvc` not-assessed (each prints nothing); an omitted `cvss`
 * reads unscored (the record was read and holds no score) and prints
 * `CVSS not yet scored`. A source named in `unavailable` reads unavailable.
 */
export type CorpusSignals = {
  kev?: { added: string };
  epss?: { score: number; percentile: number };
  ssvc?: "active" | "poc" | "none";
  cvss?: { score: number; source: "CNA" | "CISA-ADP"; version: "4.0" | "3.1" | "3.0" | "2.0" };
  unavailable?: ("kev" | "epss" | "ssvc" | "cvss")[];
};

export type CorpusExpect = {
  band: Importance;
  claim: "authority" | "news" | null;
  incident: "ransomware" | "breach" | "supply-chain" | null;
  reason: string;
  sentence?: string;
};

export type CorpusRow = {
  id: string;
  title: string;
  summary?: string;
  source: string;
  sourceType: SourceType;
  cves: string[];
  independentPublishers?: number;
  signals?: Record<string, CorpusSignals>;
  expect: CorpusExpect;
  origin: string;
  note?: string;
};

export type CorpusFile = { now: string; origin: string; rows: CorpusRow[] };

export type AcceptedMiss = { id: string; reason: string };

/** Load the committed corpus from the JSON file next to this module. */
export function loadCorpus(): CorpusFile {
  return JSON.parse(readFileSync(new URL("./corpus.json", import.meta.url), "utf8")) as CorpusFile;
}

export const CORPUS: CorpusFile = loadCorpus();

/**
 * Accepted misses (D-27): a labelled row the claim and incident rules cannot
 * meet, accepted by name. Frozen after the plan 26-01 checkpoint: an entry
 * needs the user's approval of that exact entry, and is added only by the
 * plan 26-08 approved-miss commit. A label is never edited to fit a rule.
 */
export const ACCEPTED_MISSES: readonly AcceptedMiss[] = [
  {
    id: "plex2shell-qnap",
    reason:
      "D-27: accepted by the user on 2026-12-07; the title names the flaw only as 'Plex2Shell', with no flaw word and no attacker subject, so the news-claim rule does not fire",
  },
];
