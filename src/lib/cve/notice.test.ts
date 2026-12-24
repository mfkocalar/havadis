import { test } from "node:test";
import assert from "node:assert/strict";
import { cveIncomplete, cveNoticeLines } from "./notice.ts";
import { CVE_LAG_THRESHOLD_MS } from "./release.ts";
import { enrichmentNoticeLines, kevNoticeLines } from "../enrichment/enrich.ts";
import { formatUtcDateTime } from "../formatUtcTime.ts";
import type { CveStatus, EnrichmentHealth } from "../types.ts";

/** The data status lines of /advisories (CVE-07): one honest line per collector condition. */

const GEN = "2026-12-23T10:00:00.000Z";
const genMs = Date.parse(GEN);
const iso = (ms: number): string => new Date(ms).toISOString();

const HEALTHY: EnrichmentHealth = {
  kev: { status: "ok", fetchedAt: "2026-12-23T09:00:00.000Z" },
  epss: { status: "ok", requested: 1, unavailable: 0 },
  ssvc: { status: "ok", requested: 0, unavailable: 0 },
};

const status = (over: Partial<CveStatus> = {}): CveStatus => ({
  state: "ok",
  windowDays: 7,
  lastReadAt: iso(genMs - 40 * 60_000),
  okAt: iso(genMs - 40 * 60_000),
  failAt: null,
  skipped: [],
  missingDays: [],
  days: [],
  counts24h: [],
  joint24h: [],
  vendors: [],
  vendorCount: 0,
  ...over,
});

const lines = (over: Partial<CveStatus> = {}, health: EnrichmentHealth = HEALTHY): string[] => cveNoticeLines(status(over), GEN, health);

test("a healthy status has no line", () => {
  assert.deepEqual(lines(), []);
});

test("lag is strictly over the threshold: 2 h 59 m is quiet, 3 h and a millisecond is a line naming the read", () => {
  assert.equal(CVE_LAG_THRESHOLD_MS, 3 * 3_600_000);
  assert.deepEqual(lines({ lastReadAt: iso(genMs - (CVE_LAG_THRESHOLD_MS - 60_000)) }), []);
  assert.deepEqual(lines({ lastReadAt: iso(genMs - CVE_LAG_THRESHOLD_MS) }), []);
  const late = iso(genMs - CVE_LAG_THRESHOLD_MS - 1);
  assert.deepEqual(lines({ lastReadAt: late }), [`CVE records were last read ${formatUtcDateTime(late)}. Newer records may be missing.`]);
});

test("skipped hourly releases: singular, three listed, and more than three counted", () => {
  const cut = (h: number) => `2026-12-23T${String(h).padStart(2, "0")}:00:00.000Z`;
  const tail = "Each release holds the whole day so far, so those records came with the next read and show its observed time.";
  assert.deepEqual(lines({ skipped: [cut(13)] }), [`1 hourly release was skipped (13:00 UTC). ${tail}`]);
  assert.deepEqual(lines({ skipped: [cut(9), cut(10)] }), [`2 hourly releases were skipped (09:00 UTC and 10:00 UTC). ${tail}`]);
  assert.deepEqual(lines({ skipped: [9, 10, 11, 12, 13].map(cut) }), [`5 hourly releases were skipped (09:00 UTC, 10:00 UTC, 11:00 UTC and 2 more). ${tail}`]);
});

test("end-of-day releases not yet read: one day, two days, and five days with the rest counted", () => {
  assert.deepEqual(lines({ missingDays: ["20261221"] }), [
    "The full-day release for 21 Dec 2026 has not been read yet. Records from that day may be missing.",
  ]);
  assert.deepEqual(lines({ missingDays: ["20261220", "20261221"] }), [
    "The full-day releases for 20 Dec 2026 and 21 Dec 2026 have not been read yet. Records from those days may be missing.",
  ]);
  assert.deepEqual(lines({ missingDays: ["20261216", "20261217", "20261218", "20261219", "20261220"] }), [
    "The full-day releases for 16 Dec 2026, 17 Dec 2026, 18 Dec 2026 and 2 more have not been read yet. Records from those days may be missing.",
  ]);
});

test("a failed read names the last good read, or says none is stored", () => {
  const ok = iso(genMs - 90 * 60_000);
  assert.deepEqual(lines({ failAt: iso(genMs - 60_000), okAt: ok, lastReadAt: ok }), [
    `The last read of the CVE List failed. This list is from ${formatUtcDateTime(ok)}.`,
  ]);
  assert.deepEqual(lines({ failAt: iso(genMs - 60_000), okAt: null }), [
    "The last read of the CVE List failed, and no earlier read is stored.",
  ]);
});

test("an unavailable collector state says so and nothing that depends on it: no lag, skip or missing-day line", () => {
  assert.deepEqual(
    lines({
      state: "unavailable",
      lastReadAt: iso(genMs - 10 * 3_600_000),
      skipped: ["2026-12-23T08:00:00.000Z"],
      missingDays: ["20261221"],
    }),
    ["CVE collector state is unavailable, so lag and skipped hours cannot be checked."],
  );
});

test("a window shorter than 7 days is named; 7 is quiet", () => {
  assert.deepEqual(lines({ windowDays: 5 }), ["This edition holds 5 days of CVE records. Showing the last 5 days, the longest it carries."]);
  assert.deepEqual(lines({ windowDays: 7 }), []);
});

test("KEV stale or unavailable appends the shared KEV lines; a healthy KEV adds none", () => {
  const unavailable: EnrichmentHealth = { ...HEALTHY, kev: { status: "unavailable", fetchedAt: null } };
  const stale: EnrichmentHealth = { ...HEALTHY, kev: { status: "stale", fetchedAt: "2026-12-21T04:30:00.000Z" } };
  assert.deepEqual(lines({}, unavailable), ["KEV data unavailable. Exploitation status may be missing."]);
  assert.deepEqual(lines({}, stale), kevNoticeLines(stale));
  assert.equal(kevNoticeLines(stale).length, 1);
  assert.deepEqual(kevNoticeLines(HEALTHY), []);
});

test("the order is failed read, unavailable, lag, skipped, missing days, short window, KEV", () => {
  const out = lines(
    {
      failAt: iso(genMs - 60_000),
      okAt: iso(genMs - 5 * 3_600_000),
      lastReadAt: iso(genMs - 5 * 3_600_000),
      skipped: ["2026-12-23T05:00:00.000Z"],
      missingDays: ["20261222"],
      windowDays: 6,
    },
    { ...HEALTHY, kev: { status: "unavailable", fetchedAt: null } },
  );
  assert.deepEqual(
    out.map((l) => l.split(" ").slice(0, 3).join(" ")),
    ["The last read", "CVE records were", "1 hourly release", "The full-day release", "This edition holds", "KEV data unavailable."],
  );
});

test("kevNoticeLines is the KEV part of enrichmentNoticeLines, byte for byte", () => {
  for (const kev of [
    { status: "unavailable", fetchedAt: null },
    { status: "stale", fetchedAt: "2026-12-21T04:30:00.000Z" },
    { status: "stale", fetchedAt: "not a date" },
    { status: "ok", fetchedAt: null },
  ] as const) {
    const health: EnrichmentHealth = { ...HEALTHY, kev };
    assert.deepEqual(enrichmentNoticeLines(health, 0), kevNoticeLines(health));
  }
});

test("no line, for any combination of conditions, reassures", () => {
  const bad = /no new|not exploited|\bsafe\b|no risk/i;
  const kevs: EnrichmentHealth["kev"][] = [HEALTHY.kev, { status: "unavailable", fetchedAt: null }, { status: "stale", fetchedAt: "2026-12-21T04:30:00.000Z" }];
  let seen = 0;
  for (const state of ["ok", "unavailable"] as const)
    for (const lag of [false, true])
      for (const skipped of [[], ["2026-12-23T05:00:00.000Z"], ["2026-12-23T05:00:00.000Z", "2026-12-23T06:00:00.000Z", "2026-12-23T07:00:00.000Z", "2026-12-23T08:00:00.000Z"]])
        for (const missingDays of [[], ["20261221"], ["20261220", "20261221"]])
          for (const failAt of [null, iso(genMs - 60_000)])
            for (const okAt of [null, iso(genMs - 3_600_000)])
              for (const windowDays of [1, 5, 7])
                for (const kev of kevs)
                  for (const line of lines({ state, lastReadAt: iso(genMs - (lag ? 4 : 1) * 3_600_000), skipped, missingDays, failAt, okAt, windowDays }, { ...HEALTHY, kev })) {
                    seen += 1;
                    assert.doesNotMatch(line, bad, line);
                  }
  assert.ok(seen > 500);
});

test("cveIncomplete is false for a healthy status and true for each gap on its own", () => {
  const incomplete = (over: Partial<CveStatus> = {}) => cveIncomplete(status(over), GEN);
  assert.equal(incomplete(), false);
  assert.equal(incomplete({ state: "unavailable" }), true);
  assert.equal(incomplete({ lastReadAt: iso(genMs - CVE_LAG_THRESHOLD_MS) }), false, "exactly the threshold is not late");
  assert.equal(incomplete({ lastReadAt: iso(genMs - CVE_LAG_THRESHOLD_MS - 1) }), true);
  assert.equal(incomplete({ skipped: ["2026-12-23T08:00:00.000Z"] }), true);
  assert.equal(incomplete({ missingDays: ["20261221"] }), true);
  assert.equal(incomplete({ failAt: iso(genMs - 60_000) }), true);
  assert.equal(incomplete({ lastReadAt: null }), false, "no read time alone is not a lag");
});

test("cveIncomplete agrees with cveNoticeLines: every line of the collector, other than the short-window note, comes with incomplete", () => {
  for (const over of [{}, { state: "unavailable" as const }, { skipped: ["2026-12-23T08:00:00.000Z"] }, { missingDays: ["20261221"] }, { failAt: iso(genMs - 1) }, { lastReadAt: iso(genMs - 4 * 3_600_000) }, { windowDays: 5 }]) {
    const s = status(over);
    const collectorLines = cveNoticeLines(s, GEN, HEALTHY).filter((l) => !l.startsWith("This edition holds"));
    assert.equal(cveIncomplete(s, GEN), collectorLines.length > 0, JSON.stringify(over));
  }
});
