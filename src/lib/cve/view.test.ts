import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAdvisoryFilters } from "../readerState.ts";
import type { CveRow } from "./row.ts";
import { filterRows, layoutDays, rowAssessment, rowEnrichment } from "./view.ts";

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
