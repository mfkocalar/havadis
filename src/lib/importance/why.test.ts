import { test } from "node:test";
import assert from "node:assert/strict";
import type { Claim, CveEnrichment, IncidentKind } from "../types.ts";
import { assessStory } from "./assess.ts";
import { buildWhy, cvssLabel, epssLabel, kevRecentDate, kevYear, percentileLabel, whyText } from "./why.ts";

const NOW = Date.parse("2026-12-07T12:00:00Z");

const cve = (o: Partial<CveEnrichment> = {}): CveEnrichment => ({
  kev: { state: "not-listed" },
  epss: { state: "no-row" },
  ssvc: { state: "not-assessed" },
  cvss: { state: "unscored" },
  ...o,
});
const kev = (added: string) => ({ state: "listed", added, due: "", ransomware: false }) as const;
const ssvc = (exploitation: "none" | "poc" | "active") =>
  ({ state: "assessed", exploitation, automatable: "yes", technicalImpact: "total" }) as const;
const epss = (score: number, percentile = 0.97) => ({ state: "scored", score, percentile, date: "2026-12-06" }) as const;
const cvss = (score: number, source: "CNA" | "CISA-ADP" = "CNA", version: "4.0" | "3.1" | "3.0" | "2.0" = "3.1") =>
  ({ state: "scored", score, source, version }) as const;
const UNAVAILABLE = { state: "unavailable" } as const;

type Opts = { claim?: Claim | null; incident?: IncidentKind | null; publishers?: number; ids?: string[] };

/** The sentence assessStory builds for these signals, or null when the story is normal. */
function sentence(e: CveEnrichment | null, o: Opts = {}): string | null {
  const ids = o.ids ?? (e === null ? [] : ["CVE-2026-1234"]);
  const byCve = Object.fromEntries(ids.map((id) => [id, e as CveEnrichment]));
  const out = assessStory(
    { cves: ids, independentPublishers: o.publishers ?? 1, claim: o.claim ?? null, incident: o.incident ?? null },
    byCve,
    NOW
  );
  return out.why === null ? null : whyText(out.why);
}

test("formatters: date without a leading zero, three-letter months, year, EPSS and CVSS precision", () => {
  assert.equal(kevRecentDate("2026-12-02"), "2 Dec");
  assert.equal(kevRecentDate("2026-09-14"), "14 Sep");
  assert.equal(kevYear("2022-03-28"), "2022");
  assert.equal(epssLabel(1), "1.00");
  assert.equal(epssLabel(0.004), "<0.01");
  assert.equal(epssLabel(0.01), "0.01");
  assert.equal(epssLabel(0.0996), "0.10");
  assert.equal(cvssLabel({ state: "scored", score: 10, source: "CNA", version: "3.1" }), "CVSS 10.0 (CNA, v3.1)");
});

test("percentile prints a clamped English ordinal", () => {
  const cases: [number, string][] = [
    [1.0, "99th"],
    [0.004, "1st"],
    [0.11, "11th"],
    [0.12, "12th"],
    [0.13, "13th"],
    [0.21, "21st"],
    [0.22, "22nd"],
    [0.23, "23rd"],
    [0.97, "97th"],
  ];
  for (const [p, want] of cases) assert.equal(percentileLabel(p), `${want} percentile`, String(p));
});

test("signal state table: KEV", () => {
  assert.equal(sentence(cve({ kev: kev("2026-12-02") })), "In CISA KEV since 2 Dec · CVSS not yet scored");
  assert.equal(sentence(cve({ kev: kev("2022-03-28") })), "In CISA KEV since 2022 · CVSS not yet scored");
  assert.equal(sentence(cve({ kev: kev("2022-03-28"), cvss: UNAVAILABLE })), "In CISA KEV since 2022 · CVSS data unavailable");
  assert.equal(sentence(cve({ kev: UNAVAILABLE, ssvc: ssvc("active") })), "CISA SSVC: exploitation active · CVSS not yet scored · KEV data unavailable");
});

test("signal state table: SSVC", () => {
  assert.equal(sentence(cve({ ssvc: ssvc("active") })), "CISA SSVC: exploitation active · CVSS not yet scored");
  assert.equal(sentence(cve({ ssvc: ssvc("poc") })), "CISA SSVC: public proof of concept · CVSS not yet scored");
  assert.equal(sentence(cve({ ssvc: ssvc("poc"), kev: kev("2022-03-28"), cvss: cvss(7.5) })), "In CISA KEV since 2022 · CISA SSVC: public proof of concept · CVSS 7.5 (CNA, v3.1)");
  assert.equal(sentence(cve({ ssvc: UNAVAILABLE, kev: kev("2022-03-28"), cvss: cvss(7.5) })), "In CISA KEV since 2022 · CVSS 7.5 (CNA, v3.1) · SSVC data unavailable");
  assert.equal(sentence(cve({ ssvc: { state: "skipped" }, kev: kev("2022-03-28"), cvss: cvss(7.5) })), "In CISA KEV since 2022 · CVSS 7.5 (CNA, v3.1) · SSVC data unavailable");
  // read ok, any other answer: nothing printed
  assert.equal(sentence(cve({ ssvc: ssvc("none"), kev: kev("2022-03-28"), cvss: cvss(7.5) })), "In CISA KEV since 2022 · CVSS 7.5 (CNA, v3.1)");
});

test("signal state table: EPSS", () => {
  const base = { kev: kev("2022-03-28"), cvss: cvss(7.5) };
  assert.equal(sentence(cve({ ...base, epss: epss(0.42) })), "In CISA KEV since 2022 · EPSS 0.42 (97th percentile) · CVSS 7.5 (CNA, v3.1)");
  assert.equal(sentence(cve({ ...base, epss: epss(0.004, 0.004) })), "In CISA KEV since 2022 · EPSS <0.01 (1st percentile) · CVSS 7.5 (CNA, v3.1)");
  assert.equal(sentence(cve({ ...base, epss: UNAVAILABLE })), "In CISA KEV since 2022 · CVSS 7.5 (CNA, v3.1) · EPSS data unavailable");
  assert.equal(sentence(cve({ ...base })), "In CISA KEV since 2022 · CVSS 7.5 (CNA, v3.1)");
});

test("signal state table: CVSS scored, unscored and unavailable; unscored holds its slot, unavailable goes last", () => {
  const base = { kev: kev("2022-03-28"), epss: epss(0.42) };
  assert.equal(sentence(cve({ ...base, cvss: cvss(9.3, "CISA-ADP", "4.0") })), "In CISA KEV since 2022 · EPSS 0.42 (97th percentile) · CVSS 9.3 (CISA-ADP, v4.0)");
  assert.equal(sentence(cve({ ...base, cvss: { state: "unscored" } })), "In CISA KEV since 2022 · EPSS 0.42 (97th percentile) · CVSS not yet scored");
  assert.equal(sentence(cve({ ...base, cvss: UNAVAILABLE })), "In CISA KEV since 2022 · EPSS 0.42 (97th percentile) · CVSS data unavailable");
});

test("claim and corroboration rows: nothing printed when absent or below 2 publishers", () => {
  assert.equal(sentence(cve({ kev: kev("2022-03-28"), cvss: cvss(7.5) }), { publishers: 1 }), "In CISA KEV since 2022 · CVSS 7.5 (CNA, v3.1)");
  assert.equal(sentence(cve({ kev: kev("2022-03-28"), cvss: cvss(7.5) }), { publishers: 2 }), "In CISA KEV since 2022 · CVSS 7.5 (CNA, v3.1) · 2 independent publishers");
});

test("D-34: Microsoft reports exploitation, KEV unavailable, sentence shape and high band", () => {
  const e = cve({ kev: UNAVAILABLE, cvss: cvss(7.5) });
  const out = assessStory(
    { cves: ["CVE-2026-1234"], independentPublishers: 1, claim: { speaker: "Microsoft", authority: true }, incident: null },
    { "CVE-2026-1234": e },
    NOW
  );
  assert.equal(out.importance, "high");
  assert.equal(whyText(out.why ?? []), "Microsoft reports exploitation · CVSS 7.5 (CNA, v3.1) · KEV data unavailable");
});

test("a CISA directive and a news claim use the same template", () => {
  assert.equal(sentence(cve({ cvss: cvss(7.5) }), { claim: { speaker: "CISA", authority: true } }), "CISA reports exploitation · CVSS 7.5 (CNA, v3.1)");
  assert.equal(sentence(cve({ cvss: cvss(7.5) }), { claim: { speaker: "BleepingComputer", authority: false } }), "BleepingComputer reports exploitation · CVSS 7.5 (CNA, v3.1)");
});

test("D-29: a CVSS-only story starts with Severity; EPSS follows it", () => {
  assert.equal(sentence(cve({ cvss: cvss(9.8) })), "Severity: CVSS 9.8 (CNA, v3.1)");
  assert.equal(sentence(cve({ cvss: cvss(9.8), epss: epss(0.03, 0.62) })), "Severity: CVSS 9.8 (CNA, v3.1) · EPSS 0.03 (62nd percentile)");
  assert.equal(sentence(cve({ cvss: cvss(10), epss: epss(0.03, 0.62) }), { publishers: 4 }), "Severity: CVSS 10.0 (CNA, v3.1) · EPSS 0.03 (62nd percentile) · 4 independent publishers");
});

test("D-29 is not used when another signal sets the band", () => {
  const out = sentence(cve({ cvss: cvss(9.8), epss: epss(0.42) }));
  assert.equal(out, "EPSS 0.42 (97th percentile) · CVSS 9.8 (CNA, v3.1)");
});

test("D-35: the unavailable part comes after the corroboration part", () => {
  assert.equal(
    sentence(cve({ ssvc: ssvc("active"), kev: UNAVAILABLE, cvss: cvss(7.5) }), { publishers: 4 }),
    "CISA SSVC: exploitation active · CVSS 7.5 (CNA, v3.1) · 4 independent publishers · KEV data unavailable"
  );
  assert.equal(
    sentence(cve({ ssvc: ssvc("active"), kev: UNAVAILABLE, cvss: cvss(7.5) })),
    "CISA SSVC: exploitation active · CVSS 7.5 (CNA, v3.1) · KEV data unavailable"
  );
});

test("unavailable parts keep the order KEV, SSVC, EPSS, CVSS", () => {
  const out = sentence(cve({ kev: UNAVAILABLE, ssvc: UNAVAILABLE, epss: UNAVAILABLE, cvss: UNAVAILABLE }), {
    claim: { speaker: "Microsoft", authority: true },
  });
  assert.equal(out, "Microsoft reports exploitation · KEV data unavailable · SSVC data unavailable · EPSS data unavailable · CVSS data unavailable");
});

test("zero-one-many: no lead for one subject CVE, a lead with +1 more CVE for two and +2 more CVEs for three", () => {
  const e = cve({ kev: kev("2026-12-02") });
  assert.equal(sentence(e, { ids: ["CVE-2026-1234"] }), "In CISA KEV since 2 Dec · CVSS not yet scored");
  assert.equal(sentence(e, { ids: ["CVE-2026-1234", "CVE-2026-1235"] }), "CVE-2026-1234 (+1 more CVE) · In CISA KEV since 2 Dec · CVSS not yet scored");
  assert.equal(sentence(e, { ids: ["CVE-2026-1234", "CVE-2026-1235", "CVE-2026-1236"] }), "CVE-2026-1234 (+2 more CVEs) · In CISA KEV since 2 Dec · CVSS not yet scored");
});

test("the lead id run is a mono run carrying `cve` only when it passes CVE_ID_SHAPE", () => {
  const strongest = (id: string) => ({ id, e: cve({ kev: kev("2026-12-02") }) });
  const base = { cveCount: 2, kevRecent: true, cvssOnly: false, claim: null, incident: null, independentPublishers: 1 };
  assert.deepEqual(buildWhy({ ...base, strongest: strongest("CVE-2026-1234") })[0][0], { text: "CVE-2026-1234", mono: true, cve: "CVE-2026-1234" });
  const bad = buildWhy({ ...base, strongest: strongest("CVE-26-1") })[0][0];
  assert.deepEqual(bad, { text: "CVE-26-1", mono: true });
});

test("value tokens are mono runs and words are not", () => {
  const out = buildWhy({
    strongest: { id: "CVE-2026-1234", e: cve({ kev: kev("2026-12-02"), epss: epss(0.42), cvss: cvss(9.8) }) },
    cveCount: 1,
    kevRecent: true,
    cvssOnly: false,
    claim: null,
    incident: null,
    independentPublishers: 4,
  });
  const mono = out.flat().filter((r) => r.mono).map((r) => r.text);
  assert.deepEqual(mono, ["2 Dec", "0.42", "97th", "9.8", "4"]);
});

test("CVE-less incidents", () => {
  assert.equal(sentence(null, { incident: "ransomware", publishers: 3 }), "Ransomware incident · reported by 3 independent publishers");
  assert.equal(sentence(null, { incident: "breach", publishers: 2 }), "Data breach · reported by 2 independent publishers");
  assert.equal(sentence(null, { incident: "supply-chain", publishers: 4 }), "Supply-chain incident · reported by 4 independent publishers");
});

test("CVE-less claim: claim part, then corroboration at 2 or more", () => {
  assert.equal(sentence(null, { claim: { speaker: "CISA", authority: true } }), "CISA reports exploitation");
  assert.equal(sentence(null, { claim: { speaker: "CISA", authority: true }, publishers: 3 }), "CISA reports exploitation · 3 independent publishers");
});

test("a normal story gets why null", () => {
  assert.equal(sentence(cve()), null);
  assert.equal(sentence(null), null);
});

test("the only strongest-CVE parts are printed: a weaker CVE's unavailable source adds nothing", () => {
  const cves = {
    "CVE-2026-1": cve({ kev: kev("2026-12-02"), cvss: cvss(7.5) }),
    "CVE-2026-2": cve({ epss: UNAVAILABLE }),
  };
  const out = assessStory({ cves: Object.keys(cves), independentPublishers: 1, claim: null, incident: null }, cves, NOW);
  assert.equal(whyText(out.why ?? []), "CVE-2026-1 (+1 more CVE) · In CISA KEV since 2 Dec · CVSS 7.5 (CNA, v3.1)");
});

// ---- the honesty sweep (D-07, D-25, T-26-09, T-26-10) ----

const FORBIDDEN = [
  "not exploited",
  "no exploitation",
  "unexploited",
  "none",
  "low",
  "safe",
  "no risk",
  "not in KEV",
  "not listed",
  "Critical severity",
  "Critical",
  "High",
];
const FORBIDDEN_RE = new RegExp(`\\b(?:${FORBIDDEN.join("|")})\\b`, "i");

test("honesty sweep: no state combination prints a forbidden string or the band words", () => {
  const kevs = [kev("2026-12-02"), kev("2022-03-28"), { state: "not-listed" } as const, UNAVAILABLE];
  const ssvcs = [ssvc("active"), ssvc("poc"), ssvc("none"), { state: "not-assessed" } as const, { state: "skipped" } as const, UNAVAILABLE];
  const epsses = [epss(0.42), epss(0.004, 0.004), { state: "no-row" } as const, UNAVAILABLE];
  const cvsses = [cvss(9.8), cvss(10, "CISA-ADP", "4.0"), cvss(7.5), { state: "unscored" } as const, UNAVAILABLE];
  const claims: (Claim | null)[] = [null, { speaker: "Microsoft", authority: true }, { speaker: "BleepingComputer", authority: false }];
  const incidents: (IncidentKind | null)[] = [null, "ransomware", "breach", "supply-chain"];
  let checked = 0;
  let printed = 0;
  for (const k of kevs) for (const s of ssvcs) for (const ep of epsses) for (const cv of cvsses)
    for (const claim of claims) for (const incident of incidents) for (const publishers of [1, 4]) for (const n of [1, 3]) {
      const ids = Array.from({ length: n }, (_, i) => `CVE-2026-${1000 + i}`);
      const text = sentence({ kev: k, ssvc: s, epss: ep, cvss: cv }, { claim, incident, publishers, ids });
      checked++;
      if (text === null) continue;
      printed++;
      assert.doesNotMatch(text, FORBIDDEN_RE, text);
      // a CVSS part reads as severity and never as a verdict
      assert.doesNotMatch(text, /CVSS[^·]*critical/i, text);
    }
  // CVE-less stories too (no signals involved)
  for (const claim of claims) for (const incident of incidents) for (const publishers of [1, 2, 4]) {
    const text = sentence(null, { claim, incident, publishers });
    if (text !== null) assert.doesNotMatch(text, FORBIDDEN_RE, text);
  }
  assert.ok(checked > 10_000 && printed > 1_000, `${checked} checked, ${printed} printed`);
});

test("honesty sweep: the matcher itself catches each forbidden string", () => {
  for (const f of FORBIDDEN) assert.match(`x ${f} y`, FORBIDDEN_RE, f);
});
