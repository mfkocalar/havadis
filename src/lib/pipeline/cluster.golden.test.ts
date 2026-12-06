import { test } from "node:test";
import assert from "node:assert/strict";
import { GOLDEN_CASES } from "../../../test/fixtures/golden/golden.ts";
import { ACCEPTED_MISSES } from "../../../test/fixtures/golden/acceptedMisses.ts";
import { SOURCE_TYPES } from "../config/sourceTypes.ts";

/**
 * Integrity test over the DUP-07 golden set. Hermetic: fixtures only, no clock,
 * no network.
 *
 * Label semantics: `truth` groups are 2 or more raw URLs that are the same
 * story, an article in no group is a story of its own, `lead` (optional) is
 * the URL that must lead and `independent` (optional) the D-16/D-17 count.
 * `ACCEPTED_MISSES` only ever permit a split of a truth group, never a merge.
 * Plan 25-03 adds the partition test that runs the clusterer against these
 * labels; this file only proves the labels are well-formed.
 */

const CVE_ID = /^CVE-\d{4}-\d{4,7}$/;

for (const c of GOLDEN_CASES) {
  test(`golden case ${c.name}: rows are well-formed`, () => {
    assert.ok(Number.isFinite(Date.parse(c.now)), "now parses");
    assert.ok(c.rows.length > 0, "at least one row");
    const urls = c.rows.map((r) => r.url);
    assert.equal(new Set(urls).size, urls.length, "raw urls are unique");
    for (const r of c.rows) {
      assert.ok(r.title.length > 0, `title: ${r.url}`);
      assert.match(r.url, /^https?:\/\//, `url scheme: ${r.url}`);
      assert.ok(SOURCE_TYPES.includes(r.sourceType), `sourceType: ${r.url}`);
      assert.ok(Number.isFinite(Date.parse(r.publishedAt)), `publishedAt: ${r.url}`);
      for (const id of [...r.cves, ...r.mentionedCves]) assert.match(id, CVE_ID, `cve id: ${r.url}`);
    }
  });

  test(`golden case ${c.name}: truth groups are well-formed`, () => {
    const rowUrls = new Set(c.rows.map((r) => r.url));
    const seen = new Set<string>();
    for (const g of c.truth) {
      assert.ok(g.urls.length >= 2, `group of 2 or more: ${g.note}`);
      for (const u of g.urls) {
        assert.ok(rowUrls.has(u), `group url is a row: ${u}`);
        assert.ok(!seen.has(u), `url in two groups: ${u}`);
        seen.add(u);
      }
      if (g.lead !== undefined) assert.ok(g.urls.includes(g.lead), `lead is in its group: ${g.note}`);
      if (g.independent !== undefined) {
        assert.ok(Number.isInteger(g.independent) && g.independent >= 0, `independent: ${g.note}`);
      }
      assert.ok(g.note.length > 0, "note is non-empty");
    }
  });
}

test("the golden set covers every DUP-07 scenario", () => {
  const names = GOLDEN_CASES.map((c) => c.name);
  for (const n of [
    "patch-tuesday",
    "roundup-40-cve",
    "generic-titles",
    "abc-chain",
    "late-copies",
    "cap-8",
    "independence",
    "decoration",
    "false-roundup",
    "kev-alert",
    "cert-lead",
  ]) {
    assert.ok(names.includes(n), `case present: ${n}`);
  }
  const roundup = GOLDEN_CASES.find((c) => c.name === "roundup-40-cve");
  assert.ok(roundup);
  assert.ok(
    roundup.rows.some((r) => new Set([...r.cves, ...r.mentionedCves]).size >= 40),
    "a roundup row names at least 40 distinct CVE ids",
  );
});

test("every accepted miss names a case, a truth-group url and a reason", () => {
  for (const m of ACCEPTED_MISSES) {
    const c = GOLDEN_CASES.find((x) => x.name === m.case);
    assert.ok(c, `case exists: ${m.case}`);
    assert.ok(
      c.truth.some((g) => g.urls.includes(m.url)),
      `accepted miss url is in a truth group of ${m.case}: ${m.url}`,
    );
    assert.ok(m.reason.length > 0, "reason is non-empty");
  }
});
