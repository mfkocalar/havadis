import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { KV_EPSS_CHECK_KEY, KV_EPSS_KEY, KV_KEV_CHECK_KEY, KV_KEV_KEY, createStore, type KvClient } from "../state/kv.ts";
import { serializeCheckRecord } from "../state/store.ts";
import { startEnrichmentServer, type EnrichmentServer } from "../../../test/fixtures/enrichmentServer.ts";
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

/** KEV is not due, so only the EPSS request can happen. */
const kevQuiet = (): Record<string, string> => ({
  [KV_KEV_KEY]: JSON.stringify({
    v: 1,
    lastModified: null,
    map: { version: 1, fetchedAt: new Date(NOW - HOUR).toISOString(), catalogVersion: "2026.12.05", entries: {} },
  }),
  [KV_KEV_CHECK_KEY]: serializeCheckRecord({ v: 1, checkedAt: NOW - HOUR, nextAt: NOW + HOUR }),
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
