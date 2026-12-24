import type { Article, SourceConfig, SourceView } from "../types.ts";
import { applySourceWindow } from "../pipeline/applySourceWindow.ts";
import { fetchFeed } from "../pipeline/fetchSource.ts";
import {
  NULL_STORE,
  articlesFromRecord,
  type ItemsRecord,
  type StateSnapshot,
  type Store,
} from "../state/store.ts";
import { applyOutcome, decide, toSourceView, unknownSourceView, type HealthRecord } from "./health.ts";
import { formatIngestLine, type FetchOutcome, type IngestCounts } from "./outcome.ts";

export type IngestResult = { archive: Article[]; articles: Article[]; views: SourceView[]; counts: IngestCounts };
export type IngestDeps = {
  fetchFeed?: typeof fetchFeed;
  emit?: (line: string) => void;
  store?: Store;
};

/** Each upstream host sees at most this many of our fetches at once (T-23-17). */
const PER_HOST_LIMIT = 2;

/** Keyed semaphore: at most `limit` tasks per key in flight, the rest wait in arrival order. */
function keyedLimiter(limit: number) {
  const slots = new Map<string, { active: number; waiting: Array<() => void> }>();
  return async <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const slot = slots.get(key) ?? { active: 0, waiting: [] };
    slots.set(key, slot);
    if (slot.active < limit) slot.active++;
    else await new Promise<void>((resume) => slot.waiting.push(resume)); // resumed holding a handed-over slot
    try {
      return await task();
    } finally {
      const next = slot.waiting.shift();
      if (next) next();
      else slot.active--;
    }
  };
}

/** What one source contributes to a regeneration. */
type SourceResult = {
  archive: Article[];
  articles: Article[];
  view: SourceView;
  count: keyof IngestCounts;
  health?: HealthRecord;
  items?: ItemsRecord;
};

const OTHER_ERROR: FetchOutcome = {
  kind: "error",
  reason: "other",
  status: null,
  retryAfterMs: null,
  durationMs: 0,
};

/**
 * The one fetch loop (SRC-10, SRC-12): every enabled source yields exactly one
 * result per regeneration, and a failure is counted, never swallowed. The store
 * is loaded once; a throwing or null load is the KV-down path: every source is
 * fetched unconditionally, every view is Unknown, nothing is saved (D-12,
 * AR-03 step 2). With a snapshot, `decide` picks who is fetched; a source that
 * is skipped, answers 304 or fails still contributes its stored last-good
 * items, re-windowed at `now`; health changes only for sources fetched this
 * run and items only for sources that answered 200. With a store, a 304 for a
 * source with no stored items is an invalid-feed failure with backoff, a
 * zero-failure health record without readable items counts as no state, and a
 * stored record whose view cannot be built counts as no state, so stored data
 * can never drop a source. The store is saved at most
 * once, only when something changed, and a failed save changes nothing. At most
 * `PER_HOST_LIMIT` fetches run at once per host. Never throws; never reads the
 * wall clock (`now` is passed).
 *
 * The `ingest` line is integers only and goes through `emit` inside a
 * try/catch, so logging never changes a value (budgetLine.ts convention).
 */
export async function runIngest(
  sources: readonly SourceConfig[],
  now: number,
  deps: IngestDeps = {}
): Promise<IngestResult> {
  const fetcher = deps.fetchFeed ?? fetchFeed;
  const store = deps.store ?? NULL_STORE;
  const limit = keyedLimiter(PER_HOST_LIMIT);

  let snapshot: StateSnapshot | null = null;
  try {
    snapshot = await store.load(sources.map((s) => s.id));
  } catch {
    snapshot = null;
  }

  const runOne = async (source: SourceConfig): Promise<SourceResult> => {
    let rec = snapshot?.health.get(source.id) ?? null;
    const stored = snapshot?.items.get(source.id) ?? null;
    // A zero-failure record without readable items is not usable state: cold start (WR-01, user decision 2026-12-01).
    // A failing record without items stays, so its backoff and Retry-After still win (D-10).
    if (rec !== null && rec.fails === 0 && stored === null) rec = null;
    // Stored data can never drop a source: a record whose view cannot be built is no state (CR-01).
    let storedView = unknownSourceView(source.id);
    if (rec !== null) {
      try {
        storedView = toSourceView(source.id, rec, now);
      } catch {
        rec = null;
      }
    }
    const saved = stored ? articlesFromRecord(stored, source) : [];
    const decision = snapshot ? decide(rec, stored !== null, now) : { fetch: true as const, conditional: false };
    if (!decision.fetch) {
      return { ...sourceWindows(saved, source, now), view: storedView, count: "skipped" };
    }

    const fetchOnce = async (validators: Parameters<typeof fetchFeed>[1]): Promise<FetchOutcome> => {
      try {
        // The host lookup sits inside the try: an unparseable URL is one error outcome.
        return await limit(new URL(source.url).host, () => fetcher(source, validators, now));
      } catch {
        return OTHER_ERROR;
      }
    };
    let conditional = decision.conditional;
    let outcome = await fetchOnce(
      conditional && stored ? { etag: stored.etag, lastModified: stored.lastModified } : null
    );
    if (outcome.kind === "not-modified" && stored === null) {
      // A 304 with nothing stored to serve: one unconditional refetch, the first outcome is discarded.
      conditional = false;
      outcome = await fetchOnce(null);
      // Still 304 with nothing to serve and a record to back off: not a usable feed response (WR-01).
      if (outcome.kind === "not-modified" && snapshot !== null) {
        outcome = { kind: "error", reason: "invalid-feed", status: 304, retryAfterMs: null, durationMs: outcome.durationMs };
      }
    }

    const count = outcome.kind === "ok" ? "ok" : outcome.kind === "error" ? "error" : "notModified";
    const { articles, archive } = sourceWindows(outcome.kind === "ok" ? outcome.articles : saved, source, now);
    if (snapshot === null) return { articles, archive, view: unknownSourceView(source.id), count };

    const health = applyOutcome(rec, outcome, source, conditional, now);
    let view = unknownSourceView(source.id);
    try {
      view = toSourceView(source.id, health, now);
    } catch {
      // The record and items are still written; only the view falls back.
    }
    const result: SourceResult = { articles, archive, view, count, health };
    if (outcome.kind === "ok") {
      result.items = {
        v: 1,
        etag: outcome.etag,
        lastModified: outcome.lastModified,
        fetchedAt: now,
        items: [...articles, ...archive].map((a) => ({
          title: a.title,
          url: a.url,
          publishedAt: a.publishedAt,
          summary: a.summary,
          mentionedCves: a.mentionedCves,
        })),
      };
    }
    return result;
  };

  const settled = await Promise.allSettled(sources.map(runOne));

  const archive: Article[] = [];
  const articles: Article[] = [];
  const views: SourceView[] = [];
  const counts: IngestCounts = { ok: 0, notModified: 0, skipped: 0, error: 0 };
  const writes = { health: new Map<string, HealthRecord>(), items: new Map<string, ItemsRecord>() };
  settled.forEach((s, i) => {
    const id = sources[i].id;
    if (s.status === "rejected") {
      counts.error++;
      views.push(unknownSourceView(id));
      return;
    }
    counts[s.value.count]++;
    articles.push(...s.value.articles);
    archive.push(...s.value.archive);
    views.push(s.value.view);
    if (s.value.health) writes.health.set(id, s.value.health);
    if (s.value.items) writes.items.set(id, s.value.items);
  });

  if (store.writable && snapshot !== null && (writes.health.size > 0 || writes.items.size > 0)) {
    try {
      await store.save(writes);
    } catch {
      // A failed save changes nothing: the next regeneration simply starts from the old state.
    }
  }

  try {
    (deps.emit ?? console.info)(formatIngestLine(counts));
  } catch {
    // Logging must never change a value.
  }

  return { articles, archive, views, counts };
}

export function sourceWindows(input: Article[], source: SourceConfig, now: number) {
  const currentItems = applySourceWindow(input, source, now);
  const articles = source.licencePolicy === "title-and-link" ? currentItems.map(a => ({ ...a, summary: "" })) : currentItems;
  const current = new Set(articles.map(a => a.url));
  const archiveCurrent = new Set([...current, ...applySourceWindow(input, { ...source, maxItems: undefined }, now).map(a => a.url)]);
  const archive = applySourceWindow(input.filter(a => !archiveCurrent.has(a.url)), source, now, 168)
    .map(a => ({ ...a, summary: "", mentionedCves: [] }));
  return { articles, archive };
}
