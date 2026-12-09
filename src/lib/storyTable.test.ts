import { test } from "node:test";
import assert from "node:assert/strict";
import { IMPORTANCE_RANK, countStrip, sortRows, tableRows, type TableRow } from "./storyTable.ts";
import type { CveEnrichment, EnrichmentHealth, Importance } from "./types.ts";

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

const row = (id: string, epss: number | null, cvss: number | null): TableRow => ({ id, importance: "normal", epss, cvss });

test("sortRows: importance returns the rows in input order", () => {
  const rows = [row("a", 0.1, 1), row("b", 0.9, 9), row("c", null, null)];
  assert.deepEqual(sortRows(rows, "importance").map((r) => r.id), ["a", "b", "c"]);
});

test("sortRows: epss and cvss put the highest first, unscored last, ties in input order", () => {
  const rows = [row("a", 0.1, 5), row("n", null, null), row("b", 0.9, 5), row("z", 0, 0), row("c", 0.1, 9.8)];
  assert.deepEqual(sortRows(rows, "epss").map((r) => r.id), ["b", "a", "c", "z", "n"]);
  assert.deepEqual(sortRows(rows, "cvss").map((r) => r.id), ["c", "a", "b", "z", "n"]);
});

test("sortRows: a score of zero sorts above an unscored row", () => {
  assert.deepEqual(sortRows([row("n", null, null), row("z", 0, 0)], "epss").map((r) => r.id), ["z", "n"]);
});

test("sortRows does not mutate its input", () => {
  const rows = [row("a", 0.1, 1), row("b", 0.9, 9)];
  sortRows(rows, "epss");
  assert.deepEqual(rows.map((r) => r.id), ["a", "b"]);
});

const GEN = "2026-12-09T12:00:00.000Z";
const okHealth = { kev: { status: "ok" as const, fetchedAt: GEN } } as EnrichmentHealth;
const listed = (added: string): CveEnrichment["kev"] => ({ state: "listed", added, due: "2027-01-01", ransomware: false });
const strip = (id: string, importance: Importance, cves: string[] = [], publishedAt = "2026-01-01T00:00:00Z") => ({
  id,
  importance,
  cves,
  publishedAt,
});

test("countStrip: critical and high count their own bands, high excludes critical", () => {
  const c = countStrip([strip("a", "critical"), strip("b", "high"), strip("c", "high"), strip("d", "normal")], {}, okHealth, GEN);
  assert.equal(c.critical, 1);
  assert.equal(c.high, 2);
});

test("countStrip: recent counts publishedAt at or after generatedAt minus 24 hours", () => {
  const c = countStrip(
    [
      strip("exact", "normal", [], "2026-12-08T12:00:00.000Z"),
      strip("late", "normal", [], "2026-12-08T12:00:00.001Z"),
      strip("early", "normal", [], "2026-12-08T11:59:59.999Z"),
    ],
    {},
    okHealth,
    GEN,
  );
  assert.equal(c.recent, 2);
});

test("countStrip: kev counts distinct listed CVEs added from the UTC date minus 6 days, once when shared", () => {
  const byCve = {
    "CVE-2099-0001": entry({ kev: listed("2026-12-03") }), // boundary: 12-09 minus 6 days
    "CVE-2099-0002": entry({ kev: listed("2026-12-02") }), // too old
    "CVE-2099-0003": entry({ kev: { state: "not-listed" } }),
    "CVE-2099-0004": entry({ kev: listed("2026-12-09") }),
  };
  const c = countStrip(
    [
      strip("a", "critical", ["CVE-2099-0001", "CVE-2099-0002"]),
      strip("b", "critical", ["CVE-2099-0001", "CVE-2099-0003"]),
      strip("c", "high", ["CVE-2099-0004"]),
    ],
    byCve,
    okHealth,
    GEN,
  );
  assert.equal(c.kev, 2);
});

test("countStrip: kev is 0, not null, when KEV is healthy and nothing is recent", () => {
  assert.equal(countStrip([strip("a", "normal", ["CVE-2099-0003"])], { "CVE-2099-0003": entry() }, okHealth, GEN).kev, 0);
});

test("countStrip: kev is null when KEV health is stale or unavailable", () => {
  const byCve = { "CVE-2099-0001": entry({ kev: listed("2026-12-09") }) };
  for (const status of ["stale", "unavailable"] as const) {
    const health = { kev: { status, fetchedAt: null } } as EnrichmentHealth;
    assert.equal(countStrip([strip("a", "critical", ["CVE-2099-0001"])], byCve, health, GEN).kev, null, status);
  }
});

test("countStrip: kev is null when a subject CVE has no entry or an unavailable KEV state", () => {
  const stories = [strip("a", "critical", ["CVE-2099-0001"])];
  assert.equal(countStrip(stories, {}, okHealth, GEN).kev, null, "missing entry");
  assert.equal(countStrip(stories, undefined, okHealth, GEN).kev, null, "no map");
  assert.equal(countStrip(stories, { "CVE-2099-0001": entry({ kev: { state: "unavailable" } }) }, okHealth, GEN).kev, null, "unavailable");
});
