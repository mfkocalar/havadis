import { test } from "node:test";
import assert from "node:assert/strict";
import type { CveEnrichment, EnrichmentHealth } from "./types.ts";
import { nvdUrl, planCveChips } from "./cveChips.ts";
import { cvssUnavailableCount, enrichmentNoticeLines } from "./enrichment/enrich.ts";
import { assessStory } from "./importance/assess.ts";
import { whyText } from "./importance/why.ts";
import { cveTags, planSignalTags, signalCell, signalContext, type SignalContext, type SignalName } from "./signalTags.ts";

/**
 * The ENR-14 honesty matrix (D-24, D-03): KEV, SSVC, EPSS and CVSS in every
 * state. No unavailable, stale, partial or not-assessed state may read as
 * "not exploited", "none", "low", "safe" or "clean", and the KEV and EPSS
 * unknown tokens may never look like a genuine absence. CVSS and SSVC
 * unavailable render nothing on the row by user decision (D-21 over D-24); the
 * page notice is their disclosure, and this file proves the lines exist.
 */

const CTX: SignalContext = { renderYear: "2026", kevStaleFetchedAt: null };
const STALE: SignalContext = { renderYear: "2026", kevStaleFetchedAt: "2026-12-03T10:00:00.000Z" };

const entry = (o: Partial<CveEnrichment> = {}): CveEnrichment => ({
  kev: { state: "not-listed" },
  epss: { state: "no-row" },
  ssvc: { state: "not-assessed" },
  cvss: { state: "unscored" },
  ...o,
});
const kev = (added: string) => ({ state: "listed", added, due: "", ransomware: false }) as const;
const ssvc = (exploitation: "none" | "poc" | "active") =>
  ({ state: "assessed", exploitation, automatable: "yes", technicalImpact: "total" }) as const;
const epss = (score: number, percentile = 0.97) =>
  ({ state: "scored", score, percentile, date: "2026-12-06" }) as const;
const cvss = (score: number, source: "CNA" | "CISA-ADP" = "CNA", version: "4.0" | "3.1" | "3.0" | "2.0" = "3.1") =>
  ({ state: "scored", score, source, version }) as const;
const UNAVAILABLE = { state: "unavailable" } as const;

const SAFETY_WORDING = /not exploited|none|low|no known|safe|clean/i;

type Cell = {
  name: string;
  signal: SignalName;
  entry: CveEnrichment | null;
  ctx?: SignalContext;
  kind: string;
  /** unknown: must not look like a genuine absence; exempt: must equal nothing (D-21); tag: wording only. */
  group: "unknown" | "exempt" | "tag";
};

const MATRIX: Cell[] = [
  { name: "KEV listed, current year", signal: "kev", entry: entry({ kev: kev("2026-12-01") }), kind: "exploited", group: "tag" },
  { name: "KEV listed, older year", signal: "kev", entry: entry({ kev: kev("2023-05-01") }), kind: "exploited", group: "tag" },
  { name: "KEV listed under a stale map", signal: "kev", entry: entry({ kev: kev("2026-12-01") }), ctx: STALE, kind: "exploited", group: "tag" },
  { name: "KEV not listed", signal: "kev", entry: entry(), kind: "none", group: "tag" },
  { name: "KEV stale, not listed (unavailable)", signal: "kev", entry: entry({ kev: UNAVAILABLE }), ctx: STALE, kind: "unknown", group: "unknown" },
  { name: "KEV unavailable", signal: "kev", entry: entry({ kev: UNAVAILABLE }), kind: "unknown", group: "unknown" },
  { name: "KEV no entry", signal: "kev", entry: null, kind: "unknown", group: "unknown" },

  { name: "SSVC active", signal: "ssvc", entry: entry({ ssvc: ssvc("active") }), kind: "exploited", group: "tag" },
  { name: "SSVC poc", signal: "ssvc", entry: entry({ ssvc: ssvc("poc") }), kind: "poc", group: "tag" },
  { name: "SSVC active beside KEV listed", signal: "ssvc", entry: entry({ kev: kev("2026-12-01"), ssvc: ssvc("active") }), kind: "none", group: "exempt" },
  { name: "SSVC none", signal: "ssvc", entry: entry({ ssvc: ssvc("none") }), kind: "none", group: "exempt" },
  { name: "SSVC not assessed", signal: "ssvc", entry: entry({ ssvc: { state: "not-assessed" } }), kind: "none", group: "exempt" },
  { name: "SSVC skipped", signal: "ssvc", entry: entry({ ssvc: { state: "skipped" } }), kind: "none", group: "exempt" },
  { name: "SSVC unavailable", signal: "ssvc", entry: entry({ ssvc: UNAVAILABLE }), kind: "none", group: "exempt" },
  { name: "SSVC no entry", signal: "ssvc", entry: null, kind: "none", group: "exempt" },

  { name: "EPSS scored 0.42", signal: "epss", entry: entry({ epss: epss(0.42) }), kind: "probability", group: "tag" },
  { name: "EPSS scored 0.1", signal: "epss", entry: entry({ epss: epss(0.1) }), kind: "probability", group: "tag" },
  { name: "EPSS scored 0.09999", signal: "epss", entry: entry({ epss: epss(0.09999) }), kind: "probability", group: "tag" },
  { name: "EPSS scored 0.29", signal: "epss", entry: entry({ epss: epss(0.29) }), kind: "probability", group: "tag" },
  { name: "EPSS scored 0.57", signal: "epss", entry: entry({ epss: epss(0.57) }), kind: "probability", group: "tag" },
  { name: "EPSS scored 0.0099", signal: "epss", entry: entry({ epss: epss(0.0099) }), kind: "probability", group: "tag" },
  { name: "EPSS scored 0.01", signal: "epss", entry: entry({ epss: epss(0.01) }), kind: "probability", group: "tag" },
  { name: "EPSS no row", signal: "epss", entry: entry({ epss: { state: "no-row" } }), kind: "not-scored", group: "tag" },
  { name: "EPSS unavailable", signal: "epss", entry: entry({ epss: UNAVAILABLE }), kind: "unknown", group: "unknown" },
  { name: "EPSS partial (this CVE's lookup failed)", signal: "epss", entry: entry({ epss: UNAVAILABLE, kev: kev("2026-12-01") }), kind: "unknown", group: "unknown" },
  { name: "EPSS no entry", signal: "epss", entry: null, kind: "unknown", group: "unknown" },

  { name: "CVSS scored", signal: "cvss", entry: entry({ cvss: cvss(9.8) }), kind: "severity", group: "tag" },
  { name: "CVSS unscored", signal: "cvss", entry: entry({ cvss: { state: "unscored" } }), kind: "none", group: "exempt" },
  { name: "CVSS unavailable", signal: "cvss", entry: entry({ cvss: UNAVAILABLE }), kind: "none", group: "exempt" },
  { name: "CVSS no entry", signal: "cvss", entry: null, kind: "none", group: "exempt" },
];

/** The genuine nothing for KEV (not listed), SSVC (not assessed) and CVSS (unscored). */
const nothing = (signal: "kev" | "ssvc" | "cvss") => signalCell(signal, entry(), CTX);

for (const cell of MATRIX) {
  test(`honesty matrix: ${cell.signal} ${cell.name} renders ${cell.kind} and never reads as safety`, () => {
    const tag = signalCell(cell.signal, cell.entry, cell.ctx ?? CTX);
    assert.equal(tag.kind, cell.kind);
    assert.equal(tag.signal, cell.signal);
    assert.doesNotMatch(`${tag.text} ${tag.srText} ${tag.title}`, SAFETY_WORDING);
    if (cell.group === "unknown") {
      const genuine = cell.signal === "kev" ? nothing("kev") : signalCell("epss", entry(), CTX);
      assert.notEqual(tag.kind, "none", "an unknown cell is not the nothing output");
      assert.notDeepEqual(tag, genuine, "an unknown cell is not the not-listed / no-row output");
      assert.equal(tag.shape, "dashed");
      assert.ok(tag.text.endsWith(" ?"));
      assert.match(tag.srText, /data unavailable, status unknown$/);
      assert.equal(tag.title, tag.srText);
    }
    if (cell.group === "exempt") {
      assert.deepStrictEqual(tag, nothing(cell.signal as "ssvc" | "cvss"));
      assert.equal(tag.text, "");
    }
  });
}

test("honesty matrix: SSVC and CVSS rows show nothing, so the notice lines for partial and unavailable health exist", () => {
  const health = (ssvc: EnrichmentHealth["ssvc"]["status"]): EnrichmentHealth => ({
    kev: { status: "ok", fetchedAt: "2026-12-08T00:00:00.000Z" },
    epss: { status: "ok", requested: 4, unavailable: 0 },
    ssvc: { status: ssvc, requested: 4, unavailable: ssvc === "ok" ? 0 : 1 },
  });
  const partial = enrichmentNoticeLines(health("partial"), 0);
  assert.ok(partial.some((l) => l.startsWith("CISA SSVC unavailable for some CVEs")));
  assert.ok(partial.some((l) => l.startsWith("CVSS unavailable for some CVEs")));
  const unavailable = enrichmentNoticeLines(health("unavailable"), 0);
  assert.ok(unavailable.some((l) => l.startsWith("CISA SSVC data unavailable")));
  assert.ok(unavailable.some((l) => l.startsWith("CVSS data unavailable")));
});

test("honesty matrix: a per-CVE CVSS outage with SSVC health ok still yields the CVSS line, KEV-listed CVE included", () => {
  const ok: EnrichmentHealth = {
    kev: { status: "ok", fetchedAt: "2026-12-08T00:00:00.000Z" },
    epss: { status: "ok", requested: 1, unavailable: 0 },
    ssvc: { status: "ok", requested: 0, unavailable: 0 },
  };
  const listed = entry({ kev: kev("2026-12-01"), ssvc: { state: "skipped" }, cvss: UNAVAILABLE });
  const byCve = { "CVE-2099-0001": listed };
  const count = cvssUnavailableCount([{ cves: ["CVE-2099-0001"] }], byCve);
  assert.equal(count, 1);
  const lines = enrichmentNoticeLines(ok, count);
  assert.deepStrictEqual(lines, [
    "CVSS unavailable for some CVEs. Their severity score is missing from the rows, not a low score.",
  ]);
  assert.deepStrictEqual(signalCell("cvss", listed, CTX), nothing("cvss"));
});

test("honesty matrix: an unscored CVSS shows nothing on the row, and its why-sentence names it", () => {
  assert.deepStrictEqual(signalCell("cvss", entry({ cvss: { state: "unscored" } }), CTX), nothing("cvss"));
  const id = "CVE-2026-1234";
  const out = assessStory(
    { cves: [id], independentPublishers: 1, claim: null, incident: null },
    { [id]: entry({ ssvc: ssvc("active"), cvss: { state: "unscored" } }) },
    Date.parse("2026-12-07T12:00:00Z")
  );
  assert.ok(out.why !== null);
  assert.ok(whyText(out.why).includes("CVSS not yet scored"));
});

test("KEV listed: a filled exploited tag with the dated wording and title", () => {
  const tag = signalCell("kev", entry({ kev: kev("2026-12-01") }), CTX);
  assert.deepStrictEqual(tag, {
    signal: "kev",
    kind: "exploited",
    shape: "filled",
    label: "Exploited · KEV Dec 1",
    value: null,
    text: "Exploited · KEV Dec 1",
    srText: "",
    title: "Listed in the CISA Known Exploited Vulnerabilities catalog, added 2026-12-01",
    strong: false,
  });
});

test("KEV listed in an earlier year adds the year; a stale map adds the fetched date to the title", () => {
  assert.equal(signalCell("kev", entry({ kev: kev("2023-05-01") }), CTX).text, "Exploited · KEV May 1, 2023");
  const stale = signalCell("kev", entry({ kev: kev("2026-12-01") }), STALE);
  assert.equal(stale.text, "Exploited · KEV Dec 1");
  assert.ok(stale.title.endsWith(" (KEV data from 2026-12-03)"));
  const bad = signalCell("kev", entry({ kev: kev("2026-12-01") }), { ...STALE, kevStaleFetchedAt: "not a date" });
  assert.ok(!bad.title.includes("KEV data from"));
});

test("SSVC wording and titles", () => {
  const active = signalCell("ssvc", entry({ ssvc: ssvc("active") }), CTX);
  assert.equal(active.text, "Exploited · CISA SSVC");
  assert.equal(active.title, "CISA SSVC assessment: exploitation active");
  assert.equal(active.shape, "filled");
  const poc = signalCell("ssvc", entry({ ssvc: ssvc("poc") }), CTX);
  assert.equal(poc.text, "PoC public · CISA SSVC");
  assert.equal(poc.title, "CISA SSVC assessment: public proof of concept");
});

test("EPSS scored 0.42 reads EPSS 42%, emphasised, with the sr prefix and the percentile title", () => {
  const tag = signalCell("epss", entry({ epss: epss(0.42, 0.97) }), CTX);
  assert.equal(tag.kind, "probability");
  assert.equal(tag.shape, "plain");
  assert.equal(tag.label, "EPSS");
  assert.equal(tag.value, "42%");
  assert.equal(tag.text, "EPSS 42%");
  assert.equal(tag.strong, true);
  assert.equal(tag.srText, "Exploitation probability, ");
  assert.equal(
    tag.title,
    "FIRST EPSS: estimated probability of exploitation in the next 30 days, scored 2026-12-06; 97th percentile"
  );
});

test("EPSS percent is floored and emphasis follows the 0.1 threshold (D-23 boundaries)", () => {
  const cases: [number, string, boolean][] = [
    [0.1, "EPSS 10%", true],
    [0.09999, "EPSS 9%", false],
    [0.29, "EPSS 29%", true],
    [0.57, "EPSS 57%", true],
    [0.0099, "EPSS <1%", false],
    [0.01, "EPSS 1%", false],
  ];
  for (const [score, text, strong] of cases) {
    const tag = signalCell("epss", entry({ epss: epss(score) }), CTX);
    assert.equal(tag.text, text, String(score));
    assert.equal(tag.strong, strong, String(score));
  }
});

test("EPSS no row reads 'EPSS not yet scored'; unavailable and no entry read 'EPSS ?'", () => {
  const noRow = signalCell("epss", entry({ epss: { state: "no-row" } }), CTX);
  assert.equal(noRow.text, "EPSS not yet scored");
  assert.equal(noRow.kind, "not-scored");
  assert.equal(noRow.title, "FIRST has published no EPSS score for this CVE yet");
  assert.equal(signalCell("epss", entry({ epss: UNAVAILABLE }), CTX).text, "EPSS ?");
  assert.equal(signalCell("epss", null, CTX).text, "EPSS ?");
});

test("KEV unavailable and no entry read 'KEV ?' with the status-unknown words", () => {
  for (const e of [entry({ kev: UNAVAILABLE }), null]) {
    const tag = signalCell("kev", e, CTX);
    assert.equal(tag.text, "KEV ?");
    assert.equal(tag.shape, "dashed");
    assert.equal(tag.srText, "KEV data unavailable, status unknown");
    assert.equal(tag.title, "KEV data unavailable, status unknown");
  }
});

test("CVSS scored reads CVSS 9.8, outlined, with the sr prefix and the version title", () => {
  const tag = signalCell("cvss", entry({ cvss: cvss(9.8, "CNA", "3.1") }), CTX);
  assert.equal(tag.kind, "severity");
  assert.equal(tag.shape, "outlined");
  assert.equal(tag.label, "CVSS");
  assert.equal(tag.value, "9.8");
  assert.equal(tag.text, "CVSS 9.8");
  assert.equal(tag.srText, "Technical severity, ");
  assert.equal(tag.title, "CVSS v3.1 base score from CNA");
  assert.equal(signalCell("cvss", entry({ cvss: cvss(7, "CISA-ADP", "4.0") }), CTX).text, "CVSS 7.0");
});

test("cveTags order: exploitation, probability, severity, then KEV ? (KEV unavailable, SSVC active, EPSS 0.42, CVSS 9.8)", () => {
  const tags = cveTags(entry({ kev: UNAVAILABLE, ssvc: ssvc("active"), epss: epss(0.42), cvss: cvss(9.8) }), CTX);
  assert.deepStrictEqual(
    tags.map((t) => t.text),
    ["Exploited · CISA SSVC", "EPSS 42%", "CVSS 9.8", "KEV ?"]
  );
});

test("cveTags puts the KEV ? token before the EPSS ? token and drops nothing cells", () => {
  assert.deepStrictEqual(cveTags(entry({ kev: UNAVAILABLE, epss: UNAVAILABLE }), CTX).map((t) => t.text), ["KEV ?", "EPSS ?"]);
  assert.deepStrictEqual(cveTags(entry({ epss: epss(0.2) }), CTX).map((t) => t.text), ["EPSS 20%"]);
  assert.deepStrictEqual(cveTags(entry({ epss: { state: "no-row" } }), CTX).map((t) => t.text), ["EPSS not yet scored"]);
});

test("cveTags: KEV listed hides SSVC active; a missing entry reads KEV ? and EPSS ? only", () => {
  const tags = cveTags(entry({ kev: kev("2026-12-01"), ssvc: ssvc("active"), epss: epss(0.5) }), CTX);
  assert.deepStrictEqual(tags.map((t) => t.text), ["Exploited · KEV Dec 1", "EPSS 50%"]);
  assert.deepStrictEqual(cveTags(null, CTX).map((t) => t.text), ["KEV ?", "EPSS ?"]);
});

test("signalContext takes the render year from generatedAt and the fetched date only under a stale KEV map", () => {
  const health = (status: EnrichmentHealth["kev"]["status"]): EnrichmentHealth => ({
    kev: { status, fetchedAt: status === "unavailable" ? null : "2026-12-03T10:00:00.000Z" },
    epss: { status: "ok", requested: 0, unavailable: 0 },
    ssvc: { status: "ok", requested: 0, unavailable: 0 },
  });
  assert.deepStrictEqual(signalContext(health("ok"), "2026-12-09T08:00:00.000Z"), { renderYear: "2026", kevStaleFetchedAt: null });
  assert.deepStrictEqual(signalContext(health("stale"), "2027-01-01T00:00:00.000Z"), {
    renderYear: "2027",
    kevStaleFetchedAt: "2026-12-03T10:00:00.000Z",
  });
  assert.equal(signalContext(health("unavailable"), "2026-12-09T08:00:00.000Z").kevStaleFetchedAt, null);
});

test("planSignalTags: no subject CVEs gives no tags and no other-CVE list", () => {
  assert.deepStrictEqual(planSignalTags([], {}, CTX), { strongest: null, others: [], overflow: 0 });
  assert.deepStrictEqual(planSignalTags([], undefined, CTX), { strongest: null, others: [], overflow: 0 });
});

test("planSignalTags: an invalid id never appears, and a valid id with no byCve entry reads unknown", () => {
  const plan = planSignalTags(["cve-2099-1", "CVE-2099-10001"], {}, CTX);
  assert.deepStrictEqual(plan.others, []);
  assert.equal(plan.strongest?.id, "CVE-2099-10001");
  assert.deepStrictEqual(plan.strongest?.tags.map((t) => t.text), ["KEV ?", "EPSS ?"]);
  assert.equal(planSignalTags(["cve-2099-1"], {}, CTX).strongest, null);
});

test("planSignalTags: strongest and others follow planCveChips, every href is the NVD url, extraction order breaks ties", () => {
  const byCve: Record<string, CveEnrichment> = {
    "CVE-2099-0001": entry({ epss: epss(0.2) }),
    "CVE-2099-0002": entry({ kev: kev("2026-12-01") }),
    "CVE-2099-0003": entry({ ssvc: ssvc("poc") }),
    "CVE-2099-0004": entry(),
    "CVE-2099-0005": entry(),
  };
  const cves = ["CVE-2099-0004", "CVE-2099-0001", "CVE-2099-0005", "CVE-2099-0003", "CVE-2099-0002"];
  const want = planCveChips(cves, byCve);
  const plan = planSignalTags(cves, byCve, CTX);
  assert.deepStrictEqual(
    [plan.strongest, ...plan.others].map((c) => c?.id),
    want.visible.map((c) => c.id)
  );
  assert.equal(plan.strongest?.id, "CVE-2099-0002");
  assert.equal(plan.overflow, want.overflow);
  for (const c of [plan.strongest!, ...plan.others]) assert.equal(c.href, nvdUrl(c.id));
  const plain = planSignalTags(["CVE-2099-0005", "CVE-2099-0004"], byCve, CTX);
  assert.deepStrictEqual([plain.strongest?.id, plain.others[0]?.id], ["CVE-2099-0005", "CVE-2099-0004"]);
});

test("planSignalTags: a partial EPSS outage reads EPSS ? on the failed CVE and EPSS 42% on the other", () => {
  const byCve = {
    "CVE-2099-0001": entry({ epss: epss(0.42) }),
    "CVE-2099-0002": entry({ epss: UNAVAILABLE }),
  };
  const plan = planSignalTags(["CVE-2099-0001", "CVE-2099-0002"], byCve, CTX);
  assert.deepStrictEqual(plan.strongest?.tags.map((t) => t.text), ["EPSS 42%"]);
  assert.deepStrictEqual(plan.others[0].tags.map((t) => t.text), ["EPSS ?"]);
});
