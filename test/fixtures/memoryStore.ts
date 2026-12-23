import { NULL_STORE, type Store } from "../../src/lib/state/store.ts";

/**
 * An in-memory `Store` for history tests, with per-operation failure injection.
 *
 * Test-only module: no file under `src/app`, `src/components`, or non-test `src/lib` may
 * import it (same convention as `makeArticle.ts`). Deterministic: no clock, no network.
 *
 * `read` snapshots everything synchronously and only then yields once, so two concurrent
 * runs both read the same prior before either commits (RESEARCH Pitfall 3). `commitState`
 * ignores its day argument, a layout detail of the real adapter.
 */
export function memoryStore() {
  const calls: string[] = [];
  const fail = { read: false, commitEvents: false, commitState: false, commitMeta: false, collectorGet: false, collectorPut: false };
  const kv = new Map<string, string>();
  const ttl = new Map<string, number | null>();
  const meta: { value: string | null } = { value: null };
  const stories = new Map<string, string>();
  const cves = new Map<string, string>();
  const events = new Map<string, Map<string, string>>();

  const store: Store = {
    ...NULL_STORE,
    writable: true,
    commands: () => calls.length,
    collector: {
      async get(keys) {
        calls.push("collector.get");
        if (fail.collectorGet) return null;
        return keys.map((k) => kv.get(k) ?? null);
      },
      async put(writes) {
        calls.push("collector.put");
        if (fail.collectorPut) return false;
        for (const w of writes) {
          kv.set(w.key, w.value);
          ttl.set(w.key, w.ttlSeconds);
        }
        return true;
      },
    },
    history: {
      ...NULL_STORE.history,
      async read(q) {
        calls.push("read");
        if (fail.read) return null;
        const snap = {
          meta: meta.value,
          stories: q.stories.map((id) => stories.get(id) ?? null),
          cves: q.cves.map((id) => cves.get(id) ?? null),
          events: q.days.flatMap((d) => [...(events.get(d)?.values() ?? [])]),
        };
        await new Promise((resolve) => setImmediate(resolve));
        return snap;
      },
      async commitEvents(day, evs) {
        calls.push("commitEvents");
        if (fail.commitEvents) return false;
        const bucket = events.get(day) ?? new Map<string, string>();
        for (const [id, raw] of Object.entries(evs)) bucket.set(id, raw);
        events.set(day, bucket);
        return true;
      },
      async commitState(_day, w) {
        calls.push("commitState");
        if (fail.commitState) return false;
        for (const [id, raw] of Object.entries(w.stories)) stories.set(id, raw);
        for (const [id, raw] of Object.entries(w.cves)) cves.set(id, raw);
        return true;
      },
      async commitMeta(value) {
        calls.push("commitMeta");
        if (fail.commitMeta) return false;
        // SET NX: the first baseline wins.
        if (meta.value === null) meta.value = value;
        return true;
      },
    },
  };

  return {
    store,
    fail,
    meta,
    stories,
    cves,
    events,
    kv,
    ttl,
    calls,
    wipe() {
      stories.clear();
      cves.clear();
      events.clear();
      kv.clear();
      ttl.clear();
      meta.value = null;
    },
  };
}
