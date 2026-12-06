import { test } from "node:test";
import assert from "node:assert/strict";
import { ALSO_REPORTED_SHOWN, planAlsoReported } from "./alsoReported.ts";
import type { StoryMember } from "./types.ts";

/** Hermetic tests for the "also reported by" line plan (D-15, D-16, D-17, D-18). */

const member = (n: number): StoryMember => ({ source: `Outlet ${n}`, url: `https://example.test/${n}` });

test("planAlsoReported: no members is null for any count", () => {
  for (const n of [0, 1, 2, 5]) assert.equal(planAlsoReported([], n), null);
});

test("planAlsoReported: one member with 1 independent publisher shows it with no count", () => {
  const m = member(1);
  assert.deepEqual(planAlsoReported([m], 1), { shown: [m], more: [], count: null });
});

test("planAlsoReported: four members, 5 publishers show 3, fold 1 and keep the count", () => {
  const ms = [1, 2, 3, 4].map(member);
  const plan = planAlsoReported(ms, 5);
  assert.equal(ALSO_REPORTED_SHOWN, 3);
  assert.deepEqual(plan, { shown: ms.slice(0, 3), more: [ms[3]], count: 5 });
});

test("planAlsoReported: 2 publishers is the smallest count shown", () => {
  assert.equal(planAlsoReported([member(1)], 2)!.count, 2);
});

test("planAlsoReported: an all-rewriter story (0 publishers) lists members with no count", () => {
  const plan = planAlsoReported([member(1), member(2)], 0)!;
  assert.equal(plan.shown.length, 2);
  assert.equal(plan.count, null);
});
