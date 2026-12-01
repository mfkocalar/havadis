import type { ErrorReason, PollTier, SourceConfig, SourceStatus, SourceView } from "../types.ts";
import type { FetchOutcome } from "./outcome.ts";

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

/**
 * Every scheduling and health threshold in one place (D-10, SRC-13, SRC-15).
 * The tier intervals carry a 5-minute slack under the nominal hour, 3 h and
 * 12 h so regeneration jitter never skips a whole extra window (A2). Tuning
 * values only: nothing here switches a source off.
 */
export const HEALTH_POLICY = {
  tierIntervalMs: { P0: 0, P1: 55 * MIN, P2: 175 * MIN, P3: 715 * MIN } as Record<PollTier, number>,
  backoffBaseMs: 30 * MIN,
  backoffCapMs: {
    "rate-limited": 12 * HOUR,
    "not-found": 24 * HOUR,
    "server-error": 12 * HOUR,
    timeout: 12 * HOUR,
    "invalid-feed": 12 * HOUR,
    other: 12 * HOUR,
  } as Record<ErrorReason, number>,
  jitterRatio: 0.2,
  degradedFails: 3,
  degradedAfterMs: 72 * HOUR,
  quietFactor: 3,
  forcedFullMs: 6 * HOUR,
  cadenceSample: 20,
  cadenceMinDates: 3,
};

/** The longest wait any writer schedules: the backoff caps, the 12 h Retry-After cap and the P3 interval plus jitter all fit under it. */
export const MAX_WAIT_MS = Math.max(...Object.values(HEALTH_POLICY.backoffCapMs));

/** What the store keeps per source about its health. Times are epoch milliseconds. */
export type HealthRecord = {
  okAt: number | null;
  newestItemAt: number | null;
  gapMs: number | null;
  fails: number;
  firstFailAt: number | null;
  reason: ErrorReason | null;
  nextAt: number;
  checkedAt: number;
  fullAt: number | null;
};

export type FetchDecision = { fetch: false } | { fetch: true; conditional: boolean };

/**
 * Source-status semantics (SRC-14). This file owns how a source's health is
 * derived. Pure functions only: no clock, no I/O, an input record is never
 * mutated.
 */
export function unknownSourceView(id: string): SourceView {
  return {
    id,
    status: "unknown",
    lastSuccessAt: null,
    lastNewItemAt: null,
    reason: null,
    nextTryAt: null,
  };
}

/** A small deterministic string hash (FNV-1a), never a random source. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** Plus or minus `jitterRatio` of `intervalMs`, the same for the same id and salt. */
export function jitterMs(id: string, salt: number, intervalMs: number): number {
  const unit = (hash(`${id}:${salt}`) / 0xffffffff) * 2 - 1; // [-1, 1]
  return Math.round(unit * HEALTH_POLICY.jitterRatio * intervalMs);
}

/** The wait after `fails` consecutive failures: doubling from 30 min, jittered, never past the cap. */
export function backoffMs(reason: ErrorReason, fails: number, id: string): number {
  const cap = HEALTH_POLICY.backoffCapMs[reason];
  const exponent = Math.min(Math.max(fails, 1) - 1, 30);
  const d = Math.min(cap, HEALTH_POLICY.backoffBaseMs * 2 ** exponent);
  return Math.min(cap, d + jitterMs(id, fails, d));
}

/**
 * Median gap between a feed's newest distinct item dates (SRC-15, A5): dates
 * before 2000-01-01 or after `now` plus a day are ignored, duplicates collapse,
 * the newest 20 are used, fewer than 3 give no cadence. An even count of gaps
 * gives the mean of the middle two, rounded to the nearest millisecond.
 */
export function medianGap(dates: readonly number[], now: number): number | null {
  const floor = Date.UTC(2000, 0, 1);
  const ceiling = now + 24 * HOUR;
  const distinct = [...new Set(dates.filter((d) => Number.isFinite(d) && d >= floor && d <= ceiling))]
    .sort((a, b) => b - a)
    .slice(0, HEALTH_POLICY.cadenceSample);
  if (distinct.length < HEALTH_POLICY.cadenceMinDates) return null;
  const gaps = distinct.slice(1).map((d, i) => distinct[i] - d).sort((a, b) => a - b);
  const mid = gaps.length >> 1;
  return gaps.length % 2 === 1 ? gaps[mid] : Math.round((gaps[mid - 1] + gaps[mid]) / 2);
}

/**
 * Whether to fetch a source now, and whether conditionally. No record: fetch.
 * `now` at or past `nextAt` fetches, earlier skips (never before the tier, the
 * backoff or a Retry-After). Stored records are untrusted (T-23-29), so a
 * `nextAt` more than `MAX_WAIT_MS` ahead is not believed and fetches. A fetch
 * is conditional only when a stored items record exists and a full fetch
 * happened within `forcedFullMs` and not in the future, so a stuck validator
 * cannot freeze a source (T-23-19). There is no other override of the tier.
 */
export function decide(rec: HealthRecord | null, hasItems: boolean, now: number): FetchDecision {
  if (rec === null) return { fetch: true, conditional: false };
  if (now < rec.nextAt && rec.nextAt - now <= MAX_WAIT_MS) return { fetch: false };
  const fresh = rec.fullAt !== null && rec.fullAt <= now && now - rec.fullAt <= HEALTH_POLICY.forcedFullMs;
  return { fetch: true, conditional: hasItems && fresh };
}

/** The next record after one fetch outcome. A failing source is never disabled. */
export function applyOutcome(
  rec: HealthRecord | null,
  outcome: FetchOutcome,
  source: SourceConfig,
  conditional: boolean,
  now: number
): HealthRecord {
  if (outcome.kind === "error") {
    const fails = (rec?.fails ?? 0) + 1;
    return {
      okAt: rec?.okAt ?? null,
      newestItemAt: rec?.newestItemAt ?? null,
      gapMs: rec?.gapMs ?? null,
      fails,
      firstFailAt: rec && rec.fails > 0 ? rec.firstFailAt : now,
      reason: outcome.reason,
      nextAt: now + Math.max(backoffMs(outcome.reason, fails, source.id), outcome.retryAfterMs ?? 0),
      checkedAt: now,
      fullAt: rec?.fullAt ?? null,
    };
  }
  const tier = HEALTH_POLICY.tierIntervalMs[source.pollTier];
  const computed = now + tier + jitterMs(source.id, Object.keys(HEALTH_POLICY.tierIntervalMs).indexOf(source.pollTier), tier);
  // A Retry-After still in force from a failure before this success is honoured.
  const nextAt = rec !== null && rec.fails > 0 ? Math.max(computed, Math.min(rec.nextAt, now + MAX_WAIT_MS)) : computed;
  const priorNewest = rec?.newestItemAt == null ? null : Math.min(rec.newestItemAt, now);
  const base = {
    okAt: now,
    fails: 0,
    firstFailAt: null,
    reason: null,
    nextAt,
    checkedAt: now,
  };
  if (outcome.kind === "not-modified") {
    return {
      ...base,
      newestItemAt: priorNewest,
      gapMs: rec?.gapMs ?? null,
      fullAt: rec?.fullAt ?? null,
    };
  }
  const seen = outcome.newestItemAt === null ? null : Math.min(outcome.newestItemAt, now);
  const dates = outcome.articles.map((a) => Date.parse(a.publishedAt));
  return {
    ...base,
    newestItemAt: seen === null ? priorNewest : Math.max(priorNewest ?? seen, seen),
    gapMs: medianGap(dates, now) ?? rec?.gapMs ?? null,
    fullAt: conditional ? (rec?.fullAt ?? null) : now,
  };
}

/** Status from a record: Degraded, then Backing off, then Quiet (SRC-13, SRC-15), else Healthy. */
export function deriveStatus(rec: HealthRecord | null, now: number): SourceStatus {
  if (rec === null) return "unknown";
  const stale =
    rec.okAt !== null
      ? now - rec.okAt > HEALTH_POLICY.degradedAfterMs
      : rec.firstFailAt !== null && now - rec.firstFailAt > HEALTH_POLICY.degradedAfterMs;
  if (rec.fails >= HEALTH_POLICY.degradedFails || stale) return "degraded";
  if (rec.fails >= 1) return "backing-off";
  if (
    rec.newestItemAt !== null &&
    rec.gapMs !== null &&
    now - rec.newestItemAt > HEALTH_POLICY.quietFactor * rec.gapMs
  ) {
    return "quiet";
  }
  return "healthy";
}

const iso = (t: number | null): string | null => (t === null ? null : new Date(t).toISOString());

export function toSourceView(id: string, rec: HealthRecord | null, now: number): SourceView {
  if (rec === null) return unknownSourceView(id);
  const status = deriveStatus(rec, now);
  const failing = status === "backing-off" || status === "degraded";
  return {
    id,
    status,
    lastSuccessAt: iso(rec.okAt),
    lastNewItemAt: iso(rec.newestItemAt),
    reason: failing ? rec.reason : null,
    nextTryAt: failing ? iso(rec.nextAt) : null,
  };
}
