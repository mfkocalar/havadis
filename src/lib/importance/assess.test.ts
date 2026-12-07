import { test } from "node:test";
import assert from "node:assert/strict";
import type { CveEnrichment } from "../types.ts";
import { assessStory } from "./assess.ts";
import { whyText } from "./why.ts";

const NOW = Date.parse("2026-12-07T12:00:00Z");

/** A CVE with every signal known-absent; override what a test needs. */
const cve = (o: Partial<CveEnrichment> = {}): CveEnrichment => ({
  kev: { state: "not-listed" },
  epss: { state: "no-row" },
  ssvc: { state: "not-assessed" },
  cvss: { state: "unscored" },
  ...o,
});

test("tracer: the UI-SPEC lead example comes out of assessStory exactly (IMP-01, IMP-04)", () => {
  const e = cve({
    kev: { state: "listed", added: "2026-12-02", due: "2026-12-23", ransomware: false },
    epss: { state: "scored", score: 0.42, percentile: 0.97, date: "2026-12-06" },
    cvss: { state: "scored", score: 9.8, source: "CNA", version: "3.1" },
  });
  const out = assessStory(
    { cves: ["CVE-2026-1234"], independentPublishers: 4, claim: null, incident: null },
    { "CVE-2026-1234": e },
    NOW
  );
  assert.equal(out.importance, "critical");
  assert.equal(
    whyText(out.why ?? []),
    "In CISA KEV since 2 Dec · EPSS 0.42 (97th percentile) · CVSS 9.8 (CNA, v3.1) · 4 independent publishers"
  );
});

// ---- Task 2: the full rule table ----

const DAY = 86_400_000;
const NOW0 = Date.parse("2026-12-07T00:00:00Z"); // midnight, so a KEV date can sit exactly 30 days back
const kev = (added: string) => ({ state: "listed", added, due: "", ransomware: false }) as const;
const ssvc = (exploitation: "none" | "poc" | "active") =>
  ({ state: "assessed", exploitation, automatable: "yes", technicalImpact: "total" }) as const;
const epss = (score: number, percentile = 0.5) =>
  ({ state: "scored", score, percentile, date: "2026-12-06" }) as const;
const cvss = (score: number, version: "4.0" | "3.1" | "3.0" | "2.0" = "3.1") =>
  ({ state: "scored", score, source: "CNA", version }) as const;
const ID = "CVE-2026-1000";

function band(
  e: CveEnrichment | null,
  o: { claim?: { speaker: string; authority: boolean } | null; incident?: "ransomware" | "breach" | "supply-chain" | null; publishers?: number; now?: number } = {}
) {
  const out = assessStory(
    { cves: e === null ? [] : [ID], independentPublishers: o.publishers ?? 1, claim: o.claim ?? null, incident: o.incident ?? null },
    e === null ? {} : { [ID]: e },
    o.now ?? NOW0
  );
  return out;
}

test("IMP-02 boundary: a KEV listing exactly 30 days before now is recent (critical), one millisecond older is not (high)", () => {
  const e = cve({ kev: kev("2026-11-07") });
  assert.equal(band(e).importance, "critical");
  assert.equal(band(e, { now: NOW0 + 1 }).importance, "high");
});

test("a KEV date after now counts as recent", () => {
  assert.equal(band(cve({ kev: kev("2026-12-09") })).importance, "critical");
});

test("D-28: SSVC active with KEV not-listed is critical; with KEV listed 2 years ago it is high", () => {
  assert.equal(band(cve({ ssvc: ssvc("active") })).importance, "critical");
  assert.equal(band(cve({ ssvc: ssvc("active"), kev: kev("2024-12-01") })).importance, "high");
});

test("D-33: SSVC active with KEV unavailable is high, never critical, and the sentence ends 'KEV data unavailable'", () => {
  const out = band(cve({ ssvc: ssvc("active"), kev: { state: "unavailable" } }));
  assert.equal(out.importance, "high");
  assert.ok(whyText(out.why ?? []).endsWith("KEV data unavailable"));
});

test("SSVC poc is high; none and not-assessed give no band", () => {
  assert.equal(band(cve({ ssvc: ssvc("poc") })).importance, "high");
  assert.equal(band(cve({ ssvc: ssvc("none") })).importance, "normal");
  assert.equal(band(cve()).importance, "normal");
});

test("a skipped SSVC reads as unavailable and gives no band", () => {
  assert.equal(band(cve({ ssvc: { state: "skipped" } })).importance, "normal");
});

test("IMP-02 boundary: EPSS 0.10 is high, 0.0999 is normal", () => {
  assert.equal(band(cve({ epss: epss(0.1) })).importance, "high");
  assert.equal(band(cve({ epss: epss(0.0999) })).importance, "normal");
});

test("IMP-02 precision: EPSS 0.0996 prints 'EPSS 0.10' but stays below the High cut", () => {
  const out = band(cve({ epss: epss(0.0996), cvss: cvss(9.5) }));
  assert.equal(out.importance, "high"); // CVSS is the reason
  assert.ok(whyText(out.why ?? []).includes("EPSS 0.10"));
  assert.equal(band(cve({ epss: epss(0.0996) })).importance, "normal");
});

test("IMP-02 boundary: CVSS 9.0 is high, 8.9 is normal, 10.0 is high and never critical", () => {
  assert.equal(band(cve({ cvss: cvss(9.0) })).importance, "high");
  assert.equal(band(cve({ cvss: cvss(8.9) })).importance, "normal");
  assert.equal(band(cve({ cvss: cvss(10.0, "4.0") })).importance, "high");
  assert.equal(band(cve({ cvss: cvss(9.0, "3.0") })).importance, "high");
});

test("A5: CVSS 9.8 v2.0 is normal", () => {
  assert.equal(band(cve({ cvss: cvss(9.8, "2.0") })).importance, "normal");
});

test("D-12: an authority claim with the subject CVE KEV not-listed is critical; with no subject CVE it is critical", () => {
  const authority = { speaker: "Microsoft", authority: true };
  assert.equal(band(cve(), { claim: authority }).importance, "critical");
  assert.equal(band(null, { claim: authority }).importance, "critical");
});

test("D-13: a news claim is high", () => {
  assert.equal(band(cve(), { claim: { speaker: "BleepingComputer", authority: false } }).importance, "high");
  assert.equal(band(null, { claim: { speaker: "BleepingComputer", authority: false } }).importance, "high");
});

test("D-12: an authority claim with the subject CVE KEV-listed 2 years ago stays high (KEV decides)", () => {
  assert.equal(band(cve({ kev: kev("2024-12-01") }), { claim: { speaker: "Microsoft", authority: true } }).importance, "high");
});

test("D-12: a claim does not lower a recent KEV listing and does not raise past an SSVC-active CVE with KEV unavailable", () => {
  const authority = { speaker: "Microsoft", authority: true };
  assert.equal(band(cve({ kev: kev("2026-12-05") }), { claim: authority }).importance, "critical");
  assert.equal(band(cve({ ssvc: ssvc("active"), kev: { state: "unavailable" } }), { claim: authority }).importance, "high");
});

test("D-34: an authority claim with its only subject CVE's KEV unavailable is high, never critical, and the sentence ends 'KEV data unavailable'", () => {
  const e = cve({ kev: { state: "unavailable" }, cvss: cvss(7.5) });
  const out = band(e, { claim: { speaker: "Microsoft", authority: true } });
  assert.equal(out.importance, "high");
  assert.ok(whyText(out.why ?? []).endsWith("KEV data unavailable"));
});

test("D-34: with one subject CVE KEV-unavailable among not-listed ones, an authority claim is high", () => {
  const out = assessStory(
    { cves: ["CVE-2026-1", "CVE-2026-2"], independentPublishers: 1, claim: { speaker: "Microsoft", authority: true }, incident: null },
    { "CVE-2026-1": cve(), "CVE-2026-2": cve({ kev: { state: "unavailable" } }) },
    NOW0
  );
  assert.equal(out.importance, "high");
});

test("D-34 clarified: a story with no subject CVE keeps its authority claim critical whatever KEV is doing", () => {
  assert.equal(assessStory({ cves: [], independentPublishers: 1, claim: { speaker: "CISA", authority: true }, incident: null }, {}, NOW0).importance, "critical");
});

test("D-14: a CVE-less ransomware story is high with 2 independent publishers and normal with 1", () => {
  assert.equal(band(null, { incident: "ransomware", publishers: 2 }).importance, "high");
  assert.equal(band(null, { incident: "ransomware", publishers: 1 }).importance, "normal");
  assert.equal(band(null, { incident: "breach", publishers: 2 }).importance, "high");
  assert.equal(band(null, { incident: "supply-chain", publishers: 3 }).importance, "high");
});

test("D-14: an incident does not raise a story that has a subject CVE", () => {
  assert.equal(band(cve(), { incident: "ransomware", publishers: 5 }).importance, "normal");
});

test("D-20: a CVE story with 9 independent publishers and no signal is normal", () => {
  const out = band(cve(), { publishers: 9 });
  assert.equal(out.importance, "normal");
  assert.equal(out.why, null);
});

test("strongest CVE: the higher rule rank wins, then EPSS, then CVSS, then extraction order", () => {
  const lead = (cves: Record<string, CveEnrichment>) => {
    const ids = Object.keys(cves);
    const out = assessStory({ cves: ids, independentPublishers: 1, claim: null, incident: null }, cves, NOW0);
    return out.why?.[0]?.[0]?.text;
  };
  // rank: recent KEV beats older KEV beats EPSS cut beats CVSS cut
  assert.equal(lead({ "CVE-2026-1": cve({ cvss: cvss(9.5) }), "CVE-2026-2": cve({ epss: epss(0.5) }) }), "CVE-2026-2");
  assert.equal(lead({ "CVE-2026-1": cve({ epss: epss(0.5) }), "CVE-2026-2": cve({ kev: kev("2024-12-01") }) }), "CVE-2026-2");
  assert.equal(lead({ "CVE-2026-1": cve({ kev: kev("2024-12-01") }), "CVE-2026-2": cve({ kev: kev("2026-12-05") }) }), "CVE-2026-2");
  // same rank: higher EPSS, then higher CVSS, then first
  assert.equal(lead({ "CVE-2026-1": cve({ epss: epss(0.2) }), "CVE-2026-2": cve({ epss: epss(0.4) }) }), "CVE-2026-2");
  assert.equal(lead({ "CVE-2026-1": cve({ cvss: cvss(9.1) }), "CVE-2026-2": cve({ cvss: cvss(9.8) }) }), "CVE-2026-2");
  assert.equal(lead({ "CVE-2026-1": cve({ cvss: cvss(9.8) }), "CVE-2026-2": cve({ cvss: cvss(9.8) }) }), "CVE-2026-1");
});

test("SSVC active (KEV not-listed) outranks an older KEV listing as the strongest CVE", () => {
  const cves = { "CVE-2026-1": cve({ kev: kev("2024-12-01") }), "CVE-2026-2": cve({ ssvc: ssvc("active") }) };
  const out = assessStory({ cves: Object.keys(cves), independentPublishers: 1, claim: null, incident: null }, cves, NOW0);
  assert.equal(out.importance, "critical");
  assert.equal(out.why?.[0]?.[0]?.text, "CVE-2026-2");
});

test("a CVE missing from byCve reads unavailable for every source and gives no band", () => {
  const out = assessStory({ cves: [ID], independentPublishers: 1, claim: null, incident: null }, {}, NOW0);
  assert.equal(out.importance, "normal");
});

test("D-02, IMP-05: a story whose cves is empty while its article named other CVEs further down is normal", () => {
  // The article body mentioned CVE-2026-9999 (KEV-listed today); assessStory has no input for mentions.
  const byCve = { "CVE-2026-9999": cve({ kev: kev("2026-12-06") }) };
  const out = assessStory({ cves: [], independentPublishers: 1, claim: null, incident: null }, byCve, NOW0);
  assert.equal(out.importance, "normal");
  assert.equal(out.why, null);
});

test("IMP-04 empty: no CVE, no claim, no incident is normal with why null", () => {
  assert.deepEqual(band(null), { importance: "normal", why: null });
});

test("the 30-day window uses the injected now, not the clock", () => {
  const e = cve({ kev: kev("2026-11-07") });
  assert.equal(band(e, { now: NOW0 - 40 * DAY }).importance, "critical");
});
