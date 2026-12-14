import { test } from "node:test";
import assert from "node:assert/strict";
import { TRUST_RANK } from "../config/clusterLexicon.ts";
import { type LookupStory, orderCvesForLookup } from "./lookupOrder.ts";

/**
 * Hermetic table test for the pre-lookup CVE order (ENR-15, D-10, D-12). Each
 * row isolates one key: every earlier key is tied, the row's key decides, and
 * ids are chosen so the id tiebreak would give the opposite order.
 */

const NOW = Date.parse("2026-12-14T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const at = (ms: number): string => new Date(ms).toISOString();

const story = (cves: string[], over: Partial<LookupStory> = {}): LookupStory => ({
  cves,
  claim: null,
  sourceType: "news",
  independentPublishers: 1,
  publishedAt: at(NOW - HOUR),
  ...over,
});

const LOW = "CVE-2026-0001";
const MID = "CVE-2026-0002";
const HIGH = "CVE-2026-0003";

test("claim: an authority claim beats another claim beats none, whatever the other keys", () => {
  const authority = story([HIGH], { claim: { speaker: "A", authority: true }, sourceType: "news", independentPublishers: 1, publishedAt: at(NOW - 99 * HOUR) });
  const other = story([MID], { claim: { speaker: "B", authority: false }, sourceType: "advisory", independentPublishers: 5 });
  const none = story([LOW], { sourceType: "advisory", independentPublishers: 5 });
  assert.deepEqual(orderCvesForLookup([none, other, authority], NOW), [HIGH, MID, LOW]);
});

test("trust: at equal claim, a lower TRUST_RANK source type goes first", () => {
  assert.ok(TRUST_RANK.advisory < TRUST_RANK.research && TRUST_RANK.research < TRUST_RANK.news);
  const out = orderCvesForLookup(
    [story([LOW], { sourceType: "news" }), story([MID], { sourceType: "research" }), story([HIGH], { sourceType: "advisory" })],
    NOW
  );
  assert.deepEqual(out, [HIGH, MID, LOW]);
});

test("corroboration: at equal claim and trust, more independentPublishers goes first", () => {
  const out = orderCvesForLookup([story([LOW], { independentPublishers: 1 }), story([HIGH], { independentPublishers: 4 })], NOW);
  assert.deepEqual(out, [HIGH, LOW]);
});

test("fan-out: at equal earlier keys, the story naming fewer CVEs ranks its CVEs first, with no cutoff (D-12)", () => {
  const wide = story(["CVE-2026-0010", "CVE-2026-0011", "CVE-2026-0012"]);
  const narrow = story(["CVE-2026-0099"]);
  assert.deepEqual(orderCvesForLookup([wide, narrow], NOW), ["CVE-2026-0099", "CVE-2026-0010", "CVE-2026-0011", "CVE-2026-0012"]);
});

test("recency: at equal earlier keys, a newer publishedAt goes first", () => {
  const out = orderCvesForLookup([story([LOW], { publishedAt: at(NOW - 10 * HOUR) }), story([HIGH], { publishedAt: at(NOW - HOUR) })], NOW);
  assert.deepEqual(out, [HIGH, LOW]);
});

test("recency: an unparseable publishedAt ranks after every parseable one", () => {
  const out = orderCvesForLookup([story([LOW], { publishedAt: "not a date" }), story([HIGH], { publishedAt: at(NOW - 1000 * HOUR) })], NOW);
  assert.deepEqual(out, [HIGH, LOW]);
});

test("recency: a future publishedAt is treated as now, so it does not jump ahead of a story published now", () => {
  const out = orderCvesForLookup([story([HIGH], { publishedAt: at(NOW + 48 * HOUR) }), story([LOW], { publishedAt: at(NOW) })], NOW);
  assert.deepEqual(out, [LOW, HIGH]);
});

test("id: with every key tied, CVE ids ascend in code-unit order", () => {
  assert.deepEqual(orderCvesForLookup([story([HIGH, LOW, MID])], NOW), [LOW, MID, HIGH]);
});

test("D-12: a CVE named by a roundup and a single story takes the better key, wherever the roundup sits", () => {
  const X = "CVE-2026-9000";
  const roundup = story([X, "CVE-2026-0020", "CVE-2026-0021", "CVE-2026-0022", "CVE-2026-0023"]);
  const pair = story(["CVE-2026-0030", "CVE-2026-0031"]);
  const single = story([X]);
  const want = [X, "CVE-2026-0030", "CVE-2026-0031", "CVE-2026-0020", "CVE-2026-0021", "CVE-2026-0022", "CVE-2026-0023"];
  assert.deepEqual(orderCvesForLookup([roundup, pair, single], NOW), want);
  assert.deepEqual(orderCvesForLookup([single, pair, roundup], NOW), want);
});

test("Pitfall 7: a claim-bearing roundup outranks a no-claim single-CVE story from a better source (D-10 order kept)", () => {
  const roundup = story(["CVE-2026-0050", "CVE-2026-0051"], { claim: { speaker: "N", authority: false } });
  const calm = story(["CVE-2026-0001"], { sourceType: "advisory", independentPublishers: 5 });
  assert.deepEqual(orderCvesForLookup([calm, roundup], NOW), ["CVE-2026-0050", "CVE-2026-0051", "CVE-2026-0001"]);
});

test("determinism: the same stories in any input order give the identical list", () => {
  const stories = [
    story([LOW, MID], { independentPublishers: 2 }),
    story([HIGH], { claim: { speaker: "A", authority: false } }),
    story([MID], { sourceType: "vendor" }),
    story(["CVE-2026-0040"], { publishedAt: "nope" }),
    story(["CVE-2026-0041"], { publishedAt: at(NOW + HOUR) }),
  ];
  const base = orderCvesForLookup(stories, NOW);
  assert.deepEqual(orderCvesForLookup([...stories].reverse(), NOW), base);
  assert.deepEqual(orderCvesForLookup([...stories.slice(2), ...stories.slice(0, 2)], NOW), base);
});
