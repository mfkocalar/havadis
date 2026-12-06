import { test } from "node:test";
import assert from "node:assert/strict";
import { GOLDEN_CASES, goldenArticles } from "../../../test/fixtures/golden/golden.ts";
import { ACCEPTED_MISSES } from "../../../test/fixtures/golden/acceptedMisses.ts";
import { SOURCE_TYPES } from "../config/sourceTypes.ts";
import { clusterStories } from "./cluster.ts";
import { articleId } from "./storyId.ts";

/**
 * Integrity test over the DUP-07 golden set. Hermetic: fixtures only, no clock,
 * no network.
 *
 * Label semantics: `truth` groups are 2 or more raw URLs that are the same
 * story, an article in no group is a story of its own, `lead` (optional) is
 * the URL that must lead and `independent` (optional) the D-16/D-17 count.
 * `ACCEPTED_MISSES` only ever permit a split of a truth group, never a merge.
 * The first tests prove the labels are well-formed; the partition test at the
 * end runs `clusterStories` against them (plan 25-03).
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

for (const c of GOLDEN_CASES) {
  test(`golden case ${c.name}: the clusterer reproduces the labels`, () => {
    const { stories } = clusterStories(goldenArticles(c), Date.parse(c.now));
    const storyIndex = new Map<string, number>();
    for (const r of c.rows) {
      const hits = stories.map((s, i) => (s.memberIds.includes(articleId(r.url)) ? i : -1)).filter((i) => i >= 0);
      assert.equal(hits.length, 1, `row is in exactly one story: ${r.url}`);
      storyIndex.set(r.url, hits[0]);
    }

    const groupOf = new Map<string, number>();
    c.truth.forEach((g, gi) => g.urls.forEach((u) => groupOf.set(u, gi)));

    // No false merge: two rows in one story share a truth group (D-05; nothing exempts this).
    const rowsByStory = new Map<number, string[]>();
    for (const [u, i] of storyIndex) rowsByStory.set(i, [...(rowsByStory.get(i) ?? []), u]);
    for (const urls of rowsByStory.values()) {
      for (const u of urls) {
        const g = groupOf.get(u);
        for (const v of urls) {
          if (u === v) continue;
          assert.ok(g !== undefined && groupOf.get(v) === g, `false merge: ${u} and ${v} sit in one story`);
        }
      }
    }

    let accepted = 0;
    for (const g of c.truth) {
      const counts = new Map<number, number>();
      for (const u of g.urls) counts.set(storyIndex.get(u)!, (counts.get(storyIndex.get(u)!) ?? 0) + 1);
      let main = -1;
      for (const [i, n] of counts) if (main < 0 || n > counts.get(main)! || (n === counts.get(main) && i < main)) main = i;
      for (const u of g.urls) {
        if (storyIndex.get(u) === main) continue;
        const ok = ACCEPTED_MISSES.some((m) => m.case === c.name && m.url === u);
        assert.ok(ok, `unaccepted split in "${g.note}": ${u}`);
        accepted++;
      }
      if (counts.size === 1) {
        const s = stories[main];
        if (g.lead !== undefined) assert.equal(s.url, g.lead, `lead of "${g.note}"`);
        if (g.independent !== undefined) assert.equal(s.independentPublishers, g.independent, `independent of "${g.note}"`);
      }
    }
    console.log(
      `golden ${c.name}: ${stories.length} stories, ${stories.filter((s) => s.members.length > 0).length} multi-member, ${accepted} accepted misses used`,
    );
  });
}
