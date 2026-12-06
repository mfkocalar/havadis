import { readFileSync } from "node:fs";
import type { ClassifiedArticle, SourceTier, SourceType } from "../../../src/lib/types.ts";
import { storyId } from "../../../src/lib/pipeline/storyId.ts";
import { SYNTHETIC_CASES } from "./synthetic.ts";

/**
 * Golden set for story clustering (DUP-07).
 *
 * Test-only module: no file under `src/app`, `src/components`, or non-test
 * `src/lib` may import it (same convention as `makeArticle.ts`). Every case
 * is labelled by a human reading headlines, and committed before any
 * clustering constant exists (D-05), so thresholds are tuned to the labels and
 * never the other way round. Rows carry titles, URLs, source fields, time and
 * CVE ids only, never a publisher summary (v1.1 D-18).
 *
 * Label semantics:
 * - `truth`: groups of 2 or more raw URLs that are the same story; an article
 *   in no group is a story of its own. Optional `lead` is the URL that must
 *   lead the story (D-01, D-23) and `independent` the D-16/D-17 count (distinct
 *   registry `family` values over the group's non-rewriter sources; a name not
 *   in the registry is its own family).
 * - `ACCEPTED_MISSES` (acceptedMisses.ts) permit a URL to sit outside the
 *   predicted story that holds most of its truth group. They only ever permit
 *   a split, never a merge, so a wrong merge always fails the set.
 *
 * `cves` are the subject CVEs (title plus the capped summary, ENR-09) and
 * `mentionedCves` the other CVEs of the full text, computed with the same
 * production calls as normalize.ts and composeFrontPage (D-04, D-14).
 */

export type GoldenRow = {
  title: string;
  url: string;
  source: string;
  sourceTier: SourceTier;
  sourceType: SourceType;
  publishedAt: string;
  cves: string[];
  mentionedCves: string[];
};

export type GoldenTruth = { urls: string[]; note: string; lead?: string; independent?: number };

export type GoldenCase = {
  name: string;
  now: string;
  origin: string;
  rows: GoldenRow[];
  truth: GoldenTruth[];
};

export type AcceptedMiss = { case: string; url: string; reason: string };

/** Load one committed golden case from a JSON file next to this module. */
export function loadGoldenJson(file: string): GoldenCase {
  return JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8")) as GoldenCase;
}

export const GOLDEN_CASES: readonly GoldenCase[] = [
  loadGoldenJson("./real-2026-11-09.json"),
  loadGoldenJson("./real-2026-12-05.json"),
  ...SYNTHETIC_CASES,
];

/** The rows of a case as classified articles; membership never reads section or importance. */
export function goldenArticles(c: GoldenCase): ClassifiedArticle[] {
  return c.rows.map((row) => ({
    ...row,
    summary: "",
    section: "Industry/Policy",
    importance: "normal",
    importanceReason: null,
    id: storyId(row.url),
  }));
}
