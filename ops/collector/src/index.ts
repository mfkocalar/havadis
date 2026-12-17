import { groupKey, groupSources, GROUP_COUNT } from "../../../src/lib/ingest/collectorGroups.ts";
import { fetchFeed as fetchSource } from "../../../src/lib/pipeline/fetchSource.ts";
import { SOURCES } from "../../../src/lib/config/sources.ts";
import { runIngest, type IngestDeps } from "../../../src/lib/ingest/runIngest.ts";
import {
  NULL_STORE, parseHealthRecord, parseItemsRecord, serializeHealthRecord, serializeItemsRecord,
  type StateSnapshot, type Store,
} from "../../../src/lib/state/store.ts";
import type { PollTier, SourceConfig } from "../../../src/lib/types.ts";

const interval: Record<PollTier, number> = { P0: 5, P1: 15, P2: 60, P3: 360 };

export type Bucket = {
  get(key: string): Promise<{ etag: string; text(): Promise<string> } | null>;
  put(key: string, value: string, options: { onlyIf: { etagMatches: string } | { etagDoesNotMatch: string } }): Promise<unknown>;
};

export async function collect(bucket: Bucket, now: number, sources: readonly SourceConfig[], fetchFeed: NonNullable<IngestDeps["fetchFeed"]> = fetchSource) {
  const group = Math.floor(now / 60_000) % GROUP_COUNT;
  const key = groupKey(group);
  const prior = await bucket.get(key);
  const state: StateSnapshot = { health: new Map(), items: new Map() };
  const enabled = groupSources(sources, group);
  if (prior) {
    const saved = JSON.parse(await prior.text());
    if (saved.version !== 2 || saved.group !== group || !Number.isSafeInteger(saved.at)) throw new Error("invalid collector state");
    if (saved.at >= now) return;
    for (const { id } of enabled) {
      const health = parseHealthRecord(saved.health[id]);
      const items = parseItemsRecord(saved.items[id]);
      if (health) state.health.set(id, health);
      if (items) state.items.set(id, items);
    }
  }

  // Reuse the app's conditional requests and failure policy. Only successful polls
  // follow the lab cadence. Never shorten a failed source's backoff or Retry-After.
  const tiers = new Map(enabled.map(s => [s.id, s.pollTier]));
  const store: Store = {
    ...NULL_STORE,
    writable: true,
    load: async () => state,
    async save(writes) {
      for (const [id, record] of writes.items) state.items.set(id, record);
      for (const [id, record] of writes.health) {
        const nextAt = record.fails ? record.nextAt : now + interval[tiers.get(id)!] * 60_000;
        state.health.set(id, { ...record, nextAt });
      }
    },
  };
  const totals = { ok: 0, notModified: 0, skipped: 0, error: 0 };
  // Bound simultaneous XML bodies, including on the first cold start.
  // Eight attempts, each with at most five redirects. Never retry a cold
  // unsolicited 304 in this invocation. Reserve two calls for the R2 object.
  const due = enabled.filter(s => (state.health.get(s.id)?.nextAt ?? 0) <= now)
    .sort((a, b) => Number(b.pollTier === "P0") - Number(a.pollTier === "P0")
      || (state.health.get(a.id)?.nextAt ?? 0) - (state.health.get(b.id)?.nextAt ?? 0))
    .slice(0, 8);
  const once: typeof fetchSource = async (source, validators, time) => {
    const outcome = await fetchFeed(source, validators, time);
    if (outcome.kind !== "not-modified" || validators?.etag || validators?.lastModified) return outcome;
    return { kind: "error", reason: "invalid-feed", status: 304, retryAfterMs: null, durationMs: outcome.durationMs };
  };
  totals.skipped = enabled.length - due.length;
  for (let i = 0; i < due.length; i += 4) {
    const { counts } = await runIngest(due.slice(i, i + 4), now, { store, fetchFeed: once, emit: () => {} });
    totals.ok += counts.ok;
    totals.notModified += counts.notModified;
    totals.error += counts.error;
    totals.skipped += counts.skipped;
  }
  const payload = JSON.stringify({
    version: 2, group, at: now,
    health: Object.fromEntries([...state.health].map(([id, value]) => [id, serializeHealthRecord(value)])),
    items: Object.fromEntries([...state.items].map(([id, value]) => [id, serializeItemsRecord(value)])),
  });
  const result = await bucket.put(key, payload, {
    onlyIf: prior ? { etagMatches: prior.etag } : { etagDoesNotMatch: "*" },
  });
  if (!result) throw new Error("collector state changed during poll");
  return totals;
}

const collector = {
  async scheduled(event: { scheduledTime: number }, env: { STATE: Bucket }) {
    const counts = await collect(env.STATE, event.scheduledTime, SOURCES);
    if (counts) {
      console.info("collector", counts);
      if (counts.error && !counts.ok && !counts.notModified) throw new Error("all due feeds failed");
    }
  },
};

export default collector;
