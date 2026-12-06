import { test } from "node:test";
import assert from "node:assert/strict";
import { makeArticle } from "../../../test/fixtures/makeArticle.ts";
import { MAX_CANDIDATES_PER_UNIT, MAX_CLUSTER_SIZE } from "../config/clusterLexicon.ts";
import type { ClassifiedArticle } from "../types.ts";
import { canonicalizeUrl } from "./canonicalizeUrl.ts";
import { clusterStories } from "./cluster.ts";
import { articleId, storyId } from "./storyId.ts";

/**
 * Comparison-count bound on adversarial input (D-06, D-09, T-25-07). Hermetic:
 * seeded generator, fixed NOW, no wall-clock assertion. The bound is on the
 * number of `matches` evaluations, which is what the CPU cost follows.
 */

const NOW = Date.parse("2026-12-06T12:00:00.000Z");
const N = 5000;
const CURATED = ["netscaler", "fortinet", "ivanti", "veeam"];

/** Small seeded generator (mulberry32), same as composeCpu.test.ts. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 50 non-generic made-up words of three syllables, none ending in "s".
const SYL = ["ba", "ko", "mi", "ru", "ze", "la", "to", "vi"];
const POOL = Array.from({ length: 50 }, (_, i) => SYL[i % 8] + SYL[Math.floor(i / 8) % 8] + SYL[(i * 3 + 1) % 8]);

function build(seed: number, sharedCve: boolean): ClassifiedArticle[] {
  const rnd = mulberry32(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
  return Array.from({ length: N }, (_, i) => {
    const base = makeArticle({
      title: `${pick(CURATED)} ${pick(POOL)} ${pick(POOL)} ${1 + Math.floor(rnd() * 999)}`,
      url: `https://outlet-${i % 500}.stress.test/story-${i}`,
      source: `Stress Outlet ${i % 500}`,
      publishedAt: new Date(NOW - Math.floor(rnd() * 24 * 3_600_000)).toISOString(),
    });
    return {
      ...base,
      section: "Vulnerabilities",
      importance: "normal",
      importanceReason: null,
      id: storyId(base.url),
      cves: sharedCve ? ["CVE-2026-55555"] : [],
    };
  });
}

for (const [name, sharedCve] of [
  ["curated-token heavy titles", false],
  ["one shared subject CVE", true],
] as const) {
  test(`${name}: ${N} articles stay within the comparison bound and nothing is lost`, () => {
    const input = build(sharedCve ? 7 : 3, sharedCve);
    const { stories, comparisons } = clusterStories(input, NOW);
    assert.ok(comparisons <= MAX_CANDIDATES_PER_UNIT * N, `comparisons ${comparisons}`);

    const owner = new Map<string, number>();
    stories.forEach((s, i) => {
      for (const id of s.memberIds) assert.ok(!owner.has(id) || owner.get(id) === i, `id in two stories: ${id}`);
      for (const id of s.memberIds) owner.set(id, i);
    });
    const urlsByStory = new Map<number, Set<string>>();
    for (const a of input) {
      const i = owner.get(articleId(a.url));
      assert.notEqual(i, undefined, `article is in a story: ${a.url}`);
      urlsByStory.set(i!, (urlsByStory.get(i!) ?? new Set()).add(canonicalizeUrl(a.url)));
    }
    assert.equal(new Set(stories.map((s) => s.id)).size, stories.length, "story ids are unique");
    for (const urls of urlsByStory.values()) assert.ok(urls.size <= MAX_CLUSTER_SIZE, `story of ${urls.size} urls`);
    console.log(`stress ${name}: ${stories.length} stories, ${comparisons} comparisons (bound ${MAX_CANDIDATES_PER_UNIT * N})`);
  });
}
