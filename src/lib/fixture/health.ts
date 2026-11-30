import { unknownSourceView } from "../ingest/health.ts";
import type { ErrorReason, SourceConfig, SourceStatus, SourceView } from "../types.ts";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

type Override = {
  status: SourceStatus;
  reason?: ErrorReason;
  /** Offsets from `now` in ms; negative is the past. `null` means no time recorded. */
  lastSuccess?: number | null;
  lastNewItem?: number | null;
  nextTry?: number | null;
};

/**
 * The committed health picture of a fixture build (SRC-15, D-05): every source
 * is healthy except these, so the /sources viewport pass sees all five statuses,
 * both detail-line forms, a cap, a filter and both time forms. Each id carries
 * the property it is chosen for (cap, filter) in the registry; fixture.test.ts
 * fails if an id disappears. Every time derives from `now`, so one clock gives
 * one overlay.
 */
const OVERRIDES: Record<string, Override> = {
  // title filter, quiet for 20 days
  huntress: { status: "quiet", lastNewItem: -20 * DAY },
  // cap, backing off with a future retry
  "paloalto-psirt": {
    status: "backing-off",
    reason: "rate-limited",
    lastSuccess: -50 * MIN,
    nextTry: 45 * MIN,
  },
  "ivanti-security": {
    status: "degraded",
    reason: "server-error",
    lastSuccess: -4 * DAY,
    lastNewItem: -9 * DAY,
    nextTry: 6 * HOUR,
  },
  // cap, backing off with a retry time already past and an unlisted reason
  cccs: { status: "backing-off", reason: "other", nextTry: -5 * MIN },
  "jpcert-en": { status: "unknown" },
  // healthy with no item ever seen
  "project-zero": { status: "healthy", lastNewItem: null },
  // quiet for more than 300 days, so the date-only time form shows
  "dfir-report": { status: "quiet", lastNewItem: -400 * DAY },
};

function at(now: number, offset: number | null | undefined, fallback: number | null): string | null {
  const ms = offset === undefined ? fallback : offset;
  return ms === null ? null : new Date(now + ms).toISOString();
}

/** One deterministic `SourceView` per source, in input order. Fixture builds only. */
export function fixtureSourceViews(sources: readonly SourceConfig[], now: number): SourceView[] {
  return sources.map((source) => {
    const o = OVERRIDES[source.id];
    if (o?.status === "unknown") return unknownSourceView(source.id);
    return {
      id: source.id,
      status: o?.status ?? "healthy",
      lastSuccessAt: at(now, o?.lastSuccess, -10 * MIN),
      lastNewItemAt: at(now, o?.lastNewItem, -2 * HOUR),
      reason: o?.reason ?? null,
      nextTryAt: at(now, o?.nextTry, null),
    };
  });
}
