import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { KV_CVE_CHECK_KEY, KV_EPSS_CHECK_KEY, KV_EPSS_KEY, KV_KEV_CHECK_KEY, KV_KEV_KEY, createStore, kvCveKey, type KvClient } from "../state/kv.ts";
import { NULL_STORE } from "../state/store.ts";
import { EPSS_FILE_URL, SIGNAL_RETRY_MS, SSVC_RECORD_URL_BASE } from "./config.ts";
import type { CheckRecord } from "../state/store.ts";
import { serializeCheckRecord } from "../state/store.ts";
import type { KevMap } from "../types.ts";
import { loadSignals } from "./signals.ts";

/**
 * loadSignals through a real `createStore` over a counting in-memory client and
 * a stub fetcher (ENR-10, D-06, D-31). No network, no clock: `now` is explicit.
 */

const NOW = Date.parse("2026-12-07T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const PROD = { VERCEL_ENV: "production", KV_REST_API_URL: "https://kv.invalid", KV_REST_API_TOKEN: "t-rw" };

function fakeClient(seed: Record<string, string> = {}, opts: { failMget?: unknown } = {}) {
  const strings = new Map(Object.entries(seed));
  const calls: { op: "mget" | "mset"; arg: unknown }[] = [];
  const client: KvClient = {
    async hgetall() {
      throw new Error("hgetall is not used by the signal loaders");
    },
    async mget(...keys) {
      calls.push({ op: "mget", arg: keys });
      if (opts.failMget) throw opts.failMget;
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

const kevMap = (ids: Record<string, string>, fetchedAt = new Date(NOW - 2 * HOUR).toISOString()): KevMap => ({
  version: 1,
  fetchedAt,
  catalogVersion: "2026.12.05",
  entries: Object.fromEntries(Object.entries(ids).map(([id, added]) => [id, { added, due: "2026-12-30", ransomware: false }])),
});

const storedKev = (map: KevMap, lastModified: string | null = "Fri, 05 Dec 2026 10:00:00 GMT"): string =>
  JSON.stringify({ v: 1, lastModified, map });

const chk = (over: Partial<CheckRecord> = {}): string =>
  serializeCheckRecord({ v: 1, checkedAt: NOW - 2 * HOUR, nextAt: NOW - 1, ...over });

/** The EPSS file answers 503 in these KEV-focused tests; its requests are not recorded in the KEV counters. */
const epssDown = () => new Response(null, { status: 503 });
/** An EPSS check record that is not due, so a test that does not look at EPSS makes no EPSS request. */
const epssQuiet = (): Record<string, string> => ({ [KV_EPSS_CHECK_KEY]: chk({ nextAt: NOW + HOUR }) });
/** A CVE record check record that is paused, so a test that does not look at CVE records makes no record request. */
const cveQuiet = (): Record<string, string> => ({ [KV_CVE_CHECK_KEY]: chk({ nextAt: NOW + HOUR }) });
/** In stubs that do not look at CVE records, a record request answers an unusable 404: a failure that writes nothing. */
const cveMiss = () => new Response("{}", { status: 404 });

test("tracer: a due KEV check answers 304, listed and not-listed read from the stored copy, one MGET and one MSET", async () => {
  const fake = fakeClient({
    [KV_KEV_KEY]: storedKev(kevMap({ "CVE-2026-0001": "2026-12-01" })),
    [KV_KEV_CHECK_KEY]: chk(),
    ...cveQuiet(),
  });
  const store = createStore(PROD, () => fake.client);
  const seen: { url: string; headers: Record<string, string> }[] = [];
  const fetcher = async (url: string, init: RequestInit = {}) => {
    if (url === EPSS_FILE_URL) return epssDown();
    seen.push({ url, headers: init.headers as Record<string, string> });
    return new Response(null, { status: 304 });
  };

  const snap = await loadSignals(["CVE-2026-0001", "CVE-2026-0002", "CVE-2026-0001"], store, NOW, { fetcher });

  assert.deepEqual(Object.keys(snap.byCve), ["CVE-2026-0001", "CVE-2026-0002"]);
  assert.deepEqual(snap.byCve["CVE-2026-0001"].kev, { state: "listed", added: "2026-12-01", due: "2026-12-30", ransomware: false });
  assert.deepEqual(snap.byCve["CVE-2026-0002"].kev, { state: "not-listed" });
  assert.equal(snap.health.kev.status, "ok");

  assert.equal(seen.length, 1);
  assert.equal(seen[0].headers["If-Modified-Since"], "Fri, 05 Dec 2026 10:00:00 GMT");
  assert.equal(Object.keys(seen[0].headers).some((h) => h.toLowerCase() === "if-none-match"), false);

  assert.equal(fake.count("mget"), 1);
  assert.deepEqual(fake.calls.find((c) => c.op === "mget")?.arg, [
    KV_KEV_KEY,
    KV_KEV_CHECK_KEY,
    KV_EPSS_KEY,
    KV_EPSS_CHECK_KEY,
    KV_CVE_CHECK_KEY,
    kvCveKey("CVE-2026-0001"),
    kvCveKey("CVE-2026-0002"),
  ]);
  assert.equal(fake.count("mset"), 1);
  const written = fake.calls.find((c) => c.op === "mset")?.arg as Record<string, string>;
  assert.deepEqual(Object.keys(written).sort(), ["prod:v1:epss:chk", "prod:v1:kev:chk"]);
  assert.equal(JSON.parse(written["prod:v1:kev:chk"]).checkedAt, NOW);
  assert.equal(JSON.parse(written["prod:v1:kev:chk"]).nextAt, NOW + HOUR);
});

const stub = (status: number, body: string | null = null) => {
  const calls: Record<string, string>[] = [];
  const fetcher = async (url: string, init: RequestInit = {}) => {
    if (url === EPSS_FILE_URL) return epssDown();
    if (url.startsWith(SSVC_RECORD_URL_BASE)) return cveMiss();
    calls.push({ ...(init.headers as Record<string, string>) });
    return new Response(body, { status });
  };
  return { fetcher: fetcher as never, calls };
};
const feed = (n: number) =>
  JSON.stringify({
    catalogVersion: "2026.12.06",
    count: n,
    vulnerabilities: Array.from({ length: n }, (_, i) => ({
      cveID: `CVE-2024-${1000 + i}`,
      dateAdded: "2024-05-01",
      dueDate: "2024-05-22",
      knownRansomwareCampaignUse: "Unknown",
    })),
  });
const quietInfo = () => mock.method(console, "info", () => {});

test("D-31: a listed CVE stays listed at any age, not-listed holds at exactly 72 h and is unavailable 1 ms later", async () => {
  quietInfo();
  const checkedAt = NOW - 72 * HOUR;
  const seed = () => ({
    [KV_KEV_KEY]: storedKev(kevMap({ "CVE-2026-0001": "2026-12-01" }, new Date(checkedAt).toISOString())),
    [KV_KEV_CHECK_KEY]: chk({ checkedAt, nextAt: NOW + 10 * HOUR }),
  });
  const run = async (now: number) => {
    const fake = fakeClient(seed());
    return loadSignals(["CVE-2026-0001", "CVE-2026-0002"], createStore(PROD, () => fake.client), now, { fetcher: stub(500).fetcher });
  };
  const at = await run(NOW);
  assert.equal(at.byCve["CVE-2026-0002"].kev.state, "not-listed");
  assert.equal(at.health.kev.status, "ok");
  const late = await run(NOW + 1);
  assert.equal(late.byCve["CVE-2026-0002"].kev.state, "unavailable");
  assert.equal(late.byCve["CVE-2026-0001"].kev.state, "listed", "a listing never expires");
  assert.equal(late.health.kev.status, "stale");
});

test("a failed check keeps the stored copy: only the check record is written and its nextAt is pushed out", async () => {
  quietInfo();
  const fake = fakeClient({
    [KV_KEV_KEY]: storedKev(kevMap({ "CVE-2026-0001": "2026-12-01" })),
    [KV_KEV_CHECK_KEY]: chk(),
  });
  const snap = await loadSignals(["CVE-2026-0001"], createStore(PROD, () => fake.client), NOW, { fetcher: stub(503).fetcher });
  assert.equal(snap.byCve["CVE-2026-0001"].kev.state, "listed");
  const written = fake.calls.find((c) => c.op === "mset")?.arg as Record<string, string>;
  assert.deepEqual(Object.keys(written).sort(), [KV_EPSS_CHECK_KEY, KV_KEV_CHECK_KEY].sort());
  assert.equal(JSON.parse(written[KV_KEV_CHECK_KEY]).nextAt, NOW + SIGNAL_RETRY_MS);
});

test("with no stored copy and a failed fetch every CVE reads unavailable, never not-listed", async () => {
  quietInfo();
  const fake = fakeClient();
  const snap = await loadSignals(["CVE-2026-0001", "CVE-2026-0002"], createStore(PROD, () => fake.client), NOW, { fetcher: stub(500).fetcher });
  assert.deepEqual(Object.values(snap.byCve).map((c) => c.kev.state), ["unavailable", "unavailable"]);
  assert.equal(snap.health.kev.status, "unavailable");
  assert.equal(fake.count("mget"), 1);
  assert.equal(fake.count("mset"), 1);
});

test("a 200 with no stored copy writes both keys in one MSET and lists the feed's CVEs", async () => {
  quietInfo();
  const fake = fakeClient();
  const s = stub(200, feed(1600));
  const snap = await loadSignals(["CVE-2024-1000", "CVE-2026-9999"], createStore(PROD, () => fake.client), NOW, { fetcher: s.fetcher });
  assert.equal(snap.byCve["CVE-2024-1000"].kev.state, "listed");
  assert.equal(snap.byCve["CVE-2026-9999"].kev.state, "not-listed");
  assert.equal(fake.count("mset"), 1);
  assert.deepEqual(
    Object.keys(fake.calls.find((c) => c.op === "mset")?.arg as object).sort(),
    [KV_EPSS_CHECK_KEY, KV_KEV_CHECK_KEY, KV_KEV_KEY].sort()
  );
  assert.equal("If-Modified-Since" in s.calls[0], false);
});

test("a not-due check makes no request and no write", async () => {
  const fake = fakeClient({
    [KV_KEV_KEY]: storedKev(kevMap({ "CVE-2026-0001": "2026-12-01" })),
    [KV_KEV_CHECK_KEY]: chk({ nextAt: NOW + 1 }),
    ...epssQuiet(),
    ...cveQuiet(),
  });
  const s = stub(500);
  const snap = await loadSignals(["CVE-2026-0001"], createStore(PROD, () => fake.client), NOW, { fetcher: s.fetcher });
  assert.equal(s.calls.length, 0);
  assert.equal(fake.count("mset"), 0);
  assert.equal(snap.byCve["CVE-2026-0001"].kev.state, "listed");
});

test("KV off (NULL_STORE): the request is unconditional, nothing is written, states are computed in memory", async () => {
  quietInfo();
  const s = stub(200, feed(1600));
  const snap = await loadSignals(["CVE-2024-1000", "CVE-2026-9999"], NULL_STORE, NOW, { fetcher: s.fetcher });
  assert.equal(s.calls.length, 1);
  assert.equal("If-Modified-Since" in s.calls[0], false);
  assert.equal(snap.byCve["CVE-2024-1000"].kev.state, "listed");
  assert.equal(snap.byCve["CVE-2026-9999"].kev.state, "not-listed");
});

test("a store whose mget throws behaves as KV off and writes nothing", async () => {
  mock.method(console, "warn", () => {});
  quietInfo();
  const fake = fakeClient({}, { failMget: new Error("down") });
  const s = stub(200, feed(1600));
  const snap = await loadSignals(["CVE-2024-1000"], createStore(PROD, () => fake.client), NOW, { fetcher: s.fetcher });
  assert.equal(snap.byCve["CVE-2024-1000"].kev.state, "listed");
  assert.equal(fake.count("mset"), 0, "KV was unreadable: a failed read must not be followed by a blind write");
});

test("a read-only store issues no MSET", async () => {
  quietInfo();
  const fake = fakeClient();
  const store = createStore(
    { KV_REST_API_URL: "https://kv.invalid", KV_REST_API_READ_ONLY_TOKEN: "t-ro", HAVADIS_KV_READ: "1" },
    () => fake.client
  );
  await loadSignals(["CVE-2024-1000"], store, NOW, { fetcher: stub(200, feed(1600)).fetcher });
  assert.equal(fake.count("mget"), 1);
  assert.equal(fake.count("mset"), 0);
});

test("loadSignals never throws: a throwing store reads every CVE unavailable", async () => {
  const bad = { ...NULL_STORE, getMany: async () => { throw new Error("boom"); } };
  const snap = await loadSignals(["CVE-2026-0001", "not-a-cve", "CVE-2026-0001"], bad, NOW);
  assert.deepEqual(Object.keys(snap.byCve), ["CVE-2026-0001"]);
  assert.equal(snap.byCve["CVE-2026-0001"].kev.state, "unavailable");
  assert.equal(snap.health.kev.status, "unavailable");
});

test("duplicate ids collapse to their first occurrence and malformed ids are dropped", async () => {
  const fake = fakeClient({
    [KV_KEV_KEY]: storedKev(kevMap({})),
    [KV_KEV_CHECK_KEY]: chk({ nextAt: NOW + HOUR }),
    ...epssQuiet(),
    ...cveQuiet(),
  });
  const snap = await loadSignals(["CVE-2026-0002", "CVE-2026-0001", "CVE-2026-0002", "../x"], createStore(PROD, () => fake.client), NOW);
  assert.deepEqual(Object.keys(snap.byCve), ["CVE-2026-0002", "CVE-2026-0001"]);
});
