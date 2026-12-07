import { Redis } from "@upstash/redis";
import { fixtureEditionEnabled } from "../config/fixtureMode.ts";
import { CVE_ID_SHAPE } from "../cveChips.ts";
import type { HealthRecord } from "../ingest/health.ts";
import {
  NULL_STORE,
  parseHealthRecord,
  parseItemsRecord,
  serializeHealthRecord,
  serializeItemsRecord,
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
export type KvConfig = { url: string; token: string };
export type KvClient = {
  hgetall(key: string): Promise<unknown>;
  mget(...keys: string[]): Promise<unknown>;
  hset(key: string, fields: Record<string, string>): Promise<unknown>;
  mset(entries: Record<string, string>): Promise<unknown>;
};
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
/** The key of one CVE's stored record; an id that is not a CVE id never becomes part of a key. */
export function kvCveKey(id: string): string {
  if (typeof id !== "string" || !CVE_ID_SHAPE.test(id)) throw new Error("kv: invalid CVE id");
  return `${KV_NAMESPACE}:cve:${id}`;
}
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

const logKv = (op: "read" | "write" | "config" | "mget" | "mset", cls: KvErrorClass): void =>
  console.warn(`kv ${JSON.stringify({ op, class: cls })}`);

function defaultClient({ url, token }: KvConfig): KvClient {
  const redis = new Redis({
    url,
    token,
    retry: false,
    signal: () => AbortSignal.timeout(1500),
    automaticDeserialization: false,
    enableTelemetry: false,
  });
  return {
    hgetall: (key) => redis.hgetall(key),
    mget: (...keys) => redis.mget(...keys),
    hset: (key, fields) => redis.hset(key, fields),
    mset: (entries) => redis.mset(entries),
  };
}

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
  };
}
