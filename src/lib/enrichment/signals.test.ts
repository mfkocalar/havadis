import { test } from "node:test";
import assert from "node:assert/strict";
import { KV_KEV_CHECK_KEY, KV_KEV_KEY, createStore, type KvClient } from "../state/kv.ts";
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

test("tracer: a due KEV check answers 304, listed and not-listed read from the stored copy, one MGET and one MSET", async () => {
  const fake = fakeClient({
    [KV_KEV_KEY]: storedKev(kevMap({ "CVE-2026-0001": "2026-12-01" })),
    [KV_KEV_CHECK_KEY]: chk(),
  });
  const store = createStore(PROD, () => fake.client);
  const seen: { url: string; headers: Record<string, string> }[] = [];
  const fetcher = async (url: string, init: RequestInit = {}) => {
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
  assert.equal(fake.count("mset"), 1);
  const written = fake.calls.find((c) => c.op === "mset")?.arg as Record<string, string>;
  assert.deepEqual(Object.keys(written), ["prod:v1:kev:chk"]);
  assert.equal(JSON.parse(written["prod:v1:kev:chk"]).checkedAt, NOW);
  assert.equal(JSON.parse(written["prod:v1:kev:chk"]).nextAt, NOW + HOUR);
});
