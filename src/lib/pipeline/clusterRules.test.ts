import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BROAD_VENDORS,
  CLUSTER_WINDOW_HOURS,
  CURATED_PRODUCTS,
  GENERIC_TOKENS,
  JACCARD_MIN,
  MAX_TOKENS_PER_TITLE,
  ROUNDUP_TITLE_PATTERNS,
  STOPWORDS,
} from "../config/clusterLexicon.ts";
import { fold, isRoundup, jaccard, matches, stripTitleDecor, titleTokens, toMatchSide } from "./clusterRules.ts";
import { normalizeTitleForDedupe } from "./normalizeTitleForDedupe.ts";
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

test("publisher decorations all strip to the plain headline (DUP-06)", () => {
  assert.equal(stripTitleDecor("[Updated] Foo Corp breach"), "Foo Corp breach");
  assert.equal(stripTitleDecor("Foo Corp breach - SecurityWeek"), "Foo Corp breach");
  assert.equal(stripTitleDecor("Foo Corp breach | Bleeping Computer"), "Foo Corp breach");
});

test("a leading CORRECTION label is the only thing stripped", () => {
  assert.equal(stripTitleDecor("CORRECTION: CVE-2026-1234 in Gizmo"), "CVE-2026-1234 in Gizmo");
});

test("a headline whose trailing segment is not a registry name is unchanged", () => {
  const t = "CVE-2026-1234 - Remote Code Execution in Gizmo";
  assert.equal(stripTitleDecor(t), t);
});

test("stripping never leaves an empty title", () => {
  assert.equal(stripTitleDecor("[Updated]"), "[Updated]");
});

test("decorated and plain headlines have the same tokens", () => {
  assert.deepEqual(titleTokens("Foo Corp breach - SecurityWeek"), titleTokens("[Updated] Foo Corp breach"));
});

const roundup = (title: string, cves: string[] = []) => isRoundup({ title, cves, mentionedCves: [] });

test("CISA KEV alert titles, one CVE or several, are roundups (D-22)", () => {
  assert.equal(roundup("CISA Adds One Known Exploited Vulnerability to Catalog", ["CVE-2026-1111"]), true);
  assert.equal(roundup("CISA Adds Three Known Exploited Vulnerabilities to Catalog"), true);
});

test("a news story about a KEV addition with one subject CVE is not a roundup", () => {
  const t = "U.S. CISA adds Acronis Backup flaw to its Known Exploited Vulnerabilities catalog";
  assert.equal(roundup(t, ["CVE-2026-1111"]), false);
});

test("counted and dated Patch Tuesday headlines and other roundups are roundups (D-14, D-25)", () => {
  assert.equal(roundup("Microsoft December 2026 Patch Tuesday fixes 57 flaws"), true);
  assert.equal(roundup("Microsoft Patches 57 Vulnerabilities, 2 Zero-Days"), true);
  assert.equal(roundup("Adobe December 2026 security updates"), true);
  assert.equal(roundup("In Other News: Gizmo hack, Widget arrest"), true);
});

test("a single-flaw story that only names Patch Tuesday is not a roundup (D-25)", () => {
  assert.equal(roundup("Microsoft fixes exploited CLFS zero-day on Patch Tuesday", ["CVE-2026-1111"]), false);
  assert.equal(roundup("Hackers exploit Windows flaw patched on Patch Tuesday", ["CVE-2026-1111"]), false);
});

test("two single-flaw Patch Tuesday stories sharing one subject CVE match with kind cve (D-25)", () => {
  const a = { title: "Microsoft fixes exploited CLFS zero-day on Patch Tuesday", source: "A", at: "2026-12-10T08:00:00Z", cves: ["CVE-2026-1111"] };
  const b = { title: "Hackers exploit Windows flaw patched on Patch Tuesday", source: "B", at: "2026-12-10T10:00:00Z", cves: ["CVE-2026-1111"] };
  assert.equal(pair(a, b)?.kind, "cve");
});

test("a 100,000-character hostile title returns from stripTitleDecor and is capped in titleTokens", () => {
  for (const hostile of ["[".repeat(100_000), " ".repeat(100_000), "a ".repeat(50_000), `[${"x".repeat(100_000)}`, " - ".repeat(33_000)]) {
    assert.equal(typeof stripTitleDecor(hostile), "string");
    assert.ok(titleTokens(hostile).length <= MAX_TOKENS_PER_TITLE);
    assert.equal(typeof roundup(hostile), "boolean");
  }
  const many = Array.from({ length: 5_000 }, (_, i) => `word${"abcdefghij"[i % 10]}${i}x`).join(" ");
  assert.ok(titleTokens(many).length <= MAX_TOKENS_PER_TITLE);
});

const LISTS = { STOPWORDS, GENERIC_TOKENS, BROAD_VENDORS, CURATED_PRODUCTS };

test("every list entry is lowercase and a fold fixed point", () => {
  for (const [name, list] of Object.entries(LISTS)) {
    for (const e of list) {
      assert.equal(e, e.toLowerCase(), `${name}: ${e} is lowercase`);
      assert.match(e, /^[\p{L}\p{N}]+$/u, `${name}: ${e} has no punctuation`);
      assert.equal(fold(fold(e)), fold(e), `${name}: ${e} fold fixed point`);
    }
  }
});

test("no folded token sits in two lists", () => {
  const seen = new Map<string, string>();
  for (const [name, list] of Object.entries(LISTS)) {
    for (const e of list) {
      const f = fold(e);
      const other = seen.get(f);
      assert.ok(other === undefined || other === name, `${f} is in ${other} and ${name}`);
      seen.set(f, name);
    }
  }
});

test("no roundup pattern carries the g or y flag", () => {
  for (const p of ROUNDUP_TITLE_PATTERNS) assert.doesNotMatch(p.flags, /[gy]/, String(p));
});

test("every roundup pattern matches a title it targets after normalization", () => {
  const targets = [
    "CISA Adds One Known Exploited Vulnerability to Catalog",
    "Microsoft Patches 57 Vulnerabilities",
    "Microsoft December 2026 Patch Tuesday",
    "Patch Tuesday for December 2026 arrives",
    "In Other News: a thing",
    "Week in Review: a thing",
    "Weekly Recap: a thing",
    "Security Round-up",
    "ISC Stormcast For Monday",
    "9th November - Threat Intelligence Report",
    "Security Update Review",
    "Cyber Brief 2026",
    "Daily Newsletter",
    "Daily Digest",
    "The Podcast",
  ];
  ROUNDUP_TITLE_PATTERNS.forEach((p, i) => assert.equal(p.test(normalizeTitleForDedupe(targets[i])), true, `${i}: ${targets[i]}`));
  assert.equal(targets.length, ROUNDUP_TITLE_PATTERNS.length);
});
