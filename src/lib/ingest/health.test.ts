import { test } from "node:test";
import assert from "node:assert/strict";
import {
  HEALTH_POLICY,
  MAX_WAIT_MS,
  applyOutcome,
  backoffMs,
  decide,
  deriveStatus,
  jitterMs,
  medianGap,
  toSourceView,
  unknownSourceView,
  type HealthRecord,
} from "./health.ts";
import { RETRY_AFTER_CAP_MS, type FetchOutcome } from "./outcome.ts";
import { makeArticle, makeSource } from "../../../test/fixtures/makeArticle.ts";
import type { ErrorReason } from "../types.ts";

/** The health state machine is pure: every case here is a table row, no clock, no I/O (SRC-12, SRC-13, SRC-15). */

const NOW = Date.parse("2026-09-23T12:00:00.000Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

function rec(over: Partial<HealthRecord> = {}): HealthRecord {
  return {
    okAt: NOW - HOUR,
    newestItemAt: NOW - HOUR,
    gapMs: null,
    fails: 0,
    firstFailAt: null,
    reason: null,
    nextAt: NOW,
    checkedAt: NOW - HOUR,
    fullAt: NOW - HOUR,
    ...over,
  };
}

const err = (reason: ErrorReason, retryAfterMs: number | null = null): FetchOutcome => ({
  kind: "error",
  reason,
  status: null,
  retryAfterMs,
  durationMs: 1,
});
const ok = (dates: number[] = [], newestItemAt: number | null = null): FetchOutcome => ({
  kind: "ok",
  status: 200,
  articles: dates.map((d) => makeArticle({ publishedAt: new Date(d).toISOString() })),
  itemCount: dates.length,
  newestItemAt,
  etag: null,
  lastModified: null,
  durationMs: 1,
});
const notModified: FetchOutcome = { kind: "not-modified", status: 304, durationMs: 1 };
const src = makeSource({ id: "s", pollTier: "P1" });

// ---- backoff and jitter ----

test("backoffMs before jitter: 30 min, 60 min, 480 min at fails 1, 2, 5", () => {
  const withoutJitter = (fails: number) => {
    const d = Math.min(HEALTH_POLICY.backoffCapMs.other, HEALTH_POLICY.backoffBaseMs * 2 ** (fails - 1));
    return d;
  };
  assert.equal(withoutJitter(1), 30 * MIN);
  assert.equal(withoutJitter(2), 60 * MIN);
  assert.equal(withoutJitter(5), 480 * MIN);
  for (const fails of [1, 2, 5]) {
    const got = backoffMs("other", fails, "any-source");
    const d = withoutJitter(fails);
    assert.ok(Math.abs(got - d) <= 0.2 * d, `fails ${fails}: ${got} within 20% of ${d}`);
  }
});

test("backoff caps: 12 h for server-error from fails 6, 24 h for not-found from fails 7, never exceeded", () => {
  for (let fails = 6; fails < 40; fails++) {
    assert.ok(backoffMs("server-error", fails, "x") <= 12 * HOUR);
    assert.ok(backoffMs("server-error", fails, "x") >= 0.8 * 12 * HOUR);
  }
  for (let fails = 7; fails < 40; fails++) {
    assert.ok(backoffMs("not-found", fails, "x") <= 24 * HOUR);
    assert.ok(backoffMs("not-found", fails, "x") >= 0.8 * 24 * HOUR);
  }
  // not-found at fails 6 is still below its 24 h cap (960 min), so the cap differs per reason
  assert.ok(backoffMs("not-found", 6, "x") > 12 * HOUR);
  assert.ok(backoffMs("rate-limited", 12, "x") <= 12 * HOUR);
});

test("jitter is within plus or minus 20% and the same for the same id and salt, different across ids", () => {
  const seen = new Set<number>();
  for (const id of ["a", "b", "c", "d", "e", "f", "g", "h"]) {
    const j = jitterMs(id, 3, 100_000);
    assert.ok(Math.abs(j) <= 20_000);
    assert.equal(jitterMs(id, 3, 100_000), j);
    seen.add(j);
  }
  assert.ok(seen.size > 1, "ids spread out");
  assert.equal(jitterMs("a", 1, 0), 0);
});

// ---- applyOutcome ----

test("error nextAt is now plus max(backoff, Retry-After): 2 h beats 30 min, 30 min beats 60 s", () => {
  const backoff = backoffMs("rate-limited", 1, src.id);
  const long = applyOutcome(null, err("rate-limited", 2 * HOUR), src, false, NOW);
  assert.equal(long.nextAt, NOW + 2 * HOUR);
  const short = applyOutcome(null, err("rate-limited", 60_000), src, false, NOW);
  assert.equal(short.nextAt, NOW + backoff);
  assert.equal(short.fails, 1);
  assert.equal(short.firstFailAt, NOW);
  assert.equal(short.reason, "rate-limited");
});

test("error keeps okAt and the cadence, counts up, and keeps the first failure time", () => {
  const first = applyOutcome(rec({ gapMs: DAY }), err("server-error"), src, false, NOW);
  assert.equal(first.okAt, NOW - HOUR);
  assert.equal(first.gapMs, DAY);
  assert.equal(first.firstFailAt, NOW);
  const second = applyOutcome(first, err("timeout"), src, false, NOW + HOUR);
  assert.equal(second.fails, 2);
  assert.equal(second.firstFailAt, NOW);
  assert.equal(second.reason, "timeout");
});

test("success nextAt is now plus tier interval plus jitter; P0 is due again immediately", () => {
  const p1 = applyOutcome(null, ok([]), src, false, NOW);
  const interval = HEALTH_POLICY.tierIntervalMs.P1;
  assert.ok(p1.nextAt >= NOW + 0.8 * interval && p1.nextAt <= NOW + 1.2 * interval);
  const p0 = applyOutcome(null, ok([]), makeSource({ id: "z", pollTier: "P0" }), false, NOW);
  assert.equal(p0.nextAt, NOW);
  assert.deepEqual(decide(p0, true, NOW), { fetch: true, conditional: true });
});

test("success after a failure is never earlier than a Retry-After still in force", () => {
  const failed = applyOutcome(null, err("rate-limited", 10 * HOUR), src, false, NOW);
  const early = applyOutcome(failed, ok([]), src, false, NOW + HOUR);
  assert.ok(early.nextAt >= failed.nextAt);
  assert.equal(early.fails, 0);
  assert.equal(early.reason, null);
  assert.equal(early.firstFailAt, null);
});

test("ok: newestItemAt takes the larger value clamped to now; gapMs from all article dates; fullAt only when unconditional", () => {
  const dates = [NOW - 1 * DAY, NOW - 2 * DAY, NOW - 3 * DAY];
  const first = applyOutcome(null, ok(dates, NOW + 5 * DAY), src, false, NOW);
  assert.equal(first.newestItemAt, NOW, "a future item date is clamped to now");
  assert.equal(first.gapMs, DAY);
  assert.equal(first.fullAt, NOW);
  const older = applyOutcome(first, ok([NOW - 9 * DAY], NOW - 9 * DAY), src, true, NOW + HOUR);
  assert.equal(older.newestItemAt, NOW, "never moves backwards");
  assert.equal(older.gapMs, DAY, "fewer than 3 distinct dates keeps the previous gap");
  assert.equal(older.fullAt, NOW, "a conditional fetch keeps fullAt");
});

test("not-modified is a success that keeps newestItemAt, gapMs and fullAt", () => {
  const before = rec({ gapMs: DAY, newestItemAt: NOW - DAY, fullAt: NOW - 2 * HOUR, fails: 2, firstFailAt: NOW - 3 * HOUR, reason: "timeout" });
  const after = applyOutcome(before, notModified, src, true, NOW);
  assert.equal(after.okAt, NOW);
  assert.equal(after.fails, 0);
  assert.equal(after.reason, null);
  assert.equal(after.newestItemAt, NOW - DAY);
  assert.equal(after.gapMs, DAY);
  assert.equal(after.fullAt, NOW - 2 * HOUR);
});

test("applyOutcome never mutates its input record", () => {
  const before = rec({ fails: 1, firstFailAt: NOW - HOUR, reason: "other" });
  const frozen = JSON.stringify(before);
  applyOutcome(before, err("other"), src, false, NOW);
  applyOutcome(before, ok([NOW]), src, false, NOW);
  applyOutcome(before, notModified, src, true, NOW);
  assert.equal(JSON.stringify(before), frozen);
});

// ---- decide ----

test("decide: no record fetches unconditionally; now equal to nextAt fetches; one millisecond earlier skips", () => {
  assert.deepEqual(decide(null, false, NOW), { fetch: true, conditional: false });
  const r = rec({ nextAt: NOW });
  assert.deepEqual(decide(r, true, NOW), { fetch: true, conditional: true });
  assert.deepEqual(decide(r, true, NOW - 1), { fetch: false });
});

test("decide: conditional only with stored items; a record with fullAt older than 6 h or null fetches unconditionally", () => {
  assert.deepEqual(decide(rec(), false, NOW), { fetch: true, conditional: false });
  assert.deepEqual(decide(rec({ fullAt: NOW - 6 * HOUR }), true, NOW), { fetch: true, conditional: true });
  assert.deepEqual(decide(rec({ fullAt: NOW - 6 * HOUR - 1 }), true, NOW), { fetch: true, conditional: false });
  assert.deepEqual(decide(rec({ fullAt: null }), true, NOW), { fetch: true, conditional: false });
});

test("decide never fetches before nextAt, even when fullAt is stale", () => {
  assert.deepEqual(decide(rec({ nextAt: NOW + 1, fullAt: null }), true, NOW), { fetch: false });
});

test("decide: a nextAt more than 24 h ahead is never trusted; 24 h exactly still skips", () => {
  assert.deepEqual(decide(rec({ nextAt: NOW + DAY }), true, NOW), { fetch: false });
  assert.deepEqual(decide(rec({ nextAt: NOW + DAY + 1 }), true, NOW), { fetch: true, conditional: true });
  assert.deepEqual(decide(rec({ nextAt: 1e15 }), true, NOW), { fetch: true, conditional: true });
});

test("decide: a fullAt later than now never makes a fetch conditional; fullAt equal to now does", () => {
  assert.deepEqual(decide(rec({ fullAt: NOW + 1 }), true, NOW), { fetch: true, conditional: false });
  assert.deepEqual(decide(rec({ fullAt: NOW }), true, NOW), { fetch: true, conditional: true });
});

test("decide has no tier override (guard): a zero-failure record before nextAt skips whether or not items are stored", () => {
  assert.deepEqual(decide(rec({ fails: 0, nextAt: NOW + HOUR }), false, NOW), { fetch: false });
  assert.deepEqual(decide(rec({ fails: 0, nextAt: NOW + HOUR }), true, NOW), { fetch: false });
});

test("applyOutcome ok: a stored newestItemAt in the future is clamped to now", () => {
  const r = applyOutcome(rec({ newestItemAt: NOW + 1e12 }), ok([NOW - HOUR], NOW - HOUR), src, false, NOW);
  assert.equal(r.newestItemAt, NOW);
});

test("applyOutcome not-modified: a stored newestItemAt in the future is clamped to now", () => {
  const r = applyOutcome(rec({ newestItemAt: NOW + 1e12 }), notModified, src, true, NOW);
  assert.equal(r.newestItemAt, NOW);
});

test("a success after a failure never carries a stored nextAt beyond 24 h", () => {
  const poisoned = rec({ fails: 1, firstFailAt: NOW - HOUR, reason: "other", nextAt: NOW + 1e12 });
  assert.ok(applyOutcome(poisoned, ok([]), src, false, NOW).nextAt <= NOW + DAY);
  assert.ok(applyOutcome(poisoned, notModified, src, true, NOW).nextAt <= NOW + DAY);
});

test("a success after a failure keeps a legitimate Retry-After of 2 h (guard)", () => {
  const failed = rec({ fails: 1, firstFailAt: NOW - HOUR, reason: "rate-limited", nextAt: NOW + 2 * HOUR });
  assert.equal(applyOutcome(failed, ok([]), src, false, NOW).nextAt, NOW + 2 * HOUR);
  assert.equal(applyOutcome(failed, notModified, src, true, NOW).nextAt, NOW + 2 * HOUR);
});

test("MAX_WAIT_MS is 24 h and no nextAt applyOutcome writes is ever beyond now plus that (guard)", () => {
  assert.equal(MAX_WAIT_MS, 24 * HOUR);
  const reasons = Object.keys(HEALTH_POLICY.backoffCapMs) as ErrorReason[];
  for (const reason of reasons) {
    for (let fails = 1; fails <= 40; fails++) {
      for (const retryAfterMs of [null, RETRY_AFTER_CAP_MS]) {
        let r: HealthRecord | null = rec({ fails: fails - 1, firstFailAt: NOW - HOUR, reason });
        r = applyOutcome(r, err(reason, retryAfterMs), src, false, NOW);
        assert.ok(r.nextAt - NOW <= MAX_WAIT_MS, `${reason} fails ${fails} retryAfter ${retryAfterMs}`);
      }
    }
  }
  const poisoned = rec({ fails: 1, firstFailAt: NOW - HOUR, reason: "other", nextAt: NOW + 1e12 });
  for (const tier of Object.keys(HEALTH_POLICY.tierIntervalMs) as Array<keyof typeof HEALTH_POLICY.tierIntervalMs>) {
    const source = makeSource({ id: "tier", pollTier: tier });
    for (const prior of [null, rec(), poisoned]) {
      assert.ok(applyOutcome(prior, ok([]), source, false, NOW).nextAt - NOW <= MAX_WAIT_MS, `ok ${tier}`);
      assert.ok(applyOutcome(prior, notModified, source, true, NOW).nextAt - NOW <= MAX_WAIT_MS, `304 ${tier}`);
    }
  }
});

// ---- deriveStatus ----

test("deriveStatus: null unknown, 1 and 2 failures backing-off, 3 degraded, recovery healthy", () => {
  assert.equal(deriveStatus(null, NOW), "unknown");
  assert.equal(deriveStatus(rec({ fails: 1 }), NOW), "backing-off");
  assert.equal(deriveStatus(rec({ fails: 2 }), NOW), "backing-off");
  assert.equal(deriveStatus(rec({ fails: 3 }), NOW), "degraded");
  const recovered = applyOutcome(rec({ fails: 5 }), ok([]), src, false, NOW);
  assert.equal(deriveStatus(recovered, NOW), "healthy");
});

test("deriveStatus: 72 h without success, tested at minus and plus one millisecond", () => {
  assert.equal(deriveStatus(rec({ okAt: NOW - 72 * HOUR + 1 }), NOW), "healthy");
  assert.equal(deriveStatus(rec({ okAt: NOW - 72 * HOUR }), NOW), "healthy");
  assert.equal(deriveStatus(rec({ okAt: NOW - 72 * HOUR - 1 }), NOW), "degraded");
  const never = { okAt: null, fails: 1, newestItemAt: null };
  assert.equal(deriveStatus(rec({ ...never, firstFailAt: NOW - 72 * HOUR }), NOW), "backing-off");
  assert.equal(deriveStatus(rec({ ...never, firstFailAt: NOW - 72 * HOUR - 1 }), NOW), "degraded");
});

test("deriveStatus Quiet: strictly more than 3 times the gap; null gap never quiet; failure outranks quiet", () => {
  const base = { gapMs: DAY };
  assert.equal(deriveStatus(rec({ ...base, newestItemAt: NOW - 3 * DAY }), NOW), "healthy");
  assert.equal(deriveStatus(rec({ ...base, newestItemAt: NOW - 3 * DAY - 1 }), NOW), "quiet");
  assert.equal(deriveStatus(rec({ gapMs: null, newestItemAt: NOW - 400 * DAY }), NOW), "healthy");
  assert.equal(deriveStatus(rec({ ...base, newestItemAt: NOW - 9 * DAY, fails: 1 }), NOW), "backing-off");
});

// ---- toSourceView ----

test("toSourceView: reason and nextTryAt only for backing-off and degraded; null record is unknown", () => {
  assert.deepEqual(toSourceView("a", null, NOW), unknownSourceView("a"));
  const failing = rec({ fails: 1, reason: "server-error", nextAt: NOW + HOUR });
  const v = toSourceView("a", failing, NOW);
  assert.equal(v.status, "backing-off");
  assert.equal(v.reason, "server-error");
  assert.equal(v.nextTryAt, new Date(NOW + HOUR).toISOString());
  assert.equal(v.lastSuccessAt, new Date(NOW - HOUR).toISOString());
  const fine = toSourceView("a", rec({ reason: "server-error", nextAt: NOW + HOUR }), NOW);
  assert.equal(fine.reason, null);
  assert.equal(fine.nextTryAt, null);
  assert.deepEqual(Object.keys(fine).sort(), ["id", "lastNewItemAt", "lastSuccessAt", "nextTryAt", "reason", "status"]);
});

test("a failing source is never disabled: any failure count keeps a scheduled retry and a view", () => {
  let r: HealthRecord | null = null;
  for (let i = 0; i < 100; i++) {
    r = applyOutcome(r, err("not-found"), src, false, NOW + i * DAY);
    assert.ok(r.nextAt > NOW + i * DAY, "a retry is always scheduled");
    assert.ok(r.nextAt - (NOW + i * DAY) <= 24 * HOUR);
  }
  assert.equal(toSourceView("s", r, NOW + 100 * DAY).status, "degraded");
  assert.equal(Object.hasOwn(r as object, "enabled"), false, "no runtime path writes enabled");
});

// ---- medianGap ----

test("medianGap: odd and even counts, rounded mean of the middle two", () => {
  assert.equal(medianGap([NOW, NOW - DAY, NOW - 2 * DAY], NOW), DAY);
  // gaps 1, 2, 4, 5 (ms) -> middle two 2 and 4 -> 3
  const t = NOW - DAY;
  assert.equal(medianGap([t, t - 1, t - 3, t - 7, t - 12], NOW), 3);
  // gaps 1 and 2 -> mean 1.5 -> rounds to 2
  assert.equal(medianGap([t, t - 1, t - 3], NOW), 2);
});

test("medianGap: duplicates collapse; 2 distinct dates give null; bounds ignored", () => {
  assert.equal(medianGap([NOW, NOW, NOW - DAY, NOW - DAY], NOW), null);
  assert.equal(medianGap([], NOW), null);
  const epoch = [0, Date.parse("1999-12-31T23:59:59Z")];
  assert.equal(medianGap([NOW, NOW - DAY, ...epoch], NOW), null, "pre-2000 dates are ignored");
  assert.equal(medianGap([NOW, NOW - DAY, NOW + 2 * DAY], NOW), null, "dates past now plus a day are ignored");
  assert.equal(medianGap([NOW + DAY, NOW, NOW - DAY], NOW), DAY, "now plus exactly a day is kept");
  assert.equal(medianGap([NaN, NOW, NOW - DAY, NOW - 2 * DAY], NOW), DAY);
});

test("medianGap: only the newest 20 distinct dates count", () => {
  const recent = Array.from({ length: 20 }, (_, i) => NOW - i * HOUR);
  const ancient = [NOW - 400 * DAY, NOW - 500 * DAY]; // would drag the median if used
  assert.equal(medianGap([...ancient, ...recent], NOW), HOUR);
  // 21 dates with a huge oldest gap: the oldest is cut by the sample size
  assert.equal(medianGap([...recent, NOW - 365 * DAY], NOW), HOUR);
});

test("a batch-posting feed (all items on one timestamp) has no cadence and is never Quiet", () => {
  const batch = Array.from({ length: 10 }, () => NOW - 5 * DAY);
  const r = applyOutcome(null, ok(batch, NOW - 5 * DAY), src, false, NOW);
  assert.equal(r.gapMs, null);
  assert.equal(deriveStatus({ ...r, okAt: NOW + 60 * DAY }, NOW + 60 * DAY), "healthy", "five days or sixty days after the batch, still no cadence");
});

test("a source with a 1-day cadence turns Quiet only after more than 3 days", () => {
  const dates = [NOW - DAY, NOW - 2 * DAY, NOW - 3 * DAY, NOW - 4 * DAY];
  const r = applyOutcome(null, ok(dates, NOW - DAY), src, false, NOW);
  assert.equal(r.gapMs, DAY);
  assert.equal(deriveStatus(r, NOW + 2 * DAY), "healthy");
  assert.equal(deriveStatus(r, NOW + 2 * DAY + 1), "quiet");
});
