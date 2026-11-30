import { test, after } from "node:test";
import assert from "node:assert/strict";
import { runIngest } from "./runIngest.ts";
import type { FetchOutcome } from "./outcome.ts";
import { startHostileServer } from "../../../test/fixtures/hostileRedirectServer.ts";
import { makeArticle, makeSource } from "../../../test/fixtures/makeArticle.ts";
import type { SourceConfig } from "../types.ts";
import type { HealthRecord } from "./health.ts";
import type { ItemsRecord, Store } from "../state/store.ts";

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
  const old = makeArticle({ title: "too old", url: "https://fixture.test/old", publishedAt: hoursAgo(500) });
  const error: FetchOutcome = {
    kind: "error",
    reason: "server-error",
    status: 503,
    retryAfterMs: null,
    durationMs: 2,
  };
  const fetchFeed = async (source: SourceConfig): Promise<FetchOutcome> => {
    if (source.id === "ok") return okOutcome([fresh, old, fresh2]);
    if (source.id === "same") return { kind: "not-modified", status: 304, durationMs: 1 };
    if (source.id === "bad") return error;
    throw new Error("simulated rejection with upstream text https://secret.test/x");
  };
  const lines: string[] = [];

  const result = await runIngest(sources, NOW, { fetchFeed, emit: (l) => lines.push(l) });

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
      fixtureSource("delayed-a", "/delayed-feed?ms=50&tag=A"),
      fixtureSource("delayed-b", "/delayed-feed?ms=50&tag=B", serverB.baseUrl),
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
