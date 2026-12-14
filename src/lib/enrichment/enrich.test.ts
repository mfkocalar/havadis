import { test } from "node:test";
import assert from "node:assert/strict";
import type { CveEnrichment, EnrichmentHealth, KevMap, KevRead } from "../types.ts";
import { cvssUnavailableCount, enrichmentNoticeLines, kevHealth, uniqueCves } from "./enrich.ts";

/**
 * Hermetic tests for the KEV health and notice helpers (ENR-03, D-09, D-10): no network,
 * no clock; `now` is always passed in.
 */

const NOW = Date.parse("2026-10-09T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;

function mapFetchedAt(ms: number, ids: string[] = ["CVE-2024-0001"]): KevMap {
  const entries: KevMap["entries"] = {};
  for (const id of ids) {
    entries[id] = { added: "2026-10-03", due: "2026-10-24", ransomware: true };
  }
  return { version: 1, fetchedAt: new Date(ms).toISOString(), catalogVersion: "2026.10.08", entries };
}

const okRead = (map: KevMap): KevRead => ({ status: "ok", map });

test("uniqueCves returns valid IDs once each in first-appearance order", () => {
  const out = uniqueCves([
    { cves: ["CVE-2024-0001", "CVE-2024-0002", "not-a-cve", "cve-2024-0003"] },
    { cves: ["CVE-2024-0002", "CVE-2024-0004", "CVE-2024-0001 extra"] },
  ]);
  assert.deepStrictEqual(out, ["CVE-2024-0001", "CVE-2024-0002", "CVE-2024-0004"]);
  assert.deepStrictEqual(uniqueCves([]), []);
});

test("kevHealth: a map aged exactly 72 hours is ok, one millisecond more is stale", () => {
  const fetched = NOW - 72 * HOUR;
  const ok = kevHealth(okRead(mapFetchedAt(fetched)), NOW);
  assert.deepStrictEqual(ok, { status: "ok", fetchedAt: new Date(fetched).toISOString() });

  const stale = kevHealth(okRead(mapFetchedAt(fetched)), NOW + 1);
  assert.deepStrictEqual(stale, { status: "stale", fetchedAt: new Date(fetched).toISOString() });
});

test("kevHealth: a fetchedAt in the future counts as age 0", () => {
  const future = NOW + HOUR;
  assert.deepStrictEqual(kevHealth(okRead(mapFetchedAt(future)), NOW), {
    status: "ok",
    fetchedAt: new Date(future).toISOString(),
  });
});

test("kevHealth: unavailable with a null fetchedAt for any unusable read", () => {
  const unavailable = { status: "unavailable", fetchedAt: null };
  assert.deepStrictEqual(kevHealth({ status: "unavailable" }, NOW), unavailable);

  const wrongVersion = { ...mapFetchedAt(NOW), version: 2 } as unknown as KevMap;
  assert.deepStrictEqual(kevHealth(okRead(wrongVersion), NOW), unavailable);

  const noEntries = { ...mapFetchedAt(NOW), entries: null } as unknown as KevMap;
  assert.deepStrictEqual(kevHealth(okRead(noEntries), NOW), unavailable);

  const badDate = { ...mapFetchedAt(NOW), fetchedAt: "yesterday" };
  assert.deepStrictEqual(kevHealth(okRead(badDate), NOW), unavailable);

  assert.deepStrictEqual(kevHealth({ status: "ok", map: null } as unknown as KevRead, NOW), unavailable);
});

function healthOf(
  kev: EnrichmentHealth["kev"]["status"],
  epss: EnrichmentHealth["epss"]["status"],
  ssvc: EnrichmentHealth["ssvc"]["status"] = "ok"
): EnrichmentHealth {
  return {
    kev:
      kev === "unavailable"
        ? { status: kev, fetchedAt: null }
        : { status: kev, fetchedAt: "2026-10-06T08:00:00.000Z" },
    epss: { status: epss, requested: 4, unavailable: epss === "ok" ? 0 : epss === "partial" ? 1 : 4 },
    ssvc: { status: ssvc, requested: 4, unavailable: ssvc === "ok" ? 0 : ssvc === "partial" ? 1 : 4 },
  };
}

const L = {
  kevUnavailable: "KEV data unavailable. Exploitation status may be missing.",
  kevStale: "KEV data last refreshed Oct 6, 08:00 UTC. Newer exploitation listings may be missing.",
  epssUnavailable: "EPSS data unavailable. Exploitation probability may be missing.",
  epssPartial: "EPSS unavailable for some CVEs. Those show EPSS ?, not a low probability.",
  ssvcUnavailable: "CISA SSVC data unavailable. CISA exploitation assessments may be missing.",
  ssvcPartial:
    "CISA SSVC unavailable for some CVEs. Their assessment is missing from the rows, not a finding of none.",
  cvssUnavailable: "CVSS data unavailable. Severity scores may be missing.",
  cvssPartial:
    "CVSS unavailable for some CVEs. Their severity score is missing from the rows, not a low score.",
};
const KEV_STALE_PATTERN =
  /^KEV data last refreshed [A-Z][a-z]{2} \d{1,2}, \d{2}:\d{2} UTC\. Newer exploitation listings may be missing\.$/;
const FALSE_ASSURANCE =
  /not (?:in|listed in) kev|not exploited|no known exploitation|exploitation none|ssvc none|not assessed/i;

test("enrichmentNoticeLines is empty when every source is ok, including nothing requested", () => {
  assert.deepStrictEqual(enrichmentNoticeLines(healthOf("ok", "ok"), 0), []);
  const none = healthOf("ok", "ok");
  none.epss = { status: "ok", requested: 0, unavailable: 0 };
  none.ssvc = { status: "ok", requested: 0, unavailable: 0 };
  assert.deepStrictEqual(enrichmentNoticeLines(none, 0), []);
});

test("enrichmentNoticeLines: all-ok health with one CVSS miss yields exactly the CVSS partial line", () => {
  assert.deepStrictEqual(enrichmentNoticeLines(healthOf("ok", "ok"), 1), [L.cvssPartial]);
});

test("enrichmentNoticeLines: SSVC unavailable yields one CVSS unavailable line however many CVSS misses", () => {
  assert.deepStrictEqual(enrichmentNoticeLines(healthOf("ok", "ok", "unavailable"), 3), [
    L.ssvcUnavailable,
    L.cvssUnavailable,
  ]);
});

test("enrichmentNoticeLines names each single state with the fixed wording", () => {
  assert.deepStrictEqual(enrichmentNoticeLines(healthOf("unavailable", "ok"), 0), [L.kevUnavailable]);
  assert.deepStrictEqual(enrichmentNoticeLines(healthOf("stale", "ok"), 0), [L.kevStale]);
  assert.deepStrictEqual(enrichmentNoticeLines(healthOf("ok", "unavailable"), 0), [L.epssUnavailable]);
  assert.deepStrictEqual(enrichmentNoticeLines(healthOf("ok", "partial"), 0), [L.epssPartial]);
});

test("enrichmentNoticeLines: SSVC partial yields the SSVC line then the CVSS partial line", () => {
  assert.deepStrictEqual(enrichmentNoticeLines(healthOf("ok", "ok", "partial"), 0), [
    L.ssvcPartial,
    L.cvssPartial,
  ]);
  assert.deepStrictEqual(enrichmentNoticeLines(healthOf("ok", "ok", "partial"), 2), [
    L.ssvcPartial,
    L.cvssPartial,
  ]);
});

test("enrichmentNoticeLines: SSVC unavailable yields both unavailable lines", () => {
  assert.deepStrictEqual(enrichmentNoticeLines(healthOf("ok", "ok", "unavailable"), 0), [
    L.ssvcUnavailable,
    L.cvssUnavailable,
  ]);
});

test("enrichmentNoticeLines orders the worst case KEV, EPSS, SSVC, CVSS", () => {
  assert.deepStrictEqual(enrichmentNoticeLines(healthOf("unavailable", "unavailable", "unavailable"), 0), [
    L.kevUnavailable,
    L.epssUnavailable,
    L.ssvcUnavailable,
    L.cvssUnavailable,
  ]);
  assert.deepStrictEqual(enrichmentNoticeLines(healthOf("stale", "partial", "partial"), 0), [
    L.kevStale,
    L.epssPartial,
    L.ssvcPartial,
    L.cvssPartial,
  ]);
});

test("enrichmentNoticeLines falls back to the KEV unavailable line for an unparseable or null stale date", () => {
  const h = healthOf("stale", "ok");
  h.kev = { status: "stale", fetchedAt: "not a date <b>x</b>" };
  assert.deepStrictEqual(enrichmentNoticeLines(h, 0), [L.kevUnavailable]);
  h.kev = { status: "stale", fetchedAt: null };
  assert.deepStrictEqual(enrichmentNoticeLines(h, 0), [L.kevUnavailable]);
});

test("cvssUnavailableCount counts unavailable CVSS and missing entries, ignores scored, unscored, invalid and duplicate ids", () => {
  const entry = (cvss: CveEnrichment["cvss"], kev: CveEnrichment["kev"] = { state: "not-listed" }): CveEnrichment => ({
    kev,
    epss: { state: "no-row" },
    ssvc: kev.state === "listed" ? { state: "skipped" } : { state: "not-assessed" },
    cvss,
  });
  const byCve: Record<string, CveEnrichment> = {
    "CVE-2099-0001": entry({ state: "scored", score: 9.8, source: "CNA", version: "3.1" }),
    "CVE-2099-0002": entry({ state: "unscored" }),
    "CVE-2099-0003": entry({ state: "unavailable" }, { state: "listed", added: "2026-12-01", due: "2026-12-22", ransomware: false }),
    "CVE-2099-0004": entry({ state: "unavailable" }),
  };
  const articles = [
    { cves: ["CVE-2099-0001", "CVE-2099-0002", "CVE-2099-0003"] },
    { cves: ["CVE-2099-0003", "CVE-2099-0005", "cve-2099-0006", "not-a-cve"] },
  ];
  // 0003 (KEV-listed, SSVC skipped, CVSS unavailable) and 0005 (no entry) count; 0004 is not a subject CVE.
  assert.equal(cvssUnavailableCount(articles, byCve), 2);
  assert.equal(cvssUnavailableCount([], byCve), 0);
  assert.equal(cvssUnavailableCount([{ cves: ["constructor"] }], byCve), 0, "invalid ids never count");
});

test("enrichmentNoticeLines is fixed vocabulary for every status combination, never false assurance", () => {
  const fixed = new Set(Object.values(L));
  for (const kev of ["ok", "stale", "unavailable"] as const) {
    for (const epss of ["ok", "partial", "unavailable"] as const) {
      for (const ssvc of ["ok", "partial", "unavailable"] as const) {
        for (const cvss of [0, 1]) {
          const lines = enrichmentNoticeLines(healthOf(kev, epss, ssvc), cvss);
          const degraded = [kev !== "ok", epss !== "ok", ssvc !== "ok" || cvss > 0].filter(Boolean).length;
          assert.ok(lines.length >= degraded);
          assert.equal(lines.filter((l) => l.startsWith("CVSS ")).length <= 1, true, "at most one CVSS line");
          for (const line of lines) {
            assert.ok(fixed.has(line) || KEV_STALE_PATTERN.test(line), line);
            assert.doesNotMatch(line, FALSE_ASSURANCE);
          }
        }
      }
    }
  }
});

/** SSVC health with an explicit requested/unavailable pair, KEV and EPSS ok. */
function ssvcHealthOf(status: "partial" | "unavailable", requested: number, unavailable: number): EnrichmentHealth {
  const h = healthOf("ok", "ok");
  h.ssvc = { status, requested, unavailable };
  return h;
}
const capLine = (n: number, total: number): string =>
  `${n} of ${total} CVEs were not looked up because of the lookup limit; SSVC and CVSS are unavailable for them.`;

test("ENR-17: every CVE past the lookup limit failing yields the exact-count line and no generic SSVC or CVSS line", () => {
  assert.deepStrictEqual(enrichmentNoticeLines(ssvcHealthOf("partial", 137, 37), 37, 137), [capLine(37, 137)]);
});

test("ENR-17: failures beyond the cap add the generic lines after the cap line", () => {
  assert.deepStrictEqual(enrichmentNoticeLines(ssvcHealthOf("partial", 137, 40), 40, 137), [
    capLine(37, 137),
    L.ssvcPartial,
    L.cvssPartial,
  ]);
});

test("ENR-17: a CVSS-only miss beyond the cap adds only the CVSS partial line", () => {
  assert.deepStrictEqual(enrichmentNoticeLines(ssvcHealthOf("partial", 137, 37), 39, 137), [
    capLine(37, 137),
    L.cvssPartial,
  ]);
});

test("ENR-17: 100 CVEs show no lookup-limit line, 101 name exactly one", () => {
  assert.deepStrictEqual(enrichmentNoticeLines(healthOf("ok", "ok"), 0, 100), []);
  assert.deepStrictEqual(enrichmentNoticeLines(healthOf("ok", "ok"), 0, 0), []);
  assert.deepStrictEqual(enrichmentNoticeLines(ssvcHealthOf("partial", 101, 1), 1, 101), [capLine(1, 101)]);
  assert.equal(
    capLine(1, 101),
    "1 of 101 CVEs were not looked up because of the lookup limit; SSVC and CVSS are unavailable for them."
  );
});

test("ENR-17: a wholly unavailable SSVC keeps its two lines and gains the cap line only past the limit", () => {
  assert.deepStrictEqual(enrichmentNoticeLines(ssvcHealthOf("unavailable", 137, 137), 137, 137), [
    capLine(37, 137),
    L.ssvcUnavailable,
    L.cvssUnavailable,
  ]);
  assert.deepStrictEqual(enrichmentNoticeLines(ssvcHealthOf("unavailable", 100, 100), 100, 100), [
    L.ssvcUnavailable,
    L.cvssUnavailable,
  ]);
});

test("ENR-17: the cap line follows KEV and EPSS and precedes the SSVC lines", () => {
  const h = ssvcHealthOf("partial", 137, 40);
  h.kev = { status: "unavailable", fetchedAt: null };
  h.epss = { status: "partial", requested: 137, unavailable: 2 };
  assert.deepStrictEqual(enrichmentNoticeLines(h, 40, 137), [
    L.kevUnavailable,
    L.epssPartial,
    capLine(37, 137),
    L.ssvcPartial,
    L.cvssPartial,
  ]);
});

test("ENR-17: the cap line passes the false-assurance check and is the only line mentioning the limit", () => {
  const lines = enrichmentNoticeLines(ssvcHealthOf("partial", 137, 37), 37, 137);
  for (const line of lines) assert.doesNotMatch(line, FALSE_ASSURANCE);
  assert.equal(lines.filter((l) => l.startsWith("CVSS ")).length <= 1, true);
  assert.doesNotMatch(capLine(37, 137), /\b(?:low|none|safe)\b/i);
});
