import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SPEAKER_MAX,
  cleanSpeaker,
  eventId,
  parseChangeEvent,
  parseCveState,
  parseStoryState,
  serializeChangeEvent,
  serializeCveState,
  serializeStoryState,
  type CveState,
  type StoryState,
} from "./record.ts";
import type { ChangeEvent } from "../types.ts";

const NOW = Date.parse("2026-12-21T12:00:00.000Z");
const SID = "AAAAAAAAAAA1";
const CVE = "CVE-2099-12345";

const story: StoryState = { v: 1, first: NOW - 1000, last: NOW, sig: "abcdefghijkl", cl: ["Microsoft"] };
const cve: CveState = { v: 1, first: NOW - 1000, last: NOW, kev: "2026-12-20", ssvc: "poc", cl: ["CISA"] };
const ev = (t: ChangeEvent["t"], s: string, f: string, at = NOW): ChangeEvent => ({ id: eventId(t, s, f), t, s, f, at });

test("cleanSpeaker collapses whitespace, trims and caps at SPEAKER_MAX code points", () => {
  assert.equal(cleanSpeaker("  Microsoft   Security  Response "), "Microsoft Security Response");
  assert.equal([...cleanSpeaker("é".repeat(100))].length, SPEAKER_MAX);
  assert.equal(SPEAKER_MAX, 80);
});

test("StoryState and CveState round-trip, and extra fields are not written", () => {
  assert.deepEqual(parseStoryState(serializeStoryState(story)), story);
  assert.deepEqual(parseCveState(serializeCveState(cve)), cve);
  for (const k of [null, false, "2026-12-20"] as const) {
    for (const s of [null, "none", "poc", "active"] as const) {
      const c: CveState = { ...cve, kev: k, ssvc: s };
      assert.deepEqual(parseCveState(serializeCveState(c)), c);
    }
  }
  assert.deepEqual(Object.keys(JSON.parse(serializeStoryState({ ...story, extra: 1 } as StoryState))), ["v", "first", "last", "sig", "cl"]);
  assert.deepEqual(Object.keys(JSON.parse(serializeCveState({ ...cve, extra: 1 } as CveState))), ["v", "first", "last", "kev", "ssvc", "cl"]);
});

test("parseStoryState rejects anything that is not exactly a valid record", () => {
  const bad = (o: unknown) => assert.equal(parseStoryState(JSON.stringify(o)), null, JSON.stringify(o));
  assert.equal(parseStoryState(null), null);
  assert.equal(parseStoryState("not json"), null);
  bad(null);
  bad([]);
  bad({ ...story, v: 2 });
  bad({ ...story, first: 1.5 });
  bad({ ...story, first: "1" });
  bad({ ...story, first: 9e15 });
  bad({ ...story, last: story.first - 1 });
  bad({ ...story, sig: 5 });
  bad({ ...story, sig: "short" });
  bad({ ...story, cl: "Microsoft" });
  bad({ ...story, cl: [1] });
  bad({ ...story, cl: ["x".repeat(SPEAKER_MAX + 1)] });
  bad({ ...story, cl: undefined });
});

test("parseCveState rejects bad kev, ssvc, times and cl", () => {
  const bad = (o: unknown) => assert.equal(parseCveState(JSON.stringify(o)), null, JSON.stringify(o));
  assert.equal(parseCveState(null), null);
  bad({ ...cve, v: 0 });
  bad({ ...cve, kev: true });
  bad({ ...cve, kev: "2026-12-20T00:00:00Z" });
  bad({ ...cve, kev: "20261220" });
  bad({ ...cve, kev: undefined });
  bad({ ...cve, ssvc: "high" });
  bad({ ...cve, ssvc: undefined });
  bad({ ...cve, first: NaN });
  bad({ ...cve, last: cve.first - 1 });
  bad({ ...cve, cl: [null] });
  bad({ ...cve, cl: "CISA" });
});

test("ChangeEvent round-trips for all five types", () => {
  for (const e of [ev("first", SID, ""), ev("first", CVE, ""), ev("kev", CVE, "2026-12-20"), ev("ssvc-poc", CVE, "poc"), ev("ssvc-active", CVE, "active"), ev("claim", CVE, "Microsoft"), ev("claim", SID, "CISA")]) {
    assert.deepEqual(parseChangeEvent(serializeChangeEvent(e)), e);
  }
  assert.deepEqual(Object.keys(JSON.parse(serializeChangeEvent({ ...ev("first", SID, ""), extra: 1 } as ChangeEvent))), ["id", "t", "s", "f", "at"]);
});

test("parseChangeEvent rejects a wrong id, type, subject, fact or time", () => {
  const bad = (o: unknown) => assert.equal(parseChangeEvent(JSON.stringify(o)), null, JSON.stringify(o));
  const good = ev("kev", CVE, "2026-12-20");
  assert.equal(parseChangeEvent(null), null);
  assert.equal(parseChangeEvent("{"), null);
  bad({ ...good, id: "0000000000000000" });
  bad({ ...good, id: good.id.toUpperCase() });
  bad({ ...good, t: "epss" });
  bad({ ...ev("first", "not a subject", ""), });
  bad({ ...ev("first", SID, "x") });
  bad({ ...ev("kev", CVE, "2026-12-20T00:00") });
  bad({ ...ev("kev", CVE, "") });
  bad({ ...ev("ssvc-poc", CVE, "active") });
  bad({ ...ev("ssvc-active", CVE, "poc") });
  bad({ ...ev("claim", CVE, "x".repeat(SPEAKER_MAX + 1)) });
  bad({ ...good, at: 1.5 });
  bad({ ...good, at: "1" });
  bad({ ...good, at: 9e15 });
});

test("the compact CVE source round trips to the full record URL", () => {
  const event: ChangeEvent = { ...ev("first", CVE, ""), evidence: {
    version: 1, vendors: [], fields: [], source: "https://www.cve.org/CVERecord?id=" + CVE,
  } };
  assert.deepEqual(parseChangeEvent(serializeChangeEvent(event)), event);
});
