import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveEvents, type Derived, type Observed, type ObservedStory, type Prev } from "./diff.ts";
import { eventId } from "./record.ts";
import type { KevState, SsvcState } from "../types.ts";

const H = 3_600_000;
const NOW = Date.parse("2026-12-21T12:00:00.000Z");
const A = "AAAAAAAAAAA1";
const B = "BBBBBBBBBBB2";
const C1 = "CVE-2099-10001";
const C2 = "CVE-2099-10002";

const empty = (): Prev => ({ stories: new Map(), cves: new Map() });
const story = (id: string, o: Partial<ObservedStory> = {}): ObservedStory => ({ id, memberIds: [id], cves: [], claims: [], ...o });
const listed = (added: string): KevState => ({ state: "listed", added, due: "2027-01-31", ransomware: false });
const notListed: KevState = { state: "not-listed" };
const unavailable = { state: "unavailable" } as const;
const assessed = (exploitation: "none" | "poc" | "active"): SsvcState => ({ state: "assessed", exploitation, automatable: "no", technicalImpact: "partial" });
const sig = (kev: KevState = unavailable, ssvc: SsvcState = unavailable) => ({ kev, ssvc });
const auth = (speaker: string) => ({ speaker, authority: true });
const news = (speaker: string) => ({ speaker, authority: false });
const obs = (stories: ObservedStory[], cves: Observed["cves"] = {}, at = NOW): Observed => ({ at, stories, cves });
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** What the next run reads back: the prior with the derived records laid over it. */
function apply(prev: Prev, d: Derived): Prev {
  return {
    stories: new Map([...prev.stories, ...Object.entries(d.stories)]),
    cves: new Map([...prev.cves, ...Object.entries(d.cves)]),
  };
}
const kinds = (d: Derived) => d.events.map((e) => `${e.t}:${e.s}:${e.f}`);

/** A baseline over the given edition, applied; the starting point for ratchet rows. */
const baselined = (o: Observed): Prev => apply(empty(), deriveEvents(empty(), { ...o, at: NOW - 24 * H }, true));

test("baseline: zero events, and state for every story and CVE with first = last = at", () => {
  const o = obs([story(A, { cves: [C1], claims: [auth("CISA")] }), story(B, { claims: [auth("Microsoft")] })], { [C1]: sig(listed("2026-12-01"), assessed("poc")) });
  const d = deriveEvents(empty(), o, true);
  assert.deepEqual(d.events, []);
  assert.deepEqual(Object.keys(d.stories).sort(), [A, B]);
  assert.deepEqual(Object.keys(d.cves), [C1]);
  for (const s of Object.values(d.stories)) assert.deepEqual([s.first, s.last], [NOW, NOW]);
  assert.deepEqual([d.cves[C1].first, d.cves[C1].last, d.cves[C1].kev, d.cves[C1].ssvc, d.cves[C1].cl], [NOW, NOW, "2026-12-01", "poc", ["CISA"]]);
  assert.deepEqual(d.stories[B].cl, ["Microsoft"], "a CVE-less story keeps its speakers so the baseline's claims never re-fire");
  assert.deepEqual(d.stories[A].cl, []);
});

test("a story with no stored state under any member id records one first event and its state", () => {
  const d = deriveEvents(empty(), obs([story(A)]), false);
  assert.deepEqual(d.events, [{ id: eventId("first", A, ""), t: "first", s: A, f: "", at: NOW }]);
  assert.deepEqual([d.stories[A].first, d.stories[A].last, d.stories[A].cl], [NOW, NOW, []]);
  assert.match(d.stories[A].sig, /^[A-Za-z0-9_-]{12}$/);
});

test("a merged story takes the earliest stored first among its members, under its own id, with no first event", () => {
  const prev = baselined(obs([story(A), story(B)]));
  const olderA = { ...prev.stories.get(A)!, first: NOW - 50 * H, cl: ["CISA"] };
  const olderB = { ...prev.stories.get(B)!, first: NOW - 30 * H, cl: ["Microsoft"] };
  const p: Prev = { stories: new Map([[A, olderA], [B, olderB]]), cves: new Map() };
  const merged = story("CCCCCCCCCCC3", { memberIds: ["CCCCCCCCCCC3", A, B] });
  const d = deriveEvents(p, obs([merged]), false);
  assert.deepEqual(d.events, []);
  assert.deepEqual(Object.keys(d.stories), ["CCCCCCCCCCC3"]);
  assert.equal(d.stories.CCCCCCCCCCC3.first, NOW - 50 * H);
  assert.deepEqual([...d.stories.CCCCCCCCCCC3.cl].sort(), ["CISA", "Microsoft"]);
  assert.equal(d.stories.CCCCCCCCCCC3.last, NOW);
});

test("unchanged input against the state it produced gives zero events and an empty Derived", () => {
  const o = obs([story(A, { cves: [C1], claims: [auth("CISA")] }), story(B, { claims: [auth("CISA")] })], { [C1]: sig(listed("2026-12-20"), assessed("active")) });
  const first = deriveEvents(empty(), o, false);
  assert.ok(first.events.length > 0);
  const again = deriveEvents(apply(empty(), first), { ...o, at: NOW + H }, false);
  assert.deepEqual(again, { events: [], stories: {}, cves: {} });
});

test("a CVE with no stored state records one first event", () => {
  const d = deriveEvents(empty(), obs([story(A, { cves: [C1] })], { [C1]: sig() }), false);
  assert.deepEqual(kinds(d), [`first:${A}:`, `first:${C1}:`]);
  assert.deepEqual([d.cves[C1].kev, d.cves[C1].ssvc], [null, null]);
});

test("CVE subjects are exactly the story CVEs, sorted and unique", () => {
  const d = deriveEvents(empty(), obs([story(A, { cves: [C2, C1] }), story(B, { cves: [C1] })], { "CVE-2099-99999": sig(listed("2026-12-21")) }), false);
  assert.deepEqual(Object.keys(d.cves), [C1, C2]);
});

test("KEV: stored not-listed then listed records one kev event with the dateAdded; again records nothing", () => {
  const o = (k: KevState, at = NOW) => obs([story(A, { cves: [C1] })], { [C1]: sig(k) }, at);
  const p0 = baselined(o(notListed));
  assert.equal(p0.cves.get(C1)!.kev, false);
  const d = deriveEvents(p0, o(listed("2026-11-01")), false);
  assert.deepEqual(kinds(d), [`kev:${C1}:2026-11-01`], "stored false records even when dateAdded is old");
  assert.equal(d.cves[C1].kev, "2026-11-01");
  assert.deepEqual(deriveEvents(apply(p0, d), o(listed("2026-11-01"), NOW + H), false).events, []);
});

test("KEV recency (D-20): first sight listed 2 days ago records kev, 10 days ago records first only", () => {
  const added = (daysAgo: number) => day(NOW - daysAgo * 24 * H);
  const run = (daysAgo: number, stored?: null) => {
    const prev = stored === null ? baselined(obs([story(A, { cves: [C1] })], { [C1]: sig() })) : empty();
    return deriveEvents(prev, obs([story(A, { cves: [C1] })], { [C1]: sig(listed(added(daysAgo))) }), false);
  };
  assert.deepEqual(kinds(run(0)).filter((k) => k.includes(C1)), [`first:${C1}:`, `kev:${C1}:${added(0)}`]);
  assert.deepEqual(kinds(run(2)).filter((k) => k.includes(C1)), [`first:${C1}:`, `kev:${C1}:${added(2)}`]);
  assert.deepEqual(kinds(run(10)).filter((k) => k.includes(C1)), [`first:${C1}:`]);
  assert.equal(run(10).cves[C1].kev, added(10), "the old listing is stored silently");
  assert.deepEqual(kinds(run(2, null)), [`kev:${C1}:${added(2)}`], "stored unknown and recent records kev");
  assert.deepEqual(kinds(run(10, null)), []);
});

test("KEV recency boundary counts from dateAdded at 00:00 UTC: three days back at noon is 84 h and records nothing", () => {
  const d = deriveEvents(baselined(obs([story(A, { cves: [C1] })], { [C1]: sig() })), obs([story(A, { cves: [C1] })], { [C1]: sig(listed(day(NOW - 72 * H))) }), false);
  assert.deepEqual(d.events, []);
});

test("KEV outage: unavailable never moves state; not-listed never lowers a date; unknown then not-listed stores false silently", () => {
  const withKev = (k: KevState) => obs([story(A, { cves: [C1] })], { [C1]: sig(k) });
  const p = apply(baselined(withKev(notListed)), deriveEvents(baselined(withKev(notListed)), withKev(listed("2026-12-20")), false));
  assert.equal(p.cves.get(C1)!.kev, "2026-12-20");
  assert.deepEqual(deriveEvents(p, withKev(unavailable), false), { events: [], stories: {}, cves: {} });
  assert.deepEqual(deriveEvents(p, withKev(notListed), false), { events: [], stories: {}, cves: {} });
  assert.deepEqual(deriveEvents(p, withKev(listed("2026-12-20")), false).events, [], "observed, failed, observed records nothing more");
  const unknown = baselined(withKev(unavailable));
  assert.equal(unknown.cves.get(C1)!.kev, null);
  assert.deepEqual(deriveEvents(unknown, withKev(unavailable), false), { events: [], stories: {}, cves: {} }, "unavailable never writes false");
  const quiet = deriveEvents(unknown, withKev(notListed), false);
  assert.deepEqual([quiet.events, quiet.cves[C1].kev], [[], false]);
});

test("a missing observed entry counts as unavailable", () => {
  const prev = baselined(obs([story(A, { cves: [C1] })], { [C1]: sig(listed("2026-12-20"), assessed("poc")) }));
  assert.deepEqual(deriveEvents(prev, obs([story(A, { cves: [C1] })], {}), false), { events: [], stories: {}, cves: {} });
});

test("SSVC: none to poc, poc to active, none to active (active only); a drop keeps the higher value", () => {
  const o = (s: SsvcState, at = NOW) => obs([story(A, { cves: [C1] })], { [C1]: sig(unavailable, s) }, at);
  const none = baselined(o(assessed("none")));
  assert.equal(none.cves.get(C1)!.ssvc, "none");
  const poc = deriveEvents(none, o(assessed("poc")), false);
  assert.deepEqual(kinds(poc), [`ssvc-poc:${C1}:poc`]);
  const active = deriveEvents(apply(none, poc), o(assessed("active")), false);
  assert.deepEqual(kinds(active), [`ssvc-active:${C1}:active`]);
  assert.deepEqual(kinds(deriveEvents(none, o(assessed("active")), false)), [`ssvc-active:${C1}:active`]);
  const afterActive = apply(apply(none, poc), active);
  assert.deepEqual(deriveEvents(afterActive, o(assessed("poc")), false), { events: [], stories: {}, cves: {} });
  assert.equal(afterActive.cves.get(C1)!.ssvc, "active");
});

test("SSVC: unknown plus assessed active is stored silently; not-assessed counts as none, so a later active records", () => {
  const o = (s: SsvcState) => obs([story(A, { cves: [C1] })], { [C1]: sig(unavailable, s) });
  const unknown = baselined(o(unavailable));
  const silent = deriveEvents(unknown, o(assessed("active")), false);
  assert.deepEqual([silent.events, silent.cves[C1].ssvc], [[], "active"]);
  const na = deriveEvents(unknown, o({ state: "not-assessed" }), false);
  assert.deepEqual([na.events, na.cves[C1].ssvc], [[], "none"]);
  assert.deepEqual(kinds(deriveEvents(apply(unknown, na), o(assessed("active")), false)), [`ssvc-active:${C1}:active`]);
});

test("SSVC: skipped and unavailable change nothing", () => {
  const o = (s: SsvcState) => obs([story(A, { cves: [C1] })], { [C1]: sig(unavailable, s) });
  const prev = baselined(o(assessed("poc")));
  assert.deepEqual(deriveEvents(prev, o({ state: "skipped" }), false), { events: [], stories: {}, cves: {} });
  assert.deepEqual(deriveEvents(prev, o(unavailable), false), { events: [], stories: {}, cves: {} });
});

test("claims: an authority claim records one claim per CVE the story names; repeat records none; a new speaker records again", () => {
  const withClaims = (...speakers: string[]) => obs([story(A, { cves: [C2, C1], claims: speakers.map(auth) })], { [C1]: sig(), [C2]: sig() });
  const prev = baselined(withClaims());
  const d = deriveEvents(prev, withClaims("Microsoft"), false);
  assert.deepEqual(kinds(d), [`claim:${C1}:Microsoft`, `claim:${C2}:Microsoft`]);
  const next = apply(prev, d);
  assert.deepEqual(deriveEvents(next, withClaims("Microsoft"), false), { events: [], stories: {}, cves: {} });
  assert.deepEqual(kinds(deriveEvents(next, withClaims("Microsoft", "CISA"), false)), [`claim:${C1}:CISA`, `claim:${C2}:CISA`]);
});

test("claims: a news claim and a duplicate speaker spelling record nothing extra", () => {
  const prev = baselined(obs([story(A, { cves: [C1] })], { [C1]: sig() }));
  const d = deriveEvents(prev, obs([story(A, { cves: [C1], claims: [news("BleepingComputer"), auth("  CISA "), auth("CISA")] })], { [C1]: sig() }), false);
  assert.deepEqual(kinds(d), [`claim:${C1}:CISA`]);
});

test("claims: a CVE-less story records claims on the story id; repeat records none", () => {
  const withClaim = (...c: ReturnType<typeof auth>[]) => obs([story(A, { claims: c })]);
  const prev = baselined(withClaim());
  const d = deriveEvents(prev, withClaim(auth("CISA")), false);
  assert.deepEqual(kinds(d), [`claim:${A}:CISA`]);
  assert.deepEqual(deriveEvents(apply(prev, d), withClaim(auth("CISA")), false), { events: [], stories: {}, cves: {} });
});

test("a KEV listing after an authority claim on the same CVE records its own kev event", () => {
  const o = (k: KevState, ...c: ReturnType<typeof auth>[]) => obs([story(A, { cves: [C1], claims: c })], { [C1]: sig(k) });
  const prev = baselined(o(notListed));
  const claimed = deriveEvents(prev, o(notListed, auth("CISA")), false);
  assert.deepEqual(kinds(claimed), [`claim:${C1}:CISA`]);
  assert.deepEqual(kinds(deriveEvents(apply(prev, claimed), o(listed("2026-12-21"), auth("CISA")), false)), [`kev:${C1}:2026-12-21`]);
});

test("the same transition at two different times gives the same ids; only at differs", () => {
  const prev = baselined(obs([story(A, { cves: [C1] })], { [C1]: sig(notListed) }));
  const o = (at: number) => obs([story(A, { cves: [C1] }), story(B)], { [C1]: sig(listed("2026-12-21")) }, at);
  const one = deriveEvents(prev, o(NOW), false);
  const two = deriveEvents(prev, o(NOW + 5 * H), false);
  assert.deepEqual(one.events.map((e) => e.id), two.events.map((e) => e.id));
  const timeless = (d: Derived) => d.events.map((e) => ({ ...e, at: 0 }));
  assert.deepEqual(timeless(one), timeless(two));
  assert.deepEqual([...new Set(one.events.map((e) => e.at))], [NOW]);
  assert.deepEqual([...new Set(two.events.map((e) => e.at))], [NOW + 5 * H]);
});

test("event order: stories in input order, then CVEs sorted; first, kev, ssvc, claims within a subject", () => {
  const d = deriveEvents(
    baselined(obs([story(B), story(A, { cves: [C2, C1] })], { [C1]: sig(notListed, assessed("none")), [C2]: sig(notListed, assessed("none")) })),
    obs([story(B, { claims: [auth("Zed"), auth("Abe")] }), story("DDDDDDDDDDD4"), story(A, { cves: [C2, C1] })], { [C2]: sig(listed("2026-12-21"), assessed("active")), [C1]: sig(listed("2026-12-21")) }),
    false
  );
  assert.deepEqual(kinds(d), [`claim:${B}:Abe`, `claim:${B}:Zed`, `first:DDDDDDDDDDD4:`, `kev:${C1}:2026-12-21`, `kev:${C2}:2026-12-21`, `ssvc-active:${C2}:active`]);
});

test("a changed member set moves the story state (sig) and last; an unchanged one does not", () => {
  const prev = baselined(obs([story(A)]));
  const d = deriveEvents(prev, obs([story(A, { memberIds: [A, "EEEEEEEEEEE5"] })], {}, NOW + H), false);
  assert.deepEqual(d.events, []);
  assert.notEqual(d.stories[A].sig, prev.stories.get(A)!.sig);
  assert.equal(d.stories[A].last, NOW + H);
  assert.equal(d.stories[A].first, prev.stories.get(A)!.first);
});
