import { test } from "node:test";
import assert from "node:assert/strict";
import { CVE_WINDOW_DAYS, windowDays } from "../cve/collect.ts";
import { parseDayRows, rowKeys, type CveRow } from "../cve/row.ts";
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
