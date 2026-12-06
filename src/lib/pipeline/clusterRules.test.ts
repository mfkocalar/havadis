import { test } from "node:test";
import assert from "node:assert/strict";
import { CLUSTER_WINDOW_HOURS, JACCARD_MIN } from "../config/clusterLexicon.ts";
import { jaccard, matches, titleTokens, toMatchSide } from "./clusterRules.ts";
import type { MatchSide } from "./clusterRules.ts";

/**
 * Hermetic tests for the pairwise matching rules (DUP-01, DUP-02). Fixed ISO
 * times, `.test` hosts, an explicit `now`, and a df map built from the titles
 * involved. No clock, no network.
 */

const NOW = Date.parse("2026-12-20T00:00:00Z");
const HOUR = 3_600_000;

type Spec = { title: string; source: string; at: string; cves?: string[]; mentioned?: string[] };

function side(s: Spec): MatchSide {
  return toMatchSide(
    { title: s.title, source: s.source, publishedAt: s.at, cves: s.cves ?? [], mentionedCves: s.mentioned ?? [] },
    NOW,
  );
}

/** Document frequency over the sides given: how many carry each token. */
function dfOf(...sides: MatchSide[]): Map<string, number> {
  const df = new Map<string, number>();
  for (const s of sides) for (const t of s.tokens) df.set(t, (df.get(t) ?? 0) + 1);
  return df;
}

function pair(a: Spec, b: Spec) {
  const anchor = side(a);
  const unit = side(b);
  return matches(unit, anchor, dfOf(anchor, unit));
}

const HN = {
  title: "ShinyHunters Claims FBI Breach, Says It Stole Data on Agents and Job Applicants",
  source: "The Hacker News",
  at: "2026-12-05T08:00:00Z",
};
const TC = {
  title: "Hacking group ShinyHunters claims it breached the FBI, stole agents' and applicants' data",
  source: "TechCrunch Security",
  at: "2026-12-05T08:00:00Z",
};

test("the two ShinyHunters headlines from different sources at one time match by title at or above JACCARD_MIN", () => {
  const r = pair(HN, TC);
  assert.equal(r?.kind, "title");
  assert.ok((r?.score ?? 0) >= JACCARD_MIN);
});

test("two headlines sharing only broad vendors (microsoft, windows) do not match", () => {
  const a = { title: "Microsoft Windows update stalls", source: "A", at: "2026-12-05T08:00:00Z" };
  const b = { title: "Microsoft Windows feature arrives", source: "B", at: "2026-12-05T09:00:00Z" };
  assert.deepEqual(titleTokens(a.title).filter((t) => titleTokens(b.title).includes(t)).sort(), ["microsoft", "window"]);
  assert.equal(pair(a, b), null);
});

test("two articles from the same source never match, even with identical titles", () => {
  assert.equal(pair(HN, { ...HN, at: "2026-12-05T09:00:00Z" }), null);
});

test("a pair 47 h apart can match", () => {
  assert.equal(pair(HN, { ...TC, at: "2026-12-07T07:00:00Z" })?.kind, "title");
});

test("a pair 49 h apart never matches", () => {
  assert.equal(pair(HN, { ...TC, at: "2026-12-07T09:00:00Z" }), null);
});

test("a copy dated before the anchor never matches", () => {
  assert.equal(pair(HN, { ...TC, at: "2026-12-05T07:00:00Z" }), null);
});

test("a non-finite time never matches", () => {
  assert.equal(pair(HN, { ...TC, at: "not a date" }), null);
  assert.equal(pair({ ...HN, at: "not a date" }, TC), null);
});

test("CLUSTER_WINDOW_HOURS is the 48 h window (DUP-01)", () => {
  assert.equal(CLUSTER_WINDOW_HOURS * HOUR, 48 * HOUR);
});

test("two articles sharing one subject CVE with unrelated titles match with kind cve (D-04)", () => {
  const a = { title: "Alpha gateway falls", source: "A", at: "2026-12-05T08:00:00Z", cves: ["CVE-2026-1111"] };
  const b = { title: "Completely different words here", source: "B", at: "2026-12-05T10:00:00Z", cves: ["CVE-2026-1111"] };
  assert.equal(pair(a, b)?.kind, "cve");
});

test("a side naming more than MAX_NAMED_CVES CVEs is a roundup and never matches, even on a shared CVE (D-14)", () => {
  const a = { title: "Alpha gateway falls", source: "A", at: "2026-12-05T08:00:00Z", cves: ["CVE-2026-1111"] };
  const roundup = {
    title: "Alpha gateway falls",
    source: "B",
    at: "2026-12-05T10:00:00Z",
    cves: ["CVE-2026-1111"],
    mentioned: ["CVE-2026-2000", "CVE-2026-3000", "CVE-2026-4000"],
  };
  assert.equal(side(roundup).roundup, true);
  assert.equal(pair(a, roundup), null);
});

test("a side naming exactly MAX_NAMED_CVES CVEs is not a roundup", () => {
  const s = side({ title: "Alpha gateway falls", source: "B", at: "2026-12-05T10:00:00Z", cves: ["CVE-2026-1111"], mentioned: ["CVE-2026-2000", "CVE-2026-3000"] });
  assert.equal(s.roundup, false);
});

test("jaccard of two identical token sets is 1", () => {
  assert.equal(jaccard(["a", "b"], ["a", "b"]), 1);
});

test("jaccard of two empty sets is 0", () => {
  assert.equal(jaccard([], []), 0);
});

test("jaccard counts the union once", () => {
  assert.equal(jaccard(["a", "b"], ["b", "c"]), 1 / 3);
});

test("toMatchSide clamps a future time to now", () => {
  assert.equal(side({ title: "x", source: "A", at: "2027-01-01T00:00:00Z" }).time, NOW);
});
