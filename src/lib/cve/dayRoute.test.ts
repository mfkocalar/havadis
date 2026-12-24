import { test } from "node:test";
import assert from "node:assert/strict";
import { memoryStore } from "../../../test/fixtures/memoryStore.ts";
import { kvCveDayKey } from "../state/kv.ts";
import { NULL_STORE } from "../state/store.ts";
import { DAY_CACHE_PAST, DAY_CACHE_TODAY, DAY_RESPONSE_MAX_BYTES, dayResponse } from "./dayRoute.ts";
import { windowDays } from "./collect.ts";
import { serializeDayBlob, type StoredRow } from "./record.ts";
import { parseDayRows, type CveRow } from "./row.ts";

// 2026-12-23T15:25:00Z
const NOW = Date.UTC(2026, 11, 23, 15, 25);
const [TODAY, YESTERDAY] = windowDays(NOW);
const FIXTURE_ENV = { HAVADIS_FIXTURE_EDITION: "1", HAVADIS_FIXTURE_LOCAL: "1" };

const stored = (n: number, over: Partial<CveRow> = {}): StoredRow => ({
  i: `CVE-2026-${1000 + n}`,
  o: "microsoft",
  k: "microsoft",
  own: 1,
  ob: Date.UTC(2026, 11, 23, 10),
  t: "A title",
  d: "A description.",
  a: [["Microsoft", "Windows", "1.0 to before 2.0"]],
  an: 1,
  r: [["Advisory", "https://msrc.microsoft.com/x"]],
  rn: 1,
  s: [9.8, "3.1", "CNA"],
  kv: 0,
  e: [0.5, 0.9],
  ...over,
  h: "0123456789ab",
  u: 123,
});
const blobOf = (rows: StoredRow[], day = TODAY) => serializeDayBlob({ v: 1, day, epssDate: "2026-12-23", rows })!;

const json = async (r: Response) => JSON.parse(await r.text()) as unknown;

test("tracer: the fixture edition serves today's rows as JSON that the browser parser accepts, cached for 30 minutes (CVE-08)", async () => {
  const r = await dayResponse({ day: TODAY, search: "" }, NOW, { env: FIXTURE_ENV });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Cache-Control"), DAY_CACHE_TODAY);
  assert.equal(r.headers.get("Content-Type"), "application/json; charset=utf-8");
  const payload = parseDayRows(await json(r));
  assert.ok(payload);
  assert.equal(payload.day, TODAY);
  assert.equal(payload.rows.length, 64, "the Microsoft group of 60, two Palo Alto, one Linux and a withdrawn Palo Alto row");
});

test("an earlier day is cached for six hours", async () => {
  const r = await dayResponse({ day: YESTERDAY, search: "" }, NOW, { env: FIXTURE_ENV });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Cache-Control"), DAY_CACHE_PAST);
  assert.equal(DAY_CACHE_TODAY, "public, max-age=0, s-maxage=1800, stale-while-revalidate=300");
  assert.equal(DAY_CACHE_PAST, "public, max-age=0, s-maxage=21600, stale-while-revalidate=3600");
});

test("production path: one collector GET of that day's key, the rows without their hash or updated time", async () => {
  const mem = memoryStore();
  mem.kv.set(kvCveDayKey(TODAY), blobOf([stored(1), stored(2, { ks: ["microsoft", "cisco"], ow: ["microsoft"] })]));
  const r = await dayResponse({ day: TODAY, search: "" }, NOW, { env: {}, store: mem.store });
  assert.equal(r.status, 200);
  assert.deepEqual(mem.calls, ["collector.get"]);
  const text = await r.text();
  assert.doesNotMatch(text, /"h":|"u":/);
  const payload = parseDayRows(JSON.parse(text));
  assert.deepEqual(payload?.rows.map((x) => x.i), ["CVE-2026-1001", "CVE-2026-1002"]);
  assert.deepEqual(payload?.rows[1].ks, ["microsoft", "cisco"], "every vendor key reaches the browser (criterion 6)");
  assert.equal(r.headers.get("Cache-Control"), DAY_CACHE_TODAY);
});

test("a query string is a 400 before any store read, so cache-busting spends no command (T-32-17)", async () => {
  const mem = memoryStore();
  for (const search of ["?x=1", "?", "?day=20261223"]) {
    const r = await dayResponse({ day: TODAY, search }, NOW, { env: {}, store: mem.store });
    assert.equal(r.status, 400, search);
    assert.equal(r.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await json(r), { error: "bad-request" });
  }
  assert.deepEqual(mem.calls, []);
});

test("a day that is not 8 digits, or is outside the window, is a 404 before any store read (T-32-17, T-32-18)", async () => {
  const mem = memoryStore();
  const outside = windowDays(NOW - 9 * 86_400_000)[0];
  for (const day of ["2026122", "202612233", "2026-12-2", "abcdefgh", "../../etc", "%00", "", "20261223 ", "00000000", outside, "20271223"]) {
    const r = await dayResponse({ day, search: "" }, NOW, { env: {}, store: mem.store });
    assert.equal(r.status, 404, JSON.stringify(day));
    assert.equal(r.headers.get("Cache-Control"), "no-store");
    const body = await r.text();
    assert.equal(body, '{"error":"not-found"}', "no input is echoed");
  }
  assert.deepEqual(mem.calls, []);
});

test("the window plus one day is readable: the eighth day back, and no further", async () => {
  const mem = memoryStore();
  const eighth = windowDays(NOW - 86_400_000)[windowDays(NOW).length - 1];
  const ninth = windowDays(NOW - 2 * 86_400_000)[windowDays(NOW).length - 1];
  assert.equal((await dayResponse({ day: eighth, search: "" }, NOW, { env: {}, store: mem.store })).status, 404);
  assert.deepEqual(mem.calls, ["collector.get"], "in range: the store is asked, and has nothing");
  assert.equal((await dayResponse({ day: ninth, search: "" }, NOW, { env: {}, store: mem.store })).status, 404);
  assert.deepEqual(mem.calls, ["collector.get"], "out of range: no second read");
});

test("a fixture day outside the window is a 404", async () => {
  const eighth = windowDays(NOW - 86_400_000)[windowDays(NOW).length - 1];
  assert.equal((await dayResponse({ day: eighth, search: "" }, NOW, { env: FIXTURE_ENV })).status, 404);
});

test("no store is a 503 unavailable, never an empty day", async () => {
  const r = await dayResponse({ day: TODAY, search: "" }, NOW, { env: {}, store: NULL_STORE });
  assert.equal(r.status, 503);
  assert.equal(r.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await json(r), { error: "unavailable" });
});

test("a failed read is a 503, a missing key a 404, and a stored value that does not parse a 503", async () => {
  const failing = memoryStore();
  failing.fail.collectorGet = true;
  assert.equal((await dayResponse({ day: TODAY, search: "" }, NOW, { env: {}, store: failing.store })).status, 503);

  const throwing = memoryStore();
  throwing.store.collector.get = async () => {
    throw new Error("Upstash exploded at https://x.invalid?token=SECRET");
  };
  const t = await dayResponse({ day: TODAY, search: "" }, NOW, { env: {}, store: throwing.store });
  assert.equal(t.status, 503);
  assert.doesNotMatch(await t.text(), /SECRET|Upstash|https/);

  assert.equal((await dayResponse({ day: TODAY, search: "" }, NOW, { env: {}, store: memoryStore().store })).status, 404);

  const garbage = memoryStore();
  garbage.kv.set(kvCveDayKey(TODAY), "not a blob");
  const g = await dayResponse({ day: TODAY, search: "" }, NOW, { env: {}, store: garbage.store });
  assert.equal(g.status, 503);
  assert.equal(g.headers.get("Cache-Control"), "no-store");
});

test("a stored day too big to serve fails closed with a clear body, never a cut or empty day", async () => {
  // About 2.3 KB a row: under the 8 MiB the collector stores, over the 4.5 MB a function may return.
  const long = (n: number) => stored(n, { d: "x".repeat(400), t: "y".repeat(160), a: Array.from({ length: 6 }, () => ["V".repeat(40), "P".repeat(80), "1".repeat(120)] as [string, string, string]), an: 6 });
  const rows = Array.from({ length: 2_600 }, (_, n) => long(n));
  const blob = blobOf(rows);
  assert.ok(blob, "the collector's own cap accepts it");
  const mem = memoryStore();
  mem.kv.set(kvCveDayKey(TODAY), blob);
  const r = await dayResponse({ day: TODAY, search: "" }, NOW, { env: {}, store: mem.store });
  assert.ok(Buffer.byteLength(JSON.stringify({ v: 1, day: TODAY, epssDate: null, rows })) > DAY_RESPONSE_MAX_BYTES, "the premise: the response is over the limit");
  assert.equal(r.status, 500);
  assert.equal(r.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await json(r), { error: "too-large" });
});

test("just under the limit is served whole", async () => {
  const mem = memoryStore();
  mem.kv.set(kvCveDayKey(TODAY), blobOf(Array.from({ length: 50 }, (_, n) => stored(n))));
  const r = await dayResponse({ day: TODAY, search: "" }, NOW, { env: {}, store: mem.store });
  assert.equal(r.status, 200);
  assert.equal(parseDayRows(await json(r))?.rows.length, 50);
});

test("the module never imports next/cache: rows are not ISR data (D-23)", async () => {
  const { readFileSync } = await import("node:fs");
  assert.doesNotMatch(readFileSync(new URL("./dayRoute.ts", import.meta.url), "utf8"), /next\/cache/);
});
