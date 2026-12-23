import { test, mock, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CVE_KV_TIMEOUT_MS,
  KV_CVE_CURSOR_KEY,
  KV_CVE_EPSS_CHECK_KEY,
  KV_CVE_EPSS_KEY,
  KV_HEALTH_KEY,
  KV_HIST_META_KEY,
  KV_KEV_CHECK_KEY,
  KV_KEV_KEY,
  KV_NAMESPACE,
  KV_READ_OPT_IN,
  classifyKvError,
  createStore,
  kvCveDayKey,
  kvItemsKey,
  kvMode,
  type KvClient,
  type KvCollectorClient,
  type KvHistoryClient,
} from "./kv.ts";
import { runIngest } from "../ingest/runIngest.ts";
import type { FetchOutcome } from "../ingest/outcome.ts";
import type { HealthRecord } from "../ingest/health.ts";
import { NULL_STORE, parseHealthRecord, serializeHealthRecord, serializeItemsRecord, type ItemsRecord, type Store } from "./store.ts";
import { makeArticle, makeSource } from "../../../test/fixtures/makeArticle.ts";
import type { SourceConfig } from "../types.ts";
import { buildEdition, clusterArticles, composeFrontPage } from "../pipeline/getFrontPage.ts";
import { recordHistory } from "../history/record-history.ts";
import { loadGoldenJson } from "../../../test/fixtures/golden/golden.ts";
import type { EnrichmentSnapshot } from "../types.ts";
import { historyDays, serializeMeta } from "../history/record.ts";
import { historyLine } from "../history/marks.ts";
import { formatUtcDay } from "../formatUtcTime.ts";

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

test("kvMode: the fixture switch with an allowed environment is off outside production and refused in production", () => {
  assert.equal(kvMode({ VERCEL_ENV: "preview", HAVADIS_FIXTURE_EDITION: "1", HAVADIS_FIXTURE_LOCAL: "1" }), "off");
  // MOB-01 (Phase 27): a production build can never carry the fixture edition, so the guard throws.
  assert.throws(() => kvMode({ ...PROD, HAVADIS_FIXTURE_EDITION: "1", HAVADIS_FIXTURE_LOCAL: "1" }), {
    message: /HAVADIS_FIXTURE_EDITION=1 is honoured only/,
  });
});

test("key names", () => {
  assert.equal(KV_NAMESPACE, "prod:v1");
  assert.equal(KV_HEALTH_KEY, "prod:v1:health");
  assert.equal(kvItemsKey("krebs"), "prod:v1:items:krebs");
  assert.equal(KV_KEV_KEY, "prod:v1:kev");
  assert.equal(KV_KEV_CHECK_KEY, "prod:v1:kev:chk");
});

// ---- a counting in-memory client ----

type FakeOpts = {
  failHgetall?: unknown;
  failMget?: unknown;
  failWrite?: unknown;
  failMset?: unknown;
  hgetallResult?: unknown;
  mgetResult?: unknown;
  /** Rejects every history command (setnx, hmget, hsetex and a history hset). */
  failHistory?: unknown;
  hmgetResult?: unknown;
  /** Fields per HSCAN page (default: all in one page). */
  hscanPage?: number;
  /** Replaces every HSCAN reply. */
  hscanResult?: unknown;
  /** Rejects every HSCAN. */
  failHscan?: unknown;
  /** Rejects every collector SET; a number rejects only from that SET on (1-based). */
  failSet?: unknown;
  failSetFrom?: number;
};

function fakeKv(opts: FakeOpts = {}) {
  const hash = new Map<string, string>();
  const strings = new Map<string, string>();
  const calls: string[] = [];
  const mgetKeys: string[][] = [];
  const hgetallKeys: string[] = [];
  const hscanCounts: number[] = [];
  // History keys (`prod:v1:h:*`) are real hashes, one per key; the health hash above ignores its key.
  const hashes = new Map<string, Map<string, string>>();
  const ttls = new Map<string, number>();
  const sets: [string, number | null][] = [];
  const isHist = (key: string) => key.startsWith(`${KV_NAMESPACE}:h:`);
  const client: KvClient & KvHistoryClient & KvCollectorClient = {
    async hgetall(key) {
      calls.push("hgetall");
      hgetallKeys.push(key);
      if (opts.failHgetall) throw opts.failHgetall;
      if ("hgetallResult" in opts) return opts.hgetallResult;
      if (isHist(key)) return hashes.has(key) ? [...hashes.get(key)!].flat() : null;
      return [...hash].flat();
    },
    async setnx(key, value) {
      calls.push("setnx");
      if (opts.failHistory) throw opts.failHistory;
      if (strings.has(key)) return null;
      strings.set(key, value);
      return "OK";
    },
    async hmget(key, ...fields) {
      calls.push("hmget");
      if (opts.failHistory) throw opts.failHistory;
      if ("hmgetResult" in opts) return opts.hmgetResult;
      return fields.map((f) => hashes.get(key)?.get(f) ?? null);
    },
    async hsetex(key, ttlSeconds, fields) {
      calls.push("hsetex");
      if (opts.failHistory) throw opts.failHistory;
      const h = hashes.get(key) ?? new Map<string, string>();
      for (const [f, v] of Object.entries(fields)) {
        h.set(f, v);
        ttls.set(`${key}#${f}`, ttlSeconds);
      }
      hashes.set(key, h);
      return 1;
    },
    async hscan(key, cursor, count) {
      calls.push("hscan");
      hscanCounts.push(count);
      if (opts.failHscan) throw opts.failHscan;
      if ("hscanResult" in opts) return opts.hscanResult;
      const flat = [...(hashes.get(key) ?? new Map<string, string>())].flat();
      const start = Number(cursor);
      const size = (opts.hscanPage ?? Infinity) * 2;
      const next = start + size;
      return [next >= flat.length ? "0" : String(next), flat.slice(start, next)];
    },
    async set(key, value, ttlSeconds) {
      calls.push("set");
      sets.push([key, ttlSeconds]);
      if (opts.failSet && sets.length >= (opts.failSetFrom ?? 1)) throw opts.failSet;
      strings.set(key, value);
      return "OK";
    },
    async mget(...keys) {
      calls.push("mget");
      mgetKeys.push(keys);
      if (opts.failMget) throw opts.failMget;
      if ("mgetResult" in opts) return opts.mgetResult;
      return keys.map((k) => strings.get(k) ?? null);
    },
    async hset(key, fields) {
      calls.push("hset");
      if (opts.failWrite) throw opts.failWrite;
      if (isHist(key)) {
        if (opts.failHistory) throw opts.failHistory;
        const h = hashes.get(key) ?? new Map<string, string>();
        for (const [f, v] of Object.entries(fields)) h.set(f, v);
        hashes.set(key, h);
        return Object.keys(fields).length;
      }
      for (const [f, v] of Object.entries(fields)) hash.set(f, v);
      return Object.keys(fields).length;
    },
    async mset(entries) {
      calls.push("mset");
      if (opts.failWrite) throw opts.failWrite;
      if (opts.failMset) throw opts.failMset;
      for (const [k, v] of Object.entries(entries)) strings.set(k, v);
      return "OK";
    },
  };
  return { client, calls, hash, strings, mgetKeys, hgetallKeys, hashes, ttls, hscanCounts, sets };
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
  assert.deepEqual(made.map((m) => m.token), ["t-ro", "t-ro"], "the read-only token for both clients, never the read-write one");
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
  assert.deepEqual(healthy.calls, ["hgetall", "mget", "mset", "hset"]);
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

// ---- read boundary (CR-01, WR-04, WR-06) ----

const oneArticle = () => makeArticle({ title: "fresh", url: "https://fixture.test/fresh", publishedAt: hoursAgo(1) });

test("CR-01: a stored health record with times of 1e300 is no state, so the source is fetched, healthy, and its record is overwritten", async () => {
  const source = makeSource({ id: "a", pollTier: "P3" });
  const fake = fakeKv();
  fake.hash.set("a", serializeHealthRecord({ ...REC, okAt: 1e300, nextAt: 1e300 }));
  fake.strings.set(kvItemsKey("a"), serializeItemsRecord(ITEMS));
  const store = createStore(PROD, () => fake.client);
  const validators: unknown[] = [];
  const fetchFeed = async (_s: SourceConfig, v: unknown) => {
    validators.push(v);
    return okOutcome([oneArticle()]);
  };
  const r = await runIngest([source], NOW, { fetchFeed: fetchFeed as never, store, emit: () => {} });
  assert.deepEqual(validators, [null], "fetched once, unconditionally");
  assert.deepEqual(r.articles.map((a) => a.title), ["fresh"]);
  assert.equal(r.views[0].status, "healthy");
  assert.deepEqual(r.counts, { ok: 1, notModified: 0, skipped: 0, error: 0 });
  assert.equal(parseHealthRecord(fake.hash.get("a") ?? "")?.okAt, NOW, "the bad record is overwritten");
});

test("WR-06: an HGETALL reply that is a plain object takes the KV-down path with one fixed line and no writes", async () => {
  const warn = mock.method(console, "warn", () => {});
  const sources = manySources(3, () => "P0");
  const fake = fakeKv({ hgetallResult: { [sources[0].id]: serializeHealthRecord(REC) } });
  const store = createStore(PROD, () => fake.client);
  let fetched = 0;
  const fetchFeed = async (s: SourceConfig) => {
    fetched++;
    return okOutcome([makeArticle({ title: `t ${s.id}`, url: `https://fixture.test/${s.id}`, publishedAt: hoursAgo(1) })]);
  };
  const r = await runIngest(sources, NOW, { fetchFeed: fetchFeed as never, store, emit: () => {} });
  assert.equal(fetched, 3);
  assert.deepEqual(new Set(r.views.map((v) => v.status)), new Set(["unknown"]));
  assert.equal(fake.calls.filter((c) => c === "hset" || c === "mset").length, 0);
  assert.deepEqual(warn.mock.calls.map((c) => c.arguments), [['kv {"op":"read","class":"other"}']]);
});

test("WR-04: a client that cannot be built is the KV-down store with one fixed config line; the sentinel never reaches the console", async () => {
  const sinks = (["warn", "info", "error", "log"] as const).map((m) => mock.method(console, m, () => {}));
  const makeClient = () => {
    throw Object.assign(new Error("Invalid URL SENTINEL-URL-https://secret.test/x"), { name: "UrlError" });
  };
  let store!: Store;
  assert.doesNotThrow(() => {
    store = createStore(PROD, makeClient);
  });
  assert.equal(store.writable, false);
  assert.equal(await store.load(["a"]), null);
  assert.equal(store.commands(), 0);
  const sources = manySources(3, () => "P0");
  let fetched = 0;
  const fetchFeed = async (s: SourceConfig) => {
    fetched++;
    return okOutcome([makeArticle({ title: `t ${s.id}`, url: `https://fixture.test/${s.id}`, publishedAt: hoursAgo(1) })]);
  };
  const r = await runIngest(sources, NOW, { fetchFeed: fetchFeed as never, store, emit: () => {} });
  assert.equal(fetched, 3);
  assert.deepEqual(new Set(r.views.map((v) => v.status)), new Set(["unknown"]));
  const printed = sinks.flatMap((s) => s.mock.calls.map((c) => c.arguments));
  assert.ok(printed.every((args) => args.every((a) => !String(a).includes("SENTINEL-URL"))));
  assert.deepEqual(printed, [['kv {"op":"config","class":"other"}']]);
});

test("save writes items first and health second, so health never lands without its items", async () => {
  const fake = fakeKv();
  const store = createStore(PROD, () => fake.client);
  await store.save({ health: new Map([["a", REC]]), items: new Map([["a", ITEMS]]) });
  assert.deepEqual(fake.calls, ["mset", "hset"]);
});

test("a failed items write sends no health write, logs one write line, and the run still returns every view", async () => {
  const warn = mock.method(console, "warn", () => {});
  const sources = manySources(3, () => "P0");
  const fake = fakeKv({ failMset: new TypeError("fetch failed") });
  const store = createStore(PROD, () => fake.client);
  const result = await runIngest(sources, NOW, { fetchFeed: scriptedFetch(sources, () => 1) as never, store, emit: () => {} });
  assert.equal(result.views.length, 3);
  assert.deepEqual(fake.calls, ["hgetall", "mget", "mset"], "hset never follows a failed mset");
  assert.equal(fake.hash.size, 0);
  assert.deepEqual(warn.mock.calls.map((c) => c.arguments), [['kv {"op":"write","class":"network"}']]);
});

test("a health-only save sends hset alone", async () => {
  const fake = fakeKv();
  const store = createStore(PROD, () => fake.client);
  await store.save({ health: new Map([["a", REC]]), items: new Map() });
  assert.deepEqual(fake.calls, ["hset"]);
});

test("SDK pin: the real 1.41.0 client with automaticDeserialization false returns HGETALL as a flat array and MGET as an array", async () => {
  const sent: string[] = [];
  mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as unknown[];
    // The SDK sends HGETALL on its own and auto-pipelines MGET as a one-command pipeline.
    const piped = Array.isArray(body[0]);
    const cmd = String(piped ? (body[0] as unknown[])[0] : body[0]).toLowerCase();
    sent.push(cmd);
    const result = cmd === "hgetall" ? ["a", serializeHealthRecord(REC)] : [serializeItemsRecord(ITEMS)];
    return new Response(JSON.stringify(piped ? [{ result }] : { result }), { status: 200, headers: { "content-type": "application/json" } });
  });
  const store = createStore(PROD);
  const snap = await store.load(["a"]);
  assert.ok(snap);
  assert.deepEqual(snap.health.get("a"), REC);
  assert.deepEqual(snap.items.get("a"), ITEMS);
  assert.deepEqual(sent.sort(), ["hgetall", "mget"], "exactly two requests");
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
    "signal: () => AbortSignal.timeout(timeoutMs ?? 1500)",
    "automaticDeserialization: false",
    "enableTelemetry: false",
  ]) {
    assert.ok(kv.includes(needle), needle);
  }
  assert.ok(!kv.includes(".message"), "kv.ts never reads an error message");
  assert.ok(!kv.includes("pipeline(") && !kv.includes("multi("), "no pipeline or multi: each costs an extra command");
});

// ---- the generic two-call seam (ENR-10) ----

test("getMany: one MGET for any number of keys, a string or null per key, counted by commands()", async () => {
  const fake = fakeKv();
  fake.strings.set("prod:v1:kev", "{}");
  const store = createStore(PROD, () => fake.client);
  assert.deepEqual(await store.getMany(["prod:v1:kev", "prod:v1:kev:chk"]), ["{}", null]);
  assert.deepEqual(fake.calls, ["mget"]);
  assert.equal(store.commands(), 1);
});

test("getMany([]) issues no command", async () => {
  const fake = fakeKv();
  const store = createStore(PROD, () => fake.client);
  assert.deepEqual(await store.getMany([]), []);
  assert.deepEqual(fake.calls, []);
  assert.equal(store.commands(), 0);
});

test("getMany: a non-string entry reads as null and a non-array reply is KV-down", async () => {
  mock.method(console, "warn", () => {});
  const odd = fakeKv({ mgetResult: [42, { a: 1 }, "ok"] });
  assert.deepEqual(await createStore(PROD, () => odd.client).getMany(["a", "b", "c"]), [null, null, "ok"]);
  const bad = fakeKv({ mgetResult: "nope" });
  assert.equal(await createStore(PROD, () => bad.client).getMany(["a"]), null);
});

test("getMany: a failing MGET logs the operation and class only, never the message, and returns null", async () => {
  const warn = mock.method(console, "warn", () => {});
  const fake = fakeKv({ failMget: Object.assign(new Error("secret https://kv.invalid/token"), { name: "TimeoutError" }) });
  const store = createStore(PROD, () => fake.client);
  assert.equal(await store.getMany(["a"]), null);
  assert.equal(warn.mock.calls.length, 1);
  assert.equal(warn.mock.calls[0].arguments[0], 'kv {"op":"mget","class":"timeout"}');
});

test("setMany: one MSET, writing the entries", async () => {
  const fake = fakeKv();
  const store = createStore(PROD, () => fake.client);
  await store.setMany({ "prod:v1:kev": "a", "prod:v1:kev:chk": "b" });
  assert.deepEqual(fake.calls, ["mset"]);
  assert.equal(fake.strings.get("prod:v1:kev:chk"), "b");
  assert.equal(store.commands(), 1);
});

test("setMany: an empty object issues no command, and a read-only store never writes", async () => {
  const fake = fakeKv();
  const rw = createStore(PROD, () => fake.client);
  await rw.setMany({});
  assert.deepEqual(fake.calls, []);
  const ro = createStore(
    { KV_REST_API_URL: "https://kv.invalid", KV_REST_API_READ_ONLY_TOKEN: "t-ro", [KV_READ_OPT_IN]: "1" },
    () => fake.client
  );
  assert.equal(ro.writable, false);
  await ro.setMany({ "prod:v1:kev": "a" });
  assert.deepEqual(fake.calls, []);
});

test("setMany: a failing MSET logs the class only and resolves", async () => {
  const warn = mock.method(console, "warn", () => {});
  const fake = fakeKv({ failMset: Object.assign(new Error("body {title}"), { name: "TypeError" }) });
  const store = createStore(PROD, () => fake.client);
  await store.setMany({ "prod:v1:kev": "secret feed text" });
  assert.equal(warn.mock.calls.length, 1);
  assert.equal(warn.mock.calls[0].arguments[0], 'kv {"op":"mset","class":"network"}');
});

// ---- change history (Phase 31, layout hash-hsetex) ----

const HIST_NOW = Date.parse("2026-12-21T12:00:00.000Z");
const histStory = (n: number) =>
  makeArticle({ title: `Relay flaw CVE-2026-4000${n} exploited`, url: `https://hist.test/story-${n}`, publishedAt: new Date(HIST_NOW - HOUR).toISOString() });
const offline = (async () => {
  throw new Error("offline");
}) as never;

test("tracer: two production regenerations through buildEdition record one baseline and the second edition reads it back (HIST-06, D-17)", async () => {
  const fake = fakeKv();
  const articles = [histStory(1), histStory(2)];

  const first = await buildEdition(articles, HIST_NOW, createStore(PROD, () => fake.client), { fetcher: offline });
  assert.deepEqual(first.history, { status: "ok", baselineAt: new Date(HIST_NOW).toISOString() });
  assert.deepEqual(first.changes, []);
  assert.equal(fake.strings.get(KV_HIST_META_KEY), serializeMeta(HIST_NOW));
  assert.equal(fake.calls.filter((c) => c === "setnx").length, 1);

  const second = await buildEdition(articles, HIST_NOW + HOUR, createStore(PROD, () => fake.client), { fetcher: offline });
  assert.equal(second.history.baselineAt, new Date(HIST_NOW).toISOString(), "the first baselineAt is kept");
  assert.equal(fake.calls.filter((c) => c === "setnx").length, 1, "no second baseline write");
  assert.equal(historyLine(second.history).text, `History since ${formatUtcDay(new Date(HIST_NOW).toISOString())}`);

  const none = await buildEdition(articles, HIST_NOW, NULL_STORE, { fetcher: offline });
  assert.equal(none.history.status, "unavailable");
});

test("a client with only the four existing methods makes history unavailable with zero commands", async () => {
  const calls: string[] = [];
  const client: KvClient = {
    hgetall: async () => (calls.push("hgetall"), null),
    mget: async () => (calls.push("mget"), []),
    hset: async () => (calls.push("hset"), 0),
    mset: async () => (calls.push("mset"), "OK"),
  };
  const store = createStore(PROD, () => client);
  assert.equal(await store.history.read({ stories: [], cves: [], days: ["20261221"] }), null);
  assert.equal(await store.history.commitMeta("x"), false);
  assert.deepEqual(calls, []);
  assert.equal(store.commands(), 0);
});

// ---- history failure handling (D-16, T-31-05, T-31-06, T-31-08) ----

const SID_A = "AAAAAAAAAAAA";
const SID_B = "BBBBBBBBBBBB";
const DAYS = ["20261221", "20261220", "20261219", "20261218"];
const timeoutError = Object.assign(new Error("secret https://kv.invalid feed title"), { name: "TimeoutError" });

function warnSpy() {
  const lines: string[] = [];
  mock.method(console, "warn", (line: unknown) => void lines.push(String(line)));
  return lines;
}

test("history failure: read sends the hash-hsetex commands and returns aligned arrays (a)", async () => {
  const fake = fakeKv();
  fake.hashes.set(`${KV_NAMESPACE}:h:i`, new Map([[SID_B, "state-b"]]));
  fake.hashes.set(`${KV_NAMESPACE}:h:ev:20261220`, new Map([["e1", "ev-1"]]));
  fake.strings.set(KV_HIST_META_KEY, "meta");
  const store = createStore(PROD, () => fake.client);
  const read = await store.history.read({ stories: [SID_A, SID_B], cves: ["CVE-2026-40001"], days: DAYS });
  assert.deepEqual(read, { meta: "meta", stories: [null, "state-b"], cves: [null], events: ["ev-1"] });
  assert.deepEqual([...fake.calls].sort(), ["hgetall", "hgetall", "hgetall", "hgetall", "hmget", "hmget", "mget"]);
  assert.equal(store.commands(), 7);

  const empty = fakeKv();
  const none = await createStore(PROD, () => empty.client).history.read({ stories: [], cves: [], days: DAYS });
  assert.deepEqual(none, { meta: null, stories: [], cves: [], events: [] });
  assert.ok(!empty.calls.includes("hmget"), "no HMGET for an empty list");
});

test("history failure: a TimeoutError resolves null and logs exactly the fixed timeout line (b)", async () => {
  const lines = warnSpy();
  const store = createStore(PROD, () => fakeKv({ failHistory: timeoutError }).client);
  assert.equal(await store.history.read({ stories: [SID_A], cves: [], days: DAYS }), null);
  assert.deepEqual(lines, ['kv {"op":"history","class":"timeout"}']);
});

test("history failure: a malformed reply resolves null and logs class other; a null bucket has no events (c)", async () => {
  for (const opts of [
    { mgetResult: "nope" },
    { mgetResult: [] },
    { hmgetResult: { [SID_A]: "x" } },
    { hmgetResult: ["a", "b"] },
    { hgetallResult: "nope" },
    { hgetallResult: { f: "v" } },
  ]) {
    const lines = warnSpy();
    const store = createStore(PROD, () => fakeKv(opts).client);
    assert.equal(await store.history.read({ stories: [SID_A], cves: [], days: DAYS }), null, JSON.stringify(opts));
    assert.deepEqual(lines, ['kv {"op":"history","class":"other"}'], JSON.stringify(opts));
    mock.restoreAll();
  }
  const fresh = createStore(PROD, () => fakeKv({ hgetallResult: null }).client);
  assert.deepEqual((await fresh.history.read({ stories: [], cves: [], days: DAYS }))?.events, []);
});

test("history failure: an invalid id or day never reaches the client (d)", async () => {
  for (const q of [
    { stories: ["short"], cves: [], days: DAYS },
    { stories: [SID_A], cves: ["cve-2026-1"], days: DAYS },
    { stories: [SID_A], cves: [], days: ["2026-12-21"] },
    { stories: ["a:b:c:d:e:f:g"], cves: [], days: DAYS },
  ]) {
    const fake = fakeKv();
    const store = createStore(PROD, () => fake.client);
    assert.equal(await store.history.read(q), null);
    assert.deepEqual(fake.calls, []);
    assert.equal(store.commands(), 0);
  }
});

test("history failure: commitMeta sends setnx, treats an NX no-op as success, and reports a rejection (g)", async () => {
  const fake = fakeKv();
  const store = createStore(PROD, () => fake.client);
  assert.equal(await store.history.commitMeta("first"), true);
  assert.equal(await store.history.commitMeta("second"), true, "an NX reply that set nothing is still success");
  assert.equal(fake.strings.get(KV_HIST_META_KEY), "first");
  assert.deepEqual(fake.calls, ["setnx", "setnx"]);

  const lines = warnSpy();
  const down = createStore(PROD, () => fakeKv({ failHistory: timeoutError }).client);
  assert.equal(await down.history.commitMeta("x"), false);
  assert.deepEqual(lines, ['kv {"op":"history","class":"timeout"}']);
  mock.restoreAll();

  const ro = fakeKv();
  const readOnly = createStore(
    { KV_REST_API_URL: "https://kv.invalid", KV_REST_API_READ_ONLY_TOKEN: "t-ro", [KV_READ_OPT_IN]: "1" },
    () => ro.client
  );
  assert.equal(await readOnly.history.commitMeta("x"), false);
  assert.deepEqual(ro.calls, []);
});

// ---- history writes (HIST-04, D-13, D-15) ----

const EVENT_DAY = "20261221";
const readOnlyEnv = { KV_REST_API_URL: "https://kv.invalid", KV_REST_API_READ_ONLY_TOKEN: "t-ro", [KV_READ_OPT_IN]: "1" };

test("commitEvents sends one hsetex with the 91-day TTL on every field of the day bucket (WR-01)", async () => {
  const fake = fakeKv();
  const store = createStore(PROD, () => fake.client);
  assert.equal(await store.history.commitEvents(EVENT_DAY, { e1: "v1", e2: "v2" }), true);
  assert.deepEqual(fake.calls, ["hsetex"]);
  const key = `${KV_NAMESPACE}:h:ev:${EVENT_DAY}`;
  assert.deepEqual([...fake.hashes.get(key)!], [["e1", "v1"], ["e2", "v2"]]);
  assert.equal(fake.ttls.get(`${key}#e1`), 7_862_400);
  assert.equal(fake.ttls.get(`${key}#e2`), 7_862_400);
  assert.equal(store.commands(), 1);
});

test("commitEvents: a failed hsetex resolves false and logs one line; an empty map sends nothing", async () => {
  const lines = warnSpy();
  const failing = fakeKv({ failHistory: timeoutError });
  assert.equal(await createStore(PROD, () => failing.client).history.commitEvents(EVENT_DAY, { e1: "v1" }), false);
  assert.deepEqual(failing.calls, ["hsetex"]);
  assert.deepEqual(lines, ['kv {"op":"history","class":"timeout"}']);

  const empty = fakeKv();
  assert.equal(await createStore(PROD, () => empty.client).history.commitEvents(EVENT_DAY, {}), true);
  assert.deepEqual(empty.calls, []);
});

test("commitEvents: read-only mode and an invalid day send nothing and resolve false", async () => {
  const ro = fakeKv();
  assert.equal(await createStore(readOnlyEnv, () => ro.client).history.commitEvents(EVENT_DAY, { e1: "v1" }), false);
  assert.deepEqual(ro.calls, []);
  const bad = fakeKv();
  assert.equal(await createStore(PROD, () => bad.client).history.commitEvents("2026-12-21", { e1: "v1" }), false);
  assert.deepEqual(bad.calls, []);
});

test("commitState sends one hsetex per non-empty hash with the 90-day TTL", async () => {
  const fake = fakeKv();
  const store = createStore(PROD, () => fake.client);
  assert.equal(await store.history.commitState(EVENT_DAY, { stories: { [SID_A]: "s" }, cves: { "CVE-2026-40001": "c" } }), true);
  assert.deepEqual(fake.calls, ["hsetex", "hsetex"]);
  assert.equal(fake.ttls.get(`${KV_NAMESPACE}:h:i#${SID_A}`), 7_776_000);
  assert.equal(fake.ttls.get(`${KV_NAMESPACE}:h:c#CVE-2026-40001`), 7_776_000);
  assert.equal(fake.hashes.get(`${KV_NAMESPACE}:h:i`)!.get(SID_A), "s");

  const onlyCves = fakeKv();
  assert.equal(await createStore(PROD, () => onlyCves.client).history.commitState(EVENT_DAY, { stories: {}, cves: { "CVE-2026-40001": "c" } }), true);
  assert.deepEqual(onlyCves.calls, ["hsetex"]);
  const nothing = fakeKv();
  assert.equal(await createStore(PROD, () => nothing.client).history.commitState(EVENT_DAY, { stories: {}, cves: {} }), true);
  assert.deepEqual(nothing.calls, []);
});

test("commitState resolves false when a command rejects, and false with zero commands when read-only or given an invalid id", async () => {
  const lines = warnSpy();
  const down = fakeKv({ failHistory: timeoutError });
  assert.equal(await createStore(PROD, () => down.client).history.commitState(EVENT_DAY, { stories: { [SID_A]: "s" }, cves: {} }), false);
  assert.deepEqual(lines, ['kv {"op":"history","class":"timeout"}']);

  const ro = fakeKv();
  assert.equal(await createStore(readOnlyEnv, () => ro.client).history.commitState(EVENT_DAY, { stories: { [SID_A]: "s" }, cves: {} }), false);
  assert.deepEqual(ro.calls, []);

  const invalid: { stories: Record<string, string>; cves: Record<string, string> }[] = [
    { stories: { short: "s" }, cves: {} },
    { stories: { [SID_A]: "s" }, cves: { "not-a-cve": "c" } },
  ];
  for (const w of invalid) {
    const bad = fakeKv();
    assert.equal(await createStore(PROD, () => bad.client).history.commitState(EVENT_DAY, w), false);
    assert.deepEqual(bad.calls, [], "validation runs before the first command");
  }
  const badDay = fakeKv();
  assert.equal(await createStore(PROD, () => badDay.client).history.commitState("x", { stories: { [SID_A]: "s" }, cves: {} }), false);
  assert.deepEqual(badDay.calls, []);
});

// ---- history dump for the maintainer export (HIST-04, D-14) ----

const CVE_A = "CVE-2026-40001";
const CVE_B = "CVE-2026-40002";

function seedDump(fake: ReturnType<typeof fakeKv>) {
  fake.strings.set(KV_HIST_META_KEY, "meta-raw");
  fake.hashes.set(`${KV_NAMESPACE}:h:i`, new Map([[SID_A, "sa"], [SID_B, "sb"], ["CCCCCCCCCCCC", "sc"]]));
  fake.hashes.set(`${KV_NAMESPACE}:h:c`, new Map([[CVE_A, "ca"], [CVE_B, "cb"]]));
  fake.hashes.set(`${KV_NAMESPACE}:h:ev:20261221`, new Map([["e1", "ev1"], ["e2", "ev2"]]));
  fake.hashes.set(`${KV_NAMESPACE}:h:ev:20261219`, new Map([["e3", "ev3"]]));
}

test("dump: read-only mode lists every record with HSCAN pages and omits absent day buckets (HIST-04, D-14)", async () => {
  const fake = fakeKv({ hscanPage: 2 });
  seedDump(fake);
  const store = createStore(readOnlyEnv, () => fake.client);
  assert.equal(store.writable, false);
  const dump = await store.history.dump(DAYS.slice(0, 3));
  assert.deepEqual(dump, {
    meta: "meta-raw",
    stories: { [SID_A]: "sa", [SID_B]: "sb", CCCCCCCCCCCC: "sc" },
    cves: { [CVE_A]: "ca", [CVE_B]: "cb" },
    events: { "20261221": { e1: "ev1", e2: "ev2" }, "20261219": { e3: "ev3" } },
  });
  // meta, 2 story pages, 1 CVE page, 3 day buckets: reads only, none of them writes.
  assert.deepEqual([...fake.calls].sort(), ["hgetall", "hgetall", "hgetall", "hscan", "hscan", "hscan", "mget"]);
  assert.deepEqual(fake.hscanCounts, [1000, 1000, 1000]);
  assert.equal(store.commands(), 7);
});

test("dump: day buckets are read one at a time, never in parallel (WR-07)", async () => {
  const fake = fakeKv();
  seedDump(fake);
  const hgetall = fake.client.hgetall.bind(fake.client);
  let inFlight = 0;
  let maxInFlight = 0;
  const client = {
    ...fake.client,
    hgetall: async (key: string) => {
      maxInFlight = Math.max(maxInFlight, ++inFlight);
      await new Promise((r) => setTimeout(r, 1));
      try { return await hgetall(key); } finally { inFlight--; }
    },
  };
  assert.ok(await createStore(readOnlyEnv, () => client).history.dump(DAYS.slice(0, 3)));
  assert.equal(maxInFlight, 1);
});

test("dump: an empty store gives empty records; a numeric 0 cursor ends the scan", async () => {
  const empty = fakeKv();
  assert.deepEqual(await createStore(readOnlyEnv, () => empty.client).history.dump(["20261221"]), { meta: null, stories: {}, cves: {}, events: {} });
  const numeric = fakeKv({ hscanResult: [0, ["f", "v"]] });
  const dump = await createStore(readOnlyEnv, () => numeric.client).history.dump([]);
  assert.deepEqual(dump?.stories, { f: "v" });
  assert.equal(numeric.calls.filter((c) => c === "hscan").length, 2, "one page per hash");
});

test("dump: a rejected command, a malformed reply or an invalid day resolves null and logs one fixed line (D-14, T-31-21)", async () => {
  const cases: [string, FakeOpts, string[]][] = [
    ["hscan rejects", { failHscan: timeoutError }, ["20261221"]],
    ["hgetall rejects", { failHgetall: timeoutError }, ["20261221"]],
    ["mget rejects", { failMget: timeoutError }, ["20261221"]],
    ["hscan not a pair", { hscanResult: "nope" }, ["20261221"]],
    ["hscan no field list", { hscanResult: ["0"] }, ["20261221"]],
    ["hscan odd pair list", { hscanResult: ["0", ["a"]] }, ["20261221"]],
    ["hscan non-string pair", { hscanResult: ["0", ["a", 1]] }, ["20261221"]],
    ["hscan bad cursor", { hscanResult: [{}, []] }, ["20261221"]],
    ["mget not an array", { mgetResult: "nope" }, ["20261221"]],
    ["bucket not an array", { hgetallResult: "nope" }, ["20261221"]],
    ["bucket odd length", { hgetallResult: ["a"] }, ["20261221"]],
    ["invalid day", {}, ["2026-12-21"]],
  ];
  for (const [name, opts, days] of cases) {
    const lines = warnSpy();
    const fake = fakeKv(opts);
    assert.equal(await createStore(readOnlyEnv, () => fake.client).history.dump(days), null, name);
    assert.equal(lines.length, 1, name);
    assert.match(lines[0], /^kv \{"op":"history","class":"(timeout|network|other)"\}$/, name);
    mock.restoreAll();
  }
  const sent = fakeKv();
  await createStore(readOnlyEnv, () => sent.client).history.dump(["2026-12-21"]);
  assert.deepEqual(sent.calls, [], "an invalid day is rejected before the first command");
});

test("dump: a cursor that never returns to 0 stops after 10,000 iterations with null (T-31-21)", async () => {
  const lines = warnSpy();
  const fake = fakeKv({ hscanResult: ["7", []] });
  assert.equal(await createStore(readOnlyEnv, () => fake.client).history.dump([]), null);
  assert.equal(fake.calls.filter((c) => c === "hscan").length, 10_000);
  assert.deepEqual(lines, ['kv {"op":"history","class":"other"}']);
});

test("dump: a client without the history methods resolves null with zero commands", async () => {
  const client: KvClient = { hgetall: async () => null, mget: async () => [], hset: async () => 0, mset: async () => "OK" };
  const store = createStore(readOnlyEnv, () => client);
  assert.equal(await store.history.dump(["20261221"]), null);
  assert.equal(store.commands(), 0);
});

test("command bound (HIST-04): 150 stories and 100 CVEs cost the commands recorded in the storage decision note", async () => {
  const stories = Array.from({ length: 150 }, (_, i) => `S${String(i).padStart(11, "0")}`);
  const cves = Array.from({ length: 100 }, (_, i) => `CVE-2026-${String(50000 + i)}`);
  const fake = fakeKv();
  const store = createStore(PROD, () => fake.client);
  const before = () => store.commands();

  let at = before();
  assert.ok(await store.history.read({ stories, cves, days: historyDays(HIST_NOW) }));
  assert.equal(before() - at, 7, "read: MGET, HMGET x2, HGETALL x4 days");

  at = before();
  const w = { stories: Object.fromEntries(stories.map((id) => [id, "s"])), cves: Object.fromEntries(cves.map((id) => [id, "c"])) };
  assert.equal(await store.history.commitState("20261221", w), true);
  assert.equal(before() - at, 2, "commitState: one HSETEX per hash");

  at = before();
  assert.equal(await store.history.commitEvents("20261221", { e1: "v1", e2: "v2", e3: "v3" }), true);
  assert.equal(before() - at, 1, "commitEvents: one HSETEX (WR-01)");
});

test("budget re-run (D-19, D-24): the stand-in high-volume day stays under every 60% tripwire", async (t) => {
  // Stand-in for the Phase 32 Patch Tuesday fixture: the recorded real day of 2026-12-05 with its recorded signals.
  const golden = loadGoldenJson("./real-2026-12-05.json");
  const record = JSON.parse(
    readFileSync(new URL("../../../test/fixtures/importance/signals-2026-12-05.json", import.meta.url), "utf8")
  ) as { enrichment: EnrichmentSnapshot };
  // shortcut: the capture kept titles only, so subject CVEs ride in summary (same as criticalShare.test.ts)
  const rows = golden.rows.map((row) => ({ ...row, summary: row.cves.join(" ") }));
  const now = Date.parse(golden.now);
  const fake = fakeKv();
  const store = createStore(PROD, () => fake.client);

  const run = async (at: number, only: typeof rows) => {
    const prepared = clusterArticles(only, at);
    const composed = composeFrontPage(only, at, record.enrichment, prepared);
    const result = await recordHistory(store, at, { stories: composed.articles, detected: prepared.detected, byCve: record.enrichment.byCve });
    assert.equal(result.history.status, "ok");
    return { composed, result };
  };
  const eventCount = () => [...fake.hashes].filter(([k]) => k.includes(":h:ev:")).reduce((n, [, h]) => n + h.size, 0);

  await run(now - 24 * HOUR, rows.filter((r) => Date.parse(r.publishedAt) <= now - 24 * HOUR));
  let at = store.commands();
  const day = await run(now, rows);
  const cmdDay = store.commands() - at;
  const events = eventCount();
  const editionBytes = Buffer.byteLength(JSON.stringify({ ...day.composed, ...day.result }), "utf-8");
  at = store.commands();
  const replayAt = now + 900_000;
  const replay = await run(replayAt, rows);
  const cmdReplay = store.commands() - at;

  const q = {
    stories: [...new Set(replay.composed.articles.flatMap((a) => a.memberIds))],
    cves: [...new Set(replay.composed.articles.flatMap((a) => a.cves))],
    days: historyDays(replayAt),
  };
  const read = await store.history.read(q);
  assert.ok(read);
  const readBytes = [read.meta, ...read.stories, ...read.cves, ...read.events].reduce((n, v) => n + (v === null ? 0 : Buffer.byteLength(v, "utf-8")), 0);

  const REGEN = 3_795; // 126.5 a day x 30, platform-budget.md
  const writeUnits = Math.ceil(editionBytes / 8_192);
  const kvMonth = (6 + cmdDay) * REGEN;
  const rcWritesMonth = writeUnits * REGEN;
  const bandwidthMonth = (162_000 + readBytes) * REGEN;
  t.diagnostic(
    `budget-rerun ${JSON.stringify({
      stories: q.stories.length,
      cves: q.cves.length,
      editionBytes,
      writeUnits,
      cmdDay,
      cmdReplay,
      events,
      readBytes,
      kvMonth,
      rcWritesMonth,
      bandwidthMonthMB: Math.round(bandwidthMonth / 1e6),
    })}`
  );
  assert.ok(kvMonth <= 300_000, "Upstash commands are over the 60% tripwire");
  assert.ok(rcWritesMonth <= 120_000, "Runtime Cache writes are over the 60% tripwire");
  assert.ok(bandwidthMonth <= 6_000_000_000, "Upstash bandwidth is over the 60% tripwire");
});

// ---- the CVE collector seam (Phase 32, D-23) ----

test("collector keys: fixed names, and a day that is not 8 digits never becomes part of a key", () => {
  assert.deepEqual([KV_CVE_CURSOR_KEY, KV_CVE_EPSS_KEY, KV_CVE_EPSS_CHECK_KEY], ["prod:v1:v:cur", "prod:v1:v:epss", "prod:v1:v:epss:chk"]);
  assert.equal(kvCveDayKey("20261223"), "prod:v1:v:j:20261223");
  for (const bad of ["", "2026-12-23", "2026122", "202612233", "../x", "20261223\n", "2026122a"]) {
    assert.throws(() => kvCveDayKey(bad), /invalid CVE day/, JSON.stringify(bad));
  }
});

test("collector: the second client gets the long timeout, the first keeps the default", () => {
  const cfgs: unknown[] = [];
  const fake = fakeKv();
  createStore(PROD, (cfg) => {
    cfgs.push(cfg);
    return fake.client;
  });
  assert.equal(cfgs.length, 2);
  assert.equal((cfgs[0] as { timeoutMs?: number }).timeoutMs, undefined);
  assert.equal((cfgs[1] as { timeoutMs?: number }).timeoutMs, CVE_KV_TIMEOUT_MS);
});

test("collector.get is one counted MGET and null on any failure", async () => {
  const fake = fakeKv();
  fake.strings.set("a", "1");
  const store = createStore(PROD, () => fake.client);
  assert.deepEqual(await store.collector.get(["a", "b"]), ["1", null]);
  assert.deepEqual(fake.calls, ["mget"]);
  assert.equal(store.commands(), 1);
  assert.deepEqual(await store.collector.get([]), []);
  assert.equal(store.commands(), 1, "no keys, no command");

  const warn = mock.method(console, "warn", () => {});
  const down = fakeKv({ failMget: Object.assign(new Error("SENTINEL-https://secret.test"), { name: "TimeoutError" }) });
  assert.equal(await createStore(PROD, () => down.client).collector.get(["a"]), null);
  const odd = fakeKv({ mgetResult: "nope" });
  assert.equal(await createStore(PROD, () => odd.client).collector.get(["a"]), null);
  assert.deepEqual(warn.mock.calls.map((c) => c.arguments), [
    ['kv {"op":"collector","class":"timeout"}'],
    ['kv {"op":"collector","class":"other"}'],
  ]);
});

test("collector.put sends one SET per write in order, EX only with a ttl, and counts each", async () => {
  const fake = fakeKv();
  const store = createStore(PROD, () => fake.client);
  const ok = await store.collector.put([
    { key: "x1", value: "v1", ttlSeconds: 60 },
    { key: "x2", value: "v2", ttlSeconds: null },
  ]);
  assert.equal(ok, true);
  assert.deepEqual(fake.sets, [["x1", 60], ["x2", null]]);
  assert.equal(store.commands(), 2);
});

test("collector.put stops at the first failure, so the cursor written last never lands without its rows", async () => {
  const warn = mock.method(console, "warn", () => {});
  const fake = fakeKv({ failSet: Object.assign(new Error("SENTINEL"), { name: "TypeError" }), failSetFrom: 2 });
  const store = createStore(PROD, () => fake.client);
  const ok = await store.collector.put([
    { key: "blob", value: "1", ttlSeconds: 10 },
    { key: "blob2", value: "2", ttlSeconds: 10 },
    { key: KV_CVE_CURSOR_KEY, value: "3", ttlSeconds: null },
  ]);
  assert.equal(ok, false);
  assert.deepEqual(fake.sets.map(([k]) => k), ["blob", "blob2"], "the cursor SET is never sent");
  assert.equal(fake.strings.has(KV_CVE_CURSOR_KEY), false);
  assert.deepEqual(warn.mock.calls.map((c) => c.arguments), [['kv {"op":"collector","class":"network"}']]);
});

test("collector.put sends nothing unless the store is writable; reads still work read-only", async () => {
  const fake = fakeKv();
  fake.strings.set("a", "1");
  const store = createStore(
    { VERCEL_ENV: "development", KV_REST_API_URL: "https://kv.invalid", KV_REST_API_READ_ONLY_TOKEN: "t-ro", [KV_READ_OPT_IN]: "1" },
    () => fake.client
  );
  assert.equal(await store.collector.put([{ key: "k", value: "v", ttlSeconds: null }]), false);
  assert.deepEqual(fake.sets, []);
  assert.deepEqual(await store.collector.get(["a"]), ["1"]);
  assert.equal(await NULL_STORE.collector.put([{ key: "k", value: "v", ttlSeconds: null }]), false);
  assert.equal(await NULL_STORE.collector.get(["a"]), null);
});

test("collector: a client without set cannot write, and a second client that cannot be built is the null seam", async () => {
  const noSet: KvClient = { ...fakeKv().client, set: undefined };
  const store = createStore(PROD, () => noSet);
  assert.equal(await store.collector.put([{ key: "k", value: "v", ttlSeconds: null }]), false);

  const warn = mock.method(console, "warn", () => {});
  const fake = fakeKv();
  let built = 0;
  const flaky = createStore(PROD, () => {
    if (++built === 2) throw new Error("SENTINEL-https://secret.test");
    return fake.client;
  });
  assert.equal(await flaky.collector.get(["a"]), null);
  assert.equal(await flaky.collector.put([{ key: "k", value: "v", ttlSeconds: null }]), false);
  assert.deepEqual(warn.mock.calls.map((c) => c.arguments), [['kv {"op":"config","class":"other"}']]);
});
