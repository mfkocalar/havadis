import { test } from "node:test";
import assert from "node:assert/strict";
import type { EnrichmentHealth, KevMap, KevRead } from "../types.ts";
import { enrichmentNotice, kevHealth, uniqueCves } from "./enrich.ts";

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

test("enrichmentNotice is null when KEV and EPSS are ok, including nothing requested", () => {
  assert.equal(enrichmentNotice(healthOf("ok", "ok")), null);
  const none = healthOf("ok", "ok");
  none.epss = { status: "ok", requested: 0, unavailable: 0 };
  assert.equal(enrichmentNotice(none), null);
});

test("enrichmentNotice names each single-provider state with the fixed wording", () => {
  assert.equal(enrichmentNotice(healthOf("unavailable", "ok")), "KEV data unavailable");
  assert.equal(enrichmentNotice(healthOf("stale", "ok")), "KEV data from 2026-10-06");
  assert.equal(enrichmentNotice(healthOf("ok", "unavailable")), "EPSS data unavailable");
  assert.equal(enrichmentNotice(healthOf("ok", "partial")), "EPSS partially unavailable");
});

test("enrichmentNotice joins the KEV part before the EPSS part with a middle dot", () => {
  assert.equal(
    enrichmentNotice(healthOf("unavailable", "unavailable")),
    "KEV data unavailable · EPSS data unavailable"
  );
  assert.equal(
    enrichmentNotice(healthOf("stale", "partial")),
    "KEV data from 2026-10-06 · EPSS partially unavailable"
  );
});

test("enrichmentNotice falls back to unavailable for an unparseable stale date", () => {
  const h = healthOf("stale", "ok");
  h.kev = { status: "stale", fetchedAt: "not a date <b>x</b>" };
  assert.equal(enrichmentNotice(h), "KEV data unavailable");
  h.kev = { status: "stale", fetchedAt: null };
  assert.equal(enrichmentNotice(h), "KEV data unavailable");
});

test("enrichmentNotice output is null or fixed vocabulary for every status combination, never false assurance", () => {
  const fixed =
    /^(KEV data unavailable|KEV data from \d{4}-\d{2}-\d{2})?( · )?(EPSS data unavailable|EPSS partially unavailable)?( · )?(SSVC data unavailable|SSVC partially unavailable)?$/;
  for (const kev of ["ok", "stale", "unavailable"] as const) {
    for (const epss of ["ok", "partial", "unavailable"] as const) {
      for (const ssvc of ["ok", "partial", "unavailable"] as const) {
        const out = enrichmentNotice(healthOf(kev, epss, ssvc));
        const degraded = [kev !== "ok", epss !== "ok", ssvc !== "ok"].filter(Boolean).length;
        if (out === null) {
          assert.equal(degraded, 0);
          continue;
        }
        assert.match(out, fixed);
        assert.doesNotMatch(out, /not (?:in|listed in) kev|not exploited|safe/i);
        assert.equal(out.split(" · ").length, degraded);
      }
    }
  }
});

test("enrichmentNotice names the SSVC parts alone and joins the worst case in order", () => {
  assert.equal(enrichmentNotice(healthOf("ok", "ok", "unavailable")), "SSVC data unavailable");
  assert.equal(enrichmentNotice(healthOf("ok", "ok", "partial")), "SSVC partially unavailable");
  const none = healthOf("ok", "ok", "ok");
  none.ssvc = { status: "ok", requested: 0, unavailable: 0 };
  assert.equal(enrichmentNotice(none), null);
  assert.equal(
    enrichmentNotice(healthOf("unavailable", "unavailable", "unavailable")),
    "KEV data unavailable · EPSS data unavailable · SSVC data unavailable"
  );
  assert.equal(
    enrichmentNotice(healthOf("stale", "ok", "partial")),
    "KEV data from 2026-10-06 · SSVC partially unavailable"
  );
});

