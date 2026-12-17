import { test } from "node:test";
import assert from "node:assert/strict";
import { changes, morning, visit, type BriefItem } from "./briefing.ts";

function story(id: string, patch: Partial<BriefItem> = {}): BriefItem {
  return { id, published: 0, ids: [id], importance: "normal", section: "Breaches", vendors: [], ...patch };
}
const items = [
  story("a"), story("b", { importance: "high" }), story("c", { vendors: ["aws"] }),
  story("d", { section: "Ransomware" }), story("e", { importance: "critical" }), story("f"),
];
const first = visit(null, "2026-12-01", items)!;
const second = visit(JSON.stringify(first), "2026-12-02", [story("g")])!;

test("briefing prioritizes critical, personal matches and high, capped at five", () => {
  assert.deepEqual(morning(items, {}, ["Ransomware"], ["aws"]).map(i => i.id), ["e", "c", "d", "b", "a"]);
});

test("read member suppresses the entire story", () => {
  assert.deepEqual(morning([story("a", { ids: ["a", "old"] })], { old: 1 }, [], []), []);
});

test("the first comparison survives a reload, then advances", () => {
  assert.equal(first.previous, null);
  assert.deepEqual(visit(JSON.stringify(second), "2026-12-02", [story("g")]), second);
  assert.deepEqual(visit(JSON.stringify(second), "2026-12-03", items)?.previous, second.latest);
});

test("a new lead with a known member is not a new story", () => {
  assert.deepEqual(changes([story("x", { ids: ["x", "a"] }), story("b", { importance: "critical" }), story("y")], first.latest)
    .map(row => row.label), ["high → critical", "New"]);
});

test("invalid storage resets safely and an older page cannot rewind history", () => {
  for (const raw of ["{", '{"latest":{"at":"2026-12-01","bands":{"a":"bad"}}}']) {
    assert.deepEqual(visit(raw, "2026-12-01", items), first);
  }
  assert.equal(visit(JSON.stringify(second), "2026-12-01", items), null);
});
