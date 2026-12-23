import { readCollector } from "../../src/lib/ingest/collectorReader.ts";
import { groupKey } from "../../src/lib/ingest/collectorGroups.ts";
import { editionCacheKey } from "../../src/lib/edition.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeArticle, makeSource } from "../../test/fixtures/makeArticle.ts";
import { SOURCES } from "../../src/lib/config/sources.ts";
import type { FetchOutcome } from "../../src/lib/ingest/outcome.ts";
import { collect, type Bucket } from "./src/index.ts";

const start = Date.parse("2026-12-17T00:00:00Z");
const minute = 60_000;
const unchanged = async (): Promise<FetchOutcome> => ({ kind: "not-modified", status: 304, durationMs: 1 });
const good = async (): Promise<FetchOutcome> => ({
  kind: "ok", status: 200, durationMs: 1, etag: '"one"', lastModified: null,
  newestItemAt: start, itemCount: 1, articles: [makeArticle({ publishedAt: new Date(start).toISOString() })],
});

function memoryBucket() {
  let body = "";
  let revision = 0;
  return {
    async get() {
      const current = body;
      return current ? { etag: String(revision), text: async () => current } : null;
    },
    async put(_key: string, value: string, { onlyIf }: Parameters<Bucket["put"]>[2]) {
      if ("etagMatches" in onlyIf ? onlyIf.etagMatches !== String(revision) : revision !== 0) return null;
      body = value;
      return { etag: String(++revision) };
    },
  };
}

// The cold-start cap is 8 per run, so the test needs more than 8 sources in every group. Phase 32 cut the registry to 29, so pad it.
const padding = Array.from({ length: 16 }, (_, i) => makeSource({ id: `pad-${i}`, name: `Padding ${i}` }));

test("five independent groups cap cold starts, drain the backlog and feed the preview reader", async () => {
  const feeds = [...SOURCES, ...padding, makeSource({ enabled: false })].map(source => ({ ...source, titleInclude: undefined, titleExclude: undefined }));
  const storage = new Map<string, ReturnType<typeof memoryBucket>>();
  const bucket: Bucket = {
    async get(key) {
      if (!storage.has(key)) storage.set(key, memoryBucket());
      return storage.get(key)!.get();
    },
    async put(key, value, options) { return storage.get(key)!.put(key, value, options); },
  };
  const read = async (group: number) => (await bucket.get(groupKey(group)))!.text();
  const seen = new Set<string>();
  for (let i = 0; i < 20; i++) {
    const at = start + i * minute;
    const counts = await collect(bucket, at, feeds, async source => {
      seen.add(source.id);
      return good();
    });
    assert.ok(counts && counts.ok <= 8);
    assert.equal(await collect(bucket, at, feeds, good), undefined);
    if (i === 4) await assert.rejects(readCollector(feeds, at, read), /incomplete/);
  }
  assert.equal(storage.size, 5);
  assert.deepEqual(seen, new Set(feeds.filter(s => s.enabled).map(s => s.id)));
  const now = start + 20 * minute;
  const snapshot = await readCollector(feeds, now, read);
  assert.equal(snapshot.articles.length, seen.size);
  assert.deepEqual(snapshot.views.map(v => v.id), feeds.filter(s => s.enabled).map(s => s.id));
  await assert.rejects(readCollector(feeds, now + 16 * minute, read), /stale/);
  await assert.rejects(readCollector(feeds, now, () => read(0)), /invalid/);
});

test("tier intervals, late events and unsolicited 304s", async () => {
  for (const [pollTier, minutes] of [["P0",5],["P1",15],["P2",60],["P3",360]] as const) {
    const bucket = memoryBucket();
    const feeds = [makeSource({ pollTier })];
    assert.equal((await collect(bucket, start, feeds, good))?.ok, 1);
    if (minutes > 5) assert.equal((await collect(bucket, start + (minutes-5)*minute, feeds, good))?.skipped, 1);
    assert.equal((await collect(bucket, start + minutes*minute, feeds, unchanged))?.notModified, 1);
    assert.equal(await collect(bucket, start, feeds, good), undefined);
  }
  let calls = 0;
  const result = await collect(memoryBucket(), start, [makeSource()], async () => { calls++; return unchanged(); });
  assert.equal(calls, 1);
  assert.equal(result?.error, 1);
});

test("only opted-in previews use the collector cache", () => {
  const env = { HAVADIS_COLLECTOR_URLS: "private" };
  for (const VERCEL_ENV of ["production", "preview", "development"]) {
    const base = editionCacheKey({ VERCEL_ENV });
    const key = editionCacheKey({ VERCEL_ENV, ...env });
    assert.equal(base !== key, VERCEL_ENV === "preview");
    assert.ok(!key.includes("private"));
  }
});

test("a 429 retains items and validators, including after a skipped tick", async () => {
  const bucket = memoryBucket();
  const feeds = [makeSource({ pollTier: "P0" })];
  await collect(bucket, start, feeds, good);
  const failure = await collect(bucket, start + 5 * minute, feeds, async () => ({
    kind: "error", status: 429, reason: "rate-limited", retryAfterMs: 90 * minute, durationMs: 1,
  }));
  assert.equal(failure?.error, 1);
  assert.equal((await collect(bucket, start + 90 * minute, feeds, good))?.skipped, 1);
  let validator;
  const reply = await collect(bucket, start + 95 * minute, feeds, async (_, validators) => {
    validator = validators?.etag;
    return unchanged();
  });
  assert.equal(validator, '"one"');
  assert.equal(reply?.notModified, 1);
  const saved = JSON.parse(await (await bucket.get())!.text());
  assert.equal(JSON.parse(saved.items[feeds[0].id]).items.length, 1);
});

test("a slow writer cannot overwrite a newer completed collection", async () => {
  const bucket = memoryBucket();
  const feeds = [makeSource({ pollTier: "P0" })];
  await collect(bucket, start, feeds, good);
  await assert.rejects(collect(bucket, start + 5 * minute, feeds, async () => {
    await collect(bucket, start + 10 * minute, feeds, good);
    return unchanged();
  }), /state changed/);
  assert.equal(JSON.parse(await (await bucket.get())!.text()).at, start + 10 * minute);
});
