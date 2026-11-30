import type { Article, ErrorReason } from "../types.ts";

/**
 * The structured result of one fetch of one source (SRC-10). Only enums and
 * integers cross out of the fetch: an error carries a fixed `ErrorReason`, the
 * HTTP status (or null) and a Retry-After in milliseconds (or null), never an
 * error message, URL or any upstream text (T-23-13).
 */
export type FetchOutcome =
  | {
      kind: "ok";
      status: number;
      articles: Article[];
      itemCount: number;
      newestItemAt: number | null;
      etag: string | null;
      lastModified: string | null;
      durationMs: number;
    }
  | { kind: "not-modified"; status: 304; durationMs: number }
  | {
      kind: "error";
      reason: ErrorReason;
      status: number | null;
      retryAfterMs: number | null;
      durationMs: number;
    };

/** Conditional-GET validators held for a source, sent back verbatim (SRC-12). */
export type Validators = { etag: string | null; lastModified: string | null };

/** One regeneration's tally; the four add up to the number of enabled sources. */
export type IngestCounts = { ok: number; notModified: number; skipped: number; error: number };

/** A hostile Retry-After cannot exile a source for longer than this (assumption A3). */
export const RETRY_AFTER_CAP_MS = 12 * 60 * 60 * 1000;

export function classifyStatus(status: number): ErrorReason {
  if (status === 429) return "rate-limited";
  if (status === 404) return "not-found";
  if (status >= 500 && status <= 599) return "server-error";
  return "other";
}

export function parseRetryAfter(value: string | null, now: number): number | null {
  void now;
  if (value !== null && /^\d+$/.test(value)) return Number(value) * 1000;
  return null;
}

export function cleanValidator(value: string | null): string | null {
  return value ? value : null;
}

/** `ingest ` then the four integer counts as JSON, keys in this order. */
export function formatIngestLine(counts: IngestCounts): string {
  return `ingest ${JSON.stringify({
    ok: counts.ok,
    notModified: counts.notModified,
    skipped: counts.skipped,
    error: counts.error,
  })}`;
}
