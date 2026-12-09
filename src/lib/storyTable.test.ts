import { test } from "node:test";
import assert from "node:assert/strict";
import { IMPORTANCE_RANK, tableRows } from "./storyTable.ts";
import type { CveEnrichment, Importance } from "./types.ts";

const story = (id: string, importance: Importance, cves: string[] = []) => ({ id, importance, cves });

const entry = (over: Partial<CveEnrichment> = {}): CveEnrichment => ({
  kev: { state: "not-listed" },
  epss: { state: "no-row" },
  ssvc: { state: "not-assessed" },
  cvss: { state: "unscored" },
  ...over,
});

const scored = (score: number): CveEnrichment["epss"] => ({ state: "scored", score, percentile: 0.5, date: "2026-12-08" });
const cvss = (score: number): CveEnrichment["cvss"] => ({ state: "scored", score, source: "CNA", version: "3.1" });

test("IMPORTANCE_RANK orders Critical, High, Normal", () => {
  assert.deepEqual(IMPORTANCE_RANK, { critical: 0, high: 1, normal: 2 });
});

test("tableRows: Critical before High before Normal", () => {
  const rows = tableRows([story("n", "normal"), story("h", "high"), story("c", "critical")], {});
  assert.deepEqual(rows.map((r) => r.id), ["c", "h", "n"]);
});

test("tableRows: equal bands keep the input order", () => {
  const rows = tableRows([story("h2", "high"), story("c", "critical"), story("h1", "high"), story("h3", "high")], {});
  assert.deepEqual(rows.map((r) => r.id), ["c", "h2", "h1", "h3"]);
});

test("tableRows: scores come from the strongest CVE, and KEV outranks a higher EPSS", () => {
  const byCve = {
    "CVE-2099-0001": entry({ epss: scored(0.9), cvss: cvss(5) }),
    "CVE-2099-0002": entry({ kev: { state: "listed", added: "2026-12-01", due: "2026-12-22", ransomware: false }, epss: scored(0.1), cvss: cvss(9.8) }),
  };
  const [row] = tableRows([story("a", "high", ["CVE-2099-0001", "CVE-2099-0002"])], byCve);
  assert.equal(row.epss, 0.1);
  assert.equal(row.cvss, 9.8);
});

test("tableRows: no-row, unavailable, unscored and a missing entry give null", () => {
  const byCve = {
    "CVE-2099-0001": entry({ epss: { state: "no-row" }, cvss: { state: "unscored" } }),
    "CVE-2099-0002": entry({ epss: { state: "unavailable" }, cvss: { state: "unavailable" } }),
  };
  for (const cve of ["CVE-2099-0001", "CVE-2099-0002", "CVE-2099-0003"]) {
    const [row] = tableRows([story("a", "normal", [cve])], byCve);
    assert.equal(row.epss, null, cve);
    assert.equal(row.cvss, null, cve);
  }
  const [none] = tableRows([story("a", "normal", ["CVE-2099-0001"])], undefined);
  assert.deepEqual([none.epss, none.cvss], [null, null]);
});

test("tableRows: a story with no CVE gives null and null", () => {
  assert.deepEqual(tableRows([story("a", "normal")], {}), [{ id: "a", importance: "normal", epss: null, cvss: null }]);
});

test("tableRows does not mutate its input", () => {
  const input = [story("n", "normal"), story("c", "critical")];
  tableRows(input, {});
  assert.deepEqual(input.map((s) => s.id), ["n", "c"]);
});
