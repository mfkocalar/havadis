import { Redis } from "@upstash/redis";
import { fixtureEditionEnabled } from "../config/fixtureMode.ts";
import { CVE_ID_SHAPE } from "../cveChips.ts";
import type { HealthRecord } from "../ingest/health.ts";
import {
  NULL_STORE,
  STORY_ID_SHAPE,
  parseHealthRecord,
  parseItemsRecord,
  serializeHealthRecord,
  serializeItemsRecord,
  type HistoryDump,
  type HistoryRead,
  type ItemsRecord,
  type StateSnapshot,
  type Store,
} from "./store.ts";

/**
 * The Upstash Redis adapter behind the `Store` seam (SRC-11, D-06, D-07, D-08).
 * The only file that imports `@upstash/redis`.
 *
 * Layout: one hash `prod:v1:health` (a field per source id) and one string
 * `prod:v1:items:<id>` per source. A regeneration reads with one HGETALL and
 * one MGET in parallel and writes with one MSET and then, only when that
 * succeeded, one HSET: at most 4 commands at any source count, and health
 * never lands without its items. Never `pipeline` or `multi`: each counts one
 * extra command (Phase 21).
 *
 * Change history (Phase 31, layout hash-hsetex, D-13, D-22): a string `prod:v1:h:meta`
 * (SET NX, no TTL), two hashes `h:i` (story ids) and `h:c` (CVE ids) with a per-field 90-day
 * TTL written by HSETEX, and one hash `h:ev:<YYYYMMDD>` per UTC day with a per-field 91-day
 * TTL, also written by HSETEX. A history read is 7 commands (MGET, HMGET x2, HGETALL x4 days); a baseline write
 * is 1 (SET NX); a write with changes is up to 3 (HSETEX x3). All of it goes
 * through `issue()`, so the budget line counts it, and none of it uses pipeline or multi.
 * `history.dump` (maintainer export only, read-only token) lists h:i and h:c with HSCAN and
 * reads event buckets with HGETALL; it is never called on the request path.
 *
 * Mode gate: only a production deployment writes. Previews, CI, fixture builds
 * and local runs get `NULL_STORE` and never construct a client; a local run
 * reads production read-only only with `HAVADIS_KV_READ=1` and the read-only
 * token.
 *
 * Fail open (SRC-14): any KV problem logs one fixed line and takes the KV-down
 * path (null snapshot, nothing saved, every status Unknown). A client that
 * cannot be built, and an HGETALL reply that is not an array, are the same
 * path. The log carries
 * the operation and an error class only: an SDK error embeds the command body,
 * which for MSET holds feed titles, so no error text and no env value is ever
 * printed.
 */

export type KvMode = "off" | "read-only" | "read-write";
export type KvConfig = { url: string; token: string; timeoutMs?: number };
/** The history commands of the approved layout (hash-hsetex). */
export type KvHistoryClient = {
  setnx(key: string, value: string): Promise<unknown>;
  hmget(key: string, ...fields: string[]): Promise<unknown>;
  hsetex(key: string, ttlSeconds: number, fields: Record<string, string>): Promise<unknown>;
  hscan(key: string, cursor: string, count: number): Promise<unknown>;
};
/** The CVE collector's one write command; reads go through `mget`. Optional, so a client without it makes the seam behave like the null store. */
export type KvCollectorClient = {
  set(key: string, value: string, ttlSeconds: number | null): Promise<unknown>;
};
/** History methods are optional so a client without them (a loader test double) makes history unavailable. */
export type KvClient = {
  hgetall(key: string): Promise<unknown>;
  mget(...keys: string[]): Promise<unknown>;
  hset(key: string, fields: Record<string, string>): Promise<unknown>;
  mset(entries: Record<string, string>): Promise<unknown>;
} & Partial<KvHistoryClient> &
  Partial<KvCollectorClient>;
export type KvErrorClass = "unconfigured" | "timeout" | "network" | "other";

/** Local opt-in to read production health without writing (D-08). */
export const KV_READ_OPT_IN = "HAVADIS_KV_READ";
export const KV_NAMESPACE = "prod:v1";
export const KV_HEALTH_KEY = `${KV_NAMESPACE}:health`;
export const KV_KEV_KEY = `${KV_NAMESPACE}:kev`;
export const KV_KEV_CHECK_KEY = `${KV_NAMESPACE}:kev:chk`;
export const KV_EPSS_KEY = `${KV_NAMESPACE}:epss`;
export const KV_EPSS_CHECK_KEY = `${KV_NAMESPACE}:epss:chk`;
export const KV_CVE_CHECK_KEY = `${KV_NAMESPACE}:cve:chk`;
/** The CVE collector (Phase 32, D-23): one cursor, one gzip blob of rows per observed UTC day, and its own EPSS watch set. */
export const KV_CVE_CURSOR_KEY = `${KV_NAMESPACE}:v:cur`;
export const KV_CVE_EPSS_KEY = `${KV_NAMESPACE}:v:epss`;
export const KV_CVE_EPSS_CHECK_KEY = `${KV_NAMESPACE}:v:epss:chk`;
/** A 3 MB base64 day blob does not fit the 1500 ms history limit, so collector commands get their own client with this one. */
export const CVE_KV_TIMEOUT_MS = 5_000;
/** The day blob of one observed UTC day; anything but 8 digits never becomes part of a key. */
export function kvCveDayKey(day: string): string {
  if (typeof day !== "string" || !/^\d{8}$/.test(day)) throw new Error("kv: invalid CVE day");
  return `${KV_NAMESPACE}:v:j:${day}`;
}
/** The key of one CVE's stored record; an id that is not a CVE id never becomes part of a key. */
export function kvCveKey(id: string): string {
  if (typeof id !== "string" || !CVE_ID_SHAPE.test(id)) throw new Error("kv: invalid CVE id");
  return `${KV_NAMESPACE}:cve:${id}`;
}
/** `h:meta` records when history began and never expires (D-03). */
export const KV_HIST_META_KEY = `${KV_NAMESPACE}:h:meta`;
export const KV_HIST_STORY_KEY = `${KV_NAMESPACE}:h:i`;
export const KV_HIST_CVE_KEY = `${KV_NAMESPACE}:h:c`;
/** 90 days, per state field (HIST-04). */
export const HIST_TTL_SECONDS = 7_776_000;
/** 91 days, per event field, so an event outlives the last state it explains. */
export const HIST_EVENT_TTL_SECONDS = 7_862_400;
/** The event bucket of one UTC day; anything but 8 digits never becomes part of a key (T-31-08). */
export function kvHistEventKey(day: string): string {
  if (typeof day !== "string" || !/^\d{8}$/.test(day)) throw new Error("kv: invalid history day");
  return `${KV_NAMESPACE}:h:ev:${day}`;
}
/** Only story ids and CVE ids become hash fields (T-31-08). */
function assertHistId(id: string, shape: RegExp): void {
  if (typeof id !== "string" || !shape.test(id)) throw new Error("kv: invalid history id");
}
/** A scan that has not returned to cursor 0 after this many calls is a cycle, not a listing (T-31-21). */
const SCAN_MAX_ITERATIONS = 10_000;
const SCAN_COUNT = 1000;
export const kvItemsKey = (id: string): string => `${KV_NAMESPACE}:items:${id}`;

type Env = Record<string, string | undefined>;
const has = (env: Env, name: string): boolean => (env[name] ?? "") !== "";

export function kvMode(env: Env = process.env): KvMode {
  if (fixtureEditionEnabled(env)) return "off";
  if (env.VERCEL_ENV === "production") {
    return has(env, "KV_REST_API_URL") && has(env, "KV_REST_API_TOKEN") ? "read-write" : "off";
  }
  if (env.VERCEL_ENV === "preview") return "off";
  return env[KV_READ_OPT_IN] === "1" && has(env, "KV_REST_API_URL") && has(env, "KV_REST_API_READ_ONLY_TOKEN")
    ? "read-only"
    : "off";
}

/** By error name only; the SDK drops the HTTP status, so auth and over-quota are both "other". */
export function classifyKvError(err: unknown): KvErrorClass {
  const name = typeof err === "object" && err !== null ? (err as { name?: unknown }).name : undefined;
  if (name === "TimeoutError" || name === "AbortError") return "timeout";
  if (name === "TypeError") return "network";
  return "other";
}

const logKv = (op: "read" | "write" | "config" | "mget" | "mset" | "history" | "collector", cls: KvErrorClass): void =>
  console.warn(`kv ${JSON.stringify({ op, class: cls })}`);

function defaultClient({ url, token, timeoutMs }: KvConfig): KvClient & KvHistoryClient & KvCollectorClient {
  const redis = new Redis({
    url,
    token,
    retry: false,
    signal: () => AbortSignal.timeout(timeoutMs ?? 1500),
    automaticDeserialization: false,
    enableTelemetry: false,
  });
  return {
    hgetall: (key) => redis.hgetall(key),
    mget: (...keys) => redis.mget(...keys),
    hset: (key, fields) => redis.hset(key, fields),
    mset: (entries) => redis.mset(entries),
    setnx: (key, value) => redis.set(key, value, { nx: true }),
    hmget: (key, ...fields) => redis.hmget(key, ...fields),
    hsetex: (key, ttlSeconds, fields) => redis.hsetex(key, { expiration: { ex: ttlSeconds } }, fields),
    hscan: (key, cursor, count) => redis.hscan(key, cursor, { count }),
    set: (key, value, ttlSeconds) => redis.set(key, value, ttlSeconds === null ? undefined : { ex: ttlSeconds }),
  };
}

const hasHistory = (c: KvClient): c is KvClient & KvHistoryClient =>
  typeof c.setnx === "function" &&
  typeof c.hmget === "function" &&
  typeof c.hsetex === "function" &&
  typeof c.hscan === "function";

export function createStore(
  env: Env = process.env,
  makeClient: (cfg: KvConfig) => KvClient = defaultClient
): Store {
  const mode = kvMode(env);
  if (mode === "off") {
    if (env.VERCEL_ENV === "production" && !fixtureEditionEnabled(env)) logKv("config", "unconfigured");
    return NULL_STORE;
  }
  const writable = mode === "read-write";
  let client: KvClient;
  try {
    client = makeClient({
      url: env.KV_REST_API_URL ?? "",
      token: (writable ? env.KV_REST_API_TOKEN : env.KV_REST_API_READ_ONLY_TOKEN) ?? "",
    });
  } catch {
    // The caught error can carry the URL: it is never read or printed (T-23-24).
    logKv("config", "other");
    return NULL_STORE;
  }

  const hist = hasHistory(client) ? client : null;
  // Collector commands carry multi-megabyte values, so they use a second client with a longer timeout.
  let collectorClient: KvClient | null = null;
  try {
    collectorClient = makeClient({
      url: env.KV_REST_API_URL ?? "",
      token: (writable ? env.KV_REST_API_TOKEN : env.KV_REST_API_READ_ONLY_TOKEN) ?? "",
      timeoutMs: CVE_KV_TIMEOUT_MS,
    });
  } catch {
    logKv("config", "other");
  }
  let commands = 0;
  // `async` turns a synchronous throw into a rejection, so Promise.all always sees it.
  const issue = async <T>(command: () => Promise<T>): Promise<T> => {
    commands++;
    return command();
  };

  return {
    writable,
    commands: () => commands,

    async load(ids) {
      try {
        const [flat, values] = await Promise.all([
          issue(() => client.hgetall(KV_HEALTH_KEY)),
          ids.length > 0 ? issue(() => client.mget(...ids.map(kvItemsKey))) : Promise.resolve([]),
        ]);
        // null or undefined is an absent hash ("no state"); any other non-array reply is KV-down (WR-06).
        const pairs = flat === null || flat === undefined ? [] : flat;
        if (!Array.isArray(values) || !Array.isArray(pairs)) {
          logKv("read", "other");
          return null;
        }
        const wanted = new Set(ids);
        const snapshot: StateSnapshot = { health: new Map(), items: new Map() };
        for (let i = 0; i + 1 < pairs.length; i += 2) {
          const [field, value] = [pairs[i], pairs[i + 1]];
          if (typeof field !== "string" || typeof value !== "string" || !wanted.has(field)) continue;
          const rec = parseHealthRecord(value);
          if (rec) snapshot.health.set(field, rec);
        }
        ids.forEach((id, i) => {
          const value = values[i];
          const rec = typeof value === "string" ? parseItemsRecord(value) : null;
          if (rec) snapshot.items.set(id, rec);
        });
        return snapshot;
      } catch (err) {
        logKv("read", classifyKvError(err));
        return null;
      }
    },

    async getMany(keys) {
      if (keys.length === 0) return [];
      try {
        const values = await issue(() => client.mget(...keys));
        if (!Array.isArray(values)) {
          logKv("mget", "other");
          return null;
        }
        return keys.map((_, i) => (typeof values[i] === "string" ? (values[i] as string) : null));
      } catch (err) {
        logKv("mget", classifyKvError(err));
        return null;
      }
    },

    async setMany(entries) {
      if (!writable || Object.keys(entries).length === 0) return;
      try {
        await issue(() => client.mset(entries));
      } catch (err) {
        logKv("mset", classifyKvError(err));
      }
    },

    async save(writes) {
      if (!writable) return;
      try {
        const health: Record<string, string> = {};
        for (const [id, rec] of writes.health as Map<string, HealthRecord>) health[id] = serializeHealthRecord(rec);
        const items: Record<string, string> = {};
        for (const [id, rec] of writes.items as Map<string, ItemsRecord>) items[kvItemsKey(id)] = serializeItemsRecord(rec);
        // Sequential: a failed items write throws before the health write is sent (WR-01).
        if (Object.keys(items).length > 0) await issue(() => client.mset(items));
        if (Object.keys(health).length > 0) await issue(() => client.hset(KV_HEALTH_KEY, health));
      } catch (err) {
        logKv("write", classifyKvError(err));
      }
    },

    collector: {
      async get(keys) {
        if (collectorClient === null || keys.length === 0) return collectorClient === null ? null : [];
        const c = collectorClient;
        try {
          const values = await issue(() => c.mget(...keys));
          if (!Array.isArray(values)) {
            logKv("collector", "other");
            return null;
          }
          return keys.map((_, i) => (typeof values[i] === "string" ? (values[i] as string) : null));
        } catch (err) {
          logKv("collector", classifyKvError(err));
          return null;
        }
      },

      async put(writes) {
        const set = collectorClient?.set?.bind(collectorClient);
        if (!writable || !set) return false;
        try {
          // In order, stopping at the first failure: the cursor is last, so it never lands without its rows.
          for (const w of writes) await issue(() => set(w.key, w.value, w.ttlSeconds));
          return true;
        } catch (err) {
          logKv("collector", classifyKvError(err));
          return false;
        }
      },
    },

    history: {
      async read(q) {
        if (!hist) return null;
        try {
          // Validate everything before the first command (T-31-08).
          for (const id of q.stories) assertHistId(id, STORY_ID_SHAPE);
          for (const id of q.cves) assertHistId(id, CVE_ID_SHAPE);
          const bucketKeys = q.days.map(kvHistEventKey);
          const [meta, stories, cves, ...buckets] = await Promise.all([
            issue(() => hist.mget(KV_HIST_META_KEY)),
            q.stories.length > 0 ? issue(() => hist.hmget(KV_HIST_STORY_KEY, ...q.stories)) : Promise.resolve([]),
            q.cves.length > 0 ? issue(() => hist.hmget(KV_HIST_CVE_KEY, ...q.cves)) : Promise.resolve([]),
            ...bucketKeys.map((key) => issue(() => client.hgetall(key))),
          ]);
          const aligned = (reply: unknown, n: number): reply is unknown[] => Array.isArray(reply) && reply.length === n;
          // null or undefined is an absent bucket; any other non-array reply is KV-down (D-16).
          const absent = (v: unknown) => v === null || v === undefined;
          if (
            !aligned(meta, 1) ||
            !aligned(stories, q.stories.length) ||
            !aligned(cves, q.cves.length) ||
            !buckets.every((b) => absent(b) || Array.isArray(b))
          ) {
            logKv("history", "other");
            return null;
          }
          const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
          const events: string[] = [];
          for (const bucket of buckets) {
            if (Array.isArray(bucket)) for (let i = 1; i < bucket.length; i += 2) if (typeof bucket[i] === "string") events.push(bucket[i]);
          }
          return { meta: str(meta[0]), stories: stories.map(str), cves: cves.map(str), events } satisfies HistoryRead;
        } catch (err) {
          // A validation throw has no class of its own: it logs like any other failure, without the id (T-31-06).
          logKv("history", classifyKvError(err));
          return null;
        }
      },

      async commitEvents(day, events) {
        if (!hist || !writable) return false;
        try {
          const key = kvHistEventKey(day);
          if (Object.keys(events).length === 0) return true;
          // One HSETEX: the TTL lands with every field, so no failure leaves a bucket that never expires.
          await issue(() => hist.hsetex(key, HIST_EVENT_TTL_SECONDS, events));
          return true;
        } catch (err) {
          logKv("history", classifyKvError(err));
          return false;
        }
      },

      async commitState(day, { stories, cves }) {
        if (!hist || !writable) return false;
        try {
          // `day` is unused by this layout but validated so every layout's callers are held to one contract.
          kvHistEventKey(day);
          for (const id of Object.keys(stories)) assertHistId(id, STORY_ID_SHAPE);
          for (const id of Object.keys(cves)) assertHistId(id, CVE_ID_SHAPE);
          const writes: [string, Record<string, string>][] = [
            [KV_HIST_STORY_KEY, stories],
            [KV_HIST_CVE_KEY, cves],
          ];
          await Promise.all(
            writes.filter(([, fields]) => Object.keys(fields).length > 0).map(([key, fields]) => issue(() => hist.hsetex(key, HIST_TTL_SECONDS, fields)))
          );
          return true;
        } catch (err) {
          logKv("history", classifyKvError(err));
          return false;
        }
      },

      async dump(days) {
        if (!hist) return null;
        // No `writable` check: the export runs with the read-only token (D-14). Reads only.
        try {
          const bucketKeys = days.map(kvHistEventKey);
          const malformed = () => new Error("kv: malformed history reply");
          const fieldsOf = async (key: string): Promise<Record<string, string>> => {
            const out: Record<string, string> = {};
            let cursor = "0";
            for (let i = 0; i < SCAN_MAX_ITERATIONS; i++) {
              const reply = await issue(() => hist.hscan(key, cursor, SCAN_COUNT));
              if (!Array.isArray(reply) || reply.length !== 2) throw malformed();
              const [next, flat] = reply;
              if ((typeof next !== "string" && typeof next !== "number") || !Array.isArray(flat) || flat.length % 2 !== 0) throw malformed();
              for (let j = 0; j < flat.length; j += 2) {
                if (typeof flat[j] !== "string" || typeof flat[j + 1] !== "string") throw malformed();
                out[flat[j]] = flat[j + 1];
              }
              cursor = String(next);
              if (cursor === "0") return out;
            }
            throw malformed();
          };
          const meta = await issue(() => hist.mget(KV_HIST_META_KEY));
          if (!Array.isArray(meta) || meta.length !== 1) throw malformed();
          const stories = await fieldsOf(KV_HIST_STORY_KEY);
          const cves = await fieldsOf(KV_HIST_CVE_KEY);
          // Sequential: 92 parallel reads from outside Vercel time out at the 1500 ms request limit.
          const buckets: unknown[] = [];
          for (const key of bucketKeys) buckets.push(await issue(() => client.hgetall(key)));
          const events: HistoryDump["events"] = {};
          buckets.forEach((bucket, n) => {
            // null or undefined is an absent bucket; any other non-array reply is a failed listing.
            if (bucket === null || bucket === undefined) return;
            if (!Array.isArray(bucket) || bucket.length % 2 !== 0) throw malformed();
            if (bucket.length === 0) return;
            const day: Record<string, string> = {};
            for (let i = 0; i < bucket.length; i += 2) {
              if (typeof bucket[i] !== "string" || typeof bucket[i + 1] !== "string") throw malformed();
              day[bucket[i]] = bucket[i + 1];
            }
            events[days[n]] = day;
          });
          return { meta: typeof meta[0] === "string" ? meta[0] : null, stories, cves, events };
        } catch (err) {
          logKv("history", classifyKvError(err));
          return null;
        }
      },

      async commitMeta(value) {
        if (!hist || !writable) return false;
        try {
          await issue(() => hist.setnx(KV_HIST_META_KEY, value));
          return true;
        } catch (err) {
          logKv("history", classifyKvError(err));
          return false;
        }
      },
    },
  };
}
