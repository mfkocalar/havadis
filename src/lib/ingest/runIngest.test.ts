import { test, after } from "node:test";
import assert from "node:assert/strict";
import { runIngest } from "./runIngest.ts";
import type { FetchOutcome } from "./outcome.ts";
import { startHostileServer } from "../../../test/fixtures/hostileRedirectServer.ts";
import { makeArticle, makeSource } from "../../../test/fixtures/makeArticle.ts";
import type { SourceConfig } from "../types.ts";
import { composeFrontPage } from "../pipeline/getFrontPage.ts";
import type { HealthRecord } from "./health.ts";
import { NULL_STORE, type ItemsRecord, type Store } from "../state/store.ts";

/**
 * runIngest records one structured outcome per enabled source and composes
 * the windowed articles, one Unknown view per source and one integer-only
 * `ingest` line (SRC-10, SRC-14, D-12). Hermetic: fetchFeed is injected.
 */

const NOW = Date.parse("2026-09-23T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const hoursAgo = (h: number) => new Date(NOW - h * HOUR).toISOString();

function okOutcome(articles: ReturnType<typeof makeArticle>[]): FetchOutcome {
  return {
    kind: "ok",
    status: 200,
    articles,
    itemCount: articles.length,
    newestItemAt: null,
    etag: null,
    lastModified: null,
    durationMs: 1,
  };
}

test("one ok, one not-modified, one error and one rejection: windowed articles only, Unknown views in input order, one integer-only line", async () => {
  const sources: SourceConfig[] = ["ok", "same", "bad", "throws"].map((id) =>
    makeSource({ id, sourceType: "news" })
  );
  const fresh = makeArticle({ title: "fresh one", url: "https://fixture.test/fresh-1", publishedAt: hoursAgo(1) });
  const fresh2 = makeArticle({ title: "fresh two", url: "https://fixture.test/fresh-2", publishedAt: hoursAgo(2) });
  const prior = makeArticle({ title: "prior", url: "https://fixture.test/prior", publishedAt: hoursAgo(120) });
  const old = makeArticle({ title: "too old", url: "https://fixture.test/old", publishedAt: hoursAgo(500) });
  const error: FetchOutcome = {
    kind: "error",
    reason: "server-error",
    status: 503,
    retryAfterMs: null,
    durationMs: 2,
  };
  const fetchFeed = async (source: SourceConfig): Promise<FetchOutcome> => {
    if (source.id === "ok") return okOutcome([fresh, old, prior, fresh2]);
    if (source.id === "same") return { kind: "not-modified", status: 304, durationMs: 1 };
    if (source.id === "bad") return error;
    throw new Error("simulated rejection with upstream text https://secret.test/x");
  };
  const lines: string[] = [];

  const result = await runIngest(sources, NOW, { fetchFeed, emit: (l) => lines.push(l) });

  assert.deepEqual(result.archive.map(a => a.title), ["prior"]);
  assert.deepEqual(result.articles.map((a) => a.title).sort(), ["fresh one", "fresh two"]);
  assert.deepEqual(
    result.views.map((v) => [v.id, v.status]),
    sources.map((s) => [s.id, "unknown"])
  );
  assert.deepEqual(result.counts, { ok: 1, notModified: 1, skipped: 0, error: 2 });
  assert.deepEqual(lines, ['ingest {"ok":1,"notModified":1,"skipped":0,"error":2}']);
  assert.deepEqual(Object.keys(error).sort(), ["durationMs", "kind", "reason", "retryAfterMs", "status"]);
});

test("an emit that throws does not change the result", async () => {
  const sources = [makeSource({ id: "a" })];
  const fetchFeed = async (): Promise<FetchOutcome> => okOutcome([]);
  const result = await runIngest(sources, NOW, {
    fetchFeed,
    emit: () => {
      throw new Error("log sink down");
    },
  });
  assert.deepEqual(result.counts, { ok: 1, notModified: 0, skipped: 0, error: 0 });
  assert.equal(result.views.length, 1);
});

// ---- store seam: tracer (SRC-11, SRC-12, SRC-14) ----

/** A Map-backed store that counts its calls; `commands()` is loads plus saves. */
function fakeStore(opts: { failLoad?: boolean } = {}) {
  const health = new Map<string, HealthRecord>();
  const items = new Map<string, ItemsRecord>();
  let loads = 0;
  const saved: Array<{ health: string[]; items: string[] }> = [];
  const store: Store = {
    ...NULL_STORE,
    async load() {
      loads++;
      if (opts.failLoad) throw new Error("kv down https://secret.test/x");
      return { health: new Map(health), items: new Map(items) };
    },
    async save(w) {
      saved.push({ health: [...w.health.keys()], items: [...w.items.keys()] });
      for (const [k, v] of w.health) health.set(k, v);
      for (const [k, v] of w.items) items.set(k, v);
    },
    commands: () => loads + saved.length,
    writable: true,
  };
  return { store, health, items, loads: () => loads, saved };
}

test("tracer: one P1 source is fetched, skipped, then fetched conditionally across three regenerations", async () => {
  const MIN = 60_000;
  const source = makeSource({ id: "p1", sourceType: "news", pollTier: "P1" });
  const a = makeArticle({ title: "fresh one", url: "https://fixture.test/t-1", publishedAt: hoursAgo(1) });
  const b = makeArticle({ title: "fresh two", url: "https://fixture.test/t-2", publishedAt: hoursAgo(2) });
  const calls: Array<{ validators: unknown }> = [];
  let mode: "ok" | "304" = "ok";
  const fetchFeed = async (_s: SourceConfig, validators: unknown): Promise<FetchOutcome> => {
    calls.push({ validators });
    if (mode === "304") return { kind: "not-modified", status: 304, durationMs: 1 };
    return { ...okOutcome([a, b]), newestItemAt: Date.parse(a.publishedAt), etag: '"a"' } as FetchOutcome;
  };
  const fs = fakeStore();
  const run = (now: number) => runIngest([source], now, { fetchFeed: fetchFeed as never, store: fs.store, emit: () => {} });
  const titles = (r: Awaited<ReturnType<typeof run>>) => r.articles.map((x) => x.title).sort();

  const r1 = await run(NOW);
  assert.deepEqual(titles(r1), ["fresh one", "fresh two"]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].validators, null, "no state: unconditional");
  assert.equal(r1.views[0].status, "healthy");
  assert.equal(r1.views[0].lastSuccessAt, new Date(NOW).toISOString());
  assert.deepEqual(fs.saved, [{ health: ["p1"], items: ["p1"] }]);

  const r2 = await run(NOW + 20 * MIN);
  assert.equal(calls.length, 1, "a P1 source is not fetched 20 minutes after a success");
  assert.deepEqual(titles(r2), ["fresh one", "fresh two"]);
  assert.deepEqual(r2.counts, { ok: 0, notModified: 0, skipped: 1, error: 0 });
  assert.equal(fs.saved.length, 1, "a run that fetched nothing saves nothing");

  mode = "304";
  const r3 = await run(NOW + 70 * MIN);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].validators, { etag: '"a"', lastModified: null });
  assert.deepEqual(titles(r3), ["fresh one", "fresh two"]);
  assert.deepEqual(r3.counts, { ok: 0, notModified: 1, skipped: 0, error: 0 });
  assert.deepEqual(fs.saved[1], { health: ["p1"], items: [] }, "a 304 saves health only");
  assert.equal(fs.loads(), 3, "exactly one load per regeneration");
});

test("a store whose load rejects gives the no-store result and saves nothing", async () => {
  const source = makeSource({ id: "p1", sourceType: "news" });
  const a = makeArticle({ title: "fresh", url: "https://fixture.test/t-9", publishedAt: hoursAgo(1) });
  const fs = fakeStore({ failLoad: true });
  const fetchFeed = async (): Promise<FetchOutcome> => okOutcome([a]);
  const r = await runIngest([source], NOW, { fetchFeed, store: fs.store, emit: () => {} });
  assert.deepEqual(r.articles.map((x) => x.title), ["fresh"]);
  assert.equal(r.views[0].status, "unknown");
  assert.deepEqual(r.counts, { ok: 1, notModified: 0, skipped: 0, error: 0 });
  assert.equal(fs.saved.length, 0);
});

// ---- store seam: scheduling, fallback and write discipline ----

const MINUTE = 60_000;

/** One P1 source with a scripted fetcher over a fake store; `at` advances the regeneration time. */
function harness(script: (call: number, validators: unknown) => FetchOutcome | "throw", over: { writable?: boolean; failSave?: boolean; titleExclude?: RegExp } = {}) {
  const source = makeSource({ id: "p1", name: "Registry One", tier: "Security Research", sourceType: "news", pollTier: "P1", titleExclude: over.titleExclude });
  const fs = fakeStore();
  if (over.writable === false) fs.store.writable = false;
  if (over.failSave) fs.store.save = async () => { throw new Error("save failed"); };
  const calls: unknown[] = [];
  const fetchFeed = async (_s: SourceConfig, validators: unknown): Promise<FetchOutcome> => {
    calls.push(validators);
    const r = script(calls.length, validators);
    if (r === "throw") throw new Error("boom");
    return r;
  };
  const run = (now: number) => runIngest([source], now, { fetchFeed: fetchFeed as never, store: fs.store, emit: () => {} });
  return { run, calls, fs, source };
}
// Articles as normalize builds them: source name, tier and type copied from the registry entry.
const asRegistry = { source: "Registry One", sourceTier: "Security Research", sourceType: "news" } as const;
const twoArticles = () => [
  makeArticle({ ...asRegistry, title: "stored one", url: "https://fixture.test/s-1", publishedAt: hoursAgo(1) }),
  makeArticle({ ...asRegistry, title: "stored two", url: "https://fixture.test/s-2", publishedAt: hoursAgo(2) }),
];
const ok200 = (articles: ReturnType<typeof makeArticle>[], etag: string | null = '"e"'): FetchOutcome =>
  ({ ...okOutcome(articles), newestItemAt: NOW - HOUR, etag } as FetchOutcome);
const e503: FetchOutcome = { kind: "error", reason: "server-error", status: 503, retryAfterMs: null, durationMs: 1 };
const nm: FetchOutcome = { kind: "not-modified", status: 304, durationMs: 1 };

// ---- titleExclude (Phase 24 D-07) ----
const SPONSORED = /^Sponsored:/;
const sponsoredAndReal = () => [
  makeArticle({ ...asRegistry, title: "Sponsored: Vendor interview", url: "https://fixture.test/sp-1", publishedAt: hoursAgo(1) }),
  makeArticle({ ...asRegistry, title: "Risky Bulletin: a real story", url: "https://fixture.test/sp-2", publishedAt: hoursAgo(2) }),
];

test("a titleExclude source contributes no matching title, and the composed page has the rest", async () => {
  const h = harness(() => ok200(sponsoredAndReal()), { titleExclude: SPONSORED });
  const r = await h.run(NOW);
  assert.deepEqual(r.articles.map((a) => a.title), ["Risky Bulletin: a real story"]);
  assert.equal(r.counts.ok, 1);
  assert.equal(composeFrontPage(r.articles, NOW).articles.length, 1);
});

test("the stored last-good path applies titleExclude too", async () => {
  const h = harness((n) => (n === 1 ? ok200(sponsoredAndReal()) : e503), { titleExclude: SPONSORED });
  await h.run(NOW);
  const r2 = await h.run(NOW + 70 * MINUTE);
  assert.deepEqual(r2.articles.map((a) => a.title), ["Risky Bulletin: a real story"]);
  assert.deepEqual(r2.counts, { ok: 0, notModified: 0, skipped: 0, error: 1 });
});

test("a batch whose every title is excluded is an ok fetch with zero articles, not invalid-feed", async () => {
  const all = sponsoredAndReal().map((a) => ({ ...a, title: `Sponsored: ${a.title}` }));
  const h = harness(() => ok200(all), { titleExclude: SPONSORED });
  const r = await h.run(NOW);
  assert.deepEqual(r.articles, []);
  assert.deepEqual(r.counts, { ok: 1, notModified: 0, skipped: 0, error: 0 });
});

test("a 304 with no stored items record triggers exactly one unconditional refetch and one outcome", async () => {
  const h = harness((n) => (n === 1 ? nm : ok200(twoArticles())));
  const r = await h.run(NOW);
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1], null, "the refetch is unconditional");
  assert.deepEqual(r.counts, { ok: 1, notModified: 0, skipped: 0, error: 0 });
  assert.equal(r.articles.length, 2);
  assert.equal(h.fs.items.size, 1);
});

test("a present items record whose list is empty is valid and keeps the source conditional", async () => {
  const h = harness((n) => (n === 1 ? ok200([], '"empty"') : nm));
  await h.run(NOW);
  const r = await h.run(NOW + 70 * MINUTE);
  assert.equal(h.calls.length, 2, "no refetch");
  assert.deepEqual(h.calls[1], { etag: '"empty"', lastModified: null });
  assert.deepEqual(r.counts, { ok: 0, notModified: 1, skipped: 0, error: 0 });
});

test("an error contributes the stored last-good items and the source is not fetched before its next time", async () => {
  const h = harness((n) => (n === 1 ? ok200(twoArticles()) : e503));
  await h.run(NOW);
  const r2 = await h.run(NOW + 70 * MINUTE);
  assert.deepEqual(r2.articles.map((a) => a.title).sort(), ["stored one", "stored two"]);
  assert.deepEqual(r2.counts, { ok: 0, notModified: 0, skipped: 0, error: 1 });
  assert.equal(r2.views[0].status, "backing-off");
  assert.equal(r2.views[0].reason, "server-error");
  const nextTry = Date.parse(r2.views[0].nextTryAt as string);
  assert.ok(nextTry > NOW + 70 * MINUTE);

  const early = await h.run(nextTry - 1);
  assert.equal(h.calls.length, 2, "one millisecond before nextAt is a skip (T-23-22)");
  assert.deepEqual(early.counts.skipped, 1);
  assert.equal(early.articles.length, 2, "a backing-off source keeps its last-good items");

  await h.run(nextTry);
  assert.equal(h.calls.length, 3, "exactly at nextAt it is fetched, and conditionally");
  assert.deepEqual(h.calls[2], { etag: '"e"', lastModified: null });
});

test("a failing source is never dropped: ten failures later it still has a view and a scheduled retry", async () => {
  const h = harness((n) => (n === 1 ? ok200(twoArticles()) : "throw"));
  let t = NOW;
  await h.run(t);
  let last = await h.run((t += 70 * MINUTE));
  for (let i = 0; i < 10; i++) {
    t = Date.parse(last.views[0].nextTryAt as string);
    last = await h.run(t);
  }
  assert.equal(last.views[0].status, "degraded");
  assert.ok(Date.parse(last.views[0].nextTryAt as string) > t);
  assert.equal(last.counts.error, 1, "it is still fetched and counted every time it is due");
});

test("a stored record is re-windowed at the current time: only items that aged out drop", async () => {
  const h = harness((n) => (n === 1 ? ok200(twoArticles()) : nm));
  const r1 = await h.run(NOW);
  const r2 = await h.run(NOW + 70 * MINUTE);
  assert.deepEqual(r2.articles, r1.articles, "same articles while still in window");
  const far = await h.run(NOW + 60 * 24 * HOUR);
  assert.deepEqual(far.articles, [], "items older than the lookback are gone");
  assert.equal(far.views[0].lastSuccessAt, new Date(NOW + 60 * 24 * HOUR).toISOString(), "the 304 still counts as a success");
});

test("the edition composed from a 304 run equals the one from the 200 run that stored the record", async () => {
  const h = harness((n) => (n === 1 ? ok200(twoArticles()) : nm));
  const r1 = await h.run(NOW);
  const r2 = await h.run(NOW + 70 * MINUTE);
  const t = NOW + 70 * MINUTE;
  assert.deepEqual(composeFrontPage(r2.articles, t), composeFrontPage(r1.articles, t));
});

test("a forced full fetch: a record whose last unconditional fetch is older than 6 h is fetched without validators", async () => {
  const h = harness((n) => (n === 1 ? ok200(twoArticles()) : nm));
  await h.run(NOW);
  await h.run(NOW + 5 * 60 * MINUTE); // 304, conditional, fullAt stays at NOW
  assert.deepEqual(h.calls[1], { etag: '"e"', lastModified: null });
  const t = NOW + 6 * 60 * MINUTE + 1;
  await h.run(t);
  assert.equal(h.calls[2], null, "past 6 h the validators are not sent (T-23-19)");
});

test("a rejected fetch with a store is one error outcome that backs the source off", async () => {
  const h = harness(() => "throw");
  const r = await h.run(NOW);
  assert.deepEqual(r.counts, { ok: 0, notModified: 0, skipped: 0, error: 1 });
  assert.equal(r.views[0].status, "backing-off");
  assert.equal(r.views[0].reason, "other");
  assert.equal(h.fs.items.size, 0, "no items written for a failure");
  assert.equal(h.fs.health.size, 1);
});

test("writes: items only for 200, health only for fetched sources, never when the store is not writable, and a failed save changes nothing", async () => {
  const sources = ["a", "b"].map((id) => makeSource({ id, sourceType: "news", pollTier: "P1" }));
  const fs = fakeStore();
  const fetchFeed = async (s: SourceConfig): Promise<FetchOutcome> => (s.id === "a" ? ok200(twoArticles()) : e503);
  const r = await runIngest(sources, NOW, { fetchFeed: fetchFeed as never, store: fs.store, emit: () => {} });
  assert.deepEqual(fs.saved, [{ health: ["a", "b"], items: ["a"] }]);
  assert.equal(r.articles.length, 2);

  const ro = harness(() => ok200(twoArticles()), { writable: false });
  const roResult = await ro.run(NOW);
  assert.equal(ro.fs.saved.length, 0);
  assert.equal(roResult.views[0].status, "healthy", "a read-only store still drives views and scheduling");

  const bad = harness(() => ok200(twoArticles()), { failSave: true });
  const badResult = await bad.run(NOW);
  assert.equal(badResult.articles.length, 2);
  assert.equal(badResult.counts.ok, 1);
});

test("a source with a stored record but not due: the other source in the same run is still fetched", async () => {
  const sources = ["a", "b"].map((id) => makeSource({ id, sourceType: "news", pollTier: id === "a" ? "P3" : "P0" }));
  const fs = fakeStore();
  const fetched: string[] = [];
  const fetchFeed = async (s: SourceConfig): Promise<FetchOutcome> => {
    fetched.push(s.id);
    return ok200(twoArticles().map((a) => ({ ...a, url: `${a.url}-${s.id}`, title: `${a.title} ${s.id}` })));
  };
  const run = (now: number) => runIngest(sources, now, { fetchFeed: fetchFeed as never, store: fs.store, emit: () => {} });
  await run(NOW);
  const r = await run(NOW + 30 * MINUTE);
  assert.deepEqual(fetched, ["a", "b", "b"], "P3 skipped, P0 fetched every regeneration");
  assert.deepEqual(r.counts, { ok: 1, notModified: 0, skipped: 1, error: 0 });
  assert.equal(r.articles.length, 4, "the skipped source still contributes");
});

// ---- stored state is untrusted (CR-01, WR-01) ----

const storedRecord = (over: Partial<HealthRecord> = {}): HealthRecord => ({
  okAt: NOW - HOUR,
  newestItemAt: NOW - HOUR,
  gapMs: null,
  fails: 0,
  firstFailAt: null,
  reason: null,
  nextAt: NOW + HOUR,
  checkedAt: NOW - HOUR,
  fullAt: NOW - HOUR,
  ...over,
});
const storedItemsRecord = (): ItemsRecord => ({
  v: 1,
  etag: '"e"',
  lastModified: null,
  fetchedAt: NOW - HOUR,
  items: twoArticles().map((a) => ({ title: a.title, url: a.url, publishedAt: a.publishedAt, summary: a.summary, mentionedCves: a.mentionedCves })),
});
const POISONED = { okAt: 1e300, newestItemAt: 1e300, nextAt: 1e300 };

test("CR-01: a stored record whose view cannot be built counts as no state; a failing fetch still serves the stored items", async () => {
  const h = harness(() => e503);
  h.fs.health.set("p1", storedRecord(POISONED));
  h.fs.items.set("p1", storedItemsRecord());
  const r = await h.run(NOW);
  assert.deepEqual(h.calls, [null], "fetched once, unconditionally");
  assert.deepEqual(r.articles.map((a) => a.title).sort(), ["stored one", "stored two"]);
  assert.equal(r.views[0].status, "backing-off");
  assert.deepEqual(r.counts, { ok: 0, notModified: 0, skipped: 0, error: 1 });
  const saved = h.fs.health.get("p1") as HealthRecord;
  assert.equal(saved.okAt, null);
  assert.equal(saved.fails, 1);
  assert.ok(saved.nextAt <= NOW + 24 * HOUR);
});

test("CR-01: the same poisoned record with a 200 gives a healthy view, fresh articles and a saved okAt of now", async () => {
  const h = harness(() => ok200(twoArticles()));
  h.fs.health.set("p1", storedRecord(POISONED));
  h.fs.items.set("p1", storedItemsRecord());
  const r = await h.run(NOW);
  assert.equal(r.views[0].status, "healthy");
  assert.equal(r.articles.length, 2);
  assert.equal((h.fs.health.get("p1") as HealthRecord).okAt, NOW);
});

test("WR-01 cold start: a zero-failure record with no items record is fetched as a first run, writes its items, then waits for nextAt", async () => {
  const h = harness(() => ok200(twoArticles()));
  h.fs.health.set("p1", storedRecord());
  const r1 = await h.run(NOW);
  assert.deepEqual(h.calls, [null], "fetched once, unconditionally, although nextAt is an hour away");
  assert.deepEqual(r1.articles.map((a) => a.title).sort(), ["stored one", "stored two"]);
  assert.equal(h.fs.items.size, 1, "the cold-start 200 writes its items");
  assert.equal((h.fs.health.get("p1") as HealthRecord).okAt, NOW);
  const r2 = await h.run(NOW + 20 * MINUTE);
  assert.equal(h.calls.length, 1, "the exception heals itself: no second fetch before nextAt");
  assert.deepEqual(r2.articles.map((a) => a.title).sort(), ["stored one", "stored two"]);
  assert.deepEqual(r2.counts, { ok: 0, notModified: 0, skipped: 1, error: 0 });
});

test("WR-01: a 304 for a source with no stored items is an invalid-feed failure with backoff, written without items and not refetched", async () => {
  const h = harness(() => nm);
  const r = await h.run(NOW);
  assert.equal(h.calls.length, 2, "the request plus the one unconditional refetch");
  assert.deepEqual(r.counts, { ok: 0, notModified: 0, skipped: 0, error: 1 });
  const saved = h.fs.health.get("p1") as HealthRecord;
  assert.equal(saved.fails, 1);
  assert.equal(saved.reason, "invalid-feed");
  assert.ok(saved.nextAt >= NOW + 24 * MINUTE && saved.nextAt <= NOW + 36 * MINUTE, "30 min backoff, plus or minus 20%");
  assert.equal(h.fs.items.size, 0);
  assert.equal(r.views[0].status, "backing-off");
  const r2 = await h.run(NOW + 20 * MINUTE);
  assert.equal(h.calls.length, 2, "no new fetch before nextAt");
  assert.deepEqual(r2.counts, { ok: 0, notModified: 0, skipped: 1, error: 0 });
});

test("backoff kept (guard): a failing record without items is not fetched and contributes nothing", async () => {
  const h = harness(() => ok200(twoArticles()));
  h.fs.health.set("p1", storedRecord({ fails: 2, firstFailAt: NOW - HOUR, reason: "server-error" }));
  const r = await h.run(NOW);
  assert.equal(h.calls.length, 0);
  assert.deepEqual(r.articles, []);
  assert.deepEqual(r.counts, { ok: 0, notModified: 0, skipped: 1, error: 0 });
});

test("literal tier gate (guard): a zero-failure record with items is not fetched before nextAt and contributes its stored items", async () => {
  const h = harness(() => ok200(twoArticles()));
  h.fs.health.set("p1", storedRecord());
  h.fs.items.set("p1", storedItemsRecord());
  const r = await h.run(NOW);
  assert.equal(h.calls.length, 0);
  assert.deepEqual(r.articles.map((a) => a.title).sort(), ["stored one", "stored two"]);
  assert.deepEqual(r.counts, { ok: 0, notModified: 0, skipped: 1, error: 0 });
});

// ---- per-host limiter (T-23-17) ----

const tick = () => new Promise((resolve) => setImmediate(resolve));

/** A fetchFeed whose calls stay in flight until the test releases them. */
function gatedFetch() {
  const gates: Array<{ id: string; release: (o?: FetchOutcome) => void }> = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const fetchFeed = (source: SourceConfig) =>
    new Promise<FetchOutcome>((resolve) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      gates.push({
        id: source.id,
        release: (o = okOutcome([])) => {
          inFlight--;
          resolve(o);
        },
      });
    });
  return { fetchFeed, gates, max: () => maxInFlight };
}

test("four sources on one host never have more than 2 fetches in flight", async () => {
  const sources = [1, 2, 3, 4].map((n) => makeSource({ id: `one-${n}`, url: `https://one.test/feed-${n}.xml` }));
  const g = gatedFetch();
  const run = runIngest(sources, NOW, { fetchFeed: g.fetchFeed, emit: () => {} });

  await tick();
  assert.equal(g.gates.length, 2, "only two start at once");
  g.gates.shift()!.release();
  await tick();
  assert.equal(g.gates.length, 2, "a finished fetch lets the next one start");
  while (g.gates.length > 0) {
    g.gates.shift()!.release();
    await tick();
  }
  const result = await run;
  assert.equal(g.max(), 2);
  assert.equal(result.counts.ok, 4, "every source still yields exactly one outcome");
});

test("three sources on three hosts all start before any finishes", async () => {
  const sources = [1, 2, 3].map((n) => makeSource({ id: `h-${n}`, url: `https://host-${n}.test/feed.xml` }));
  const g = gatedFetch();
  const run = runIngest(sources, NOW, { fetchFeed: g.fetchFeed, emit: () => {} });
  await tick();
  assert.equal(g.gates.length, 3);
  g.gates.forEach((gate) => gate.release());
  assert.equal((await run).counts.ok, 3);
});

test("outcomes completing in reverse order still give views, articles and counts in registry order", async () => {
  const sources = ["a", "b", "c"].map((id) => makeSource({ id, url: `https://${id}.test/feed.xml` }));
  const g = gatedFetch();
  const run = runIngest(sources, NOW, { fetchFeed: g.fetchFeed, emit: () => {} });
  await tick();
  const art = (id: string) =>
    makeArticle({ title: `from ${id}`, url: `https://fixture.test/${id}`, publishedAt: hoursAgo(1) });
  for (const id of ["c", "b", "a"]) {
    g.gates.find((x) => x.id === id)!.release(okOutcome([art(id)]));
    await tick();
  }
  const result = await run;
  assert.deepEqual(result.views.map((v) => v.id), ["a", "b", "c"]);
  assert.deepEqual(result.articles.map((a) => a.title), ["from a", "from b", "from c"]);
});

test("ok + notModified + skipped + error equals the number of sources", async () => {
  const sources = [1, 2, 3, 4, 5].map((n) => makeSource({ id: `s-${n}`, url: "https://same.test/feed.xml" }));
  let n = 0;
  const fetchFeed = async (): Promise<FetchOutcome> => {
    n++;
    if (n % 3 === 0) throw new Error("boom");
    return n % 2 === 0 ? { kind: "not-modified", status: 304, durationMs: 0 } : okOutcome([]);
  };
  const { counts } = await runIngest(sources, NOW, { fetchFeed, emit: () => {} });
  assert.equal(counts.ok + counts.notModified + counts.skipped + counts.error, sources.length);
});

test("a source with an unparseable URL is one error outcome and never fails the run", async () => {
  const sources = [makeSource({ id: "bad", url: "not a url" }), makeSource({ id: "good" })];
  const fetchFeed = async (): Promise<FetchOutcome> => okOutcome([]);
  const { counts } = await runIngest(sources, NOW, { fetchFeed, emit: () => {} });
  assert.deepEqual(counts, { ok: 1, notModified: 0, skipped: 0, error: 1 });
});

// ---- failure isolation against real sockets (ported from fanOut.test.ts) ----

const server = await startHostileServer();
const serverB = await startHostileServer();
const serverC = await startHostileServer();
after(async () => {
  await server.close();
  await serverB.close();
  await serverC.close();
});

/** The hostile server's feeds are dated 2026-01-01T00:00Z, so this `now` keeps them in window. */
const FIXTURE_NOW = Date.parse("2026-01-01T06:00:00.000Z");

function fixtureSource(id: string, path: string, base = server.baseUrl): SourceConfig {
  return makeSource({ id, name: id, tier: "Security Research", url: `${base}${path}` });
}
const quiet = { emit: () => {} };

test("mixed health: two healthy sources among four broken ones yield exactly the healthy sources' articles", async () => {
  const sources = [
    fixtureSource("healthy-a", "/delayed-feed?tag=A"),
    fixtureSource("healthy-b", "/delayed-feed?tag=B"),
    fixtureSource("http-error", "/status-500"),
    fixtureSource("bad-xml", "/malformed-xml"),
    fixtureSource("not-found", "/does-not-exist"),
    // Port 1 is privileged and unbound, so this is refused at once with no timer cost.
    fixtureSource("dead-endpoint", "", "http://127.0.0.1:1/feed"),
  ];
  const result = await runIngest(sources, FIXTURE_NOW, quiet);
  assert.deepEqual(result.articles.map((a) => a.title).sort(), ["Fixture Item A", "Fixture Item B"]);
  assert.deepEqual(result.counts, { ok: 2, notModified: 0, skipped: 0, error: 4 });
});

test("D-07: one healthy source among five broken ones yields exactly one article, with no minimum-article floor", async () => {
  const sources = [
    fixtureSource("healthy-only", "/delayed-feed?tag=Solo"),
    fixtureSource("http-error", "/status-500"),
    fixtureSource("bad-xml", "/malformed-xml"),
    fixtureSource("not-found", "/does-not-exist"),
    fixtureSource("dead-1", "", "http://127.0.0.1:1/feed"),
    fixtureSource("dead-2", "", "http://127.0.0.1:1/feed"),
  ];
  const result = await runIngest(sources, FIXTURE_NOW, quiet);
  assert.deepEqual(result.articles.map((a) => a.title), ["Fixture Item Solo"]);
});

test("D-06: every source broken yields no articles, and runIngest still resolves", async () => {
  const sources = [
    fixtureSource("http-error", "/status-500"),
    fixtureSource("bad-xml", "/malformed-xml"),
    fixtureSource("not-found", "/does-not-exist"),
    fixtureSource("dead-endpoint", "", "http://127.0.0.1:1/feed"),
  ];
  const result = await runIngest(sources, FIXTURE_NOW, quiet);
  assert.deepEqual(result.articles, []);
  assert.deepEqual(result.counts, { ok: 0, notModified: 0, skipped: 0, error: 4 });
});

test("D-05: returned Article objects carry no failure, status, count, or diagnostic field", async () => {
  const result = await runIngest([fixtureSource("healthy-only", "/delayed-feed?tag=Shape")], FIXTURE_NOW, quiet);
  assert.equal(result.articles.length, 1);
  assert.deepEqual(
    Object.keys(result.articles[0]).sort(),
    ["mentionedCves", "publishedAt", "source", "sourceTier", "sourceType", "summary", "title", "url"]
  );
});

test(
  "stall isolation: a source stalled past the 8 s budget is one error outcome and does not block or extend the healthy sources",
  { timeout: 20_000 },
  async () => {
    const sources = [
      fixtureSource("delayed-a", "/delayed-feed?tag=A"),
      fixtureSource("delayed-b", "/delayed-feed?tag=B", serverB.baseUrl),
      // /hang withholds headers entirely, so the per-source budget governs it (about 8 s by design).
      fixtureSource("stalled", "/hang", serverC.baseUrl),
    ];
    const start = Date.now();
    const result = await runIngest(sources, FIXTURE_NOW, quiet);
    const elapsed = Date.now() - start;
    assert.deepEqual(result.articles.map((a) => a.title).sort(), ["Fixture Item A", "Fixture Item B"]);
    assert.deepEqual(result.counts, { ok: 2, notModified: 0, skipped: 0, error: 1 });
    assert.ok(elapsed < 12_000, `elapsed ${elapsed}ms: the stalled budget must not be serialised behind the others`);
  }
);

test("title-and-link suppresses fresh and previously cached summaries", async () => {
  const source = makeSource({ licencePolicy: "title-and-link", pollTier: "P1" });
  const story = makeArticle({ title: "Bulletin", summary: "Publisher's text", publishedAt: hoursAgo(1) });
  const fs = fakeStore();
  const run = (now: number) => runIngest([source], now, {
    fetchFeed: async () => okOutcome([story]), store: fs.store, emit: () => {},
  });
  const fresh = await run(NOW);
  assert.equal(fresh.articles[0].summary, "");
  assert.equal(fresh.articles[0].url, story.url);
  const stored = fs.items.get(source.id)!.items[0];
  assert.equal(stored.summary, "");
  stored.summary = "Cached before review";
  const cached = await run(NOW + 60_000);
  assert.equal(cached.counts.skipped, 1);
  assert.equal(cached.articles[0].title, "Bulletin");
  assert.equal(cached.articles[0].summary, "");
});
