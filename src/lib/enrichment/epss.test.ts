import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import { parseBudgetLine } from "../budgetLine.ts";
import { NULL_STORE } from "../state/store.ts";
import { KV_CVE_CHECK_KEY, KV_EPSS_CHECK_KEY, KV_EPSS_KEY, KV_KEV_CHECK_KEY, KV_KEV_KEY, createStore, type KvClient } from "../state/kv.ts";
import { serializeCheckRecord } from "../state/store.ts";
import { epssBulkFile, startEnrichmentServer, type EnrichmentServer } from "../../../test/fixtures/enrichmentServer.ts";
import { EPSS_FILE_URL, EPSS_MAX_AGE_MS, EPSS_REFRESH_AGE_MS, SIGNAL_RETRY_MS } from "./config.ts";
import { loadEpss, parseStoredEpss, scanEpss, type EpssLoadDeps } from "./epss.ts";
import { loadSignals } from "./signals.ts";

/**
 * EPSS from the daily bulk file (ENR-11, D-05, D-32): hermetic, no network off
 * 127.0.0.1, no clock (`now` is explicit). The bulk file comes from the local
 * test server or from in-memory gzip buffers.
 */

// The server's file is dated 2026-12-06T12:55:00Z; NOW is 5 h later.
const NOW = Date.parse("2026-12-06T17:55:00.000Z");
const HOUR = 60 * 60 * 1000;
const PROD = { VERCEL_ENV: "production", KV_REST_API_URL: "https://kv.invalid", KV_REST_API_TOKEN: "t-rw" };

let server: EnrichmentServer;
before(async () => {
  server = await startEnrichmentServer();
});
after(async () => {
  await server.close();
});

function fakeClient(seed: Record<string, string> = {}) {
  const strings = new Map(Object.entries(seed));
  const calls: { op: "mget" | "mset"; arg: unknown }[] = [];
  const client: KvClient = {
    async hgetall() {
      throw new Error("unused");
    },
    async mget(...keys) {
      calls.push({ op: "mget", arg: keys });
      return keys.map((k) => strings.get(k) ?? null);
    },
    async hset() {
      throw new Error("unused");
    },
    async mset(entries) {
      calls.push({ op: "mset", arg: entries });
      for (const [k, v] of Object.entries(entries)) strings.set(k, v);
      return "OK";
    },
  };
  return { client, strings, calls, count: (op: "mget" | "mset") => calls.filter((c) => c.op === op).length };
}

/** KEV is not due and CVE record lookups are paused, so only the EPSS request can happen. */
const kevQuiet = (): Record<string, string> => ({
  [KV_KEV_KEY]: JSON.stringify({
    v: 1,
    lastModified: null,
    map: { version: 1, fetchedAt: new Date(NOW - HOUR).toISOString(), catalogVersion: "2026.12.05", entries: {} },
  }),
  [KV_KEV_CHECK_KEY]: serializeCheckRecord({ v: 1, checkedAt: NOW - HOUR, nextAt: NOW + HOUR }),
  [KV_CVE_CHECK_KEY]: serializeCheckRecord({ v: 1, checkedAt: NOW - HOUR, nextAt: NOW + HOUR }),
});

/**
 * The real validated fetcher refuses a redirect to http, and the local server
 * is http, so the server's 302 is followed by a plain fetch here. The redirect
 * rules themselves are the fetcher's own tests; this proves the relative
 * Location and the gzip body over a real socket.
 */
const followingFetcher = ((url: string, init: RequestInit = {}) => fetch(url, { ...init, redirect: "follow" })) as never;

test("tracer: the bulk file is followed through its 302, scanned, stored as a watch set and served by loadSignals", async () => {
  const fake = fakeClient(kevQuiet());
  const store = createStore(PROD, () => fake.client);
  const url =
    `${server.baseUrl}/epss-current.csv.gz?rows=5&row=CVE-2024-10001:0.91000:0.99000&row=CVE-2024-10002:0.00042:0.12000`;
  const deps = { fetcher: followingFetcher, epss: { url, minRows: 5, maxRows: 100 } };
  const ids = ["CVE-2024-10001", "CVE-2024-10002", "CVE-2024-10003"];

  const snap = await loadSignals(ids, store, NOW, deps);

  assert.deepEqual(snap.byCve["CVE-2024-10001"].epss, { state: "scored", score: 0.91, percentile: 0.99, date: "2026-12-06" });
  assert.deepEqual(snap.byCve["CVE-2024-10002"].epss, { state: "scored", score: 0.00042, percentile: 0.12, date: "2026-12-06" });
  assert.deepEqual(snap.byCve["CVE-2024-10003"].epss, { state: "no-row" });
  assert.deepEqual(snap.health.epss, { status: "ok", requested: 3, unavailable: 0 });

  assert.equal(server.requests.length, 2, "the 302 and the file");
  assert.match(server.requests[1], /^\/epss_scores-2026-12-06\.csv\.gz\?/);
  assert.equal(fake.count("mget"), 1);
  assert.equal(fake.count("mset"), 1);
  const written = fake.calls.find((c) => c.op === "mset")?.arg as Record<string, string>;
  assert.deepEqual(Object.keys(written).sort(), [KV_EPSS_CHECK_KEY, KV_EPSS_KEY].sort());
  const rec = JSON.parse(written[KV_EPSS_KEY]);
  assert.deepEqual(Object.keys(rec.rows), ids);
  assert.equal(rec.rows["CVE-2024-10003"], null, "a validated 'no row' is stored as null");
  assert.equal(rec.scoreDate, "2026-12-06T12:55:00Z");
  assert.equal(JSON.parse(written[KV_EPSS_CHECK_KEY]).nextAt, NOW + HOUR);

  // Same ids, same hour: served from the stored record, no request.
  const again = await loadSignals(ids, store, NOW + 10 * 60 * 1000, deps);
  assert.equal(server.requests.length, 2);
  assert.equal(again.byCve["CVE-2024-10001"].epss.state, "scored");
  assert.equal(fake.count("mset"), 1);
});

test("the default fetcher refuses the server's http redirect: every id reads unavailable and only the check record is written", async () => {
  const fake = fakeClient(kevQuiet());
  const store = createStore(PROD, () => fake.client);
  const before = server.requests.length;
  const snap = await loadSignals(["CVE-2024-10001"], store, NOW, {
    epss: { url: `${server.baseUrl}/epss-current.csv.gz?rows=5`, minRows: 5, maxRows: 100 },
  });
  assert.equal(server.requests.length, before + 1, "only the redirect response, never the target");
  assert.deepEqual(snap.byCve["CVE-2024-10001"].epss, { state: "unavailable" });
  const written = fake.calls.find((c) => c.op === "mset")?.arg as Record<string, string>;
  assert.deepEqual(Object.keys(written), [KV_EPSS_CHECK_KEY]);
});

// ---- boundaries and failures (ENR-11) ----------------------------------------------------------

const SCORED_AT = "2026-12-06T12:55:00Z";
const SCORED_MS = Date.parse(SCORED_AT);
const IDS = ["CVE-2024-10001", "CVE-2024-10002", "CVE-2024-10003"];
const ROWS = ["CVE-2024-10001,0.91000,0.99000", "CVE-2024-10002,0.00042,0.12000"];
const FLOORS = { minRows: 5, maxRows: 100 };
const FILE_URL = "https://epss.test/epss_scores-current.csv.gz";

const goodFile = (over: Parameters<typeof epssBulkFile>[0] = {}) => epssBulkFile({ rows: 5, lines: ROWS, ...over });

/** A fetcher that answers every request with `answer()` and records the URLs asked. */
function fetcherOf(answer: () => Response) {
  const urls: string[] = [];
  const fetcher = (async (url: string) => {
    urls.push(url);
    return answer();
  }) as never;
  return { urls, fetcher };
}
const serving = (buf: Uint8Array<ArrayBuffer>) => fetcherOf(() => new Response(buf));

const storedRecord = (over: { scoreDate?: string; rows?: Record<string, [number, number] | null> } = {}): string =>
  JSON.stringify({
    v: 1,
    scoreDate: over.scoreDate ?? SCORED_AT,
    modelVersion: "v2025.03.14",
    fetchedAt: SCORED_MS,
    rows: over.rows ?? { "CVE-2024-10001": [0.5, 0.5], "CVE-2024-10002": null, "CVE-2024-10003": [0.2, 0.3] },
  });
const check = (nextAt: number, checkedAt: number | null = SCORED_MS): string =>
  serializeCheckRecord({ v: 1, checkedAt, nextAt });
const NEVER_DUE = Number.MAX_SAFE_INTEGER;

function load(
  stored: { epss?: string | null; chk?: string | null },
  now: number,
  deps: EpssLoadDeps,
  ids: readonly string[] = IDS
) {
  const lines: string[] = [];
  return loadEpss({ epss: stored.epss ?? null, chk: stored.chk ?? null }, ids, now, {
    ...FLOORS,
    url: FILE_URL,
    emit: (l) => lines.push(l),
    ...deps,
  }).then((r) => ({ ...r, lines }));
}

const onlyCheck = (writes: Record<string, string>) => assert.deepEqual(Object.keys(writes), [KV_EPSS_CHECK_KEY]);

test("a score date of exactly EPSS_MAX_AGE_MS is used and 1 ms later every id reads unavailable (ENR-11)", async () => {
  const stored = { epss: storedRecord(), chk: check(NEVER_DUE) };
  const at = await load(stored, SCORED_MS + EPSS_MAX_AGE_MS, {});
  assert.deepEqual(Object.values(at.states).map((x) => x.state), ["scored", "no-row", "scored"]);
  assert.equal(at.health.status, "ok");
  const late = await load(stored, SCORED_MS + EPSS_MAX_AGE_MS + 1, {});
  assert.deepEqual(Object.values(late.states).map((x) => x.state), ["unavailable", "unavailable", "unavailable"]);
  assert.deepEqual(late.health, { status: "unavailable", requested: 3, unavailable: 3 });
});

test("a score date exactly EPSS_REFRESH_AGE_MS old triggers no download and 1 ms older triggers one", async () => {
  const f = serving(goodFile());
  const stored = { epss: storedRecord() };
  const at = await load(stored, SCORED_MS + EPSS_REFRESH_AGE_MS, { fetcher: f.fetcher });
  assert.equal(f.urls.length, 0);
  assert.deepEqual(at.writes, {});
  await load(stored, SCORED_MS + EPSS_REFRESH_AGE_MS + 1, { fetcher: f.fetcher });
  assert.equal(f.urls.length, 1);
});

test("an id missing from the record triggers a download only when the check record allows it", async () => {
  const f = serving(goodFile());
  const rows = { "CVE-2024-10001": [0.5, 0.5] as [number, number] };
  const held = await load({ epss: storedRecord({ rows }), chk: check(SCORED_MS + 1) }, SCORED_MS, { fetcher: f.fetcher });
  assert.equal(f.urls.length, 0, "nextAt is in the future");
  assert.equal(held.states["CVE-2024-10002"].state, "unavailable", "absent from the record is unavailable, never no-row");
  assert.deepEqual(held.health, { status: "partial", requested: 3, unavailable: 2 });
  const due = await load({ epss: storedRecord({ rows }), chk: check(SCORED_MS) }, SCORED_MS, { fetcher: f.fetcher });
  assert.equal(f.urls.length, 1);
  assert.equal(due.states["CVE-2024-10002"].state, "scored");
  assert.equal(due.states["CVE-2024-10003"].state, "no-row");
});

test("a stored 'no row' is believed: no download while the record is fresh and complete", async () => {
  const f = serving(goodFile());
  const r = await load({ epss: storedRecord() }, SCORED_MS + HOUR, { fetcher: f.fetcher });
  assert.equal(f.urls.length, 0);
  assert.equal(r.states["CVE-2024-10002"].state, "no-row");
});

test("rows exactly at the floor are accepted, one fewer is unavailable, above the ceiling is unavailable", async () => {
  const run = (rows: number, maxRows = 100) =>
    load({}, SCORED_MS + HOUR, { fetcher: serving(goodFile({ rows })).fetcher, maxRows });
  const at = await run(5);
  assert.equal(at.states["CVE-2024-10001"].state, "scored");
  const below = await run(4);
  assert.equal(below.states["CVE-2024-10001"].state, "unavailable");
  onlyCheck(below.writes);
  const atMax = await run(10, 10);
  assert.equal(atMax.states["CVE-2024-10001"].state, "scored");
  const above = await run(11, 10);
  assert.equal(above.states["CVE-2024-10001"].state, "unavailable");
  onlyCheck(above.writes);
});

test("compressed bytes exactly at the cap pass, one byte over fails; decompressed characters likewise", async () => {
  const buf = goodFile({ rows: 50 });
  const raw = gunzipSync(buf).length;
  const scan = (caps: Parameters<typeof scanEpss>[3]) =>
    scanEpss(new Response(buf).body!, new Set(IDS), SCORED_MS, { minRows: 5, maxRows: 100, ...caps });
  assert.equal((await scan({ maxCompressedBytes: buf.length })).compressedBytes, buf.length);
  await assert.rejects(scan({ maxCompressedBytes: buf.length - 1 }), /compressed cap/);
  assert.equal((await scan({ maxDecompressedBytes: raw })).rows, 50);
  await assert.rejects(scan({ maxDecompressedBytes: raw - 1 }), /decompressed cap/);
});

test("a drifted or broken file makes EPSS unavailable for the whole edition and writes only the check record", async () => {
  const cases: [string, Uint8Array<ArrayBuffer>][] = [
    ["missing comment line", goodFile({ comment: null })],
    ["wrong header", goodFile({ header: "cve,score,percentile" })],
    ["a score date more than 1 h in the future", goodFile({ scoreDate: "2026-12-06T18:55:01Z" })],
    ["an unreal score date", goodFile({ scoreDate: "2026-02-30T00:00:00Z" })],
    ["one malformed row", goodFile({ lines: [...ROWS, "CVE-2000-1,0.5"] })],
    ["a row id that is not a CVE id", goodFile({ lines: [...ROWS, "not-a-cve,0.5,0.5"] })],
    ["a wanted score of 1.5", goodFile({ lines: ["CVE-2024-10001,1.5,0.5", ROWS[1]] })],
    ["a wanted percentile of 0.5e1", goodFile({ lines: ["CVE-2024-10001,0.5,0.5e1", ROWS[1]] })],
    ["a wanted score of NaN", goodFile({ lines: ["CVE-2024-10001,NaN,0.5", ROWS[1]] })],
    ["a negative wanted score", goodFile({ lines: ["CVE-2024-10001,-0.1,0.5", ROWS[1]] })],
  ];
  // The stored record has a different id set, so a download is due; it must survive a failed one.
  const stored = { epss: storedRecord({ rows: { "CVE-2024-10001": [0.5, 0.5] } }), chk: check(SCORED_MS) };
  for (const [name, buf] of cases) {
    const r = await load(stored, SCORED_MS + HOUR, { fetcher: serving(buf).fetcher });
    onlyCheck(r.writes);
    assert.equal(r.states["CVE-2024-10001"].state, "scored", `${name}: the stored record stays in use`);
    assert.equal(r.states["CVE-2024-10002"].state, "unavailable", name);
    assert.equal(JSON.parse(r.writes[KV_EPSS_CHECK_KEY]).checkedAt, SCORED_MS, `${name}: checkedAt is not advanced`);
  }
  // With nothing stored, every id is unavailable (never no-row).
  const none = await load({}, SCORED_MS + HOUR, { fetcher: serving(cases[1][1]).fetcher });
  assert.deepEqual(Object.values(none.states).map((x) => x.state), ["unavailable", "unavailable", "unavailable"]);
});

test("a score date exactly 1 h in the future is accepted", async () => {
  const r = await load({}, SCORED_MS - HOUR, { fetcher: serving(goodFile()).fetcher });
  assert.equal(r.states["CVE-2024-10001"].state, "scored");
});

test("scores and percentiles are stored as parsed: 0 and 1 are valid and nothing is rounded", async () => {
  const buf = goodFile({ lines: ["CVE-2024-10001,1,0", "CVE-2024-10002,0.123456789012,0.987654321098"] });
  const r = await load({}, SCORED_MS + HOUR, { fetcher: serving(buf).fetcher });
  assert.deepEqual(r.states["CVE-2024-10001"], { state: "scored", score: 1, percentile: 0, date: "2026-12-06" });
  assert.deepEqual(r.states["CVE-2024-10002"], { state: "scored", score: 0.123456789012, percentile: 0.987654321098, date: "2026-12-06" });
  assert.deepEqual(JSON.parse(r.writes[KV_EPSS_KEY]).rows["CVE-2024-10002"], [0.123456789012, 0.987654321098]);
});

test("a truncated gzip is unavailable and writes only the check record", async () => {
  const r = await load({}, SCORED_MS + HOUR, { fetcher: serving(goodFile({ truncate: true })).fetcher });
  assert.equal(r.states["CVE-2024-10001"].state, "unavailable");
  onlyCheck(r.writes);
});

test("an abort mid-stream is unavailable and writes only the check record", async () => {
  const buf = goodFile({ rows: 50 });
  const fetcher = (async () => {
    const half = buf.subarray(0, Math.floor(buf.length / 2));
    // Delivers half the file and then stalls: only the abort ends it.
    return new Response(new ReadableStream({ start: (c) => c.enqueue(half) }));
  }) as never;
  const r = await load({}, SCORED_MS + HOUR, { fetcher, timeoutMs: 40 });
  assert.equal(r.states["CVE-2024-10001"].state, "unavailable");
  onlyCheck(r.writes);
});

test("zero ids: no request, health ok with requested 0, nothing written", async () => {
  const f = serving(goodFile());
  const r = await load({}, SCORED_MS + HOUR, { fetcher: f.fetcher }, []);
  assert.equal(f.urls.length, 0);
  assert.deepEqual(r.health, { status: "ok", requested: 0, unavailable: 0 });
  assert.deepEqual(r.writes, {});
  assert.deepEqual(r.states, {});
});

test("KV off: the file is downloaded on every call and nothing is written", async () => {
  let writes = 0;
  const store = { ...NULL_STORE, setMany: async () => void writes++ };
  const urls: string[] = [];
  const fetcher = (async (url: string) => {
    if (url !== EPSS_FILE_URL) return new Response(null, { status: 503 });
    urls.push(url);
    return new Response(goodFile());
  }) as never;
  const deps = { fetcher, epss: { ...FLOORS } };
  for (let i = 0; i < 2; i++) {
    const snap = await loadSignals(IDS, store, SCORED_MS + HOUR, deps);
    assert.equal(snap.byCve["CVE-2024-10001"].epss.state, "scored");
  }
  assert.equal(urls.length, 2);
  assert.equal(writes, 0);
});

test("a 503 with Retry-After pushes nextAt out by that long and keeps the stored record", async () => {
  const f = fetcherOf(() => new Response(null, { status: 503, headers: { "retry-after": "1800" } }));
  const rows = { "CVE-2024-10001": [0.5, 0.5] as [number, number] };
  const r = await load({ epss: storedRecord({ rows }) }, SCORED_MS + HOUR, { fetcher: f.fetcher });
  onlyCheck(r.writes);
  assert.equal(JSON.parse(r.writes[KV_EPSS_CHECK_KEY]).nextAt, SCORED_MS + HOUR + 1800 * 1000);
  const plain = await load({ epss: storedRecord({ rows }) }, SCORED_MS + HOUR, {
    fetcher: fetcherOf(() => new Response(null, { status: 500 })).fetcher,
  });
  assert.equal(JSON.parse(plain.writes[KV_EPSS_CHECK_KEY]).nextAt, SCORED_MS + HOUR + SIGNAL_RETRY_MS);
});

test("the epss budget line carries counts only: ids and compressed bytes, rcW 0, no id, url or error text (D-10)", async () => {
  const buf = goodFile();
  const ok = await load({}, SCORED_MS + HOUR, { fetcher: serving(buf).fetcher });
  assert.equal(ok.lines.length, 1);
  const line = parseBudgetLine(ok.lines[0]);
  assert.deepEqual({ ...line, ms: 0, cpuMs: 0 }, {
    p: "epss", ok: 1, ms: 0, cpuMs: 0, n: 3, bytes: buf.length, rcW: 0, rcR: 0, kvCmd: 0,
  });
  const bad = await load({}, SCORED_MS + HOUR, { fetcher: serving(goodFile({ comment: null })).fetcher });
  assert.equal(bad.lines.length, 1);
  assert.equal(parseBudgetLine(bad.lines[0])?.ok, 0);
  for (const line of [...ok.lines, ...bad.lines]) assert.doesNotMatch(line, /CVE|https?:|rejected|epss\.test/);
});

test("two refreshes at once each produce a complete, valid record (the last MSET wins)", async () => {
  const buf = goodFile();
  const [a, b] = await Promise.all([
    load({}, SCORED_MS + HOUR, { fetcher: serving(buf).fetcher }),
    load({}, SCORED_MS + 2 * HOUR, { fetcher: serving(buf).fetcher }),
  ]);
  for (const r of [a, b]) {
    const rec = parseStoredEpss(r.writes[KV_EPSS_KEY]);
    assert.deepEqual(Object.keys(rec?.rows ?? {}), IDS);
  }
});

test("parseStoredEpss accepts a well-formed record and refuses anything else", () => {
  const rec = parseStoredEpss(storedRecord());
  assert.deepEqual(rec?.rows["CVE-2024-10001"], [0.5, 0.5]);
  assert.equal(rec?.rows["CVE-2024-10002"], null);
  assert.equal(Object.getPrototypeOf(rec?.rows), null);
  const bad = (o: object) => JSON.stringify({ ...JSON.parse(storedRecord()), ...o });
  for (const raw of [
    null,
    "{",
    "[]",
    bad({ v: 2 }),
    bad({ scoreDate: "2026-02-30T00:00:00Z" }),
    bad({ scoreDate: "2026-12-06" }),
    bad({ modelVersion: "a,b" }),
    bad({ fetchedAt: 1.5 }),
    bad({ rows: [] }),
    bad({ rows: { "not-a-cve": null } }),
    bad({ rows: { "CVE-2024-10001": [1.5, 0.5] } }),
    bad({ rows: { "CVE-2024-10001": [0.5] } }),
    bad({ rows: { "CVE-2024-10001": "0.5" } }),
    '{"v":1,"scoreDate":"2026-12-06T12:55:00Z","modelVersion":"v","fetchedAt":1,"rows":{"__proto__":null}}',
    "x".repeat(1024 * 1024 + 1),
  ]) {
    assert.equal(parseStoredEpss(raw), null, String(raw).slice(0, 60));
  }
});

test("CRLF line endings and a missing final newline are read", async () => {
  const { gzipSync } = await import("node:zlib");
  const text = ["#model_version:v1,score_date:" + SCORED_AT, "cve,epss,percentile", ...ROWS, "CVE-2000-1000,0.1,0.1", "CVE-2000-1001,0.1,0.1", "CVE-2000-1002,0.1,0.1"].join("\r\n");
  const scan = await scanEpss(new Response(gzipSync(Buffer.from(text))).body!, new Set(IDS), SCORED_MS, FLOORS);
  assert.equal(scan.rows, 5);
  assert.deepEqual(scan.found.get("CVE-2024-10001"), [0.91, 0.99]);
});

// ---- the CVE collector's own watch set (Phase 32, D-03) ----

test("keys option: the record and its check record are written to the given keys, never the story keys", async () => {
  const f = serving(goodFile());
  const keys = { epss: "prod:v1:v:epss", chk: "prod:v1:v:epss:chk" };
  const r = await load({}, SCORED_MS + HOUR, { fetcher: f.fetcher, keys });
  assert.deepEqual(Object.keys(r.writes).sort(), [keys.chk, keys.epss].sort());
  assert.equal(parseStoredEpss(r.writes[keys.epss])?.rows["CVE-2024-10001"]?.[0], 0.91);
});

test("refreshOnMissing false: a fresh record missing an id downloads nothing", async () => {
  const f = serving(goodFile());
  const rows = { "CVE-2024-10001": [0.5, 0.5] as [number, number] };
  const r = await load({ epss: storedRecord({ rows }) }, SCORED_MS + HOUR, { fetcher: f.fetcher, refreshOnMissing: false });
  assert.equal(f.urls.length, 0);
  assert.deepEqual(r.writes, {});
  assert.equal(r.states["CVE-2024-10002"].state, "unavailable");
});

test("refreshOnMissing false: a stale or missing record still downloads once", async () => {
  const f = serving(goodFile());
  await load({ epss: storedRecord() }, SCORED_MS + EPSS_REFRESH_AGE_MS + 1, { fetcher: f.fetcher, refreshOnMissing: false });
  assert.equal(f.urls.length, 1);
  await load({}, SCORED_MS + HOUR, { fetcher: f.fetcher, refreshOnMissing: false });
  assert.equal(f.urls.length, 2);
});

test("refreshOnMissing defaults to true: the story behaviour is unchanged", async () => {
  const f = serving(goodFile());
  const rows = { "CVE-2024-10001": [0.5, 0.5] as [number, number] };
  await load({ epss: storedRecord({ rows }) }, SCORED_MS + HOUR, { fetcher: f.fetcher });
  assert.equal(f.urls.length, 1);
});
