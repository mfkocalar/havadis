import { test, mock } from "node:test";
import assert from "node:assert/strict";
import {
  SSVC_ACTIVE_IDS,
  SSVC_DNE_IDS,
  SSVC_NONE_IDS,
  SSVC_POC_IDS,
  cvssMetric,
  ssvcRecord,
  startEnrichmentServer,
  type EnrichmentServer,
} from "../../../test/fixtures/enrichmentServer.ts";
import { parseBudgetLine } from "../budgetLine.ts";
import { assessStory } from "../importance/assess.ts";
import { buildWhy, cvssLabel, whyText } from "../importance/why.ts";
import {
  KV_CVE_CHECK_KEY,
  KV_EPSS_CHECK_KEY,
  KV_KEV_CHECK_KEY,
  KV_KEV_KEY,
  createStore,
  kvCveKey,
  type KvClient,
} from "../state/kv.ts";
import { serializeCheckRecord } from "../state/store.ts";
import type { CveEnrichment, CvssState } from "../types.ts";
import {
  CISA_ADP_ORG_ID,
  CVE_BREAKER_PAUSE_MS,
  CVE_RECORD_MAX_AGE_MS,
  CVE_RECORD_TTL_MS,
  SSVC_CONCURRENCY,
  SSVC_MAX_LOOKUPS,
  SSVC_RECORD_URL_BASE,
} from "./config.ts";
import { fetchCveRecord, loadCveRecords, parseCveRecord, parseCvss, parseStoredCveRecord } from "./cveRecord.ts";
import { loadSignals } from "./signals.ts";

/**
 * CVE record lookups (ENR-12, ENR-13): SSVC and CVSS from one record per CVE,
 * kept in KV. No network, no clock: `now` is explicit, the fetcher is a stub.
 */

const NOW = Date.parse("2026-12-07T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const PROD = { VERCEL_ENV: "production", KV_REST_API_URL: "https://kv.invalid", KV_REST_API_TOKEN: "t-rw" };

function fakeClient(seed: Record<string, string> = {}) {
  const strings = new Map(Object.entries(seed));
  const calls: { op: "mget" | "mset"; arg: unknown }[] = [];
  const client: KvClient = {
    async hgetall() {
      throw new Error("hgetall is not used by the signal loaders");
    },
    async mget(...keys) {
      calls.push({ op: "mget", arg: keys });
      return keys.map((k) => strings.get(k) ?? null);
    },
    async hset() {
      throw new Error("hset is not used by the signal loaders");
    },
    async mset(entries) {
      calls.push({ op: "mset", arg: entries });
      for (const [k, v] of Object.entries(entries)) strings.set(k, v);
      return "OK";
    },
  };
  return { client, strings, calls, count: (op: "mget" | "mset") => calls.filter((c) => c.op === op).length };
}

const quietChk = (): string => serializeCheckRecord({ v: 1, checkedAt: NOW - HOUR, nextAt: NOW + HOUR });

const kevSeed = (ids: Record<string, string>): Record<string, string> => ({
  [KV_KEV_KEY]: JSON.stringify({
    v: 1,
    lastModified: null,
    map: {
      version: 1,
      fetchedAt: new Date(NOW - HOUR).toISOString(),
      catalogVersion: "2026.12.05",
      entries: Object.fromEntries(Object.entries(ids).map(([id, added]) => [id, { added, due: "2026-12-30", ransomware: false }])),
    },
  }),
  [KV_KEV_CHECK_KEY]: quietChk(),
  [KV_EPSS_CHECK_KEY]: quietChk(),
});

test("tracer: one record request answers SSVC and CVSS for a KEV-listed CVE, stored in KV under prod:v1:cve:<ID>", async () => {
  const lines: string[] = [];
  mock.method(console, "info", (line: string) => lines.push(line));
  const id = "CVE-2026-0001";
  const record = ssvcRecord(id, "active", { cna: [cvssMetric("cvssV3_1", "3.1", 9.8)] });
  const fake = fakeClient(kevSeed({ [id]: "2026-12-01" }));
  const urls: string[] = [];
  const fetcher = async (url: string) => {
    urls.push(url);
    return new Response(JSON.stringify(record), { status: 200 });
  };

  const snap = await loadSignals([id], createStore(PROD, () => fake.client), NOW, { fetcher: fetcher as never });

  assert.deepEqual(urls, [`${SSVC_RECORD_URL_BASE}/${id}`], "one request, to the CVE Program API, none to NVD");
  assert.equal(snap.byCve[id].kev.state, "listed", "a KEV-listed CVE is looked up too (D-32)");
  assert.deepEqual(snap.byCve[id].cvss, { state: "scored", score: 9.8, source: "CNA", version: "3.1" });
  assert.deepEqual(snap.byCve[id].ssvc, { state: "assessed", exploitation: "active", automatable: "yes", technicalImpact: "total" });
  assert.deepEqual(snap.health.ssvc, { status: "ok", requested: 1, unavailable: 0 });

  assert.equal(fake.count("mget"), 1);
  assert.deepEqual(fake.calls.find((c) => c.op === "mget")?.arg, [
    "prod:v1:kev",
    "prod:v1:kev:chk",
    "prod:v1:epss",
    "prod:v1:epss:chk",
    KV_CVE_CHECK_KEY,
    kvCveKey(id),
  ]);
  assert.equal(fake.count("mset"), 1);
  const written = fake.calls.find((c) => c.op === "mset")?.arg as Record<string, string>;
  assert.deepEqual(Object.keys(written), ["prod:v1:cve:CVE-2026-0001"]);
  assert.deepEqual(parseStoredCveRecord(written[kvCveKey(id)]), {
    v: 1,
    fetchedAt: NOW,
    ssvc: { state: "assessed", exploitation: "active", automatable: "yes", technicalImpact: "total" },
    cvss: { state: "scored", score: 9.8, source: "CNA", version: "3.1" },
  });

  const budget = lines.map(parseBudgetLine).filter((l) => l !== null && l.p === "cve");
  assert.equal(budget.length, 1, "one aggregated cve budget line");
  assert.equal(budget[0]?.n, 1);
  assert.equal(budget[0]?.rcW, 0, "no Runtime Cache write");
  assert.ok((budget[0]?.bytes ?? 0) > 0);
});

// ---- Task 2: CVSS selection and bounds, TTL and max age, breaker, pool limits ----

const ID = "CVE-2026-0001";
const rawRecord = (over: Record<string, unknown>): unknown => ({
  cveMetadata: { cveId: ID },
  containers: { cna: {}, ...over },
});
const cisaAdp = (metrics?: unknown[]) => ({
  providerMetadata: { orgId: CISA_ADP_ORG_ID },
  ...(metrics === undefined ? {} : { metrics }),
});

test("parseCvss: CNA v4.0 9.3 is scored and shows its source and version", () => {
  const json = ssvcRecord(ID, null, { cna: [cvssMetric("cvssV4_0", "4.0", 9.3)] });
  assert.deepEqual(parseCvss(json), { state: "scored", score: 9.3, source: "CNA", version: "4.0" });
});

test("parseCvss: v3.1 and v4.0 both in the CNA container, v4.0 wins whatever the order", () => {
  const a = ssvcRecord(ID, null, { cna: [cvssMetric("cvssV3_1", "3.1", 5.5), cvssMetric("cvssV4_0", "4.0", 8.7)] });
  const b = ssvcRecord(ID, null, { cna: [cvssMetric("cvssV4_0", "4.0", 8.7), cvssMetric("cvssV3_1", "3.1", 5.5)] });
  for (const json of [a, b]) assert.deepEqual(parseCvss(json), { state: "scored", score: 8.7, source: "CNA", version: "4.0" });
  const c = ssvcRecord(ID, null, { cna: [cvssMetric("cvssV2_0", "2.0", 9.9), cvssMetric("cvssV3_0", "3.0", 4.0)] });
  assert.deepEqual(parseCvss(c), { state: "scored", score: 4, source: "CNA", version: "3.0" });
});

test("parseCvss: no CNA metric, the CISA-ADP container's v3.1 7.5 counts as CISA-ADP", () => {
  const json = ssvcRecord(ID, "poc", { cisa: [cvssMetric("cvssV3_1", "3.1", 7.5)] });
  assert.deepEqual(parseCvss(json), { state: "scored", score: 7.5, source: "CISA-ADP", version: "3.1" });
});

test("parseCvss: the CNA score wins over the CISA-ADP score", () => {
  const json = ssvcRecord(ID, "poc", { cna: [cvssMetric("cvssV3_1", "3.1", 6.1)], cisa: [cvssMetric("cvssV4_0", "4.0", 9.9)] });
  assert.deepEqual(parseCvss(json), { state: "scored", score: 6.1, source: "CNA", version: "3.1" });
});

test("parseCvss: another ADP organisation's 9.8 is ignored, the record is unscored", () => {
  const json = ssvcRecord(ID, null, { otherAdp: [cvssMetric("cvssV3_1", "3.1", 9.8)] });
  assert.deepEqual(parseCvss(json), { state: "unscored" });
});

test("parseCvss: a CISA-ADP container with no metrics key is ignored", () => {
  assert.deepEqual(parseCvss(rawRecord({ adp: [cisaAdp()] })), { state: "unscored" });
  assert.deepEqual(parseCvss(rawRecord({ adp: [cisaAdp(), cisaAdp([cvssMetric("cvssV3_1", "3.1", 7)])] })), {
    state: "scored",
    score: 7,
    source: "CISA-ADP",
    version: "3.1",
  });
});

test("parseCvss: v2.0 alone is scored v2.0 (shown, never raises the band: A5)", () => {
  const json = ssvcRecord(ID, null, { cna: [cvssMetric("cvssV2_0", "2.0", 10)] });
  assert.deepEqual(parseCvss(json), { state: "scored", score: 10, source: "CNA", version: "2.0" });
});

test("parseCvss: base score 0 and 10 are accepted; -0.1, 10.1, a string, NaN, Infinity and null are rejected", () => {
  const score = (s: unknown) => parseCvss(ssvcRecord(ID, null, { cna: [cvssMetric("cvssV3_1", "3.1", s)] }));
  assert.deepEqual(score(0), { state: "scored", score: 0, source: "CNA", version: "3.1" });
  assert.deepEqual(score(10), { state: "scored", score: 10, source: "CNA", version: "3.1" });
  for (const bad of [-0.1, 10.1, "9.8", NaN, Infinity, null, undefined, [9.8], { v: 9.8 }]) {
    assert.deepEqual(score(bad), { state: "unscored" }, String(bad));
  }
});

test("parseCvss: a metric whose version string disagrees with its key is ignored", () => {
  const json = ssvcRecord(ID, null, { cna: [cvssMetric("cvssV3_1", "3.0", 9.8)] });
  assert.deepEqual(parseCvss(json), { state: "unscored" });
  const older = ssvcRecord(ID, null, { cna: [cvssMetric("cvssV4_0", "3.1", 9.8), cvssMetric("cvssV3_0", "3.0", 5)] });
  assert.deepEqual(parseCvss(older), { state: "scored", score: 5, source: "CNA", version: "3.0" });
});

test("parseCvss: __proto__ and constructor keys never reach the result, and an inherited metric key never answers", () => {
  const hostile = JSON.parse(
    `{"cveMetadata":{"cveId":"${ID}"},"containers":{"__proto__":{"cna":{"metrics":[]}},"constructor":{"x":1},` +
      `"cna":{"metrics":[{"__proto__":{"cvssV3_1":{"baseScore":10,"version":"3.1"}},"constructor":"x"}]}}}`
  );
  const out = parseCvss(hostile);
  assert.deepEqual(out, { state: "unscored" });
  assert.equal(Object.getPrototypeOf(out), Object.prototype);
  assert.equal(({} as Record<string, unknown>).cvssV3_1, undefined, "Object.prototype was not polluted");

  const inherited = Object.create({ cvssV3_1: { baseScore: 10, version: "3.1" } }) as Record<string, unknown>;
  assert.deepEqual(parseCvss(rawRecord({ cna: { metrics: [inherited] } })), { state: "unscored" });
  const scored = parseCvss(ssvcRecord(ID, null, { cna: [cvssMetric("cvssV3_1", "3.1", 5)] }));
  assert.deepEqual(Object.keys(scored), ["state", "score", "source", "version"]);
});

test("parseCvss: anything that is not a record is unscored, never a throw", () => {
  for (const junk of [null, undefined, 1, "x", [], {}, { containers: [] }, { containers: { cna: [] } }, { containers: { adp: {} } }]) {
    assert.deepEqual(parseCvss(junk), { state: "unscored" });
  }
});

test("parseCveRecord: SSVC through parseSsvcRecord unchanged, a record whose SSVC block is unusable is a failure for both", () => {
  const ok = parseCveRecord(ssvcRecord(ID, "poc", { cna: [cvssMetric("cvssV3_1", "3.1", 7.5)] }), ID);
  assert.deepEqual(ok, {
    ssvc: { state: "assessed", exploitation: "poc", automatable: "yes", technicalImpact: "total" },
    cvss: { state: "scored", score: 7.5, source: "CNA", version: "3.1" },
  });
  assert.deepEqual(parseCveRecord(ssvcRecord(ID, null), ID), { ssvc: { state: "not-assessed" }, cvss: { state: "unscored" } });
  assert.equal(parseCveRecord(ssvcRecord("CVE-2026-0002", "poc"), ID), null, "another CVE's record");
  assert.equal(parseCveRecord({ cveMetadata: { cveId: ID }, containers: { cna: {}, adp: "x" } }, ID), null);
});

test("a base score prints with toFixed(1): 10 reads 10.0 and 6.5 reads 6.5", () => {
  const cvss = (score: number) => ({ state: "scored" as const, score, source: "CNA" as const, version: "3.1" as const });
  assert.equal(cvssLabel(cvss(10)), "CVSS 10.0 (CNA, v3.1)");
  assert.equal(cvssLabel(cvss(6.5)), "CVSS 6.5 (CNA, v3.1)");
});

const enrichment = (cvss: CvssState): CveEnrichment => ({
  kev: { state: "not-listed" },
  epss: { state: "no-row" },
  ssvc: { state: "not-assessed" },
  cvss,
});
const band = (score: number | "unscored" | "unavailable") => {
  const cvss: CvssState =
    typeof score === "number"
      ? { state: "scored", score, source: "CNA", version: "3.1" }
      : { state: score };
  return assessStory({ cves: [ID], independentPublishers: 1, claim: null, incident: null }, { [ID]: enrichment(cvss) }, NOW);
};

test("a CVSS of exactly 9.0 from a record raises the story to High through assessStory; 8.9 does not", () => {
  const fromRecord = (s: number) =>
    parseCvss(ssvcRecord(ID, null, { cna: [cvssMetric("cvssV3_1", "3.1", s)] })) as CvssState;
  assert.equal(band((fromRecord(9.0) as { score: number }).score).importance, "high");
  assert.equal(band((fromRecord(8.9) as { score: number }).score).importance, "normal");
});

test("a record with no score reads 'CVSS not yet scored', a record never read reads 'CVSS data unavailable', neither as low", () => {
  const sentence = (e: CveEnrichment) =>
    whyText(buildWhy({ strongest: { id: ID, e }, cveCount: 1, kevRecent: false, cvssOnly: false, claim: null, incident: null, independentPublishers: 1 }));
  const kevListed = (cvss: CvssState): CveEnrichment => ({ ...enrichment(cvss), kev: { state: "listed", added: "2022-03-28", due: "2022-04-18", ransomware: false } });
  assert.match(sentence(kevListed({ state: "unscored" })), /CVSS not yet scored/);
  assert.match(sentence(kevListed({ state: "unavailable" })), /CVSS data unavailable/);
  assert.doesNotMatch(sentence(kevListed({ state: "unscored" })), /low/i);
  assert.equal(band("unscored").importance, "normal");
  assert.equal(band("unavailable").importance, "normal");
});

// ---- stored records, TTL, max age ----

const cvss75 = { state: "scored", score: 7.5, source: "CNA", version: "3.1" } as const;
const stored = (ageMs: number): string =>
  JSON.stringify({ v: 1, fetchedAt: NOW - ageMs, ssvc: { state: "not-assessed" }, cvss: cvss75 });
const freshRecord = (id: string): Response =>
  new Response(JSON.stringify(ssvcRecord(id, "poc", { cna: [cvssMetric("cvssV3_1", "3.1", 5)] })), { status: 200 });
const unusable404 = (): Response => new Response("{}", { status: 404 });

function stubFetch(answer: (url: string) => Response | Promise<Response>) {
  const urls: string[] = [];
  const fetcher = (async (url: string) => {
    urls.push(url);
    return answer(url);
  }) as never;
  return { urls, fetcher };
}

test("TTL: a record 5 h old and one at exactly 6 h are used without a request; 6 h + 1 ms and 7 h are refreshed", async () => {
  for (const [age, requests] of [[5 * HOUR, 0], [CVE_RECORD_TTL_MS, 0], [CVE_RECORD_TTL_MS + 1, 1], [7 * HOUR, 1]] as const) {
    const s = stubFetch(() => freshRecord(ID));
    const out = await loadCveRecords({ records: [stored(age)], chk: null }, [ID], NOW, { fetcher: s.fetcher, emit: () => {} });
    assert.equal(s.urls.length, requests, `age ${age}`);
    assert.equal(Object.keys(out.writes).length, requests, `age ${age} writes`);
    assert.deepEqual(out.states[ID].cvss, requests === 0 ? cvss75 : { state: "scored", score: 5, source: "CNA", version: "3.1" }, `age ${age}`);
  }
});

test(`max age: a failed refresh keeps the stored values up to exactly ${CVE_RECORD_MAX_AGE_MS / HOUR} h and reads unavailable 1 ms later`, async () => {
  for (const [age, usable] of [[7 * HOUR, true], [CVE_RECORD_MAX_AGE_MS, true], [CVE_RECORD_MAX_AGE_MS + 1, false], [73 * HOUR, false]] as const) {
    const s = stubFetch(unusable404);
    const out = await loadCveRecords({ records: [stored(age)], chk: null }, [ID], NOW, { fetcher: s.fetcher, emit: () => {} });
    assert.equal(s.urls.length, 1);
    assert.deepEqual(out.writes, {}, "a failed refresh writes nothing");
    if (usable) {
      assert.deepEqual(out.states[ID], { ssvc: { state: "not-assessed" }, cvss: cvss75 }, `age ${age}`);
      assert.equal(out.health.status, "ok");
    } else {
      assert.deepEqual(out.states[ID], { ssvc: { state: "unavailable" }, cvss: { state: "unavailable" } }, `age ${age}`);
      assert.deepEqual(out.health, { status: "unavailable", requested: 1, unavailable: 1 });
    }
  }
});

test("a stored record that is not exactly one is treated as absent", async () => {
  for (const raw of ["not json", "{}", JSON.stringify({ v: 2, fetchedAt: NOW, ssvc: { state: "not-assessed" }, cvss: cvss75 }),
    JSON.stringify({ v: 1, fetchedAt: NOW, ssvc: { state: "unavailable" }, cvss: cvss75 }),
    JSON.stringify({ v: 1, fetchedAt: NOW, ssvc: { state: "not-assessed" }, cvss: { ...cvss75, score: 10.5 } }),
    JSON.stringify({ v: 1, fetchedAt: NOW, ssvc: { state: "not-assessed" }, cvss: { ...cvss75, source: "NVD" } }),
    JSON.stringify({ v: 1, fetchedAt: NOW, ssvc: { state: "not-assessed" }, cvss: { state: "unavailable" } }),
    JSON.stringify({ v: 1, fetchedAt: 1.5, ssvc: { state: "not-assessed" }, cvss: cvss75 }),
    `{"v":1,"fetchedAt":${NOW},"ssvc":{"state":"not-assessed"},"cvss":{"state":"unscored"},"pad":"${"x".repeat(5000)}"}`]) {
    assert.equal(parseStoredCveRecord(raw), null, raw.slice(0, 60));
  }
  assert.deepEqual(parseStoredCveRecord(stored(0)), { v: 1, fetchedAt: NOW, ssvc: { state: "not-assessed" }, cvss: cvss75 });
  assert.equal(parseStoredCveRecord(null), null);
});

test("idempotency: a second run within the TTL makes zero requests and writes nothing", async () => {
  const lines: string[] = [];
  const s = stubFetch((url) => freshRecord(url.slice(url.lastIndexOf("/") + 1)));
  const ids = ["CVE-2026-0001", "CVE-2026-0002", "CVE-2026-0003"];
  const first = await loadCveRecords({ records: [null, null, null], chk: null }, ids, NOW, { fetcher: s.fetcher, emit: (l) => lines.push(l) });
  assert.equal(s.urls.length, 3);
  assert.deepEqual(Object.keys(first.writes).sort(), ids.map(kvCveKey).sort());
  assert.equal(lines.length, 1, "one aggregated line for the three lookups");

  const second = await loadCveRecords(
    { records: ids.map((id) => first.writes[kvCveKey(id)]), chk: null },
    ids,
    NOW + CVE_RECORD_TTL_MS,
    { fetcher: s.fetcher, emit: (l) => lines.push(l) }
  );
  assert.equal(s.urls.length, 3, "no further request");
  assert.deepEqual(second.writes, {});
  assert.equal(lines.length, 1, "no lookup ran, no line");
  assert.deepEqual(second.states, first.states);
});

test("a nonexistent id (the exact DNE 404) is stored as not-assessed and unscored; any other 404 is a failure that stores nothing", async () => {
  const dne = stubFetch(() => new Response('{"error":"CVE_RECORD_DNE"}', { status: 404 }));
  const a = await loadCveRecords({ records: [null], chk: null }, [ID], NOW, { fetcher: dne.fetcher, emit: () => {} });
  assert.deepEqual(a.states[ID], { ssvc: { state: "not-assessed" }, cvss: { state: "unscored" } });
  assert.deepEqual(parseStoredCveRecord(a.writes[kvCveKey(ID)]), { v: 1, fetchedAt: NOW, ssvc: { state: "not-assessed" }, cvss: { state: "unscored" } });
  for (const body of ['{"error":"NOT_FOUND"}', "<html>", "{}"]) {
    const other = stubFetch(() => new Response(body, { status: 404 }));
    const b = await loadCveRecords({ records: [null], chk: null }, [ID], NOW, { fetcher: other.fetcher, emit: () => {} });
    assert.deepEqual(b.states[ID], { ssvc: { state: "unavailable" }, cvss: { state: "unavailable" } }, body);
    assert.deepEqual(b.writes, {});
  }
});

// ---- breaker ----

test("a 429 stops new lookups and pauses the network for 1 h; a call before nextAt makes no request, one at nextAt does", async () => {
  const ids = Array.from({ length: 5 }, (_, i) => `CVE-2026-000${i + 1}`);
  const s = stubFetch(() => new Response("{}", { status: 429 }));
  const out = await loadCveRecords({ records: ids.map(() => null), chk: null }, ids, NOW, { fetcher: s.fetcher, concurrency: 1, emit: () => {} });
  assert.equal(s.urls.length, 1, "no new lookup after the 429");
  const chk = JSON.parse(out.writes[KV_CVE_CHECK_KEY]);
  assert.equal(chk.nextAt, NOW + CVE_BREAKER_PAUSE_MS);
  assert.equal(CVE_BREAKER_PAUSE_MS, HOUR);
  assert.deepEqual(Object.keys(out.writes), [KV_CVE_CHECK_KEY]);
  assert.equal(out.health.status, "unavailable");

  const during = await loadCveRecords({ records: ids.map(() => null), chk: out.writes[KV_CVE_CHECK_KEY] }, ids, NOW + HOUR - 1, { fetcher: s.fetcher, emit: () => {} });
  assert.equal(s.urls.length, 1, "paused");
  assert.deepEqual(during.writes, {});
  await loadCveRecords({ records: ids.map(() => null), chk: out.writes[KV_CVE_CHECK_KEY] }, ids, NOW + HOUR, { fetcher: s.fetcher, concurrency: 1, emit: () => {} });
  assert.equal(s.urls.length, 2, "the pause is over");
});

test("a 503 trips the breaker too, a 404 or a timeout does not, and a paused network still serves stored records inside 72 h", async () => {
  const s503 = stubFetch(() => new Response("{}", { status: 503 }));
  const a = await loadCveRecords({ records: [null, null], chk: null }, ["CVE-2026-0001", "CVE-2026-0002"], NOW, { fetcher: s503.fetcher, concurrency: 1, emit: () => {} });
  assert.ok(KV_CVE_CHECK_KEY in a.writes);
  const s404 = stubFetch(unusable404);
  const b = await loadCveRecords({ records: [null, null], chk: null }, ["CVE-2026-0001", "CVE-2026-0002"], NOW, { fetcher: s404.fetcher, concurrency: 1, emit: () => {} });
  assert.equal(s404.urls.length, 2);
  assert.deepEqual(b.writes, {});
  const paused = serializeCheckRecord({ v: 1, checkedAt: NOW, nextAt: NOW + HOUR });
  const c = await loadCveRecords({ records: [stored(10 * HOUR), stored(80 * HOUR)], chk: paused }, ["CVE-2026-0001", "CVE-2026-0002"], NOW, { fetcher: s503.fetcher, emit: () => {} });
  assert.equal(c.states["CVE-2026-0001"].cvss.state, "scored");
  assert.equal(c.states["CVE-2026-0002"].cvss.state, "unavailable");
});

// ---- pool limits, real sockets ----

const idsFrom = (start: number, n: number): string[] => Array.from({ length: n }, (_, i) => `CVE-2024-${String(start + i)}`);

async function withServer<T>(body: (s: EnrichmentServer) => Promise<T>): Promise<T> {
  const own = await startEnrichmentServer();
  try {
    return await body(own);
  } finally {
    await own.close();
  }
}

test("120 ids on a slow route make exactly 100 requests, at most 12 in flight, 20 unavailable, and one cve line", async () => {
  await withServer(async (own) => {
    const ids = idsFrom(47000, 120);
    const lines: string[] = [];
    const out = await loadCveRecords({ records: [], chk: null }, ids, NOW, { url: `${own.baseUrl}/ssvc-slow`, timeoutMs: 2_000, emit: (l) => lines.push(l) });
    const slow = own.requests.filter((r) => r.startsWith("/ssvc-slow/"));
    assert.equal(SSVC_MAX_LOOKUPS, 100);
    assert.equal(SSVC_CONCURRENCY, 12);
    assert.equal(slow.length, 100);
    assert.equal(new Set(slow).size, 100, "one request per looked-up CVE");
    assert.deepEqual(new Set(slow), new Set(ids.slice(0, 100).map((id) => `/ssvc-slow/${id}`)), "the first 100 in order");
    assert.ok(own.maxInFlight() <= 12, `maxInFlight ${own.maxInFlight()}`);
    assert.ok(own.maxInFlight() >= 2, "the pool ran in parallel");
    assert.equal(ids.filter((id) => out.states[id].ssvc.state === "unavailable").length, 20);
    for (const id of ids.slice(100)) assert.deepEqual(out.states[id].cvss, { state: "unavailable" }, id);
    assert.deepEqual(out.health, { status: "partial", requested: 120, unavailable: 20 });
    assert.equal(Object.keys(out.writes).length, 100);
    const line = parseBudgetLine(lines[0]);
    assert.equal(lines.length, 1);
    assert.deepEqual([line?.p, line?.n, line?.rcW, line?.kvCmd, line?.ok], ["cve", 100, 0, 0, 1]);
    assert.ok(!lines[0].includes("CVE-"), "numbers only");
  });
});

test("assessed, not-assessed and hostile records over real sockets: hostile variants read unavailable and store nothing", async () => {
  await withServer(async (own) => {
    const ok = [...SSVC_ACTIVE_IDS, ...SSVC_POC_IDS, ...SSVC_NONE_IDS, ...SSVC_DNE_IDS];
    const a = await loadCveRecords({ records: [], chk: null }, ok, NOW, { url: `${own.baseUrl}/ssvc-ok`, timeoutMs: 2_000, emit: () => {} });
    for (const id of SSVC_ACTIVE_IDS) assert.equal((a.states[id].ssvc as { exploitation: string }).exploitation, "active", id);
    for (const id of SSVC_NONE_IDS) assert.equal((a.states[id].ssvc as { exploitation: string }).exploitation, "none", id);
    for (const id of SSVC_DNE_IDS) assert.deepEqual(a.states[id], { ssvc: { state: "not-assessed" }, cvss: { state: "unscored" } }, id);

    const hostile = idsFrom(48000, 10);
    const h = await loadCveRecords({ records: [], chk: null }, hostile, NOW, { url: `${own.baseUrl}/ssvc-hostile`, timeoutMs: 2_000, emit: () => {} });
    for (const id of hostile) assert.deepEqual(h.states[id].ssvc, { state: "unavailable" }, id);
    assert.deepEqual(h.writes, {});
  });
});

test("a hanging source with a per-lookup timeout leaves every id unavailable within the timeout plus slack", async () => {
  await withServer(async (own) => {
    const ids = idsFrom(47300, 10);
    const t0 = performance.now();
    const out = await loadCveRecords({ records: [], chk: null }, ids, NOW, { url: `${own.baseUrl}/ssvc-hang`, timeoutMs: 300, concurrency: 5, emit: () => {} });
    const elapsed = performance.now() - t0;
    for (const id of ids) assert.equal(out.states[id].ssvc.state, "unavailable", id);
    assert.deepEqual(out.writes, {});
    assert.ok(elapsed < 300 * 2 + 1_500, `took ${Math.round(elapsed)} ms`);
  });
});

test("the total budget stops the phase even when every lookup would run for 5 s", async () => {
  await withServer(async (own) => {
    const ids = idsFrom(47400, 40);
    const t0 = performance.now();
    const out = await loadCveRecords({ records: [], chk: null }, ids, NOW, { url: `${own.baseUrl}/ssvc-hang`, timeoutMs: 5_000, totalBudgetMs: 500, emit: () => {} });
    const elapsed = performance.now() - t0;
    assert.ok(elapsed >= 450 && elapsed < 900, `took ${Math.round(elapsed)} ms`);
    assert.deepEqual(Object.keys(out.states).sort(), [...ids].sort());
  });
});

test("a lookup finishing after the budget is dropped: its id reads the stored record when at most 72 h old, else unavailable, and nothing is written", async () => {
  const ids = ["CVE-2026-0001", "CVE-2026-0002", "CVE-2026-0003"];
  const s = stubFetch(async (url) => {
    await new Promise((r) => setTimeout(r, 300));
    return freshRecord(url.slice(url.lastIndexOf("/") + 1));
  });
  const out = await loadCveRecords(
    { records: [stored(10 * HOUR), null, stored(CVE_RECORD_MAX_AGE_MS + 1)], chk: null },
    ids,
    NOW,
    { fetcher: s.fetcher, concurrency: 1, totalBudgetMs: 100, emit: () => {} }
  );
  assert.equal(s.urls.length, 1, "no new lookup starts after the deadline");
  assert.deepEqual(out.states[ids[0]], { ssvc: { state: "not-assessed" }, cvss: cvss75 });
  assert.equal(out.states[ids[1]].ssvc.state, "unavailable");
  assert.equal(out.states[ids[2]].ssvc.state, "unavailable");
  const before = JSON.stringify(out);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(JSON.stringify(out), before, "the late answer changed nothing");
  assert.deepEqual(out.writes, {});
});

test("an id that is not a CVE id is never requested and never becomes a KV key", async () => {
  const s = stubFetch(() => freshRecord(ID));
  const out = await loadCveRecords({ records: [], chk: null }, ["../x", "CVE-2026-1/../2", ID], NOW, { fetcher: s.fetcher, emit: () => {} });
  assert.deepEqual(s.urls, [`${SSVC_RECORD_URL_BASE}/${ID}`]);
  assert.deepEqual(Object.keys(out.states), [ID]);
  assert.throws(() => kvCveKey("../x"), /invalid CVE id/);
  assert.throws(() => kvCveKey("CVE-2026-0001:chk"));
  assert.equal(kvCveKey(ID), "prod:v1:cve:CVE-2026-0001");
  assert.deepEqual(await fetchCveRecord("../x", { fetcher: s.fetcher }), { ok: false, breaker: false });
  assert.equal(s.urls.length, 1);
});

test("two instances refreshing the same record at once write equivalent records (the last MSET wins, none is partial)", async () => {
  const s = stubFetch(() => freshRecord(ID));
  const run = () => loadCveRecords({ records: [null], chk: null }, [ID], NOW, { fetcher: s.fetcher, emit: () => {} });
  const [a, b] = await Promise.all([run(), run()]);
  assert.deepEqual(a.writes, b.writes);
  assert.notEqual(parseStoredCveRecord(a.writes[kvCveKey(ID)]), null, "every write is one whole record");
});
