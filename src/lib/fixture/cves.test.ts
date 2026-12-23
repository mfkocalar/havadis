import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import type { FixtureVariant } from "../config/fixtureMode.ts";
import { CVE_WINDOW_DAYS, tally, windowDays } from "../cve/collect.ts";
import { parseRecord } from "../cve/record.ts";
import { compareCveId, parseDayRows, rowKeys, type CveRow } from "../cve/row.ts";
import { VENDOR_KEYS } from "../cve/vendors.ts";
import { fixtureCveDay, fixtureCveStatus } from "./cves.ts";

// 2026-12-23T15:25:00Z
const NOW = Date.UTC(2026, 11, 23, 15, 25);
const DAY_MS = 86_400_000;
const window = windowDays(NOW);
const rowsOn = (n: number) => fixtureCveDay(window[n], NOW, "default")!.rows;
const allRows = (): CveRow[] => window.flatMap((d) => fixtureCveDay(d, NOW, "default")!.rows);
const byKey = (rows: CveRow[], key: string) => rows.filter((r) => r.k === key);

test("status days list the window newest first, and each n is the row count of fixtureCveDay", () => {
  for (const variant of ["default", "empty", "outage"] as const) {
    const status = fixtureCveStatus(NOW, variant);
    assert.deepEqual(status.days.map((d) => d.day), window);
    assert.equal(status.windowDays, CVE_WINDOW_DAYS);
    for (const { day, n } of status.days) assert.equal(n, fixtureCveDay(day, NOW, variant)!.rows.length, `${variant} ${day}`);
  }
});

test("status vendors are the mapped keys and counts over every row of the window, once per key, by count then key", () => {
  const counts = new Map<string, number>();
  for (const r of allRows()) for (const k of rowKeys(r)) counts.set(k, (counts.get(k) ?? 0) + 1);
  const expected = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const status = fixtureCveStatus(NOW);
  assert.deepEqual(status.vendors, expected);
  assert.equal(status.vendorCount, expected.length);
  assert.ok(status.vendors.every(([k]) => VENDOR_KEYS.has(k)));
  const recent = new Map<string, number>();
  for (const r of allRows().filter((x) => x.ob >= NOW - DAY_MS)) for (const k of rowKeys(r)) recent.set(k, (recent.get(k) ?? 0) + 1);
  assert.deepEqual(status.counts24h, [...recent].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)));
});

test("the status stays within one ISR write unit (8,192 bytes)", () => {
  for (const variant of ["default", "empty", "outage"] as const) assert.ok(Buffer.byteLength(JSON.stringify(fixtureCveStatus(NOW, variant))) <= 8_192, variant);
});

test("variants: default is healthy, outage has a stale read, two skipped hours, two missing days and a later failure, empty has every n 0", () => {
  const d = fixtureCveStatus(NOW);
  assert.deepEqual([d.state, d.skipped, d.missingDays, d.failAt], ["ok", [], [], null]);
  assert.equal(Date.parse(d.lastReadAt!), NOW - 40 * 60_000);
  assert.equal(Date.parse(d.okAt!), NOW - 10 * 60_000);

  const o = fixtureCveStatus(NOW, "outage");
  assert.equal(Date.parse(o.lastReadAt!), NOW - 5 * 3_600_000);
  assert.equal(o.skipped.length, 2);
  assert.equal(o.missingDays.length, 2);
  assert.ok(Date.parse(o.failAt!) > Date.parse(o.okAt!));
  assert.deepEqual(o.missingDays, [...o.missingDays].sort(), "oldest first, as the collector reports them");
  assert.ok(o.missingDays.every((m) => window.includes(m) && m !== window[0]));

  const e = fixtureCveStatus(NOW, "empty");
  assert.equal(e.state, "ok");
  assert.ok(e.days.every((x) => x.n === 0));
  assert.deepEqual([e.counts24h, e.vendors, e.vendorCount], [[], [], 0]);
});

test("fixtureCveDay is null outside the window, and every row passes the browser parser with a fictional id", () => {
  assert.equal(fixtureCveDay("20200101", NOW), null);
  assert.equal(fixtureCveDay(windowDays(NOW - DAY_MS)[CVE_WINDOW_DAYS - 1], NOW), null, "the eighth day back is not a fixture day");
  for (const day of window) {
    const payload = fixtureCveDay(day, NOW, "default")!;
    assert.deepEqual(parseDayRows(JSON.parse(JSON.stringify(payload))), payload, day);
    for (const r of payload.rows) assert.match(r.i, /^CVE-2099-\d+$/);
  }
  const ids = allRows().map((r) => r.i);
  assert.equal(new Set(ids).size, ids.length, "ids are unique across the window");
});

test("determinism: the same now gives byte-identical rows and status, and no two calls share an object", () => {
  assert.equal(JSON.stringify(allRows()), JSON.stringify(allRows()));
  assert.equal(JSON.stringify(fixtureCveStatus(NOW)), JSON.stringify(fixtureCveStatus(NOW)));
  const a = fixtureCveDay(window[0], NOW, "default")!;
  a.rows[0].t = "changed";
  assert.notEqual(fixtureCveDay(window[0], NOW, "default")!.rows[0].t, "changed");
});

test("every row is observed inside its own UTC day and never after now", () => {
  for (const day of window) {
    for (const r of fixtureCveDay(day, NOW, "default")!.rows) {
      assert.equal(new Date(r.ob).toISOString().slice(0, 10).replaceAll("-", ""), day, r.i);
      assert.ok(r.ob <= NOW, r.i);
    }
  }
});

test("group boundaries: 60 Microsoft rows today, Fortinet exactly 5 on one day, Cisco exactly 4 on another", () => {
  assert.equal(byKey(rowsOn(0), "microsoft").length, 60);
  assert.deepEqual(window.map((_, n) => byKey(rowsOn(n), "fortinet").length).filter((n) => n > 0), [5]);
  assert.deepEqual(window.map((_, n) => byKey(rowsOn(n), "cisco").length).filter((n) => n > 0), [4]);
});

test("ADV-05 and ADV-02 boundaries are all present: score, EPSS and KEV in every state", () => {
  const rows = allRows();
  const scores = rows.flatMap((r) => (r.s === 0 ? [] : [`${r.s[0]}/${r.s[1]}`]));
  for (const s of ["6.9/3.1", "7/3.1", "9/3.1", "9.3/2.0"]) assert.ok(scores.includes(s), s);
  const epss = rows.flatMap((r) => (Array.isArray(r.e) ? [r.e[0]] : []));
  for (const e of [0.0999, 0.1, 0.5]) assert.ok(epss.includes(e), String(e));
  assert.ok(rows.some((r) => typeof r.kv === "string"), "KEV listed");
  assert.ok(rows.some((r) => r.kv === 0), "KEV not listed");
  assert.ok(rows.some((r) => r.kv === undefined && r.w !== 1), "KEV unavailable");
  assert.ok(rows.some((r) => r.e === 0), "EPSS not yet scored");
  assert.ok(rows.some((r) => r.e === undefined && r.w !== 1), "EPSS unavailable");
  assert.ok(rows.some((r) => r.s === 0 && r.w !== 1), "not scored");
});

test("ADV-01 and ADV-03 boundaries: withdrawn, two unmapped (one with no vendor stated), no title, no versions, no affected entry", () => {
  const rows = allRows();
  assert.equal(rows.filter((r) => r.w === 1).length, 1);
  const unmapped = rows.filter((r) => r.k === "unmapped");
  assert.equal(unmapped.length, 2);
  assert.ok(unmapped.some((r) => r.a.length > 0 && r.a[0][0] !== ""), "a stated vendor that has no key");
  assert.ok(unmapped.some((r) => r.a.length === 0), "Vendor not stated");
  assert.ok(rows.some((r) => r.t === ""), "no title");
  assert.ok(rows.some((r) => r.a.some((x) => x[2] === "")), "no versions");
  assert.ok(rows.some((r) => r.a.length === 0 && r.w !== 1), "no affected entry");
});

test("multi-vendor rows: A then B, B then A, and a vendor beyond the sixth affected entry; each is one row with every key", () => {
  const multi = allRows().filter((r) => r.ks !== undefined);
  assert.equal(multi.length, 3);
  assert.deepEqual(multi.map((r) => r.ks), [["microsoft", "paloalto"], ["paloalto", "microsoft"], ["linux", "fortinet"]]);
  const beyond = multi[2];
  assert.equal(beyond.a.length, 6);
  assert.equal(beyond.an, 7);
  assert.ok(beyond.a.every((x) => x[0] === "Linux"), "fortinet is named only by the seventh entry");
  assert.equal(new Set(allRows().map((r) => r.i)).size, allRows().length, "one row per CVE");
});

// --- the patch-tuesday variant (CVE-08, D-08) -----------------------------------------------------

const PT = "patch-tuesday" as unknown as FixtureVariant;
const committed = gunzipSync(readFileSync(new URL("../../../test/fixtures/cve/patch-tuesday-2026-12-08.jsonl.gz", import.meta.url)))
  .toString("utf8")
  .trim()
  .split("\n")
  .map((line) => parseRecord(JSON.parse(line))!);
// Every PUBLISHED record with a publish time, and every REJECTED record (a withdrawn row).
const expectedRows = committed.filter((r) => r.state === "REJECTED" || r.datePublished !== null);
const todayStart = Date.UTC(2026, 11, 23);
const isoOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const ptToday = () => fixtureCveDay(window[0], NOW, PT)!;

test("patch-tuesday: today's rows are every PUBLISHED record and every withdrawn one of the committed set, once each", () => {
  const rows = ptToday().rows;
  assert.equal(rows.length, expectedRows.length);
  assert.equal(new Set(rows.map((r) => r.i)).size, rows.length);
  assert.deepEqual(rows.map((r) => r.i).sort(), expectedRows.map((r) => r.id).sort());
  assert.equal(rows.filter((r) => r.w === 1).length, committed.filter((r) => r.state === "REJECTED").length);
  assert.ok(rows.length > 2_000, String(rows.length));
});

test("patch-tuesday: three Microsoft rows are KEV listed, every other live row is not listed and EPSS not yet scored", () => {
  const rows = ptToday().rows;
  const listed = rows.filter((r) => typeof r.kv === "string");
  const firstThree = rows.filter((r) => r.k === "microsoft").sort((a, b) => compareCveId(a.i, b.i)).slice(0, 3);
  assert.equal(firstThree.length, 3);
  assert.deepEqual(listed.map((r) => r.i).sort(), firstThree.map((r) => r.i).sort());
  assert.ok(listed.every((r) => r.kv === isoOf(NOW - DAY_MS)));
  for (const r of rows.filter((x) => x.w !== 1 && typeof x.kv !== "string")) assert.deepEqual([r.kv, r.e], [0, 0], r.i);
  assert.equal(ptToday().epssDate, isoOf(NOW));
});

test("patch-tuesday: every observed time is on today and not after now, and the payload passes the browser parser inside the response limit", () => {
  const payload = ptToday();
  assert.ok(payload.rows.every((r) => r.ob >= todayStart && r.ob <= NOW));
  assert.ok(payload.rows.some((r) => r.ob === NOW), "records published late in the recorded day are capped at now");
  const json = JSON.stringify(payload);
  assert.ok(Buffer.byteLength(json) < 4_500_000, String(Buffer.byteLength(json)));
  assert.deepEqual(parseDayRows(JSON.parse(json)), payload);
  assert.equal(JSON.stringify(ptToday()), json, "deterministic");
});

test("patch-tuesday: earlier window days carry the default fixture's rows, and the status follows the rows", () => {
  for (let n = 1; n < CVE_WINDOW_DAYS; n++) assert.deepEqual(fixtureCveDay(window[n], NOW, PT), fixtureCveDay(window[n], NOW, "default"), window[n]);
  const status = fixtureCveStatus(NOW, PT);
  assert.equal(status.days[0].n, expectedRows.length);
  assert.deepEqual(status.days.map((d) => d.n).slice(1), fixtureCveStatus(NOW).days.map((d) => d.n).slice(1));
  const all = window.flatMap((d) => fixtureCveDay(d, NOW, PT)!.rows);
  const expected = tally(all, NOW - DAY_MS);
  assert.deepEqual([status.vendors, status.counts24h, status.vendorCount], [expected.vendors, expected.counts24h, expected.vendors.length]);
  assert.ok(status.vendors.some(([k]) => k === "microsoft"));
  assert.ok(Buffer.byteLength(JSON.stringify(status)) <= 8_192);
  assert.equal(status.state, "ok");
  assert.deepEqual([status.skipped, status.missingDays, status.failAt], [[], [], null]);
});
