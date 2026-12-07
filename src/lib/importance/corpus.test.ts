import { test } from "node:test";
import assert from "node:assert/strict";
import { ACCEPTED_MISSES, CORPUS } from "../../../test/fixtures/importance/corpus.ts";
import { evaluateRow, mismatches } from "../../../test/fixtures/importance/corpusEvaluate.ts";
import { SOURCE_TYPES } from "../config/sourceTypes.ts";

/**
 * Integrity test over the negation corpus (IMP-08, IMP-03, D-27). Hermetic:
 * fixtures only, no clock, no network. It proves the labels are well-formed
 * and complete, and (plan 26-08) holds the claim and incident rules and
 * `assessStory` to them: every row is evaluated and any mismatch fails unless
 * the row is a named accepted miss the user approved.
 */

const CVE_ID = /^CVE-\d{4}-\d{4,7}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const REQUIRED_IDS = [
  "critique-kev-unlabelled",
  "critique-cvss-10",
  "neg-no-evidence",
  "neg-not-exploited",
  "zdi-initiative",
  "zdi-0day",
  "binance-denial",
  "openemr-question",
  "sonicwall-possible",
  "roundup-weekly-recap",
  "roundup-in-other-news",
  "uk-ransom-ban",
  "artexpot-honeypot",
  "patch-now",
  "zero-day-vendor",
  "zero-day-news",
  "cisa-emergency-directive",
  "cve-only",
  "ransomware-1-publisher",
  "ransomware-3-publishers",
];

test("corpus: rows are well-formed", () => {
  assert.ok(Number.isFinite(Date.parse(CORPUS.now)), "now parses");
  const ids = CORPUS.rows.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length, "ids are unique");
  for (const r of CORPUS.rows) {
    assert.ok(r.id.length > 0, "id is non-empty");
    assert.ok(r.title.length > 0, `title: ${r.id}`);
    assert.ok(SOURCE_TYPES.includes(r.sourceType), `sourceType: ${r.id}`);
    for (const id of r.cves) assert.match(id, CVE_ID, `cve id: ${r.id}`);
    assert.ok(r.origin.length > 0, `origin: ${r.id}`);
    // T-26-02: publisher text never enters a real row.
    if (r.summary !== undefined) assert.ok(r.origin.startsWith("synthetic:"), `summary only on synthetic rows: ${r.id}`);
  }
});

test("corpus: recorded signals are well-formed", () => {
  for (const r of CORPUS.rows) {
    for (const [cve, s] of Object.entries(r.signals ?? {})) {
      assert.ok(r.cves.includes(cve), `signal key is one of the row's cves: ${r.id} ${cve}`);
      if (s.kev) assert.match(s.kev.added, DAY, `kev.added: ${r.id}`);
      if (s.epss) {
        for (const n of [s.epss.score, s.epss.percentile]) {
          assert.ok(Number.isFinite(n) && n >= 0 && n <= 1, `epss in [0, 1]: ${r.id}`);
        }
      }
      if (s.cvss) assert.ok(s.cvss.score >= 0 && s.cvss.score <= 10, `cvss in [0, 10]: ${r.id}`);
    }
  }
});

test("corpus: labels are well-formed", () => {
  for (const r of CORPUS.rows) {
    assert.ok(["critical", "high", "normal"].includes(r.expect.band), `band: ${r.id}`);
    assert.ok([null, "authority", "news"].includes(r.expect.claim), `claim: ${r.id}`);
    assert.ok([null, "ransomware", "breach", "supply-chain"].includes(r.expect.incident), `incident: ${r.id}`);
    assert.ok(r.expect.reason.length > 0, `reason: ${r.id}`);
  }
});

test("corpus: every required case is present", () => {
  const ids = new Set(CORPUS.rows.map((r) => r.id));
  for (const id of REQUIRED_IDS) assert.ok(ids.has(id), `missing corpus row ${id}`);
});

test("corpus: 30 to 50 real rows", () => {
  const real = CORPUS.rows.filter((r) => !r.origin.startsWith("synthetic:")).length;
  assert.ok(real >= 30 && real <= 50, `real rows: ${real}`);
});

test("corpus: accepted misses name a corpus row and give a reason", () => {
  const ids = new Set(CORPUS.rows.map((r) => r.id));
  for (const m of ACCEPTED_MISSES) {
    assert.ok(ids.has(m.id), `accepted miss names a corpus row: ${m.id}`);
    assert.ok(m.reason.length > 0, `accepted miss reason: ${m.id}`);
  }
});

test("corpus: every row meets its approved label unless it is a named accepted miss (IMP-08, D-27)", () => {
  const accepted = new Set(ACCEPTED_MISSES.map((m) => m.id));
  const failures: string[] = [];
  for (const r of CORPUS.rows) {
    const diff = mismatches(r, evaluateRow(r));
    if (diff.length > 0 && !accepted.has(r.id)) failures.push(`${r.id}: ${diff.join("; ")}`);
  }
  assert.deepEqual(failures, [], `unaccepted corpus misses:\n${failures.join("\n")}`);
});
