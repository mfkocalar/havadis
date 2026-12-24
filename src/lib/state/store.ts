import { CVE_ID_SHAPE } from "../cveChips.ts";
import { SIGNAL_RETRY_MS } from "../enrichment/config.ts";
import { MAX_WAIT_MS, type HealthRecord } from "../ingest/health.ts";
import { cleanValidator } from "../ingest/outcome.ts";
import { MENTIONED_CVE_CAP } from "../pipeline/extractCves.ts";
import { SUMMARY_MAX_CHARS } from "../pipeline/truncateSummary.ts";
import type { Article, ErrorReason, SourceConfig } from "../types.ts";

/**
 * The persistence seam for source health and last-good items (SRC-11). Plan
 * 23-06 plugs Upstash into it; until then production uses `NULL_STORE`, the
 * KV-down path. One `load` and at most one `save` per regeneration.
 *
 * Stored records are untrusted: they are parsed strictly, and a source's name,
 * tier and type always come from the registry, never from the store (T-23-18).
 * Both records are versioned (`v: 1` on items, D-07); a format change bumps the
 * version and costs a cold start.
 */

/** What an item keeps: exactly the fields `composeFrontPage` cannot rebuild. */
export type StoredItem = {
  title: string;
  url: string;
  publishedAt: string;
  summary: string;
  mentionedCves: string[];
};

/** Items and their validators are written together, so a validator always belongs to the items beside it. */
export type ItemsRecord = {
  v: 1;
  etag: string | null;
  lastModified: string | null;
  fetchedAt: number;
  items: StoredItem[];
};

export type StateSnapshot = { health: Map<string, HealthRecord>; items: Map<string, ItemsRecord> };
export type StateWrites = StateSnapshot;

/** The shape of storyId/articleId output: the only story ids that may become history keys or fields (T-31-08). */
export const STORY_ID_SHAPE = /^[A-Za-z0-9_-]{12}$/;

/** What one history read asks for. `days` are UTC YYYYMMDD event-bucket keys, newest first; `days[0]` is the run's own day. */
export type HistoryQuery = { stories: readonly string[]; cves: readonly string[]; days: readonly string[] };
/** Raw stored values; `stories` and `cves` are aligned index-for-index with the query, `events` holds every value found in the requested day buckets. */
export type HistoryRead = { meta: string | null; stories: (string | null)[]; cves: (string | null)[]; events: string[] };

/** Every stored history record as raw strings; `events` is keyed by UTC YYYYMMDD, then by event id. Only the maintainer export reads it. */
export type HistoryDump = {
  meta: string | null;
  stories: Record<string, string>;
  cves: Record<string, string>;
  events: Record<string, Record<string, string>>;
};

/**
 * The change-history seam (HIST-04, D-22): every layout-specific command lives behind it in
 * `kv.ts`. A null read means "history unavailable", never empty (D-16). A commit resolves true
 * only when every command it issued resolved; callers pass the run's UTC YYYYMMDD `day`.
 */
export type HistoryStore = {
  read(q: HistoryQuery): Promise<HistoryRead | null>;
  /** One day bucket of events (event id to serialized event). The D-15 order is the caller's job: events, then state, then meta. */
  commitEvents(day: string, events: Record<string, string>): Promise<boolean>;
  /** Story and CVE state (id to serialized state), kept 90 days. `day` is the run's UTC YYYYMMDD; this layout does not use it. */
  commitState(day: string, w: { stories: Record<string, string>; cves: Record<string, string> }): Promise<boolean>;
  commitMeta(value: string): Promise<boolean>;
  /**
   * Lists every stored record plus the event buckets of `days` (UTC YYYYMMDD). For the maintainer
   * export only (D-14): it never runs on the request path and works with the read-only token.
   * Null on any failure or an unfinished scan, never a partial dump.
   */
  dump(days: readonly string[]): Promise<HistoryDump | null>;
};

export type CollectorWrite = { key: string; value: string; ttlSeconds: number | null };

/**
 * The CVE collector's seam (D-23): its commands run on their own client with a longer timeout.
 * `get` is one MGET and is null on any failure; `put` sends one SET per write, in order, stops at
 * the first failure and is false unless every write landed (and always false unless `writable`).
 */
export type CollectorStore = {
  get(keys: readonly string[]): Promise<(string | null)[] | null>;
  put(writes: readonly CollectorWrite[]): Promise<boolean>;
};

export type Store = {
  /** Null means "no state available": the caller behaves as if the store were down. */
  load(ids: readonly string[]): Promise<StateSnapshot | null>;
  save(writes: StateWrites): Promise<void>;
  /** One MGET of arbitrary keys; null on any failure, else a string or null per key. */
  getMany(keys: readonly string[]): Promise<(string | null)[] | null>;
  /** One MSET; a no-op unless `writable`. */
  setMany(entries: Record<string, string>): Promise<void>;
  /** Commands issued so far, for the budget line. */
  commands(): number;
  writable: boolean;
  history: HistoryStore;
  collector: CollectorStore;
};

export const NULL_STORE: Store = {
  load: async () => null,
  save: async () => {},
  getMany: async () => null,
  setMany: async () => {},
  commands: () => 0,
  writable: false,
  history: { read: async () => null, commitEvents: async () => false, commitState: async () => false, commitMeta: async () => false, dump: async () => null },
  collector: { get: async () => null, put: async () => false },
};

export const ITEMS_RECORD_MAX_BYTES = 65536;

const REASONS: readonly ErrorReason[] = [
  "rate-limited",
  "not-found",
  "server-error",
  "timeout",
  "invalid-feed",
  "other",
];
const TITLE_MAX_CHARS = 1000;

export const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
// The ECMAScript Date range: a parsed time is always one `toSourceView` can format (CR-01).
const MAX_DATE_MS = 8.64e15;
export const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= MAX_DATE_MS;
const timeOrNull = (v: unknown): number | null | undefined =>
  v === null ? null : isTime(v) ? v : undefined;
const codePoints = (s: string): number => [...s].length;

export function tryParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** A health record, or null for anything that is not exactly one. */
export function parseHealthRecord(raw: string): HealthRecord | null {
  const o = tryParse(raw);
  if (!isObject(o)) return null;
  const okAt = timeOrNull(o.okAt);
  const newestItemAt = timeOrNull(o.newestItemAt);
  const gapMs = timeOrNull(o.gapMs);
  const firstFailAt = timeOrNull(o.firstFailAt);
  const fullAt = timeOrNull(o.fullAt);
  if (
    okAt === undefined ||
    newestItemAt === undefined ||
    gapMs === undefined ||
    firstFailAt === undefined ||
    fullAt === undefined ||
    typeof o.fails !== "number" ||
    !Number.isSafeInteger(o.fails) ||
    o.fails < 0 ||
    !isTime(o.nextAt) ||
    !isTime(o.checkedAt)
  ) {
    return null;
  }
  let reason: ErrorReason | null = null;
  if (o.reason !== null) {
    if (typeof o.reason !== "string" || !REASONS.includes(o.reason as ErrorReason)) return null;
    reason = o.reason as ErrorReason;
  }
  return { okAt, newestItemAt, gapMs, fails: o.fails, firstFailAt, reason, nextAt: o.nextAt, checkedAt: o.checkedAt, fullAt };
}

export function serializeHealthRecord(rec: HealthRecord): string {
  return JSON.stringify({
    okAt: rec.okAt,
    newestItemAt: rec.newestItemAt,
    gapMs: rec.gapMs,
    fails: rec.fails,
    firstFailAt: rec.firstFailAt,
    reason: rec.reason,
    nextAt: rec.nextAt,
    checkedAt: rec.checkedAt,
    fullAt: rec.fullAt,
  });
}

/** When a signal was last checked and when the next check is due; shared by the signal loaders. */
export type CheckRecord = { v: 1; checkedAt: number | null; nextAt: number };

/** A check record, or null for anything that is not exactly one. */
export function parseCheckRecord(raw: string | null): CheckRecord | null {
  if (raw === null) return null;
  const o = tryParse(raw);
  if (!isObject(o) || !Object.hasOwn(o, "v") || o.v !== 1) return null;
  const checkedAt = Object.hasOwn(o, "checkedAt") ? timeOrNull(o.checkedAt) : undefined;
  if (checkedAt === undefined || !Object.hasOwn(o, "nextAt") || !isTime(o.nextAt)) return null;
  if (checkedAt !== null && !Number.isInteger(checkedAt)) return null;
  if (!Number.isInteger(o.nextAt)) return null;
  return { v: 1, checkedAt, nextAt: o.nextAt };
}

export function serializeCheckRecord(rec: CheckRecord): string {
  return JSON.stringify({ v: 1, checkedAt: rec.checkedAt, nextAt: rec.nextAt });
}

/** The next check time: `intervalMs` after a success; after a failure the Retry-After (capped), never sooner than `SIGNAL_RETRY_MS`. */
export function nextCheckAt(now: number, ok: boolean, intervalMs: number, retryAfterMs?: number | null): number {
  if (ok) return now + intervalMs;
  return now + Math.max(SIGNAL_RETRY_MS, Math.min(retryAfterMs ?? 0, MAX_WAIT_MS));
}

function parseItem(v: unknown): StoredItem | null {
  if (!isObject(v)) return null;
  const { title, url, publishedAt, summary, mentionedCves } = v;
  if (typeof title !== "string" || codePoints(title) < 1 || codePoints(title) > TITLE_MAX_CHARS) return null;
  if (typeof summary !== "string" || codePoints(summary) > SUMMARY_MAX_CHARS) return null;
  if (typeof publishedAt !== "string" || Number.isNaN(Date.parse(publishedAt))) return null;
  if (typeof url !== "string") return null;
  try {
    const protocol = new URL(url).protocol;
    if (protocol !== "https:" && protocol !== "http:") return null;
  } catch {
    return null;
  }
  if (
    !Array.isArray(mentionedCves) ||
    mentionedCves.length > MENTIONED_CVE_CAP ||
    !mentionedCves.every((id) => typeof id === "string" && CVE_ID_SHAPE.test(id))
  ) {
    return null;
  }
  return { title, url, publishedAt, summary, mentionedCves: [...mentionedCves] };
}

/** An items record, or null; invalid items are dropped and valid ones kept. */
export function parseItemsRecord(raw: string): ItemsRecord | null {
  const o = tryParse(raw);
  if (!isObject(o) || o.v !== 1 || !isTime(o.fetchedAt) || !Array.isArray(o.items)) return null;
  const validator = (v: unknown): string | null | undefined =>
    v === null ? null : typeof v === "string" ? cleanValidator(v) : undefined;
  const etag = validator(o.etag);
  const lastModified = validator(o.lastModified);
  if (etag === undefined || lastModified === undefined) return null;
  const items = o.items.flatMap((i) => parseItem(i) ?? []);
  return { v: 1, etag, lastModified, fetchedAt: o.fetchedAt, items };
}

/** Serializes a record, writing only items `parseItem` accepts, then dropping the oldest until it fits in `ITEMS_RECORD_MAX_BYTES` (A6). */
export function serializeItemsRecord(rec: ItemsRecord): string {
  const encode = (items: StoredItem[]) =>
    JSON.stringify({
      v: 1,
      etag: rec.etag,
      lastModified: rec.lastModified,
      fetchedAt: rec.fetchedAt,
      items: items.map((i) => ({
        title: i.title,
        url: i.url,
        publishedAt: i.publishedAt,
        summary: i.summary,
        mentionedCves: i.mentionedCves,
      })),
    });
  let items = rec.items.filter((i) => parseItem(i) !== null);
  let json = encode(items);
  const oldestFirst = [...items].sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt));
  for (const oldest of oldestFirst) {
    if (Buffer.byteLength(json, "utf-8") <= ITEMS_RECORD_MAX_BYTES) break;
    items = items.filter((i) => i !== oldest);
    json = encode(items);
  }
  return json;
}

/** Rebuilds articles from stored items; name, tier and type come from the registry. */
export function articlesFromRecord(rec: ItemsRecord, source: SourceConfig): Article[] {
  return rec.items.map((i) => ({
    title: i.title,
    url: i.url,
    source: source.name,
    sourceTier: source.tier,
    sourceType: source.sourceType,
    publishedAt: i.publishedAt,
    summary: i.summary,
    mentionedCves: [...i.mentionedCves],
  }));
}
