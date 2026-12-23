import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAdvisoryFilters } from "../readerState.ts";
import type { CveRow } from "./row.ts";
import { whyText } from "../importance/why.ts";
import { signalContext } from "../signalTags.ts";
import {
  activeFilterCount, advisoryTags, cveOrgUrl, countLine, effectiveFilters, filterLine, filterRows, groupHeader, hiddenLines, layoutDay, layoutDays, matchReason, mergeDays,
  productsLine, publisherLabel, rowAssessment, rowDetail, rowEnrichment, rowTitle, selectRows, SHOW_FEWER, vendorCounts, viewKey, windowOptions,
} from "./view.ts";
import type { AdvisoryFilters } from "../readerState.ts";
import { DEFAULT_ADVISORY_FILTERS } from "../readerState.ts";

const GEN = "2026-12-23T10:00:00.000Z";
const GEN_MS = Date.parse(GEN);
const HOUR = 3_600_000;

let seq = 0;
function mk(over: Partial<CveRow> = {}): CveRow {
  seq += 1;
  return {
    i: `CVE-2099-${1000 + seq}`, o: "cna", k: "cisco", own: 0, ob: GEN_MS - HOUR, t: "Title", d: "Description.",
    a: [["Cisco", "IOS", "1.0"]], an: 1, r: [], rn: 0, s: [5, "3.1", "CNA"], kv: 0, e: [0.01, 0.1], ...over,
  };
}

test("rowEnrichment reads each signal honestly: listed, not listed and unavailable stay three states", () => {
  const listed = rowEnrichment(mk({ kv: "2026-12-02", e: [0.42, 0.97], s: [9.8, "3.1", "CNA"] }), "2026-12-23");
  assert.deepEqual(listed.kev, { state: "listed", added: "2026-12-02", due: "", ransomware: false });
  assert.deepEqual(listed.epss, { state: "scored", score: 0.42, percentile: 0.97, date: "2026-12-23" });
  assert.deepEqual(listed.cvss, { state: "scored", score: 9.8, source: "CNA", version: "3.1" });
  assert.deepEqual(listed.ssvc, { state: "not-assessed" });
  const none = rowEnrichment(mk({ kv: 0, e: 0, s: 0 }), null);
  assert.deepEqual([none.kev.state, none.epss.state, none.cvss.state], ["not-listed", "no-row", "unscored"]);
  const gone = rowEnrichment(mk({ kv: undefined, e: undefined }), null);
  assert.deepEqual([gone.kev.state, gone.epss.state], ["unavailable", "unavailable"]);
});

test("rowAssessment uses the existing rules with now = generatedAt; evidence only, withdrawn is normal", () => {
  const a = (over: Partial<CveRow>) => rowAssessment(mk(over), GEN);
  assert.equal(a({ kv: "2026-12-20" }).importance, "critical");
  assert.equal(a({ kv: "2025-01-02" }).importance, "high");
  assert.equal(a({ e: [0.12, 0.8] }).importance, "high");
  assert.equal(a({ s: [9.0, "3.1", "CNA"] }).importance, "high");
  assert.deepEqual(a({ s: [9.3, "2.0", "CNA"] }), { importance: "normal", why: null });
  assert.deepEqual(a({ w: 1, kv: "2026-12-20" }), { importance: "normal", why: null });
  assert.notEqual(a({ kv: "2026-12-20" }).why, null);
});

test("chain: a saved filter record reaches a laid-out, assessed day", () => {
  const filters = parseAdvisoryFilters('{"window":"24h","cvss":"any","kev":true,"epss":"any","own":false}');
  const fresh = mk({ kv: "2026-12-20", ob: GEN_MS - 2 * HOUR });
  const old = mk({ kv: "2026-12-20", ob: GEN_MS - 30 * HOUR });
  const unlisted = mk({ kv: 0, ob: GEN_MS - HOUR });
  const { rows } = filterRows([old, unlisted, fresh], filters, GEN);
  assert.deepEqual(rows.map((r) => r.i), [fresh.i]);
  const days = layoutDays(rows, GEN);
  assert.equal(days.length, 1);
  assert.equal(days[0].items.length, 1);
  const item = days[0].items[0];
  assert.equal(item.kind, "row");
  assert.equal(item.kind === "row" && item.a.importance, "critical");
});

const F = (over: Partial<AdvisoryFilters> = {}): AdvisoryFilters => ({ ...DEFAULT_ADVISORY_FILTERS, ...over });
const ids = (rows: CveRow[]) => rows.map((r) => r.i);
const V3 = (n: number): CveRow["s"] => [n, "3.1", "CNA"];

test("windowOptions and effectiveFilters follow the edition's day count", () => {
  const labels = (n: number) => windowOptions(n).map((o) => o.label);
  assert.deepEqual(labels(7), ["24 hours", "3 days", "7 days"]);
  assert.deepEqual(labels(5), ["24 hours", "3 days", "5 days"]);
  assert.deepEqual(labels(2), ["24 hours", "2 days"]);
  assert.deepEqual(labels(10), ["24 hours", "3 days", "7 days", "10 days"]);
  assert.equal(effectiveFilters(F({ window: 7 }), 5).window, 5);
  assert.equal(effectiveFilters(F({ window: "24h" }), 5).window, "24h");
  assert.equal(effectiveFilters(F({ window: 4 }), 10).window, 7);
  assert.equal(effectiveFilters(F({ window: 3 }), 10).window, 3);
});

test("ADV-02 thresholds keep the boundary and drop the value just under it, each case on its own", () => {
  const f = (cvss: AdvisoryFilters["cvss"], rows: CveRow[]) => ids(filterRows(rows, F({ cvss }), GEN).rows);
  const r = (s: CveRow["s"]) => mk({ s });
  const [a69, a70, a89, a90, v2] = [r(V3(6.9)), r(V3(7.0)), r(V3(8.9)), r(V3(9.0)), r([9.3, "2.0", "CNA"])];
  assert.deepEqual(f("7", [a69, a70]), [a70.i]);
  assert.deepEqual(f("9", [a89, a90, v2]), [a90.i]);
  const e = (epss: AdvisoryFilters["epss"], rows: CveRow[]) => ids(filterRows(rows, F({ epss }), GEN).rows);
  const [p0999, p10, p4999, p50] = [0.0999, 0.1, 0.4999, 0.5].map((x) => mk({ e: [x, 0.5] }));
  assert.deepEqual(e("10", [p0999, p10]), [p10.i]);
  assert.deepEqual(e("50", [p4999, p50]), [p50.i]);
  // epssPercent floors, so a row labelled 10% passes the 10% filter and one labelled 9% does not.
  assert.ok(advisoryTags(p10, signalContext({ kev: { status: "ok", fetchedAt: null }, epss: { status: "ok", requested: 0, unavailable: 0 }, ssvc: { status: "ok", requested: 0, unavailable: 0 } }, GEN)).some((t) => t.text === "EPSS 10%"));
});

test("a v2.0 score is dropped by the CVSS filter and is not counted as missing; missing signals are counted", () => {
  const rows = [mk({ s: [9.3, "2.0", "CNA"] }), mk({ s: 0 }), mk({ s: 0, e: 0 }), mk({ s: V3(9.1), e: undefined }), mk({ w: 1, s: 0, t: "x" })];
  const c = filterRows(rows, F({ cvss: "9" }), GEN);
  assert.equal(c.rows.length, 1);
  assert.equal(c.hiddenCvss, 2);
  const e = filterRows(rows, F({ epss: "10" }), GEN);
  assert.equal(e.rows.length, 0);
  assert.equal(e.hiddenEpss, 2);
  assert.equal(filterRows(rows, F(), GEN).hiddenCvss, 0);
});

test("ADV-01 window edges: 24 hours is inclusive to the millisecond; N days are whole UTC days", () => {
  const edge = mk({ ob: GEN_MS - 86_400_000 });
  const before = mk({ ob: GEN_MS - 86_400_001 });
  assert.deepEqual(ids(filterRows([edge, before], F({ window: "24h" }), GEN).rows), [edge.i]);
  const dayOne = mk({ ob: Date.UTC(2026, 11, 21, 0, 0, 0, 0) });
  const dayBefore = mk({ ob: Date.UTC(2026, 11, 20, 23, 59, 59, 999) });
  assert.deepEqual(ids(filterRows([dayOne, dayBefore], F({ window: 3 }), GEN).rows), [dayOne.i]);
});

test("mergeDays keeps one row per id, from the newer day, whatever the payload order", () => {
  const old = mk({ i: "CVE-2099-5000", t: "old" });
  const fresh = mk({ i: "CVE-2099-5000", t: "new" });
  const mkP = (day: string, rows: CveRow[]) => ({ v: 1 as const, day, epssDate: null, rows });
  for (const payloads of [[mkP("20261222", [old]), mkP("20261223", [fresh])], [mkP("20261223", [fresh]), mkP("20261222", [old])]]) {
    assert.deepEqual(mergeDays(payloads).map((r) => r.t), ["new"]);
  }
});

const keyRow = (k: string, over: Partial<CveRow> = {}) => mk({ k, ...over });

test("vendorCounts: count desc, name asc, key; saved keys listed at 0; Unmapped last", () => {
  const win = [...Array(3).fill(0).map(() => keyRow("cisco")), ...Array(3).fill(0).map(() => keyRow("fortinet")), keyRow("paloalto"), keyRow("unmapped"), keyRow("unmapped")];
  const filtered = [keyRow("cisco"), keyRow("fortinet"), keyRow("fortinet")];
  const out = vendorCounts(win, filtered, ["siemens"]);
  assert.deepEqual(out.map((v) => [v.key, v.count]), [["fortinet", 2], ["cisco", 1], ["paloalto", 0], ["siemens", 0], ["unmapped", 0]]);
  assert.equal(out[out.length - 1].name, "Unmapped vendors");
  const tied = vendorCounts([keyRow("fortinet"), keyRow("cisco")], [keyRow("fortinet"), keyRow("cisco")], []);
  assert.deepEqual(tied.map((v) => v.key), ["cisco", "fortinet", "unmapped"]);
});

test("multi-vendor rows (roadmap amendment): selection and counts use every affected key, one row per CVE", () => {
  const ab = mk({ k: "microsoft", ks: ["microsoft", "paloalto"], ow: ["microsoft"], own: 1 });
  const ba = mk({ k: "paloalto", ks: ["paloalto", "microsoft"], ow: ["paloalto"], own: 1 });
  const six = ["a", "b", "c", "d", "e", "f"].map((p): [string, string, string] => ["Linux", `Component ${p}`, ""]);
  const late = mk({ k: "linux", ks: ["linux", "fortinet"], ow: ["linux"], own: 1, a: six, an: 7 });
  const rows = [ab, ba, late];
  assert.deepEqual(ids(selectRows(rows, ["microsoft"])), [ab.i, ba.i]);
  assert.deepEqual(ids(selectRows(rows, ["paloalto"])), [ab.i, ba.i]);
  assert.deepEqual(ids(selectRows(rows, ["microsoft", "paloalto"])), [ab.i, ba.i]);
  assert.deepEqual(ids(selectRows(rows, ["fortinet"])), [late.i]);
  assert.deepEqual(ids(selectRows([...rows].reverse(), ["fortinet", "microsoft"])), [late.i, ba.i, ab.i]);
  const counts = Object.fromEntries(vendorCounts(rows, rows, []).map((v) => [v.key, v.count]));
  assert.deepEqual([counts.microsoft, counts.paloalto, counts.linux, counts.fortinet], [2, 2, 1, 1]);
  // Own-record attribution follows the selected vendor, not the grouping key.
  assert.equal(viewKey(ab, ["paloalto"]), "paloalto");
  assert.equal(publisherLabel(ab, "paloalto").own, false);
  assert.equal(publisherLabel(ab, "microsoft").own, true);
  assert.equal(publisherLabel(ab).own, true);
  assert.deepEqual(ids(filterRows(selectRows(rows, ["paloalto"]), F({ own: true }), GEN, ["paloalto"]).rows), [ba.i]);
  assert.deepEqual(ids(filterRows(selectRows(rows, ["microsoft"]), F({ own: true }), GEN, ["microsoft"]).rows), [ab.i]);
  assert.deepEqual(ids(filterRows(selectRows(rows, ["fortinet"]), F({ own: true }), GEN, ["fortinet"]).rows), []);
  assert.deepEqual(ids(filterRows(rows, F({ own: true }), GEN).rows).sort(), [ab.i, ba.i, late.i].sort());
  // Unmapped is selectable.
  assert.deepEqual(ids(selectRows([ab, keyRow("unmapped")], ["unmapped"])).length, 1);
});

const at = (day: string, hhmm: string) => Date.parse(`${day}T${hhmm}:00.000Z`);
const group = (key: string, n: number, over: Partial<CveRow> = {}) => Array.from({ length: n }, (_, j) => mk({ k: key, ob: at("2026-12-23", "08:00") + j * 60_000, ...over }));

test("layoutDay groups 5 or more same-vendor rows of one day, never fewer, never unmapped, never across midnight", () => {
  const kinds = (rows: CveRow[]) => layoutDay(rows, GEN).map((i) => i.kind);
  assert.deepEqual(kinds(group("microsoft", 5)), ["group"]);
  assert.deepEqual(kinds(group("microsoft", 4)), ["row", "row", "row", "row"]);
  const split = [...group("microsoft", 3).map((r) => ({ ...r, ob: at("2026-12-22", "23:59") })), ...group("microsoft", 3).map((r) => ({ ...r, ob: at("2026-12-23", "00:01") }))];
  const days = layoutDays(split, "2026-12-23T10:00:00.000Z");
  assert.deepEqual(days.map((d) => [d.day, d.items.map((i) => i.kind)]), [["2026-12-23", ["row", "row", "row"]], ["2026-12-22", ["row", "row", "row"]]]);
  assert.deepEqual(kinds(group("unmapped", 6)), ["row", "row", "row", "row", "row", "row"]);
  // A filter that takes 5 down to 4 turns the group back into rows.
  const five = group("microsoft", 5, { s: V3(7.5) });
  five[0].s = V3(5);
  const kept = filterRows(five, F({ cvss: "7" }), GEN).rows;
  assert.deepEqual(kinds(kept), ["row", "row", "row", "row"]);
});

test("a group shows every KEV, Critical and CVSS 9.0+ row; the rest are counted and ordered", () => {
  const base = at("2026-12-23", "06:00");
  const kev = mk({ k: "microsoft", kv: "2026-12-20", ob: base });
  const nine = mk({ k: "microsoft", s: V3(9.0), ob: base + 5 * 60_000 });
  const eightNine = mk({ k: "microsoft", s: V3(8.9), ob: base + 6 * 60_000 });
  const v2 = mk({ k: "microsoft", s: [9.3, "2.0", "CNA"], ob: base + 7 * 60_000 });
  const plain = Array.from({ length: 55 }, (_, j) => mk({ k: "microsoft", ob: base + (10 + j) * 60_000 }));
  const [g] = layoutDay([kev, nine, eightNine, v2, ...plain], GEN);
  assert.equal(g.kind, "group");
  if (g.kind !== "group") return;
  assert.deepEqual(g.shown.map((x) => x.row.i), [kev.i, nine.i]);
  assert.equal(g.rest.length, 57);
  assert.ok(g.rest.every((x, j, a) => j === 0 || a[j - 1].row.ob >= x.row.ob));
  assert.equal(g.more, "Show 57 more");
  assert.equal(g.moreLabel, "Show 57 more Microsoft CVEs");
  assert.equal(g.header, "Microsoft · 59 CVEs · 1 KEV · 1 critical");
  assert.equal(SHOW_FEWER, "Show fewer");
  const [none] = layoutDay(group("microsoft", 5), GEN);
  assert.equal(none.kind === "group" && none.shown.length, 0);
  assert.equal(none.kind === "group" && none.more, "Show 5 more");
  assert.equal(groupHeader("microsoft", group("microsoft", 5).map((row) => ({ row, a: rowAssessment(row, GEN) }))), "Microsoft · 5 CVEs");
});

test("day items sort by best row: KEV, then Critical, then newest, then key, then id", () => {
  const a = mk({ k: "cisco", ob: at("2026-12-23", "09:00") });
  const b = mk({ k: "cisco", kv: "2025-01-02", ob: at("2026-12-23", "01:00") });
  const c = mk({ k: "cisco", ob: at("2026-12-23", "09:00"), i: "CVE-2099-0001" });
  const d = mk({ k: "alpha", ob: at("2026-12-23", "09:00"), i: "CVE-2099-0002" });
  const order = (rows: CveRow[]) => layoutDay(rows, GEN).map((i) => (i.kind === "row" ? i.row.i : ""));
  assert.deepEqual(order([a, b, c, d]), [b.i, d.i, c.i, a.i]);
  assert.deepEqual(order([d, c, b, a]), order([a, b, c, d]));
  const days = layoutDays([a, mk({ ob: at("2026-12-21", "09:00") })], GEN);
  assert.deepEqual(days.map((x) => [x.label, x.count]), [["23 Dec 2026", "1 CVE"], ["21 Dec 2026", "1 CVE"]]);
});

test("KEV never behind Show more: over every filter combination, no KEV-listed row is in a group's rest", () => {
  const rows = [
    ...group("microsoft", 40, { s: V3(5) }), ...group("microsoft", 3, { kv: "2026-12-20", e: [0.7, 0.9], s: V3(9.8) }), ...group("microsoft", 2, { kv: "2024-03-01", s: 0, e: 0 }),
    ...group("fortinet", 6, { s: V3(9.0), e: [0.5, 0.9] }), ...group("fortinet", 2, { kv: "2026-11-30", s: V3(7.0) }),
    mk({ k: "unmapped", kv: "2026-12-01" }), mk({ w: 1, s: 0, t: "Rejected." }),
  ];
  let groups = 0;
  for (const window of ["24h", 3, 7] as const) for (const cvss of ["any", "7", "9"] as const) for (const kev of [false, true]) for (const epss of ["any", "10", "50"] as const) for (const own of [false, true]) {
    for (const day of layoutDays(filterRows(rows, F({ window, cvss, kev, epss, own }), GEN).rows, GEN)) {
      for (const item of day.items) {
        if (item.kind !== "group") continue;
        groups += 1;
        assert.ok(item.rest.every((x) => typeof x.row.kv !== "string"), "a KEV row is behind the button");
        assert.ok(item.shown.every((x) => typeof x.row.kv === "string" || x.a.importance === "critical" || (x.row.s !== 0 && x.row.s[1] !== "2.0" && x.row.s[0] >= 9)));
      }
    }
  }
  assert.ok(groups > 10);
});

test("countLine with a selection counts only the selected vendors, so one selected vendor never reads as two", () => {
  const ab = mk({ k: "microsoft", ks: ["microsoft", "paloalto"], ow: [], own: 0 });
  assert.equal(countLine([ab], F(), GEN), "1 CVE from 2 vendors, 17 Dec 2026 to 23 Dec 2026 (UTC)");
  assert.equal(countLine([ab], F(), GEN, ["paloalto"]), "1 CVE from 1 vendor, 17 Dec 2026 to 23 Dec 2026 (UTC)");
  assert.equal(countLine([ab], F(), GEN, ["paloalto", "microsoft", "cisco"]), "1 CVE from 2 vendors, 17 Dec 2026 to 23 Dec 2026 (UTC)");
});

test("countLine, filterLine and hiddenLines", () => {
  const one = [mk()];
  assert.equal(countLine(one, F({ window: "24h" }), GEN), "1 CVE from 1 vendor, 22 Dec 2026 to 23 Dec 2026 (UTC)");
  assert.equal(countLine(one, F(), GEN), "1 CVE from 1 vendor, 17 Dec 2026 to 23 Dec 2026 (UTC)");
  assert.equal(countLine([keyRow("unmapped"), keyRow("unmapped"), keyRow("cisco")], F(), GEN), "3 CVEs from 1 vendor and unmapped vendors, 17 Dec 2026 to 23 Dec 2026 (UTC)");
  assert.equal(countLine([], F(), GEN), "0 CVEs from 0 vendors, 17 Dec 2026 to 23 Dec 2026 (UTC)");
  assert.equal(filterLine(F(), 7), null);
  assert.equal(filterLine(F({ window: 5 }), 5), null);
  assert.equal(filterLine(F({ cvss: "9", kev: true, window: "24h" }), 7), "Filters: CVSS 9.0+, KEV listed, last 24 hours");
  assert.equal(filterLine(F({ cvss: "7", kev: true, epss: "50", own: true, window: 3 }), 7), "Filters: CVSS 7.0+, KEV listed, EPSS 50% or more, vendor's own records only, last 3 days");
  assert.equal(filterLine(F({ epss: "10", window: 14 }), 31), "Filters: EPSS 10% or more, last 14 days");
  assert.deepEqual(hiddenLines({ hiddenCvss: 1, hiddenEpss: 2 }, F({ cvss: "7", epss: "10" })), [
    "1 CVE hidden because CVSS is not yet scored or unavailable.",
    "2 CVEs hidden because EPSS is not yet scored or unavailable.",
  ]);
  assert.deepEqual(hiddenLines({ hiddenCvss: 0, hiddenEpss: 3 }, F()), []);
  assert.deepEqual(hiddenLines({ hiddenCvss: 0, hiddenEpss: 0 }, F({ cvss: "7", epss: "10" })), []);
});

test("advisoryTags: honest KEV, EPSS and CVSS tags in that order", () => {
  const ctx = signalContext({ kev: { status: "ok", fetchedAt: null }, epss: { status: "ok", requested: 0, unavailable: 0 }, ssvc: { status: "ok", requested: 0, unavailable: 0 } }, GEN);
  const texts = (row: CveRow) => advisoryTags(row, ctx).map((t) => t.text);
  assert.deepEqual(texts(mk({ kv: "2026-12-02", e: [0.42, 0.9], s: V3(9.8) })), ["Exploited · KEV Dec 2", "EPSS 42%", "CVSS 9.8"]);
  assert.deepEqual(texts(mk({ kv: 0, e: 0, s: 0 })), ["EPSS not yet scored", "CVSS not yet scored"]);
  const unknown = advisoryTags(mk({ kv: undefined, e: undefined }), ctx);
  assert.deepEqual(unknown.map((t) => [t.signal, t.shape]), [["kev", "dashed"], ["epss", "dashed"], ["cvss", "outlined"]]);
  const plain = advisoryTags(mk({ s: 0 }), ctx).find((t) => t.signal === "cvss")!;
  assert.deepEqual([plain.kind, plain.shape], ["not-scored", "plain"]);
  assert.deepEqual(advisoryTags(mk({ w: 1, kv: "2026-12-02" }), ctx), []);
  const missing = advisoryTags({ ...mk(), s: undefined } as unknown as CveRow, ctx).find((t) => t.signal === "cvss")!;
  assert.deepEqual([missing.text, missing.shape], ["CVSS ?", "dashed"]);
});

test("row text: title, publisher, products, detail and the CVE record link", () => {
  assert.equal(rowTitle(mk({ t: "", d: "" })), "No title in the record");
  assert.equal(rowTitle(mk({ t: "", d: "First sentence here. Second sentence." })), "First sentence here.");
  assert.equal(rowTitle(mk({ w: 1, t: "", d: "" })), "This CVE record was rejected by its CNA.");
  assert.equal(rowTitle(mk({ t: "a   b\n c" })), "a b c");
  const long = "x".repeat(159) + "\u{1F468}\u200D\u{1F469}";
  assert.equal(Array.from(rowTitle(mk({ t: long }))).length, 160);
  assert.equal(productsLine(mk({ a: [], an: 0 })), "Affected products not stated in the record");
  assert.equal(productsLine(mk({ a: [["Fortinet", "FortiOS", ""]], an: 1 })), "FortiOS · versions not stated in the record");
  assert.equal(productsLine(mk({ a: [["Fortinet", "FortiOS", "7.0 to before 7.2"]], an: 1 })), "FortiOS 7.0 to before 7.2");
  assert.equal(productsLine(mk({ a: [["F", "FortiOS", ""], ["F", "X", ""]], an: 2 })), "FortiOS · versions not stated in the record · +1 product");
  assert.equal(productsLine(mk({ a: [["F", "FortiOS", "1"]], an: 9 })), "FortiOS 1 · +8 products");
  assert.deepEqual(publisherLabel(mk({ own: 1, o: "fortinet" })), { text: "Vendor's own record", title: "Assigned by the vendor's own CNA, fortinet.", own: true });
  assert.deepEqual(publisherLabel(mk({ o: "MITRE" })), { text: "Published by MITRE", title: null, own: false });
  assert.equal(publisherLabel(mk({ o: "" })).text, "Published by an unnamed CNA");
  assert.equal(cveOrgUrl("CVE-2026-12345"), "https://www.cve.org/CVERecord?id=CVE-2026-12345");
  assert.equal(cveOrgUrl("x"), null);
  assert.equal(cveOrgUrl("CVE-2026-12345/../x"), null);

  const empty = rowDetail(mk({ d: "", a: [], an: 0, r: [], rn: 0 }));
  assert.deepEqual([empty.description, empty.affected, empty.affectedNote, empty.references, empty.referencesNote], [
    "The record has no English description.", ["Affected products not stated in the record"], null, [], "The record lists no vendor reference.",
  ]);
  const full = rowDetail(mk({ a: [["Linux", "Kernel", "5.1"], ["Linux", "Other", ""]], an: 7, r: [["", "https://example.com/x"], ["Advisory", "https://a.test/y"]], rn: 9 }));
  assert.deepEqual(full.affected, ["Linux Kernel: 5.1", "Linux Other: versions not stated in the record"]);
  assert.equal(full.affectedNote, "List shortened in this edition. See the CVE record for all entries.");
  assert.deepEqual(full.references, [{ text: "example.com", url: "https://example.com/x" }, { text: "Advisory (a.test)", url: "https://a.test/y" }]);
  assert.equal(full.referencesNote, "+7 more in the CVE record");
  assert.equal(rowDetail(mk({ a: [["a", "b", "c"]], an: 1, r: [["n", "https://a.test"]], rn: 1 })).affectedNote, null);
  assert.equal(rowDetail(mk({ r: [["n", "https://a.test"]], rn: 1 })).referencesNote, null);
});

test("rowDetail: a reference label never stands without its host, so a misleading CNA-written name cannot hide the destination (WR-05)", () => {
  const [ref] = rowDetail(mk({ r: [["Cisco Security Advisory", "https://evil.example/path"]], rn: 1 })).references;
  assert.deepEqual(ref, { text: "Cisco Security Advisory (evil.example)", url: "https://evil.example/path" });
  const [bare] = rowDetail(mk({ r: [["", "https://evil.example/path"]], rn: 1 })).references;
  assert.equal(bare.text, "evil.example", "an empty name shows the host once");
});

test("no generated string reassures: over every row and every filter combination", () => {
  const BAD = /not exploited|no risk|\bsafe\b|no new cves/i;
  const ctx = signalContext({ kev: { status: "unavailable", fetchedAt: null }, epss: { status: "unavailable", requested: 0, unavailable: 0 }, ssvc: { status: "ok", requested: 0, unavailable: 0 } }, GEN);
  const rows = [
    mk(), mk({ kv: undefined, e: undefined }), mk({ kv: "2026-12-20", s: 0 }), mk({ kv: 0, e: 0, s: 0, a: [], an: 0, d: "", t: "" }), mk({ w: 1, t: "", s: 0 }),
    mk({ s: [9.3, "2.0", "CNA"], e: [0.0999, 0.1] }), ...group("microsoft", 6),
  ];
  const strings: string[] = [];
  for (const window of ["24h", 3, 7] as const) for (const cvss of ["any", "7", "9"] as const) for (const kev of [false, true]) for (const epss of ["any", "10", "50"] as const) for (const own of [false, true]) {
    const f = F({ window, cvss, kev, epss, own });
    const res = filterRows(rows, f, GEN);
    strings.push(countLine(res.rows, f, GEN), filterLine(f, 7) ?? "", ...hiddenLines(res, f));
    for (const day of layoutDays(res.rows, GEN)) {
      strings.push(day.label, day.count);
      for (const item of day.items) {
        if (item.kind === "group") strings.push(item.header, item.more, item.moreLabel);
        for (const { row, a } of item.kind === "row" ? [item] : [...item.shown, ...item.rest]) {
          strings.push(rowTitle(row), productsLine(row), publisherLabel(row).text, publisherLabel(row).title ?? "", a.why ? whyText(a.why) : "");
          for (const t of advisoryTags(row, ctx)) strings.push(t.text, t.title, t.srText);
          const d = rowDetail(row);
          strings.push(d.description, ...d.affected, d.affectedNote ?? "", d.referencesNote ?? "");
        }
      }
    }
  }
  assert.ok(strings.length > 300, String(strings.length));
  for (const s of strings) assert.doesNotMatch(s, BAD, s);
});

test("activeFilterCount counts the filters that differ from their default, with the window default following the edition", () => {
  assert.equal(activeFilterCount(F(), 7), 0);
  assert.equal(activeFilterCount(F({ window: 5 }), 5), 0, "the default of a 5-day edition is 5 days");
  assert.equal(activeFilterCount(F({ window: 7 }), 31), 0);
  assert.equal(activeFilterCount(F({ window: "24h" }), 7), 1);
  assert.equal(activeFilterCount(F({ window: 3, cvss: "9", kev: true, epss: "50", own: true }), 7), 5);
});

test("countLine never counts 'unmapped' as a vendor, so it agrees with the page intro's vendor count", () => {
  const range = "17 Dec 2026 to 23 Dec 2026 (UTC)";
  assert.equal(countLine([keyRow("cisco"), keyRow("fortinet"), keyRow("unmapped")], F(), GEN), `3 CVEs from 2 vendors and unmapped vendors, ${range}`);
  assert.equal(countLine([keyRow("unmapped"), keyRow("unmapped")], F(), GEN), `2 CVEs from unmapped vendors, ${range}`);
  assert.equal(countLine([keyRow("unmapped")], F(), GEN, ["unmapped"]), `1 CVE from unmapped vendors, ${range}`);
  assert.equal(countLine([keyRow("cisco")], F(), GEN), `1 CVE from 1 vendor, ${range}`);
});

const jointRows = () => {
  const edge: [string, string, string] = ["Microsoft", "Edge", ""];
  const pan: [string, string, string] = ["Palo Alto Networks", "PAN-OS", ""];
  const joint = mk({ k: "microsoft", ks: ["microsoft", "paloalto"], ow: ["microsoft"], own: 1, a: [edge, pan], an: 2 });
  const onlyA = mk({ k: "microsoft", own: 1, a: [edge], an: 1 });
  const onlyB = mk({ k: "paloalto", own: 1, a: [pan], an: 1 });
  return { joint, onlyA, onlyB, rows: [joint, onlyA, onlyB] };
};

test("one joint CVE (roadmap amendment): A only, B only and A with B each list it once, counts stay distinct, and only B's view says why it matched", () => {
  const { joint, onlyA, onlyB, rows } = jointRows();
  const shown = (selected: string[]) => ids(filterRows(selectRows(rows, selected), F(), GEN, selected).rows);
  assert.deepEqual(shown(["microsoft"]), [joint.i, onlyA.i]);
  assert.deepEqual(shown(["paloalto"]), [joint.i, onlyB.i]);
  assert.deepEqual(shown(["microsoft", "paloalto"]), [joint.i, onlyA.i, onlyB.i], "the joint CVE is one row, not two");
  // The selector counts the joint CVE once under each vendor; the list for both has three rows, not four.
  assert.deepEqual(vendorCounts(rows, rows, []).filter((v) => v.count > 0).map((v) => [v.key, v.count]), [["microsoft", 2], ["paloalto", 2]]);
  const both = selectRows(rows, ["microsoft", "paloalto"]);
  assert.equal(countLine(both, F(), GEN, ["microsoft", "paloalto"]), "3 CVEs from 2 vendors, 17 Dec 2026 to 23 Dec 2026 (UTC)");
  assert.equal(countLine(selectRows(rows, ["paloalto"]), F(), GEN, ["paloalto"]), "2 CVEs from 1 vendor, 17 Dec 2026 to 23 Dec 2026 (UTC)");
  // The match reason: nothing under the grouping vendor, a line under the secondary one.
  assert.equal(matchReason(joint, viewKey(joint, ["microsoft"])), null);
  assert.equal(matchReason(joint, viewKey(joint, ["paloalto"])), "Matched on Palo Alto Networks: PAN-OS");
  assert.equal(matchReason(joint, viewKey(joint, ["microsoft", "paloalto"])), null, "the grouping vendor is selected too, so it is read under that one");
  assert.equal(matchReason(joint, viewKey(joint, [])), null);
  assert.equal(matchReason(onlyB, "paloalto"), null);
});

test("matchReason: a vendor named only past the sixth affected entry says so, and a key the row does not carry gives nothing", () => {
  const six = ["a", "b", "c", "d", "e", "f"].map((p): [string, string, string] => ["Linux", `Component ${p}`, ""]);
  const late = mk({ k: "linux", ks: ["linux", "fortinet"], ow: ["linux"], own: 1, a: six, an: 7 });
  assert.equal(matchReason(late, "fortinet"), "Matched on Fortinet, named in an affected entry not shown here. See the CVE record.");
  assert.equal(matchReason(late, "linux"), null);
  assert.equal(matchReason(late, "cisco"), null);
  assert.equal(matchReason(keyRow("unmapped"), "unmapped"), null);
});

test("vendorCounts with the Publisher filter counts a CVE under a vendor only when that vendor's own CNA assigned it", () => {
  const edge: [string, string, string] = ["Microsoft", "Edge", ""];
  const pan: [string, string, string] = ["Palo Alto Networks", "PAN-OS", ""];
  const byA = mk({ k: "microsoft", ks: ["microsoft", "paloalto"], ow: ["microsoft"], own: 1, a: [edge, pan], an: 2 });
  const byB = mk({ k: "microsoft", ks: ["microsoft", "paloalto"], ow: ["paloalto"], own: 0, a: [edge, pan], an: 2 });
  const rows = [byA, byB];
  const counts = (own: boolean) => Object.fromEntries(vendorCounts(rows, rows, [], own).map((v) => [v.key, v.count]));
  assert.deepEqual([counts(false).microsoft, counts(false).paloalto], [2, 2]);
  assert.deepEqual([counts(true).microsoft, counts(true).paloalto], [1, 1]);
  assert.equal(counts(true).unmapped, 0);
});
