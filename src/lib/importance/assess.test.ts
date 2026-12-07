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
