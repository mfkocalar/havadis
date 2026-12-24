import { test } from "node:test";
import assert from "node:assert/strict";
import { followStories, parseFollows, parseReview } from "./readerState.ts";
import type { ChangeEvent } from "./types.ts";
import { changes, dailyBrief, finding, morning, parseBriefDay, reviewBrief, visit, type BriefInput, type BriefItem } from "./briefing.ts";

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

const end = Date.parse("2026-12-24T12:00Z");
const h = 3_600_000;
const cve = "CVE-2099-1234";
const flag = "abcdefghijkl";
const source = "https://example.org/advisory";
const change = (n: number, at = end): ChangeEvent => ({
  id: n.toString(16).padStart(16, "0"), at, s: cve, t: "correction", f: "a".repeat(24),
  evidence: { version: 1, source, fields: ["title"], vendors: ["oracle", "microsoft"] },
});
const emptyReview = parseReview(null);
const input: BriefInput = {
  end, history: { status: "ok", baselineAt: new Date(end - 100*h).toISOString() },
  events: [change(1)], items: [], vendors: ["oracle"], sections: [], flags: {}, follows: {},
  review: emptyReview, missingSources: [],
};

test("a vendor-only change matches once and a merged flagged story adds all paths", () => {
  const merged = story("new", { ids: ["new", flag], cves: [cve], url: source });
  const result = dailyBrief({ ...input, events: [change(1), change(1)], items: [merged],
    flags: { [flag]: end }, sections: ["Breaches"], vendors: ["microsoft", "oracle"] });
  assert.equal(result.matches.length, 1);
  assert.deepEqual(result.matches[0].reasons, { vendors: ["microsoft", "oracle"], sections: ["Breaches"], flags: [flag] });
  assert.equal(result.matches[0].source, source);
  assert.equal(dailyBrief(input).matches.length, 1);
  const oldMember = { ...change(2), s: flag, evidence: undefined, t: "first" as const };
  assert.equal(dailyBrief({ ...input, items: [merged], flags: { [flag]: end }, events: [oldMember] }).matches[0].source, source);
});

test("flagged CVEs survive removal from the edition and expire with the flag", () => {
  const flags = { [flag]: end };
  const saved = followStories(flags, {}, [story(flag, { cves: [cve] })]);
  const follows = parseFollows(JSON.stringify(saved), flags);
  const view = { ...input, vendors: [], flags, follows };
  assert.equal(dailyBrief(view).matches.length, 1);
  assert.deepEqual(parseFollows(JSON.stringify(saved), {}), {});
  assert.equal(dailyBrief({ ...view, flags: {} }).status, "setup");
  assert.deepEqual(parseFollows("{", flags), {});
});

test("critical ordering keeps all six, skips unrelated records, and ignores read marks", () => {
  const events = [6, 4, 3, 5, 2, 1].map(n => {
    const e = change(n, end - h);
    return { ...e, evidence: { ...e.evidence!, critical: true } };
  });
  const unrelated = { ...events[0], id: change(8).id, s: "CVE-2099-8888", evidence: { ...events[0].evidence, vendors: [] } };
  const reader = { ...input, read: { [flag]: end }, events: [change(7), unrelated, ...events] };
  const brief = dailyBrief(reader);
  assert.equal(brief.critical, 6);
  assert.deepEqual(brief.matches.map(m => m.event.id), [1,2,3,4,5,6,7].map(n => change(n).id));
  const partial = reviewBrief(emptyReview, brief, brief.matches.slice(0, 5).map(m => m.event.id), true);
  assert.equal(partial.completed, null);
  assert.equal(dailyBrief({ ...reader, review: partial }).critical, 1);
});

test("review is explicit, inclusive at the boundary, stable on reload and recoverable after delay", () => {
  const brief = dailyBrief({ ...input, events: [change(1, end - 24*h), change(2, end - 24*h - 1), change(3, end + 1)] });
  assert.deepEqual(brief.matches.map(m => m.event.id), [change(1).id]);
  const saved = reviewBrief(emptyReview, brief, [change(1).id], true);
  const review = parseReview(JSON.stringify(saved));
  assert.equal(review.completed, end);
  assert.equal(dailyBrief({ ...input, review, events: [change(1, end - 24*h)] }).matches.length, 0);
  const later = dailyBrief({ ...input, review, end: end + h, events: [change(4, end - h), change(5, end)] });
  assert.equal(later.start, end);
  assert.equal(later.matches.length, 2);
  assert.equal(later.matches[1].carried, true);
  const stale = dailyBrief({ ...input, review, end: end - h });
  assert.equal(reviewBrief(review, stale, [], true).completed, end);
  assert.deepEqual(dailyBrief({ ...input, review, end: end + 80*h }).gap, [end, end + 8*h]);
  assert.deepEqual(parseReview("bad"), emptyReview);
});

test("coverage distinguishes setup, no matches, absent baseline, missing inputs and history outage", () => {
  assert.equal(dailyBrief({ ...input, vendors: [] }).status, "setup");
  assert.equal(dailyBrief({ ...input, events: [] }).status, "empty");
  assert.equal(dailyBrief({ ...input, history: { status: "ok", baselineAt: null } }).status, "baseline");
  assert.equal(dailyBrief({ ...input, history: { status: "unavailable", baselineAt: null } }).status, "unavailable");
  const history = { ...input.history, briefDays: [{ day: "20261224", n: 2 }] };
  const partial = dailyBrief({ ...input, history, missingSources: ["Fixture CERT"] });
  assert.equal(partial.status, "partial");
  assert.deepEqual(partial.missingDays, ["20261224"]);
  assert.deepEqual(partial.missingSources, ["Fixture CERT"]);
  assert.equal(reviewBrief(emptyReview, partial, [change(1).id], true).completed, null);
  assert.equal(dailyBrief({ ...input, history, events: [change(1), change(2)] }).status, "ready");
});

test("an interrupted first review keeps an unavailable day recoverable past 24 hours", () => {
  const events = [change(1, end - 23*h)];
  const history = { ...input.history, briefDays: [{ day: "20261223", n: 1 }] };
  const failed = dailyBrief({ ...input, history, events: [] });
  assert.equal(failed.status, "partial");
  const review = parseReview(JSON.stringify(reviewBrief(emptyReview, failed, [], true)));
  assert.equal(review.completed, null);
  const recovered = dailyBrief({ ...input, history, events, review, end: end + 2*h });
  assert.equal(recovered.status, "ready");
  assert.equal(recovered.matches[0].event.id, events[0].id);
});

test("reading a followed item, changing sections and visiting do not review a new fact", () => {
  const item = story(flag, { cves: [cve] });
  const reader = { ...input, items: [item], flags: { [flag]: end }, vendors: [], read: { [flag]: end } };
  const reviewed = reviewBrief(emptyReview, dailyBrief(reader), [change(1).id], false);
  assert.equal(reviewed.completed, null);
  const next = { ...reader, review: reviewed, events: [change(1), change(2)] };
  assert.deepEqual(morning([item], reader.read, [], []), []);
  visit(null, new Date(end).toISOString(), [item]);
  assert.equal(dailyBrief({ ...next, sections: ["Breaches"] }).matches.length, 1);
  assert.equal(dailyBrief(next).matches[0].event.id, change(2).id);
  assert.equal(dailyBrief({ ...next, flags: {}, vendors: ["unrelated"] }).status, "empty");
});

test("a review note cites the fact, time, all matches and only supported guidance", () => {
  const event = change(1);
  const get = () => finding(dailyBrief({ ...input, vendors: ["microsoft", "oracle"], events: [event] }).matches[0]);
  for (const text of [cve, "Correction", "title", "2026-12-24 12:00 UTC", "Microsoft", "Oracle", source, "unverified"]) {
    assert.ok(get().note.includes(text), text);
  }
  event.evidence!.guidance = "Use version B.";
  assert.match(get().step, /Use version B/);
  event.evidence!.action = "Apply the update.";
  event.evidence!.due = "2026-12-31";
  assert.match(get().step, /Apply the update.*2026-12-31/);
  assert.doesNotMatch(get().step, /version B/);
  event.t = "withdrawn";
  assert.match(get().step, /withdrawal/);
  assert.doesNotMatch(get().note, /Apply the update/);
});

test("day payload validation rejects wrong dates and unsafe evidence as missing coverage", () => {
  const day = "20261224";
  const event = change(1);
  assert.deepEqual(parseBriefDay(day, { day, events: [event] }), [event]);
  for (const bad of [null, {}, { day, events: [null] }, { day: "20261223", events: [event] },
    { day, events: [change(2, end - 24*h)] }, { day, events: [{ ...event, evidence: { ...event.evidence, source: "javascript:alert(1)" } }] }]) {
    assert.deepEqual(parseBriefDay(day, bad), []);
  }
});
