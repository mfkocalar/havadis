import { test, mock, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  KV_HEALTH_KEY,
  KV_NAMESPACE,
  KV_READ_OPT_IN,
  classifyKvError,
  createStore,
  kvItemsKey,
  kvMode,
  type KvClient,
} from "./kv.ts";
import { runIngest } from "../ingest/runIngest.ts";
import type { FetchOutcome } from "../ingest/outcome.ts";
import type { HealthRecord } from "../ingest/health.ts";
import { serializeHealthRecord, serializeItemsRecord, type ItemsRecord } from "./store.ts";
import { makeArticle, makeSource } from "../../../test/fixtures/makeArticle.ts";
import type { SourceConfig } from "../types.ts";

/**
 * The Upstash adapter behind the Store seam (SRC-11, SRC-14): the mode gate,
 * the command count, the fail-open path and the no-leak rule. Hermetic: a
 * counting in-memory client is injected; nothing here touches the network.
 */

const NOW = Date.parse("2026-09-23T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const hoursAgo = (h: number) => new Date(NOW - h * HOUR).toISOString();

const PROD = { VERCEL_ENV: "production", KV_REST_API_URL: "https://kv.invalid", KV_REST_API_TOKEN: "t-rw" };

afterEach(() => mock.restoreAll());

// ---- mode table ----

test("kvMode: read-write only in production with both values", () => {
  assert.equal(kvMode(PROD), "read-write");
  assert.equal(kvMode({ ...PROD, KV_REST_API_TOKEN: "" }), "off");
  assert.equal(kvMode({ VERCEL_ENV: "production", KV_REST_API_URL: "https://kv.invalid" }), "off");
  assert.equal(kvMode({ VERCEL_ENV: "production", KV_REST_API_TOKEN: "t" }), "off");
});

test("kvMode: preview is off whatever is set", () => {
  const all = { ...PROD, KV_REST_API_READ_ONLY_TOKEN: "t-ro", [KV_READ_OPT_IN]: "1" };
  assert.equal(kvMode({ ...all, VERCEL_ENV: "preview" }), "off");
  assert.equal(kvMode({ VERCEL_ENV: "preview" }), "off");
});

test("kvMode: development and unset are off, and read-only only with the exact opt-in and the read-only token", () => {
  const ro = { KV_REST_API_URL: "https://kv.invalid", KV_REST_API_READ_ONLY_TOKEN: "t-ro" };
  assert.equal(kvMode({ VERCEL_ENV: "development" }), "off");
  assert.equal(kvMode({}), "off");
  assert.equal(kvMode({ ...ro }), "off", "no opt-in");
  assert.equal(kvMode({ ...ro, [KV_READ_OPT_IN]: "1" }), "read-only");
  assert.equal(kvMode({ ...ro, VERCEL_ENV: "development", [KV_READ_OPT_IN]: "1" }), "read-only");
  assert.equal(kvMode({ ...ro, [KV_READ_OPT_IN]: "true" }), "off");
  assert.equal(kvMode({ KV_REST_API_URL: "https://kv.invalid", [KV_READ_OPT_IN]: "1" }), "off", "no read-only token");
  assert.equal(kvMode({ KV_REST_API_READ_ONLY_TOKEN: "t-ro", [KV_READ_OPT_IN]: "1" }), "off", "no url");
  // A read-write token alone never gives a local run write access.
  assert.equal(kvMode({ KV_REST_API_URL: "https://kv.invalid", KV_REST_API_TOKEN: "t-rw", [KV_READ_OPT_IN]: "1" }), "off");
});

test("kvMode: the fixture switch with an allowed environment is off even in production", () => {
  assert.equal(kvMode({ ...PROD, HAVADIS_FIXTURE_EDITION: "1", HAVADIS_FIXTURE_LOCAL: "1" }), "off");
});

test("key names", () => {
  assert.equal(KV_NAMESPACE, "prod:v1");
  assert.equal(KV_HEALTH_KEY, "prod:v1:health");
  assert.equal(kvItemsKey("krebs"), "prod:v1:items:krebs");
});

// ---- a counting in-memory client ----

type FakeOpts = {
  failHgetall?: unknown;
  failMget?: unknown;
  failWrite?: unknown;
  hgetallResult?: unknown;
  mgetResult?: unknown;
};

function fakeKv(opts: FakeOpts = {}) {
  const hash = new Map<string, string>();
  const strings = new Map<string, string>();
  const calls: string[] = [];
  const mgetKeys: string[][] = [];
  const hgetallKeys: string[] = [];
  const client: KvClient = {
    async hgetall(key) {
      calls.push("hgetall");
      hgetallKeys.push(key);
      if (opts.failHgetall) throw opts.failHgetall;
      if ("hgetallResult" in opts) return opts.hgetallResult;
      return [...hash].flat();
    },
    async mget(...keys) {
      calls.push("mget");
      mgetKeys.push(keys);
      if (opts.failMget) throw opts.failMget;
      if ("mgetResult" in opts) return opts.mgetResult;
      return keys.map((k) => strings.get(k) ?? null);
    },
    async hset(_key, fields) {
      calls.push("hset");
      if (opts.failWrite) throw opts.failWrite;
      for (const [f, v] of Object.entries(fields)) hash.set(f, v);
      return Object.keys(fields).length;
    },
    async mset(entries) {
      calls.push("mset");
      if (opts.failWrite) throw opts.failWrite;
      for (const [k, v] of Object.entries(entries)) strings.set(k, v);
      return "OK";
    },
  };
  return { client, calls, hash, strings, mgetKeys, hgetallKeys };
}

const never = (() => {
  throw new Error("makeClient must not be called");
}) as never;

function okOutcome(articles: ReturnType<typeof makeArticle>[], etag: string | null = null): FetchOutcome {
  return {
    kind: "ok",
    status: 200,
    articles,
    itemCount: articles.length,
    newestItemAt: articles.length ? Date.parse(articles[0].publishedAt) : null,
    etag,
    lastModified: null,
    durationMs: 1,
  };
}

function manySources(n: number, tierOf: (i: number) => "P0" | "P3"): SourceConfig[] {
  return Array.from({ length: n }, (_, i) =>
    makeSource({ id: `bulk-${n}-${i}`, url: `https://h${i}.test/feed.xml`, pollTier: tierOf(i) })
  );
}

/** Scripted upstream: by source index, a mix of ok, 304 and error. */
function scriptedFetch(sources: SourceConfig[], run: () => number) {
  return async (s: SourceConfig): Promise<FetchOutcome> => {
    const i = sources.indexOf(s);
    if (i % 5 === 2) return { kind: "error", reason: "server-error", status: 503, retryAfterMs: null, durationMs: 1 };
    if (run() > 1 && i % 5 === 1) return { kind: "not-modified", status: 304, durationMs: 1 };
    return okOutcome([makeArticle({ title: `item ${s.id}`, url: `https://fixture.test/${s.id}`, publishedAt: hoursAgo(1) })], `"e-${i}"`);
  };
}

// ---- off mode ----

test("createStore off never builds a client and loads null with 0 commands", async () => {
  const store = createStore({ ...PROD, VERCEL_ENV: "preview" }, never);
  assert.equal(await store.load(["a", "b"]), null);
  await store.save({ health: new Map(), items: new Map() });
  assert.equal(store.commands(), 0);
  assert.equal(store.writable, false);
  for (const env of [{}, { VERCEL_ENV: "preview" }, { VERCEL_ENV: "development" }]) {
    const s = createStore(env, never);
    assert.equal(await s.load(["a"]), null);
    assert.equal(s.commands(), 0);
  }
});

test("production with a missing variable builds no client and logs one fixed config line", async () => {
  const warn = mock.method(console, "warn", () => {});
  const store = createStore({ VERCEL_ENV: "production", KV_REST_API_URL: "https://kv.invalid" }, never);
  assert.equal(await store.load(["a"]), null);
  assert.equal(store.commands(), 0);
  assert.deepEqual(warn.mock.calls.map((c) => c.arguments), [['kv {"op":"config","class":"unconfigured"}']]);
});

// ---- command count (SRC-11) ----

for (const n of [51, 120]) {
  test(`a regeneration issues at most 4 commands at ${n} sources and commands() equals the client's count`, async () => {
    const sources = manySources(n, (i) => (i % 2 === 0 ? "P0" : "P3"));
    const fake = fakeKv();
    const store = createStore(PROD, () => fake.client);
    let run = 0;
    const fetchFeed = scriptedFetch(sources, () => run);
    const deltas: number[] = [];
    for (const at of [NOW, NOW + 2 * HOUR, NOW + 4 * HOUR]) {
      run++;
      const before = fake.calls.length;
      const result = await runIngest(sources, at, { fetchFeed: fetchFeed as never, store, emit: () => {} });
      deltas.push(fake.calls.length - before);
      assert.equal(result.views.length, n);
      assert.equal(store.commands(), fake.calls.length);
    }
    assert.ok(deltas.every((d) => d >= 2 && d <= 4), `deltas ${deltas}`);
    assert.equal(deltas[0], 4, "first run reads twice and writes twice");
    assert.equal(fake.mgetKeys[0].length, n, "one MGET covers every source");
    assert.deepEqual(fake.hgetallKeys.filter((k) => k !== KV_HEALTH_KEY), []);
  });
}

test("an all-skipped regeneration issues exactly hgetall and mget", async () => {
  const sources = manySources(10, () => "P3");
  const fake = fakeKv();
  const store = createStore(PROD, () => fake.client);
  const fetchFeed = async (s: SourceConfig) =>
    okOutcome([makeArticle({ title: `item ${s.id}`, url: `https://fixture.test/${s.id}`, publishedAt: hoursAgo(1) })]);
  await runIngest(sources, NOW, { fetchFeed: fetchFeed as never, store, emit: () => {} });
  fake.calls.length = 0;
  const lines: string[] = [];
  const second = await runIngest(sources, NOW + HOUR, { fetchFeed: never, store, emit: (l) => lines.push(l) });
  assert.deepEqual([...fake.calls].sort(), ["hgetall", "mget"]);
  assert.equal(second.counts.skipped, 10, "stored state parsed back for every source");
  assert.deepEqual(lines, ['ingest {"ok":0,"notModified":0,"skipped":10,"error":0}']);
});

test("save skips an empty write set and sends only the non-empty command", async () => {
  const fake = fakeKv();
  const store = createStore(PROD, () => fake.client);
  await store.load(["a"]);
  fake.calls.length = 0;
  await store.save({ health: new Map(), items: new Map() });
  assert.deepEqual(fake.calls, []);
  const rec: HealthRecord = { okAt: 1, newestItemAt: null, gapMs: null, fails: 0, firstFailAt: null, reason: null, nextAt: 2, checkedAt: 1, fullAt: null };
  await store.save({ health: new Map([["a", rec]]), items: new Map() });
  assert.deepEqual(fake.calls, ["hset"]);
});

test("read-only mode never writes", async () => {
  const sources = manySources(6, () => "P0");
  const fake = fakeKv();
  const made: Array<{ url: string; token: string }> = [];
  const store = createStore(
    { KV_REST_API_URL: "https://kv.invalid", KV_REST_API_TOKEN: "t-rw", KV_REST_API_READ_ONLY_TOKEN: "t-ro", [KV_READ_OPT_IN]: "1" },
    (cfg) => {
      made.push(cfg);
      return fake.client;
    }
  );
  assert.equal(store.writable, false);
  await runIngest(sources, NOW, { fetchFeed: scriptedFetch(sources, () => 1) as never, store, emit: () => {} });
  await store.save({ health: new Map(), items: new Map([["x", { v: 1, etag: null, lastModified: null, fetchedAt: 1, items: [] }]]) });
  assert.deepEqual(fake.calls, ["hgetall", "mget"]);
  assert.deepEqual(made.map((m) => m.token), ["t-ro"], "the read-only token, never the read-write one");
});

// ---- fail open (SRC-14) ----

for (const which of ["failHgetall", "failMget"] as const) {
  test(`${which}: null snapshot, at most 2 calls, 0 writes, every source fetched and Unknown`, async () => {
    mock.method(console, "warn", () => {});
    const sources = manySources(8, () => "P3");
    const fake = fakeKv({ [which]: Object.assign(new Error("boom"), { name: "TimeoutError" }) });
    const store = createStore(PROD, () => fake.client);
    let fetched = 0;
    const fetchFeed = async (s: SourceConfig) => {
      fetched++;
      return okOutcome([makeArticle({ title: `t ${s.id}`, url: `https://fixture.test/${s.id}`, publishedAt: hoursAgo(1) })]);
    };
    const result = await runIngest(sources, NOW, { fetchFeed: fetchFeed as never, store, emit: () => {} });
    assert.equal(fetched, 8);
    assert.ok(fake.calls.length <= 2);
    assert.equal(fake.calls.filter((c) => c === "hset" || c === "mset").length, 0);
    assert.deepEqual(new Set(result.views.map((v) => v.status)), new Set(["unknown"]));
    assert.equal(result.articles.length, 8);
  });
}

test("repeated KV-down regenerations write nothing; when KV returns the next run loads and saves normally", async () => {
  mock.method(console, "warn", () => {});
  const sources = manySources(4, () => "P0");
  const fake = fakeKv({ failHgetall: new Error("down") });
  const store = createStore(PROD, () => fake.client);
  const fetchFeed = scriptedFetch(sources, () => 1) as never;
  for (let i = 0; i < 3; i++) {
    const r = await runIngest(sources, NOW + i * HOUR, { fetchFeed, store, emit: () => {} });
    assert.ok(r.views.every((v) => v.status === "unknown"));
  }
  assert.equal(fake.hash.size + fake.strings.size, 0);
  const healthy = fakeKv();
  const back = createStore(PROD, () => healthy.client);
  await runIngest(sources, NOW + 3 * HOUR, { fetchFeed, store: back, emit: () => {} });
  assert.deepEqual(healthy.calls, ["hgetall", "mget", "hset", "mset"]);
});

test("a failed write is logged as the write class and the run still returns", async () => {
  const warn = mock.method(console, "warn", () => {});
  const sources = manySources(3, () => "P0");
  const fake = fakeKv({ failWrite: new TypeError("fetch failed") });
  const store = createStore(PROD, () => fake.client);
  const result = await runIngest(sources, NOW, { fetchFeed: scriptedFetch(sources, () => 1) as never, store, emit: () => {} });
  assert.equal(result.views.length, 3);
  assert.deepEqual(warn.mock.calls.map((c) => c.arguments), [['kv {"op":"write","class":"network"}']]);
});

// ---- parsing ----

const REC: HealthRecord = { okAt: 5, newestItemAt: null, gapMs: null, fails: 0, firstFailAt: null, reason: null, nextAt: 9, checkedAt: 5, fullAt: null };
const ITEMS: ItemsRecord = {
  v: 1,
  etag: '"x"',
  lastModified: null,
  fetchedAt: 5,
  items: [{ title: "t", url: "https://fixture.test/a", publishedAt: hoursAgo(1), summary: "", mentionedCves: [] }],
};

test("the flat HGETALL array pairs as field and value; MGET pairs by index", async () => {
  const ids = ["a", "b", "c"];
  const fake = fakeKv({
    hgetallResult: ["a", serializeHealthRecord(REC), "b", "not json", "c"],
    mgetResult: [serializeItemsRecord(ITEMS), null, serializeItemsRecord({ ...ITEMS, etag: '"c"' })],
  });
  const snap = await createStore(PROD, () => fake.client).load(ids);
  assert.ok(snap);
  assert.deepEqual([...snap.health.keys()], ["a"], "invalid value and a trailing odd element give no state");
  assert.deepEqual([...snap.items.keys()], ["a", "c"]);
  assert.equal(snap.items.get("c")?.etag, '"c"');
  assert.deepEqual(fake.mgetKeys[0], ids.map(kvItemsKey), "requested order");
});

for (const [label, hgetallResult] of [["empty array", []], ["null", null]] as const) {
  test(`an HGETALL of ${label} and null MGET entries mean no stored state`, async () => {
    const fake = fakeKv({ hgetallResult, mgetResult: [null, null] });
    const snap = await createStore(PROD, () => fake.client).load(["a", "b"]);
    assert.ok(snap);
    assert.equal(snap.health.size, 0);
    assert.equal(snap.items.size, 0);
  });
}

test("a load with no ids skips MGET", async () => {
  const fake = fakeKv();
  const snap = await createStore(PROD, () => fake.client).load([]);
  assert.ok(snap);
  assert.deepEqual(fake.calls, ["hgetall"]);
});

test("fields for ids outside the requested set are ignored", async () => {
  const fake = fakeKv({ hgetallResult: ["gone", serializeHealthRecord(REC), "a", serializeHealthRecord(REC)], mgetResult: [null] });
  const snap = await createStore(PROD, () => fake.client).load(["a"]);
  assert.deepEqual([...(snap?.health.keys() ?? [])], ["a"]);
});

// ---- no-leak (T-23-24) ----

test("an UpstashError whose message carries a feed title never reaches the console", async () => {
  const sinks = (["warn", "info", "error", "log"] as const).map((m) => mock.method(console, m, () => {}));
  const err = Object.assign(new Error('Command failed: MSET {"title":"SENTINEL-TITLE-1234"}'), { name: "UpstashError" });
  const fake = fakeKv({ failHgetall: err });
  const store = createStore(PROD, () => fake.client);
  assert.equal(await store.load(["a"]), null);
  const printed = sinks.flatMap((s) => s.mock.calls.map((c) => c.arguments));
  assert.ok(printed.every((args) => args.every((a) => !String(a).includes("SENTINEL-TITLE-1234"))));
  assert.deepEqual(printed, [['kv {"op":"read","class":"other"}']]);
});

test("classifyKvError goes by error name only", () => {
  assert.equal(classifyKvError(Object.assign(new Error("x"), { name: "TimeoutError" })), "timeout");
  assert.equal(classifyKvError(Object.assign(new Error("x"), { name: "AbortError" })), "timeout");
  assert.equal(classifyKvError(new TypeError("fetch failed")), "network");
  assert.equal(classifyKvError(Object.assign(new Error("x"), { name: "UpstashError" })), "other");
  assert.equal(classifyKvError("a string"), "other");
  assert.equal(classifyKvError(null), "other");
});

// ---- source scan ----

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf-8" })
    .filter((f) => /\.(ts|tsx|mts|js|mjs)$/.test(f))
    .map((f) => join(dir, f));
}

test("only src/lib/state/kv.ts imports @upstash/redis, and it carries the pinned client options", () => {
  const importer = /(from\s+|import\s*\(\s*|require\s*\(\s*)["']@upstash\/redis/;
  const importers = sourceFiles("src")
    .filter((f) => importer.test(readFileSync(f, "utf-8")))
    .map((f) => f.split("\\").join("/"));
  assert.deepEqual(importers, ["src/lib/state/kv.ts"]);
  const kv = readFileSync("src/lib/state/kv.ts", "utf-8");
  for (const needle of [
    "retry: false",
    "signal: () => AbortSignal.timeout(1500)",
    "automaticDeserialization: false",
    "enableTelemetry: false",
  ]) {
    assert.ok(kv.includes(needle), needle);
  }
  assert.ok(!kv.includes(".message"), "kv.ts never reads an error message");
  assert.ok(!kv.includes("pipeline(") && !kv.includes("multi("), "no pipeline or multi: each costs an extra command");
});
