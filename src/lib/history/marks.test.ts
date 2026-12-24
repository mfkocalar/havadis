import { test } from "node:test";
import assert from "node:assert/strict";
import { formatUtcShortDateTime } from "../formatUtcTime.ts";
import type { ChangeEvent, ChangeType, EditionHistory } from "../types.ts";
import { eventId } from "./record.ts";
import { MARK_SPEAKER_MAX, NO_MARKS, changeMarks, historyLine } from "./marks.ts";

const GEN = "2026-12-21T09:00:00.000Z";
const GEN_MS = Date.parse(GEN);
const HOUR = 3_600_000;
const OK: EditionHistory = { status: "ok", baselineAt: "2026-12-10T00:00:00.000Z" };
const STORY = { id: "a".repeat(16), cves: ["CVE-2099-10101"], memberIds: ["m1", "m2"] };

const ev = (t: ChangeType, s: string, f: string, hoursAgo: number): ChangeEvent => ({
  id: eventId(t, s, f),
  t,
  s,
  f,
  at: GEN_MS - hoursAgo * HOUR,
});

test("historyLine: available copy uses D Mon YYYY", () => {
  const a = historyLine({ status: "ok", baselineAt: "2026-12-21T09:30:00.000Z" });
  assert.equal(a.text, "History since 21 Dec 2026");
  assert.equal(a.available, true);
  assert.ok(a.title);
  assert.equal(historyLine({ status: "ok", baselineAt: "2026-01-05T00:00:00.000Z" }).text, "History since 5 Jan 2026");
});

test("historyLine: unavailable, null and garbage baseline all read the unavailable copy", () => {
  for (const h of [
    { status: "unavailable", baselineAt: null },
    { status: "ok", baselineAt: null },
    { status: "ok", baselineAt: "garbage" },
  ] as EditionHistory[]) {
    const l = historyLine(h);
    assert.equal(l.text, "History unavailable right now. Change marks are paused.");
    assert.equal(l.title, null);
    assert.ok(!l.text.includes("Invalid Date") && !l.text.includes("unknown time"));
  }
});

test("changeMarks: unavailable history gives NO_MARKS even with changes", () => {
  const e = ev("kev", "CVE-2099-10101", "2026-12-19", 1);
  assert.equal(changeMarks({ status: "unavailable", baselineAt: null }, [e], STORY, GEN), NO_MARKS);
});

test("changeMarks: no changes, or an unparseable generatedAt, gives NO_MARKS", () => {
  assert.equal(changeMarks(OK, [], STORY, GEN), NO_MARKS);
  assert.equal(changeMarks(OK, [ev("kev", "CVE-2099-10101", "x", 1)], STORY, "nope"), NO_MARKS);
});

test("changeMarks: a kev event in the window gives one KEV mark with a dated title", () => {
  const e = ev("kev", "CVE-2099-10101", "2026-12-19", 1);
  const r = changeMarks(OK, [e], STORY, GEN);
  assert.equal(r.more, 0);
  assert.deepEqual(r.marks, [
    {
      kind: "kev",
      text: "Newly exploited · KEV",
      title: `First recorded ${formatUtcShortDateTime(new Date(e.at).toISOString())} for CVE-2099-10101`,
      key: "kev",
    },
  ]);
});

test("changeMarks: the window is [generatedAt - 72 h, generatedAt]", () => {
  const old = ev("kev", "CVE-2099-10101", "2026-12-19", 73);
  assert.equal(changeMarks(OK, [old], STORY, GEN), NO_MARKS);
  const edge = ev("kev", "CVE-2099-10101", "2026-12-19", 72);
  assert.equal(changeMarks(OK, [edge], STORY, GEN).marks.length, 1);
  const future = { ...ev("kev", "CVE-2099-10101", "2026-12-19", 0), at: GEN_MS + 1 };
  assert.equal(changeMarks(OK, [future], STORY, GEN), NO_MARKS);
});

test("changeMarks: first events never mark (D-04)", () => {
  assert.equal(changeMarks(OK, [ev("first", "CVE-2099-10101", "", 1)], STORY, GEN), NO_MARKS);
});

test("changeMarks: events on other subjects do not mark; story id and memberIds do", () => {
  assert.equal(changeMarks(OK, [ev("kev", "CVE-2099-99999", "2026-12-19", 1)], STORY, GEN), NO_MARKS);
  assert.equal(changeMarks(OK, [ev("claim", STORY.id, "Acme", 1)], STORY, GEN).marks.length, 1);
  assert.equal(changeMarks(OK, [ev("claim", "m2", "Acme", 1)], STORY, GEN).marks.length, 1);
});

test("changeMarks: SSVC kinds", () => {
  assert.equal(changeMarks(OK, [ev("ssvc-active", "CVE-2099-10101", "active", 1)], STORY, GEN).marks[0].text, "Newly exploited · SSVC active");
  assert.equal(changeMarks(OK, [ev("ssvc-poc", "CVE-2099-10101", "poc", 1)], STORY, GEN).marks[0].text, "Newly exploited · SSVC PoC");
});

test("changeMarks: speaker is collapsed, defaulted and capped", () => {
  const sub = (f: string) => changeMarks(OK, [ev("claim", "CVE-2099-10101", f, 1)], STORY, GEN).marks[0];
  assert.equal(sub("  Microsoft  Security ").text, "Newly exploited · Microsoft Security");
  assert.equal(sub("").text, "Newly exploited · reported by source");
  assert.equal(sub("   ").text, "Newly exploited · reported by source");
  const long = sub("x".repeat(60)).text.slice("Newly exploited · ".length);
  assert.equal([...long].length, MARK_SPEAKER_MAX);
  assert.equal(long, "x".repeat(39) + "…");
});

test("changeMarks: a CVE-less story claim titles without a CVE", () => {
  const m = changeMarks(OK, [ev("claim", STORY.id, "Acme", 1)], STORY, GEN).marks[0];
  assert.ok(!m.title.includes(" for "));
  assert.ok(m.title.startsWith("First recorded "));
});

test("changeMarks: two KEV events on one story give one mark with the earliest at", () => {
  const story = { ...STORY, cves: ["CVE-2099-10101", "CVE-2099-10102"] };
  const a = ev("kev", "CVE-2099-10101", "2026-12-19", 1);
  const b = ev("kev", "CVE-2099-10102", "2026-12-19", 5);
  const r = changeMarks(OK, [a, b], story, GEN);
  assert.equal(r.marks.length, 1);
  assert.ok(r.marks[0].title.endsWith("for CVE-2099-10102"));
  assert.ok(r.marks[0].title.includes(formatUtcShortDateTime(new Date(b.at).toISOString())));
});

test("changeMarks: ordering and the +N more count", () => {
  const story = { ...STORY, cves: ["CVE-2099-10101", "CVE-2099-10102"] };
  const all = [
    ev("claim", "CVE-2099-10101", "Old", 9),
    ev("claim", "CVE-2099-10102", "New", 2),
    ev("ssvc-poc", "CVE-2099-10101", "poc", 3),
    ev("ssvc-active", "CVE-2099-10101", "active", 4),
    ev("kev", "CVE-2099-10101", "2026-12-19", 5),
  ];
  const r = changeMarks(OK, all, story, GEN);
  assert.deepEqual(r.marks.map((m) => m.kind), ["kev", "ssvc-active"]);
  assert.equal(r.more, 3);
  assert.deepEqual(r.rest.map((m) => m.kind), ["ssvc-poc", "claim", "claim"], "the omitted marks stay available as text (WR-03)");
  assert.ok(r.rest.every((m) => m.title.startsWith("First recorded ")));

  const r2 = changeMarks(OK, [all[0], all[1], all[3]], story, GEN);
  assert.deepEqual(r2.marks.map((m) => m.text), ["Newly exploited · SSVC active", "Newly exploited · New"]);
  assert.equal(r2.more, 1);
});

test("changeMarks: keys are unique within a row", () => {
  const r = changeMarks(
    OK,
    [ev("claim", "CVE-2099-10101", "A", 1), ev("claim", "CVE-2099-10101", "B", 2)],
    STORY,
    GEN,
  );
  assert.equal(new Set(r.marks.map((m) => m.key)).size, r.marks.length);
});

test("changeMarks: NO_MARKS is frozen", () => {
  assert.ok(Object.isFrozen(NO_MARKS));
});

test("record changes never mark a story as newly exploited", () => {
  for (const kind of ["correction", "mitigation", "withdrawn"] as const) {
    assert.equal(changeMarks(OK, [ev(kind, STORY.cves[0], "a".repeat(24), 1)], STORY, GEN), NO_MARKS);
  }
});
