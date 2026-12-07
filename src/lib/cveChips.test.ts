import { test } from "node:test";
import assert from "node:assert/strict";
import { NVD_CVE_DETAIL_BASE, formatEpss, nvdUrl, planCveChips, planMentionedCves } from "./cveChips.ts";
import { readFileSync } from "node:fs";
import { makeArticle } from "../../test/fixtures/makeArticle.ts";
import { composeFrontPage } from "./pipeline/getFrontPage.ts";
import type { CveChip } from "./cveChips.ts";
import type { CveEnrichment, EpssState, KevState, SsvcState } from "./types.ts";

/**
 * Hermetic fixture tests for the chip cap and link-integrity model (D-13,
 * D-14). Never reads the clock or calls fetch.
 */

test("planCveChips: 0 IDs yields no visible chips and overflow 0", () => {
  const plan = planCveChips([]);
  assert.deepEqual(plan.visible, []);
  assert.equal(plan.overflow, 0);
});

test("planCveChips: exactly 3 IDs yields 3 visible chips and overflow 0 (no +N chip)", () => {
  const plan = planCveChips(["CVE-2026-0001", "CVE-2026-0002", "CVE-2026-0003"]);
  assert.equal(plan.visible.length, 3);
  assert.equal(plan.overflow, 0);
});

test("planCveChips: 4 IDs yields 3 visible chips and overflow 1", () => {
  const plan = planCveChips(["CVE-2026-0001", "CVE-2026-0002", "CVE-2026-0003", "CVE-2026-0004"]);
  assert.equal(plan.visible.length, 3);
  assert.equal(plan.overflow, 1);
});

test("planCveChips: 10 IDs yields 3 visible chips and overflow 7", () => {
  const ids = Array.from({ length: 10 }, (_, i) => `CVE-2026-${String(i).padStart(4, "0")}`);
  const plan = planCveChips(ids);
  assert.equal(plan.visible.length, 3);
  assert.equal(plan.overflow, 7);
});

test("nvdUrl: a valid ID returns exactly NVD_CVE_DETAIL_BASE + id", () => {
  assert.equal(nvdUrl("CVE-2026-1234"), `${NVD_CVE_DETAIL_BASE}CVE-2026-1234`);
});

test("nvdUrl: a lowercase ID returns null", () => {
  assert.equal(nvdUrl("cve-2026-1234"), null);
});

test("nvdUrl: an ID with trailing text returns null", () => {
  assert.equal(nvdUrl("CVE-2026-1234/../../evil"), null);
});

test('nvdUrl: a "javascript:" string returns null', () => {
  assert.equal(nvdUrl("javascript:alert(1)"), null);
});

test("nvdUrl: a path-traversal string returns null", () => {
  assert.equal(nvdUrl("../../etc/passwd"), null);
});

test("nvdUrl: an empty string returns null", () => {
  assert.equal(nvdUrl(""), null);
});

test("planCveChips drops invalid IDs entirely and counts overflow among valid IDs only", () => {
  const plan = planCveChips([
    "CVE-2026-0001",
    "not-a-cve",
    "CVE-2026-0002",
    "javascript:alert(1)",
    "CVE-2026-0003",
    "CVE-2026-0004",
  ]);
  assert.equal(plan.visible.length, 3);
  assert.deepEqual(
    plan.visible.map((c) => c.id),
    ["CVE-2026-0001", "CVE-2026-0002", "CVE-2026-0003"]
  );
  assert.equal(plan.overflow, 1, "only the one remaining valid ID (CVE-2026-0004) should count");
});

test("every visible href starts with the fixed NVD detail base plus CVE-", () => {
  const plan = planCveChips(["CVE-2026-0001", "CVE-2026-0002", "CVE-2026-0003", "CVE-2026-0004"]);
  for (const chip of plan.visible) {
    assert.ok(chip.href.startsWith("https://nvd.nist.gov/vuln/detail/CVE-"));
  }
});

test("formatEpss: below 0.01 reads <0.01 and never 0.00 (D-05)", () => {
  assert.equal(formatEpss(0), "<0.01");
  assert.equal(formatEpss(0.0099), "<0.01");
  assert.equal(formatEpss(0.004), "<0.01");
});

test("formatEpss: two decimals from 0.01 up, 1.00 at the top", () => {
  assert.equal(formatEpss(0.01), "0.01");
  assert.equal(formatEpss(0.91), "0.91");
  assert.equal(formatEpss(0.999), "1.00");
  assert.equal(formatEpss(1), "1.00");
  for (const score of [0, 0.0001, 0.0099, 0.01, 0.5, 1]) {
    assert.notEqual(formatEpss(score), "0.00");
    assert.ok(!formatEpss(score).includes("%"));
  }
});

/** Enrichment literal builders for the D-03 ordering tests. */
const kevOf = (added: string): KevState => ({ state: "listed", added, due: "2026-12-01", ransomware: false });
const scored = (score: number): EpssState => ({ state: "scored", score, percentile: 0.5, date: "2026-10-16" });
const enr = (kev: KevState, epss: EpssState): CveEnrichment => ({ kev, epss, ssvc: { state: "not-assessed" }, cvss: { state: "unavailable" } });
const NOT_LISTED: KevState = { state: "not-listed" };
const UNAVAILABLE = { state: "unavailable" } as const;
const A = "CVE-2026-0001";
const B = "CVE-2026-0002";
const C = "CVE-2026-0003";
const D = "CVE-2026-0004";
type CveChipSsvc = CveChip["ssvc"];
const ids = (plan: ReturnType<typeof planCveChips>) => plan.visible.map((c) => c.id);

test("planCveChips: a KEV-listed fourth CVE moves to the front and overflow stays 1 (D-03)", () => {
  const plan = planCveChips([A, B, C, D], { [D]: enr(kevOf("2026-10-01"), UNAVAILABLE) });
  assert.deepEqual(ids(plan), [D, A, B]);
  assert.equal(plan.overflow, 1);
});

test("planCveChips: KEV-listed CVEs come out newest added first (D-03)", () => {
  const plan = planCveChips([A, B, C], {
    [A]: enr(kevOf("2026-09-01"), UNAVAILABLE),
    [B]: enr(kevOf("2026-10-03"), UNAVAILABLE),
    [C]: enr(kevOf("2026-09-20"), UNAVAILABLE),
  });
  assert.deepEqual(plan.visible.map((c) => c.kev?.added), ["2026-10-03", "2026-09-20", "2026-09-01"]);
  assert.deepEqual(ids(plan), [B, C, A]);
});

test("planCveChips: same added date, the higher EPSS score first (A4), then extraction order", () => {
  const byScore = planCveChips([A, B], {
    [A]: enr(kevOf("2026-10-03"), scored(0.2)),
    [B]: enr(kevOf("2026-10-03"), scored(0.8)),
  });
  assert.deepEqual(ids(byScore), [B, A]);
  const equal = planCveChips([A, B], {
    [A]: enr(kevOf("2026-10-03"), scored(0.4)),
    [B]: enr(kevOf("2026-10-03"), scored(0.4)),
  });
  assert.deepEqual(ids(equal), [A, B]);
  const scoredBeatsUnscored = planCveChips([A, B], {
    [A]: enr(kevOf("2026-10-03"), UNAVAILABLE),
    [B]: enr(kevOf("2026-10-03"), scored(0.01)),
  });
  assert.deepEqual(ids(scoredBeatsUnscored), [B, A]);
});

test("planCveChips: a newer KEV date beats a higher EPSS score on an older one", () => {
  const plan = planCveChips([A, B], {
    [A]: enr(kevOf("2026-09-01"), scored(0.99)),
    [B]: enr(kevOf("2026-10-03"), scored(0.01)),
  });
  assert.deepEqual(ids(plan), [B, A]);
});

test("planCveChips: non-KEV scores descend, unscored last in extraction order (D-03)", () => {
  const plan = planCveChips([A, B, C, D], {
    [A]: enr(NOT_LISTED, scored(0.05)),
    [B]: enr(NOT_LISTED, scored(0.91)),
    [D]: enr(NOT_LISTED, { state: "no-row" }),
  });
  assert.deepEqual(ids(plan), [B, A, C]);
  assert.equal(plan.overflow, 1);
  const rest = planCveChips([A, B, C, D], {});
  assert.deepEqual(ids(rest), [A, B, C]);
});

test("planCveChips: a KEV-listed CVE is never behind +N while a plain CVE is visible", () => {
  const many = Array.from({ length: 8 }, (_, i) => `CVE-2026-${String(i + 10).padStart(4, "0")}`);
  const last = many[many.length - 1];
  const plan = planCveChips(many, { [last]: enr(kevOf("2026-01-01"), UNAVAILABLE) });
  assert.equal(plan.visible[0].id, last);
  assert.equal(plan.overflow, 5);
});

test("planCveChips: chips that tie on every signal keep extraction order (explicit index tie-break)", () => {
  const same = Array.from({ length: 12 }, (_, i) => `CVE-2026-${String(i + 100).padStart(4, "0")}`);
  const byCve = Object.fromEntries(same.map((id) => [id, enr(kevOf("2026-10-01"), scored(0.5))]));
  const plan = planCveChips(same, byCve);
  assert.deepEqual(ids(plan), same.slice(0, 3));
});

test("planCveChips: epss and kev fields follow the enrichment state", () => {
  const plan = planCveChips([A, B, C], {
    [A]: enr(NOT_LISTED, { state: "no-row" }),
    [B]: enr(UNAVAILABLE, UNAVAILABLE),
    [C]: enr(kevOf("2026-10-01"), scored(0.5)),
  });
  const by = new Map(plan.visible.map((c) => [c.id, c]));
  assert.deepEqual(by.get(C)?.kev, { added: "2026-10-01" });
  assert.deepEqual(by.get(A)?.epss, { kind: "none-yet" });
  assert.equal(by.get(A)?.kev, null);
  assert.equal(by.get(B)?.epss, null);
  assert.equal(by.get(B)?.kev, null);
});

test("planCveChips: the CVE with no enrichment entry has null kev and epss", () => {
  const plan = planCveChips([A], {});
  assert.equal(plan.visible[0].kev, null);
  assert.equal(plan.visible[0].epss, null);
});

test("planCveChips: strong is true from 0.1 and false below, label from formatEpss", () => {
  const plan = planCveChips([A, B, C], {
    [A]: enr(NOT_LISTED, scored(0.1)),
    [B]: enr(NOT_LISTED, scored(0.5)),
    [C]: enr(NOT_LISTED, scored(0.0999)),
  });
  const by = new Map(plan.visible.map((c) => [c.id, c.epss]));
  assert.deepEqual(by.get(A), { kind: "score", label: "0.10", strong: true, date: "2026-10-16" });
  assert.deepEqual(by.get(B), { kind: "score", label: "0.50", strong: true, date: "2026-10-16" });
  assert.deepEqual(by.get(C), { kind: "score", label: "0.10", strong: false, date: "2026-10-16" });
  assert.equal(formatEpss(0.0999), "0.10");
});

test("planCveChips: invalid IDs are dropped before ordering and never counted, with enrichment present", () => {
  const plan = planCveChips([A, "not-a-cve", B, "javascript:alert(1)", C, D], {
    [D]: enr(kevOf("2026-10-01"), UNAVAILABLE),
    "not-a-cve": enr(kevOf("2026-12-31"), scored(1)),
  });
  assert.deepEqual(ids(plan), [D, A, B]);
  assert.equal(plan.overflow, 1);
  for (const chip of plan.visible) {
    assert.ok(chip.href.startsWith("https://nvd.nist.gov/vuln/detail/CVE-"));
  }
});

test("planCveChips: a prototype-chain key never reads as enrichment", () => {
  const plan = planCveChips(["CVE-2026-0001"], Object.create({ "CVE-2026-0001": enr(kevOf("2026-10-01"), scored(1)) }));
  assert.equal(plan.visible[0].kev, null);
  assert.equal(plan.visible[0].epss, null);
});

/** SSVC-aware enrichment builder for the Phase 7.2 D-01 and D-03 tests. */
const assessed = (exploitation: "none" | "poc" | "active"): SsvcState => ({
  state: "assessed",
  exploitation,
  automatable: "no",
  technicalImpact: "partial",
});
const enrS = (kev: KevState, epss: EpssState, ssvc: SsvcState): CveEnrichment => ({ kev, epss, ssvc, cvss: { state: "unavailable" } });

test("planCveChips: the CONTEXT example card orders KEV, SSVC active, EPSS and folds two behind +N (D-03)", () => {
  const K = "CVE-2026-1111";
  const S = "CVE-2026-2222";
  const E = "CVE-2026-3333";
  const P1 = "CVE-2026-4444";
  const P2 = "CVE-2026-5555";
  const plan = planCveChips([P1, E, S, P2, K], {
    [K]: enrS(kevOf("2026-10-03"), scored(0.91), { state: "skipped" }),
    [S]: enrS(NOT_LISTED, scored(0.02), assessed("active")),
    [E]: enrS(NOT_LISTED, scored(0.4), { state: "not-assessed" }),
  });
  assert.deepEqual(ids(plan), [K, S, E]);
  assert.equal(plan.overflow, 2);
  assert.deepEqual(plan.visible.map((c) => c.ssvc), [null, { level: "active" }, null]);
});

test("planCveChips: SSVC active with EPSS 0.02 comes before an unassessed CVE with EPSS 0.40 (D-03)", () => {
  const plan = planCveChips([A, B], {
    [A]: enrS(NOT_LISTED, scored(0.4), { state: "not-assessed" }),
    [B]: enrS(NOT_LISTED, scored(0.02), assessed("active")),
  });
  assert.deepEqual(ids(plan), [B, A]);
});

test("planCveChips: SSVC poc sits after active and before plain CVEs, and inside a tier EPSS then index decide", () => {
  const tiers = planCveChips([A, B, C, D], {
    [A]: enrS(NOT_LISTED, scored(0.9), { state: "not-assessed" }),
    [B]: enrS(NOT_LISTED, UNAVAILABLE, assessed("poc")),
    [C]: enrS(NOT_LISTED, UNAVAILABLE, assessed("active")),
  });
  assert.deepEqual(ids(tiers), [C, B, A]);
  assert.equal(tiers.overflow, 1);

  const inside = planCveChips([A, B, C, D], {
    [A]: enrS(NOT_LISTED, scored(0.1), assessed("poc")),
    [B]: enrS(NOT_LISTED, scored(0.7), assessed("poc")),
    [C]: enrS(NOT_LISTED, scored(0.1), assessed("poc")),
    [D]: enrS(NOT_LISTED, UNAVAILABLE, assessed("poc")),
  });
  assert.deepEqual(ids(inside), [B, A, C]);
  const sameScore = planCveChips([B, A], {
    [A]: enrS(NOT_LISTED, scored(0.3), assessed("active")),
    [B]: enrS(NOT_LISTED, scored(0.3), assessed("active")),
  });
  assert.deepEqual(ids(sameScore), [B, A], "equal tier and score fall back to extraction order");
});

test("planCveChips: a KEV-listed CVE with an assessed active SSVC state has no SSVC chip and ranks by its KEV date (D-01)", () => {
  const plan = planCveChips([A, B, C], {
    [A]: enrS(kevOf("2026-09-01"), UNAVAILABLE, assessed("active")),
    [B]: enrS(kevOf("2026-10-03"), UNAVAILABLE, assessed("poc")),
    [C]: enrS(NOT_LISTED, scored(0.9), assessed("active")),
  });
  assert.deepEqual(ids(plan), [B, A, C]);
  assert.equal(plan.visible[0].ssvc, null);
  assert.equal(plan.visible[1].ssvc, null);
  assert.deepEqual(plan.visible[2].ssvc, { level: "active" });
});

test("planCveChips: assessed none, not-assessed, skipped and unavailable change neither the order nor the chip", () => {
  const states: SsvcState[] = [
    assessed("none"),
    { state: "not-assessed" },
    { state: "skipped" },
    { state: "unavailable" },
  ];
  const baseline = planCveChips([A, B, C, D], {
    [A]: enrS(NOT_LISTED, scored(0.1), states[0]),
    [B]: enrS(NOT_LISTED, scored(0.6), states[0]),
    [D]: enrS(kevOf("2026-10-01"), UNAVAILABLE, states[0]),
  });
  for (const state of states) {
    const plan = planCveChips([A, B, C, D], {
      [A]: enrS(NOT_LISTED, scored(0.1), state),
      [B]: enrS(NOT_LISTED, scored(0.6), state),
      [D]: enrS(kevOf("2026-10-01"), UNAVAILABLE, state),
      [C]: enrS(NOT_LISTED, UNAVAILABLE, state),
    });
    assert.deepEqual(ids(plan), ids(baseline), `order must not depend on ${state.state}`);
    assert.deepEqual(ids(plan), [D, B, A]);
    assert.equal(plan.overflow, 1);
    for (const chip of plan.visible) assert.equal(chip.ssvc, null, `${state.state} must give no SSVC chip`);
  }
});

test("planCveChips: only an assessed active or poc level ever produces an SSVC chip", () => {
  const cases: Array<[SsvcState, CveChipSsvc]> = [
    [assessed("active"), { level: "active" }],
    [assessed("poc"), { level: "poc" }],
    [assessed("none"), null],
    [{ state: "not-assessed" }, null],
    [{ state: "skipped" }, null],
    [{ state: "unavailable" }, null],
  ];
  for (const [state, expected] of cases) {
    const plan = planCveChips([A], { [A]: enrS(NOT_LISTED, UNAVAILABLE, state) });
    assert.deepEqual(plan.visible[0].ssvc, expected, `state ${state.state}`);
  }
  assert.equal(planCveChips([A]).visible[0].ssvc, null, "no enrichment at all gives no SSVC chip");
});

const mid = (n: number): string => `CVE-2099-${String(40000 + n)}`;

test("planMentionedCves: nothing or only invalid IDs is null", () => {
  assert.equal(planMentionedCves([], []), null);
  assert.equal(planMentionedCves(["cve-2026-1234", "CVE-2026-123", "CVE-2026-12345678"], []), null);
});

test("planMentionedCves: 1 and 3 IDs print with no remainder, 10 print 3 and 7 more", () => {
  assert.deepEqual(planMentionedCves([mid(1)], []), { shown: [mid(1)], more: 0 });
  assert.deepEqual(planMentionedCves([mid(1), mid(2), mid(3)], [])?.more, 0);
  const ten = Array.from({ length: 10 }, (_, i) => mid(i + 1));
  assert.deepEqual(planMentionedCves(ten, []), { shown: ten.slice(0, 3), more: 7 });
});

test("planMentionedCves: shape-failing IDs are dropped before counting, so more counts only valid IDs", () => {
  const plan = planMentionedCves([mid(1), "cve-2026-1234", mid(2), "CVE-2026-123", mid(3), mid(4), mid(5)], []);
  assert.deepEqual(plan, { shown: [mid(1), mid(2), mid(3)], more: 2 });
});

test("planMentionedCves: a subject ID is never repeated", () => {
  assert.deepEqual(planMentionedCves([mid(1), mid(2)], [mid(1)]), { shown: [mid(2)], more: 0 });
  assert.equal(planMentionedCves([mid(1)], [mid(1)]), null);
});

test("invariant: only subject CVEs reach enrichment, importance, chips and feeds (ENR-09)", () => {
  for (const file of [
    "src/lib/enrichment/enrich.ts",
    "src/lib/pipeline/importance.ts",
    "src/components/CveChips.tsx",
    "src/lib/feeds/buildFeed.ts",
  ]) {
    assert.ok(!readFileSync(file, "utf-8").includes("mentionedCves"), `${file} must never read mentionedCves`);
  }
  const page = composeFrontPage(
    [makeArticle({ title: "Plain headline", summary: "Plain summary.", mentionedCves: ["CVE-2099-49999"] })],
    Date.now()
  );
  assert.deepEqual(page.articles[0]?.cves, []);
});
