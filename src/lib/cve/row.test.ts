import { test } from "node:test";
import assert from "node:assert/strict";
import { CVE_ROW_CAPS, capText, compareCveId, parseDayRows, rowKeys, rowOwns, type CveRow, type DayPayload } from "./row.ts";
import { publicRows } from "./record.ts";

/** The browser parser is the last gate before a stored row is rendered (CVE-08, T-32-11). */

const row = (over: Partial<CveRow> = {}): CveRow => ({
  i: "CVE-2026-1001",
  o: "microsoft",
  k: "microsoft",
  own: 1,
  ob: Date.UTC(2026, 11, 23, 15),
  t: "A title",
  d: "A description.",
  a: [["Microsoft", "Windows", "1.0 to before 2.0"]],
  an: 1,
  r: [["Advisory", "https://msrc.microsoft.com/x"]],
  rn: 1,
  s: [9.8, "3.1", "CNA"],
  kv: "2026-12-02",
  e: [0.5, 0.9],
  ...over,
});
const payload = (rows: unknown[]): unknown => ({ v: 1, day: "20261223", epssDate: "2026-12-23", rows });

test("capText: at the cap unchanged, one over is cut to the cap ending in an ellipsis (CVE-08)", () => {
  assert.equal(capText("a".repeat(160), 160), "a".repeat(160));
  const cut = capText("a".repeat(161), 160);
  assert.equal(Array.from(cut).length, 160);
  assert.ok(cut.endsWith("…"));
});

test("capText counts code points: 160 emoji are unchanged and no surrogate pair is ever split", () => {
  const emoji = "😀".repeat(160);
  assert.equal(capText(emoji, 160), emoji);
  const cut = capText("😀".repeat(161), 160);
  assert.equal(Array.from(cut).length, 160);
  assert.equal(cut, "😀".repeat(159) + "…");
  assert.doesNotMatch(cut, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/, "no lone high surrogate");
});

test("compareCveId orders by year then by sequence number as numbers", () => {
  assert.ok(compareCveId("CVE-2026-999", "CVE-2026-1000") < 0);
  assert.ok(compareCveId("CVE-2025-99999", "CVE-2026-1") < 0);
  assert.equal(compareCveId("CVE-2026-5", "CVE-2026-5"), 0);
  assert.deepEqual(["CVE-2026-1000", "CVE-2025-99999", "CVE-2026-999"].sort(compareCveId), ["CVE-2025-99999", "CVE-2026-999", "CVE-2026-1000"]);
});

test("parseDayRows accepts what publicRows writes, hash dropped", () => {
  const blob = { v: 1 as const, day: "20261223", epssDate: null, rows: [{ ...row(), h: "0123456789ab", u: 0 }] };
  const parsed = parseDayRows(JSON.parse(JSON.stringify(publicRows(blob))));
  assert.deepEqual(parsed, { v: 1, day: "20261223", epssDate: null, rows: [row()] } satisfies DayPayload);
});

test("parseDayRows rejects a row with an extra key, including the stored hash", () => {
  assert.equal(parseDayRows(payload([{ ...row(), x: 1 }])), null);
  assert.equal(parseDayRows(payload([{ ...row(), h: "0123456789ab" }])), null);
});

test("parseDayRows rejects a non-http URL, userinfo, an id that is not a CVE id, an over-long title and a bad kv", () => {
  const bad: Partial<CveRow>[] = [
    { r: [["x", "javascript:x"]] },
    { r: [["x", "https://user:pw@x.test/"]] },
    { r: [["x", "https://x.test/" + "a".repeat(300)]] },
    { i: "CVE-26-1" },
    { t: "a".repeat(CVE_ROW_CAPS.title + 1) },
    { kv: "yes" as never },
    { e: [2, 0.5] as never },
    { s: [11, "3.1", "CNA"] as never },
  ];
  for (const b of bad) assert.equal(parseDayRows(payload([row(b)])), null, JSON.stringify(b));
});

test("parseDayRows rejects a format character in any text field, so the reader never trusts a row the writer would not write (WR-06)", () => {
  for (const bad of ["\u202E", "\u2066", "\u2069", "\u200B", "\uFEFF"]) {
    const rows: Partial<CveRow>[] = [
      { t: `a${bad}b` }, { d: `a${bad}b` }, { o: `a${bad}b` },
      { a: [[`a${bad}b`, "Windows", "1"]] }, { a: [["Microsoft", `a${bad}b`, "1"]] }, { a: [["Microsoft", "Windows", `1${bad}0`]] },
      { r: [[`Cisco${bad}`, "https://msrc.microsoft.com/x"]] },
    ];
    for (const b of rows) assert.equal(parseDayRows(payload([row(b)])), null, JSON.stringify(b));
  }
  assert.ok(parseDayRows(payload([row({ t: "ok" })])), "a clean row still parses");
});

test("parseDayRows accepts the absent and the zero forms of kv, e and s", () => {
  const lean = row({ kv: undefined, e: undefined, s: 0 });
  delete lean.kv;
  delete lean.e;
  assert.ok(parseDayRows(payload([lean])));
  assert.ok(parseDayRows(payload([row({ kv: 0, e: 0 })])));
});

test("parseDayRows rejects a non-object and a malformed envelope", () => {
  for (const bad of [null, "x", 1, [], { v: 1 }, { v: 2, day: "20261223", epssDate: null, rows: [] }, { v: 1, day: "2026-12-23", epssDate: null, rows: [] }]) {
    assert.equal(parseDayRows(bad), null, JSON.stringify(bad));
  }
});

// --- every vendor key of a row (32-05 amendment) -------------------------------------------------

const multi = (over: Partial<CveRow> = {}) => row({ k: "cisco", own: 0, ks: ["cisco", "microsoft", "fortinet"], ow: ["microsoft"], ...over });

test("a row stored before ks existed still parses: its keys are [k], and it owns k only when own is 1", () => {
  const old = row();
  assert.ok(parseDayRows(payload([old])));
  assert.deepEqual(rowKeys(old), ["microsoft"]);
  assert.equal(rowOwns(old, "microsoft"), true);
  assert.equal(rowOwns(old, "cisco"), false);
  assert.equal(rowOwns(row({ own: 0 }), "microsoft"), false);
  assert.deepEqual(rowKeys(row({ k: "unmapped", own: 0 })), []);
});

test("a multi-vendor row parses and round-trips with ks and ow in canonical order; ow says which key the CNA owns", () => {
  const m = multi();
  const parsed = parseDayRows(JSON.parse(JSON.stringify(payload([m]))));
  assert.deepEqual(parsed?.rows[0], m);
  assert.deepEqual(Object.keys(parsed!.rows[0]).slice(0, 7), ["i", "o", "k", "own", "ks", "ow", "ob"]);
  assert.deepEqual(rowKeys(m), ["cisco", "microsoft", "fortinet"]);
  assert.equal(rowOwns(m, "microsoft"), true);
  assert.equal(rowOwns(m, "cisco"), false);
  assert.equal(rowOwns(m, "linux"), false);
});

test("parseRow rejects an inconsistent ks or ow, and any key list on an unmapped row", () => {
  const bad: Partial<CveRow>[] = [
    { ks: ["cisco"], ow: [] },
    { ks: ["cisco", "microsoft"], ow: undefined },
    { ks: undefined, ow: ["cisco"] },
    { ks: ["microsoft", "cisco"], ow: [] },
    { ks: ["cisco", "cisco"], ow: [] },
    { ks: ["cisco", "unmapped"], ow: [] },
    { ks: ["cisco", "Bad Key"], ow: [] },
    { ks: ["cisco", "microsoft"], ow: ["fortinet"] },
    { ks: ["cisco", "microsoft"], ow: ["microsoft", "microsoft"] },
    { ks: ["cisco", ...Array.from({ length: 64 }, (_, n) => `v${n}`)], ow: [] },
    { k: "unmapped", ks: ["unmapped", "cisco"], ow: [] },
  ];
  for (const b of bad) assert.equal(parseDayRows(payload([multi(b)])), null, JSON.stringify(b));
  assert.ok(parseDayRows(payload([multi({ ks: ["cisco", ...Array.from({ length: 63 }, (_, n) => `v${n}`)], ow: [] })])));
});
