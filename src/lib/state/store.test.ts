import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ITEMS_RECORD_MAX_BYTES,
  NULL_STORE,
  articlesFromRecord,
  nextCheckAt,
  parseCheckRecord,
  parseHealthRecord,
  parseItemsRecord,
  serializeCheckRecord,
  serializeHealthRecord,
  serializeItemsRecord,
  type ItemsRecord,
  type StoredItem,
} from "./store.ts";
import { SIGNAL_RETRY_MS } from "../enrichment/config.ts";
import { MAX_WAIT_MS, type HealthRecord } from "../ingest/health.ts";
import { SUMMARY_MAX_CHARS } from "../pipeline/truncateSummary.ts";
import { makeSource } from "../../../test/fixtures/makeArticle.ts";

/** Stored records come back from a network store and are untrusted (T-23-18). */

const health: HealthRecord = {
  okAt: 1_000,
  newestItemAt: 900,
  gapMs: 50,
  fails: 2,
  firstFailAt: 800,
  reason: "timeout",
  nextAt: 2_000,
  checkedAt: 1_500,
  fullAt: 700,
};

const item = (over: Partial<StoredItem> = {}): StoredItem => ({
  title: "A title",
  url: "https://example.test/a",
  publishedAt: "2026-01-01T00:00:00.000Z",
  summary: "A summary.",
  mentionedCves: [],
  ...over,
});
const record = (items: StoredItem[], over: Partial<ItemsRecord> = {}): ItemsRecord => ({
  v: 1,
  etag: '"abc"',
  lastModified: "Wed, 01 Jan 2026 00:00:00 GMT",
  fetchedAt: 123,
  items,
  ...over,
});
const raw = (rec: unknown) => JSON.stringify(rec);

test("NULL_STORE: load null, save resolves, no commands, not writable", async () => {
  assert.equal(await NULL_STORE.load(["a"]), null);
  await NULL_STORE.save({ health: new Map(), items: new Map() });
  assert.equal(NULL_STORE.commands(), 0);
  assert.equal(NULL_STORE.writable, false);
});

test("health record round-trips", () => {
  assert.deepEqual(parseHealthRecord(serializeHealthRecord(health)), health);
  const nulls: HealthRecord = { ...health, okAt: null, newestItemAt: null, gapMs: null, firstFailAt: null, reason: null, fullAt: null, fails: 0 };
  assert.deepEqual(parseHealthRecord(serializeHealthRecord(nulls)), nulls);
});

test("parseHealthRecord: malformed JSON, bad fails, unknown reason, non-finite or missing times give null", () => {
  const bad = [
    "not json",
    "null",
    "[]",
    raw({ ...health, fails: -1 }),
    raw({ ...health, fails: 1.5 }),
    raw({ ...health, fails: "2" }),
    raw({ ...health, reason: "bogus" }),
    raw({ ...health, reason: 5 }),
    raw({ ...health, nextAt: "soon" }),
    raw({ ...health, nextAt: null }),
    raw({ ...health, checkedAt: undefined }),
    raw({ ...health, okAt: "yesterday" }),
    raw({ ...health, fullAt: undefined }),
  ];
  for (const b of bad) assert.equal(parseHealthRecord(b), null, b);
});

test("parseHealthRecord and parseItemsRecord: times outside the Date range give null; the range ends are kept", () => {
  const fields = ["okAt", "newestItemAt", "gapMs", "firstFailAt", "fullAt", "nextAt", "checkedAt"] as const;
  for (const f of fields) {
    for (const v of [1e300, -1e300, 8.64e15 + 1]) {
      assert.equal(parseHealthRecord(raw({ ...health, [f]: v })), null, `${f} ${v}`);
    }
  }
  const ends = { ...health, nextAt: 8.64e15, okAt: -8.64e15 };
  assert.deepEqual(parseHealthRecord(serializeHealthRecord(ends)), ends);
  assert.equal(parseItemsRecord(raw({ ...record([]), fetchedAt: 1e300 })), null);
});

test("parseHealthRecord drops unknown extra fields", () => {
  const parsed = parseHealthRecord(raw({ ...health, enabled: false, extra: "x" }));
  assert.deepEqual(parsed, health);
});

test("items record round-trips", () => {
  const rec = record([item(), item({ url: "http://example.test/b", mentionedCves: ["CVE-2026-1234"] })]);
  assert.deepEqual(parseItemsRecord(serializeItemsRecord(rec)), rec);
});

test("parseItemsRecord: version other than 1, bad shape or bad fetchedAt give null", () => {
  assert.equal(parseItemsRecord("nope"), null);
  assert.equal(parseItemsRecord(raw({ ...record([]), v: 2 })), null);
  assert.equal(parseItemsRecord(raw({ ...record([]), v: undefined })), null);
  assert.equal(parseItemsRecord(raw({ ...record([]), fetchedAt: "now" })), null);
  assert.equal(parseItemsRecord(raw({ ...record([]), items: "x" })), null);
  assert.equal(parseItemsRecord(raw({ ...record([]), etag: 7 })), null);
});

test("parseItemsRecord drops invalid items and keeps valid ones", () => {
  const good = item({ title: "good" });
  const rec = raw({
    ...record([]),
    items: [
      good,
      item({ url: "javascript:alert(1)" }),
      item({ url: "data:text/html,x" }),
      item({ url: "not a url" }),
      item({ title: "" }),
      item({ title: "x".repeat(1001) }),
      item({ summary: "y".repeat(SUMMARY_MAX_CHARS + 1) }),
      item({ publishedAt: "not a date" }),
      item({ mentionedCves: ["CVE-2026-1234", "not-a-cve"] }),
      item({ mentionedCves: ["CVE-2026-1", ] }),
      item({ mentionedCves: Array.from({ length: 11 }, (_, i) => `CVE-2026-${1000 + i}`) }),
      "a string",
      null,
      { title: "no other fields" },
    ],
  });
  const parsed = parseItemsRecord(rec);
  assert.deepEqual(parsed?.items, [good]);
});

test("item limits are inclusive: a 1000 code point title and a SUMMARY_MAX_CHARS summary are kept", () => {
  const edge = item({ title: "😀".repeat(1000), summary: "z".repeat(SUMMARY_MAX_CHARS) });
  assert.equal(parseItemsRecord(raw(record([edge])))?.items.length, 1);
});

test("a validator failing cleanValidator becomes null while the record stays", () => {
  const parsed = parseItemsRecord(raw(record([item()], { etag: "bad\nvalue", lastModified: "x".repeat(257) })));
  assert.ok(parsed);
  assert.equal(parsed.etag, null);
  assert.equal(parsed.lastModified, null);
  assert.equal(parsed.items.length, 1);
});

test("articlesFromRecord takes name, tier and type from the registry, never the store", () => {
  const source = makeSource({ id: "s", name: "Registry Name", tier: "Government", sourceType: "cert" });
  const tampered = parseItemsRecord(raw({ ...record([item()]), items: [{ ...item(), source: "Evil", sourceTier: "Executive News", sourceType: "news" }] }));
  assert.ok(tampered);
  const [article] = articlesFromRecord(tampered, source);
  assert.equal(article.source, "Registry Name");
  assert.equal(article.sourceTier, "Government");
  assert.equal(article.sourceType, "cert");
  assert.deepEqual(Object.keys(article).sort(), ["mentionedCves", "publishedAt", "source", "sourceTier", "sourceType", "summary", "title", "url"]);
});

test("serializeItemsRecord: a record above 64 KB drops its oldest items until it fits", () => {
  const big = Array.from({ length: 200 }, (_, i) =>
    item({
      title: `Item ${i}`,
      url: `https://example.test/${i}`,
      summary: "s".repeat(SUMMARY_MAX_CHARS),
      // item 0 is the newest
      publishedAt: new Date(Date.UTC(2026, 0, 1) - i * 3_600_000).toISOString(),
    })
  );
  assert.ok(Buffer.byteLength(JSON.stringify(record(big)), "utf-8") > ITEMS_RECORD_MAX_BYTES);
  const json = serializeItemsRecord(record(big));
  assert.ok(Buffer.byteLength(json, "utf-8") <= ITEMS_RECORD_MAX_BYTES);
  const kept = parseItemsRecord(json)?.items ?? [];
  assert.ok(kept.length > 0 && kept.length < 200);
  assert.deepEqual(kept.map((i) => i.title), big.slice(0, kept.length).map((i) => i.title), "the newest survive, in order");
});

test("serializeItemsRecord counts UTF-8 bytes, not characters", () => {
  const wide = Array.from({ length: 120 }, (_, i) => item({ title: `${i}`, url: `https://example.test/${i}`, summary: "日".repeat(SUMMARY_MAX_CHARS), publishedAt: new Date(Date.UTC(2026, 0, 1) - i * 1000).toISOString() }));
  const json = serializeItemsRecord(record(wide));
  assert.ok(Buffer.byteLength(json, "utf-8") <= ITEMS_RECORD_MAX_BYTES);
  assert.ok(json.length < Buffer.byteLength(json, "utf-8"));
});

test("serializeItemsRecord writes only items the reader accepts: an item over 1000 code points is not written", () => {
  const rec = record([item({ title: "kept" }), item({ title: "x".repeat(1001), url: "https://example.test/long" })]);
  const written = serializeItemsRecord(rec);
  const stored = (JSON.parse(written) as { items: StoredItem[] }).items;
  assert.equal(stored.length, 1);
  assert.deepEqual(stored, parseItemsRecord(written)?.items);
  assert.equal(stored[0].title, "kept");
});

test("serializeItemsRecord keeps a title of exactly 1000 code points verbatim", () => {
  const title = "😀".repeat(1000);
  const written = serializeItemsRecord(record([item({ title })]));
  assert.equal(parseItemsRecord(written)?.items[0].title, title);
});

test("a small record is serialized unchanged", () => {
  const rec = record([item(), item({ url: "https://example.test/2" })]);
  assert.deepEqual(parseItemsRecord(serializeItemsRecord(rec)), rec);
});

// ---- check records and the generic KV seam (ENR-10) ----

test("parseCheckRecord round-trips and reads null or a bad value as absent", () => {
  const rec = { v: 1 as const, checkedAt: 1_000, nextAt: 2_000 };
  assert.deepEqual(parseCheckRecord(serializeCheckRecord(rec)), rec);
  assert.deepEqual(parseCheckRecord(serializeCheckRecord({ ...rec, checkedAt: null })), { ...rec, checkedAt: null });
  assert.equal(parseCheckRecord(null), null);
  assert.equal(parseCheckRecord("{not json"), null);
});

test("parseCheckRecord is strict: wrong version, missing or non-integer times, arrays and inherited keys", () => {
  for (const bad of [
    '{"v":2,"checkedAt":1,"nextAt":2}',
    '{"checkedAt":1,"nextAt":2}',
    '{"v":1,"nextAt":2}',
    '{"v":1,"checkedAt":1}',
    '{"v":1,"checkedAt":"1","nextAt":2}',
    '{"v":1,"checkedAt":1.5,"nextAt":2}',
    '{"v":1,"checkedAt":1,"nextAt":2.5}',
    '{"v":1,"checkedAt":1,"nextAt":null}',
    '{"v":1,"checkedAt":1e400,"nextAt":2}',
    '{"v":1,"checkedAt":1,"nextAt":9e15}',
    "[1,2]",
    "null",
    '"x"',
  ]) {
    assert.equal(parseCheckRecord(bad), null, bad);
  }
  // A __proto__ member is not an own "v" or "nextAt", and the result is a fresh literal.
  assert.equal(parseCheckRecord('{"__proto__":{"v":1,"checkedAt":1,"nextAt":2}}'), null);
  const parsed = parseCheckRecord('{"v":1,"checkedAt":1,"nextAt":2,"extra":"x"}');
  assert.deepEqual(parsed, { v: 1, checkedAt: 1, nextAt: 2 });
});

test("nextCheckAt: success adds the interval; failure waits SIGNAL_RETRY_MS, or the Retry-After capped by MAX_WAIT_MS", () => {
  assert.equal(nextCheckAt(1_000, true, 3_600_000), 3_601_000);
  assert.equal(nextCheckAt(1_000, true, 3_600_000, 99_999_999), 3_601_000, "Retry-After is ignored on success");
  assert.equal(nextCheckAt(1_000, false, 3_600_000), 1_000 + SIGNAL_RETRY_MS);
  assert.equal(nextCheckAt(1_000, false, 3_600_000, null), 1_000 + SIGNAL_RETRY_MS);
  assert.equal(nextCheckAt(1_000, false, 3_600_000, 1), 1_000 + SIGNAL_RETRY_MS, "never sooner than SIGNAL_RETRY_MS");
  assert.equal(nextCheckAt(1_000, false, 3_600_000, 7_200_000), 1_000 + 7_200_000);
  assert.equal(nextCheckAt(1_000, false, 3_600_000, MAX_WAIT_MS * 10), 1_000 + MAX_WAIT_MS, "capped by MAX_WAIT_MS");
});

test("NULL_STORE: getMany resolves null and setMany does nothing", async () => {
  assert.equal(await NULL_STORE.getMany(["a"]), null);
  assert.equal(await NULL_STORE.setMany({ a: "1" }), undefined);
  assert.equal(NULL_STORE.commands(), 0);
});
