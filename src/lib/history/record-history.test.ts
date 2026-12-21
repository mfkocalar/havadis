import { test, mock, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { memoryStore } from "../../../test/fixtures/memoryStore.ts";
import { recordHistory, type HistoryInput } from "./record-history.ts";
import { dayKey, eventId, parseChangeEvent, parseCveState, parseStoryState, serializeChangeEvent, serializeMeta } from "./record.ts";
import type { ChangeEvent, CveEnrichment, EpssState, KevState, SsvcState, Story } from "../types.ts";
import type { Detected } from "../importance/claims.ts";

afterEach(() => mock.restoreAll());

const H = 3_600_000;
const NOW = Date.parse("2026-12-21T12:00:00.000Z");
const S1 = "AAAAAAAAAAA1";
const S2 = "BBBBBBBBBBB2";
const S3 = "CCCCCCCCCCC3";
const C1 = "CVE-2099-10001";

type Mem = ReturnType<typeof memoryStore>;
const mk = (id: string, cves: string[] = [], memberIds: string[] = [id]) => ({ id, memberIds, cves }) as Story;
const unavailable = { state: "unavailable" } as const;
const notListed: KevState = { state: "not-listed" };
const listed = (added: string): KevState => ({ state: "listed", added, due: "2027-01-31", ransomware: false });
const assessed = (exploitation: "none" | "poc" | "active"): SsvcState => ({ state: "assessed", exploitation, automatable: "no", technicalImpact: "partial" });
const enr = (kev: KevState, ssvc: SsvcState = unavailable, epss: EpssState = { state: "no-row" }): CveEnrichment => ({ kev, epss, ssvc, cvss: unavailable });
const detectedOf = (id: string, speaker: string, authority: boolean): [string, Detected] => [id, { claim: { speaker, authority }, incident: null, publishedAt: "2026-12-21T00:00:00.000Z", source: "x" }];
const input = (stories: Story[], byCve: Record<string, CveEnrichment> = {}, detected: [string, Detected][] = []): HistoryInput => ({
  stories,
  byCve,
  detected: new Map(detected),
});

const base = (kev: KevState = notListed) => input([mk(S1, [C1]), mk(S2)], { [C1]: enr(kev) });
const grown = (kev: KevState) => input([mk(S1, [C1]), mk(S2), mk(S3)], { [C1]: enr(kev) });

/** A store that has recorded its baseline two hours before NOW. */
async function seeded(): Promise<Mem> {
  const m = memoryStore();
  await recordHistory(m.store, NOW - 2 * H, base());
  m.calls.length = 0;
  return m;
}
const storedEvents = (m: Mem): ChangeEvent[] =>
  [...m.events.values()].flatMap((b) => [...b.values()]).flatMap((raw) => parseChangeEvent(raw) ?? []);
const ids = (evs: ChangeEvent[]) => evs.map((e) => e.id).sort();
const kinds = (evs: ChangeEvent[]) => evs.map((e) => `${e.t}:${e.s}:${e.f}`).sort();

test("a null store read is unavailable with zero commits (D-16)", async () => {
  const m = memoryStore();
  m.fail.read = true;
  const r = await recordHistory(m.store, NOW, base());
  assert.deepEqual(r, { changes: [], history: { status: "unavailable", baselineAt: null } });
  assert.deepEqual(m.calls, ["read"]);
});

test("a corrupt meta is unavailable, never a new baseline", async () => {
  const m = memoryStore();
  m.meta.value = "garbage";
  const r = await recordHistory(m.store, NOW, base());
  assert.equal(r.history.status, "unavailable");
  assert.deepEqual(m.calls, ["read"]);
});

test("baseline (HIST-06, D-17): state, then meta, zero events; a second run records no baseline and no events", async () => {
  const m = memoryStore();
  const r = await recordHistory(m.store, NOW, base());
  assert.deepEqual(m.calls, ["read", "commitState", "commitMeta"]);
  assert.deepEqual(r, { changes: [], history: { status: "ok", baselineAt: new Date(NOW).toISOString() } });
  assert.equal(storedEvents(m).length, 0);
  assert.equal(m.meta.value, serializeMeta(NOW));
  m.calls.length = 0;
  const again = await recordHistory(m.store, NOW + H, base());
  assert.deepEqual(m.calls, ["read"]);
  assert.equal(again.history.baselineAt, new Date(NOW).toISOString(), "baselineAt unchanged");
});

test("a wiped store baselines again with zero events and the new baselineAt (D-17)", async () => {
  const m = await seeded();
  m.wipe();
  const r = await recordHistory(m.store, NOW, grown(listed("2026-12-21")));
  assert.equal(r.history.baselineAt, new Date(NOW).toISOString());
  assert.deepEqual(r.changes, []);
  assert.equal(storedEvents(m).length, 0);
});

test("a baseline whose commitState fails writes no meta, is unavailable, and the next run baselines again with zero events", async () => {
  const m = memoryStore();
  m.fail.commitState = true;
  const r = await recordHistory(m.store, NOW, base());
  assert.equal(r.history.status, "unavailable");
  assert.deepEqual(m.calls, ["read", "commitState"]);
  assert.equal(m.meta.value, null);
  m.fail.commitState = false;
  const next = await recordHistory(m.store, NOW + H, grown(listed("2026-12-21")));
  assert.deepEqual([next.history.baselineAt, next.changes, storedEvents(m).length], [new Date(NOW + H).toISOString(), [], 0]);
});

test("HIST-06 concurrency: a baseline interrupted between state and meta baselines again with zero events", async () => {
  const m = memoryStore();
  m.fail.commitMeta = true;
  assert.equal((await recordHistory(m.store, NOW, base())).history.status, "unavailable");
  assert.equal(m.stories.size, 2);
  m.fail.commitMeta = false;
  const next = await recordHistory(m.store, NOW + H, grown(listed("2026-12-21")));
  assert.deepEqual([next.history.status, next.changes, storedEvents(m).length], ["ok", [], 0]);
  assert.equal(m.meta.value, serializeMeta(NOW + H));
});

test("HIST-06 concurrency: two concurrent first runs agree on the stored baselineAt through SET NX", async () => {
  const m = memoryStore();
  await Promise.all([recordHistory(m.store, NOW, base()), recordHistory(m.store, NOW + 1, base())]);
  assert.ok([serializeMeta(NOW), serializeMeta(NOW + 1)].includes(m.meta.value ?? ""));
  const third = await recordHistory(m.store, NOW + H, base());
  assert.equal(Date.parse(third.history.baselineAt ?? ""), JSON.parse(m.meta.value ?? "{}").baselineAt);
});

test("a run after the baseline records first and kev once, in today's bucket; changes holds the kev event only; the commit order is events then state (D-15, D-21)", async () => {
  const m = await seeded();
  const r = await recordHistory(m.store, NOW, grown(listed("2026-12-21")));
  assert.deepEqual(m.calls, ["read", "commitEvents", "commitState"]);
  assert.deepEqual(kinds(storedEvents(m)), [`first:${S3}:`, `kev:${C1}:2026-12-21`].sort());
  assert.deepEqual([...m.events.keys()], [dayKey(NOW)]);
  assert.deepEqual(r.changes, [{ id: eventId("kev", C1, "2026-12-21"), t: "kev", s: C1, f: "2026-12-21", at: NOW }]);
  m.calls.length = 0;
  const replay = await recordHistory(m.store, NOW, grown(listed("2026-12-21")));
  assert.deepEqual(m.calls, ["read"], "a replay sends no commit (D-25)");
  assert.deepEqual(replay.changes, r.changes);
  assert.equal(storedEvents(m).length, 2);
});

test("HIST-07: two concurrent runs on the same prior end with the same event ids as one run", async () => {
  const one = await seeded();
  await recordHistory(one.store, NOW, grown(listed("2026-12-21")));

  const two = await seeded();
  await Promise.all([recordHistory(two.store, NOW, grown(listed("2026-12-21"))), recordHistory(two.store, NOW + 1, grown(listed("2026-12-21")))]);
  assert.deepEqual(ids(storedEvents(two)), ids(storedEvents(one)));
  assert.equal(storedEvents(two).length, 2);
  for (const key of [C1]) {
    const a = parseCveState(one.cves.get(key) ?? null)!;
    const b = parseCveState(two.cves.get(key) ?? null)!;
    assert.deepEqual([b.kev, b.ssvc, b.cl], [a.kev, a.ssvc, a.cl]);
  }
});

test("drift (accepted, HIST-07): concurrent runs leave at/first within the two runs' times and a later run never re-stamps", async () => {
  const m = await seeded();
  await Promise.all([recordHistory(m.store, NOW, grown(listed("2026-12-21"))), recordHistory(m.store, NOW + 1, grown(listed("2026-12-21")))]);
  for (const e of storedEvents(m)) assert.ok(e.at === NOW || e.at === NOW + 1, `event at ${e.at}`);
  const first = parseStoryState(m.stories.get(S3) ?? null)!.first;
  assert.ok(first === NOW || first === NOW + 1);
  const before = { events: JSON.stringify([...m.events]), s3: m.stories.get(S3) };
  m.calls.length = 0;
  await recordHistory(m.store, NOW + 2, grown(listed("2026-12-21")));
  assert.deepEqual(m.calls, ["read"]);
  assert.deepEqual({ events: JSON.stringify([...m.events]), s3: m.stories.get(S3) }, before);
});

test("outage matrix: kev listed, unavailable, listed records no extra event and never moves state (D-16)", async () => {
  const m = await seeded();
  const withKev = (k: KevState) => input([mk(S1, [C1]), mk(S2)], { [C1]: enr(k) });
  await recordHistory(m.store, NOW, withKev(listed("2026-12-21")));
  assert.equal(storedEvents(m).length, 1);
  const stored = m.cves.get(C1);
  m.calls.length = 0;
  await recordHistory(m.store, NOW + H, withKev(unavailable));
  assert.deepEqual(m.calls, ["read"]);
  assert.equal(m.cves.get(C1), stored);
  await recordHistory(m.store, NOW + 2 * H, withKev(listed("2026-12-21")));
  assert.equal(storedEvents(m).length, 1);
  assert.deepEqual(m.calls, ["read", "read"]);
});

test("commitEvents fails: no state write, the unrecorded events stay out of changes, and the next healthy run records them once (D-15)", async () => {
  const m = await seeded();
  m.fail.commitEvents = true;
  const r = await recordHistory(m.store, NOW, grown(listed("2026-12-21")));
  assert.deepEqual(m.calls, ["read", "commitEvents"]);
  assert.deepEqual(r.changes, []);
  assert.equal(m.stories.has(S3), false);
  m.fail.commitEvents = false;
  m.calls.length = 0;
  const next = await recordHistory(m.store, NOW + H, grown(listed("2026-12-21")));
  assert.deepEqual(m.calls, ["read", "commitEvents", "commitState"]);
  assert.deepEqual(kinds(storedEvents(m)), [`first:${S3}:`, `kev:${C1}:2026-12-21`].sort());
  assert.deepEqual(next.changes.map((e) => e.t), ["kev"]);
});

test("commitState fails after commitEvents: the next run sends no events, keeps their at, and writes the state (D-15)", async () => {
  const m = await seeded();
  m.fail.commitState = true;
  await recordHistory(m.store, NOW, grown(listed("2026-12-21")));
  const stamps = storedEvents(m).map((e) => e.at);
  m.fail.commitState = false;
  m.calls.length = 0;
  await recordHistory(m.store, NOW + H, grown(listed("2026-12-21")));
  assert.deepEqual(m.calls, ["read", "commitState"]);
  assert.deepEqual(storedEvents(m).map((e) => e.at), stamps);
  assert.equal(parseStoryState(m.stories.get(S3) ?? null)!.first, NOW + H);
  assert.equal(parseCveState(m.cves.get(C1) ?? null)!.kev, "2026-12-21");
});

test("an EPSS-only change records nothing (D-09)", async () => {
  const m = await seeded();
  const withEpss = (score: number) => input([mk(S1, [C1]), mk(S2)], { [C1]: enr(notListed, unavailable, { state: "scored", score, percentile: 0.5, date: "2026-12-21" }) });
  await recordHistory(m.store, NOW - H, withEpss(0.1));
  m.calls.length = 0;
  await recordHistory(m.store, NOW, withEpss(0.9));
  assert.deepEqual(m.calls, ["read"]);
  assert.equal(storedEvents(m).length, 0);
});

test("a news-outlet claim records nothing and an authority claim records events (D-06)", async () => {
  const m = await seeded();
  const withClaim = (authority: boolean) => input([mk(S1, [C1]), mk(S2)], { [C1]: enr(notListed) }, [detectedOf(S1, "CISA", authority)]);
  await recordHistory(m.store, NOW, withClaim(false));
  assert.equal(storedEvents(m).length, 0);
  const r = await recordHistory(m.store, NOW + H, withClaim(true));
  assert.deepEqual(kinds(storedEvents(m)), [`claim:${C1}:CISA`]);
  assert.deepEqual(r.changes.map((e) => e.t), ["claim"]);
});

test("a claim on a merged story's member id counts for the story (identity comes from memberIds)", async () => {
  const m = await seeded();
  await recordHistory(m.store, NOW, input([mk(S1, [C1], [S1, S3]), mk(S2)], { [C1]: enr(notListed) }, [detectedOf(S3, "Microsoft", true)]));
  assert.deepEqual(kinds(storedEvents(m)), [`claim:${C1}:Microsoft`]);
});

test("changes: only exploitation events in the 72 h window, deduped keeping the earliest at, ordered at desc then id asc (D-21)", async () => {
  const m = memoryStore();
  m.meta.value = serializeMeta(NOW - 200 * H);
  const ev = (t: ChangeEvent["t"], s: string, f: string, ago: number): ChangeEvent => ({ id: eventId(t, s, f), t, s, f, at: NOW - ago * H });
  const put = (day: number, e: ChangeEvent) => {
    const k = dayKey(NOW - day * 24 * H);
    m.events.set(k, (m.events.get(k) ?? new Map()).set(e.id, serializeChangeEvent(e)));
  };
  put(3, ev("kev", "CVE-2099-20001", "2026-12-18", 80));
  put(2, ev("kev", "CVE-2099-20002", "2026-12-19", 70));
  put(1, ev("first", S1, "", 1));
  put(0, ev("ssvc-poc", "CVE-2099-20003", "poc", 5));
  put(0, ev("ssvc-active", "CVE-2099-20004", "active", 5));
  put(1, ev("claim", "CVE-2099-20005", "CISA", 30));
  put(0, ev("claim", "CVE-2099-20005", "CISA", 2));
  const r = await recordHistory(m.store, NOW, input([]));
  const expectedOrder = [
    ev("claim", "CVE-2099-20005", "CISA", 30),
    ev("kev", "CVE-2099-20002", "2026-12-19", 70),
    ...[ev("ssvc-poc", "CVE-2099-20003", "poc", 5), ev("ssvc-active", "CVE-2099-20004", "active", 5)].sort((a, b) => (a.id < b.id ? -1 : 1)),
  ].sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
  assert.deepEqual(r.changes, expectedOrder);
  assert.equal(r.changes.length, 4, "the 80 h kev and the first event are out");
});

test("zero stories completes with zero events and no commitState (HIST-05 empty edge)", async () => {
  const m = await seeded();
  const r = await recordHistory(m.store, NOW, input([]));
  assert.deepEqual(m.calls, ["read"]);
  assert.deepEqual([r.history.status, r.changes], ["ok", []]);
  const fresh = memoryStore();
  await recordHistory(fresh.store, NOW, input([]));
  assert.deepEqual(fresh.calls, ["read", "commitMeta"], "an empty baseline writes only meta");
});

test("a CVE-less story still gets state keyed by its story id (HIST-05)", async () => {
  const m = await seeded();
  await recordHistory(m.store, NOW, input([mk(S1, [C1]), mk(S2), mk(S3)], { [C1]: enr(notListed) }));
  assert.ok(parseStoryState(m.stories.get(S3) ?? null));
  assert.deepEqual(kinds(storedEvents(m)), [`first:${S3}:`]);
});

test("a merge keeps the earliest first among the members and records no first event (HIST-05 adjacency, D-12)", async () => {
  const m = await seeded();
  const firstOfS2 = parseStoryState(m.stories.get(S2) ?? null)!.first;
  await recordHistory(m.store, NOW, input([mk(S1, [C1]), mk(S3, [], [S3, S2])], { [C1]: enr(notListed) }));
  assert.equal(parseStoryState(m.stories.get(S3) ?? null)!.first, firstOfS2);
  assert.deepEqual(storedEvents(m), []);
});

test("flood guard keeps every event (D-26): all first events recorded once, one warning, own kev held out of changes; the rerun records nothing", async () => {
  const warns: string[] = [];
  mock.method(console, "warn", (line: unknown) => void warns.push(String(line)));
  const m = await seeded();
  const fresh = Array.from({ length: 60 }, (_, i) => mk(`N${String(i).padStart(11, "0")}`));
  const flood = () => input([mk(S1, [C1]), mk(S2), ...fresh], { [C1]: enr(listed("2026-12-21")) });
  const r = await recordHistory(m.store, NOW, flood());
  assert.deepEqual(m.calls, ["read", "commitEvents", "commitState"]);
  const stored = storedEvents(m);
  assert.equal(stored.length, 61);
  const bucket = m.events.get(dayKey(NOW))!;
  assert.equal(bucket.size, 61);
  assert.deepEqual(ids(stored.filter((e) => e.t === "first")), ids(fresh.map((s) => ({ id: eventId("first", s.id, "") }) as ChangeEvent)));
  assert.equal(warns.filter((l) => l.startsWith('history {"op":"flood"')).length, 1);
  assert.deepEqual(r.changes, [], "the flooded edition ships only events stored before the run");
  assert.equal(fresh.every((s) => m.stories.has(s.id)), true);

  m.calls.length = 0;
  const rerun = await recordHistory(m.store, NOW + H, flood());
  assert.deepEqual(m.calls, ["read"]);
  assert.equal(storedEvents(m).length, 61);
  assert.deepEqual(rerun.changes.map((e) => e.t), ["kev"]);
  assert.equal(warns.filter((l) => l.startsWith('history {"op":"flood"')).length, 1, "no second warning");
});

test("command bound: a steady-state run on 150 stories and 100 CVEs sends one read and at most two commits; a replay sends one read (D-25)", async () => {
  const stories = Array.from({ length: 150 }, (_, i) => mk(`S${String(i).padStart(11, "0")}`, i < 100 ? [`CVE-2099-${30000 + i}`] : []));
  const run = (kev: KevState) => input(stories, Object.fromEntries(stories.flatMap((s) => s.cves).map((c) => [c, enr(kev)])));
  const m = memoryStore();
  await recordHistory(m.store, NOW - 2 * H, run(notListed));
  m.calls.length = 0;
  await recordHistory(m.store, NOW, run(listed("2026-12-21")));
  assert.deepEqual(m.calls, ["read", "commitEvents", "commitState"]);
  m.calls.length = 0;
  await recordHistory(m.store, NOW, run(listed("2026-12-21")));
  assert.deepEqual(m.calls, ["read"]);
});

test("static gate: no non-test file under src/lib/history derives a story id (HIST-05)", () => {
  const dir = new URL(".", import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  assert.ok(files.includes("record-history.ts"));
  for (const f of files) {
    const text = readFileSync(new URL(f, dir), "utf8");
    assert.doesNotMatch(text, /canonicalizeUrl|pipeline\/storyId|\bstoryId\s*\(|\barticleId\s*\(/, f);
  }
});
