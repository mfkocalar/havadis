import { withBudgetLine } from "../budgetLine.ts";
import { fixtureEditionEnabled } from "../config/fixtureMode.ts";
import { CVE_ID_SHAPE } from "../cveChips.ts";
import { fixtureKevMap } from "../fixture/enrichment.ts";
import { USER_AGENT } from "../config/crawler.ts";
import { cleanValidator, parseRetryAfter } from "../ingest/outcome.ts";
import { boundedFetchJson, readBodyWithCap } from "../pipeline/boundedFetch.ts";
import { fetchWithValidatedRedirect } from "../pipeline/fetchWithValidatedRedirect.ts";
import { KV_KEV_CHECK_KEY, KV_KEV_KEY } from "../state/kv.ts";
import { nextCheckAt, parseCheckRecord, serializeCheckRecord } from "../state/store.ts";
import type { KevEntry, KevMap, KevRead } from "../types.ts";
import {
  KEV_CHECK_INTERVAL_MS,
  KEV_EARLIEST_DATE_ADDED,
  KEV_MAX_RAW_BYTES,
  KEV_MAX_SKIPPED_RATIO,
  KEV_MAX_SLIM_BYTES,
  KEV_MIN_ENTRIES,
  KEV_TIMEOUT_MS,
  KEV_URL,
} from "./config.ts";

/**
 * Cache key of the shared KEV slim map. The `-v1` suffix is the map's schema
 * version, documented like `EDITION_CACHE_KEY`: a shape change bumps the
 * suffix and adds a pinned shape in `kev.test.ts` (the 06-02 rule), because
 * the key otherwise depends only on the callback's source text and Vercel's
 * Data Cache survives deployments. The map deliberately keeps only `added`,
 * `due` and `ransomware` (about 102 KB); Phase 10 may add vendor, product and
 * name with a key bump (RESEARCH Open Question 5). Lives here, not in
 * `snapshot.ts`, so hermetic tests can import it.
 */
export const KEV_CACHE_KEY = "havadis-kev-v1";

const CATALOG_VERSION_SHAPE = /^[0-9A-Za-z.-]{1,32}$/;
const DATE_SHAPE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a `YYYY-MM-DD` string naming a real calendar date (it round-trips through Date.UTC). */
function isRealDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const m = DATE_SHAPE.exec(value);
  if (!m) return false;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(t).toISOString().slice(0, 10) === value;
}

function reject(reason: string): never {
  throw new Error(`kev rejected: ${reason}`);
}

/**
 * Validates and slims the raw CISA KEV feed (ENR-01, D-19). Hand-written, no
 * dependency. Throws an Error starting "kev rejected: " when the feed is not
 * an object with a `vulnerabilities` array, when `count` is present and
 * disagrees with the array length, when skipped entries exceed
 * `KEV_MAX_SKIPPED_RATIO` of the array (schema drift), when valid entries fall
 * below `minEntries` (this also rejects zero valid entries), or when the slim
 * JSON exceeds `maxSlimBytes`.
 *
 * An entry is valid only when `cveID` matches the anchored CVE shape,
 * `dateAdded` is a real calendar date between `KEV_EARLIEST_DATE_ADDED` and
 * the UTC date of `now` plus one day, `dueDate` is a real date or the empty
 * string, and it is an object. `ransomware` is `knownRansomwareCampaignUse ===
 * "Known"`. A duplicate `cveID` keeps its first valid entry. The result is
 * built as fresh literals under validated ID keys only; no parsed upstream
 * object is spread, assigned or retained, so a hostile `__proto__` key can
 * never be copied.
 *
 * Never reads the clock; `now` is the caller's.
 */
export function parseKev(
  json: unknown,
  now: number,
  limits: { minEntries?: number; maxSlimBytes?: number } = {}
): KevMap {
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    return reject("feed is not an object");
  }
  const feed = json as Record<string, unknown>;
  const list = feed.vulnerabilities;
  if (!Array.isArray(list)) return reject("no vulnerabilities array");
  if ("count" in feed && feed.count !== list.length) {
    return reject("count does not match the vulnerabilities array");
  }

  const latestDate = new Date(now + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const entries: Record<string, KevEntry> = {};
  let valid = 0;
  let skipped = 0;
  for (const raw of list as unknown[]) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      skipped++;
      continue;
    }
    const e = raw as Record<string, unknown>;
    const id = e.cveID;
    const added = e.dateAdded;
    const due = e.dueDate;
    if (
      typeof id !== "string" ||
      !CVE_ID_SHAPE.test(id) ||
      !isRealDate(added) ||
      added < KEV_EARLIEST_DATE_ADDED ||
      added > latestDate ||
      !(due === "" || isRealDate(due))
    ) {
      skipped++;
      continue;
    }
    if (Object.hasOwn(entries, id)) continue; // a later duplicate counts as neither valid nor skipped
    entries[id] = { added, due, ransomware: e.knownRansomwareCampaignUse === "Known" };
    valid++;
  }

  if (skipped > list.length * KEV_MAX_SKIPPED_RATIO) {
    return reject(`${skipped} of ${list.length} entries invalid (schema drift)`);
  }
  const minEntries = limits.minEntries ?? KEV_MIN_ENTRIES;
  if (valid === 0 || valid < minEntries) {
    return reject(`only ${valid} valid entries (minimum ${minEntries})`);
  }

  const catalogVersion =
    typeof feed.catalogVersion === "string" && CATALOG_VERSION_SHAPE.test(feed.catalogVersion)
      ? feed.catalogVersion
      : "unknown";
  const map: KevMap = {
    version: 1,
    fetchedAt: new Date(now).toISOString(),
    catalogVersion,
    entries,
  };

  const maxSlimBytes = limits.maxSlimBytes ?? KEV_MAX_SLIM_BYTES;
  const slimBytes = Buffer.byteLength(JSON.stringify(map), "utf-8");
  if (slimBytes > maxSlimBytes) {
    return reject(`slim map is ${slimBytes} bytes (cap ${maxSlimBytes})`);
  }
  return map;
}

/**
 * Fetches and validates the KEV feed for the shared cache (ENR-01). Policy:
 * EVERY rejection throws, so `cachedSnapshot` keeps the previous map (stale
 * beats empty, ENR-03) instead of overwriting it with a returned value. It
 * never puts upstream text in a message (reasons name the failure only) and
 * never reads the wall clock. It logs exactly one budget line per call through
 * `withBudgetLine` (numbers and enums only; a rejected feed logs ok 0 and rcW
 * 0), and elapsed time and CPU are measured only there.
 *
 * It passes no `revalidate`: it runs inside a cached callback, where Next
 * forces every fetch uncached, so the 1.78 MB raw body never reaches the Data
 * Cache (RESEARCH Pitfall 3); only the slim map does.
 *
 * Cut point (Phase 22, D-01): when the caller injected neither `url` nor
 * `fetcher`, the fixture switch returns the committed `fixtureKevMap(now)`
 * with no request and no budget line.
 */
export async function produceKev(
  now: number,
  deps: {
    url?: string;
    fetcher?: typeof fetchWithValidatedRedirect;
    maxRawBytes?: number;
    timeoutMs?: number;
    minEntries?: number;
    maxSlimBytes?: number;
  } = {}
): Promise<KevMap> {
  if (deps.url === undefined && deps.fetcher === undefined && fixtureEditionEnabled()) {
    return fixtureKevMap(now);
  }
  return withBudgetLine("kev", async () => {
    const result = await boundedFetchJson(
      deps.url ?? KEV_URL,
      {
        maxBytes: deps.maxRawBytes ?? KEV_MAX_RAW_BYTES,
        timeoutMs: deps.timeoutMs ?? KEV_TIMEOUT_MS,
      },
      { fetcher: deps.fetcher }
    );
    if (!result.ok) return reject(result.reason);
    return parseKev(result.json, now, deps);
  }, (map) => ({
    n: Object.keys(map.entries).length,
    bytes: Buffer.byteLength(JSON.stringify(map), "utf-8"),
    rcW: 1,
  }));
}

/** The KEV copy kept in KV: the slim map plus the validator that conditional GETs send back (D-06). */
export type StoredKev = { v: 1; lastModified: string | null; map: KevMap };

const STORED_KEV_MAX_BYTES = KEV_MAX_SLIM_BYTES + 1024;

/** A stored KEV copy, or null for anything that is not exactly one. The bytes are untrusted (T-26-04). */
export function parseStoredKev(raw: string | null): StoredKev | null {
  if (raw === null || Buffer.byteLength(raw, "utf-8") > STORED_KEV_MAX_BYTES) return null;
  let o: unknown;
  try {
    o = JSON.parse(raw);
  } catch {
    return null;
  }
  const isObj = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null && !Array.isArray(v);
  if (!isObj(o) || o.v !== 1) return null;
  // A validator that fails cleanValidator makes the whole record absent, not a copy with a mangled validator.
  const lastModified =
    o.lastModified === null ? null : typeof o.lastModified === "string" ? cleanValidator(o.lastModified) : undefined;
  if (lastModified === undefined || (lastModified === null && o.lastModified !== null)) return null;
  const m = o.map;
  if (!isObj(m) || m.version !== 1 || !isObj(m.entries)) return null;
  if (typeof m.fetchedAt !== "string" || !Number.isFinite(Date.parse(m.fetchedAt))) return null;
  if (typeof m.catalogVersion !== "string") return null;
  const entries: Record<string, KevEntry> = {};
  for (const id of Object.keys(m.entries)) {
    const e = m.entries[id];
    if (!CVE_ID_SHAPE.test(id) || !isObj(e)) return null;
    if (!isRealDate(e.added) || !(e.due === "" || isRealDate(e.due)) || typeof e.ransomware !== "boolean") return null;
    entries[id] = { added: e.added, due: e.due, ransomware: e.ransomware };
  }
  return { v: 1, lastModified, map: { version: 1, fetchedAt: m.fetchedAt, catalogVersion: m.catalogVersion, entries } };
}

export type KevFetchDeps = {
  url?: string;
  fetcher?: typeof fetchWithValidatedRedirect;
  maxRawBytes?: number;
  timeoutMs?: number;
};

export type KevCheck =
  | { kind: "not-modified" }
  | { kind: "ok"; json: unknown; lastModified: string | null }
  | { kind: "error"; retryAfterMs: number | null };

/**
 * One conditional GET of the KEV feed (D-05). Sends `If-Modified-Since` only
 * when a stored Last-Modified is given and never an ETag validator: CISA's
 * feed ignores it. It runs inside the cached edition callback, so it passes no
 * `next.revalidate`. Never throws; the one abort signal spans the request and
 * the body read.
 */
export async function fetchKevConditional(
  lastModified: string | null,
  now: number,
  deps: KevFetchDeps = {}
): Promise<KevCheck> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("kev timeout")), deps.timeoutMs ?? KEV_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { "User-Agent": USER_AGENT, Accept: "application/json" };
    if (lastModified !== null) headers["If-Modified-Since"] = lastModified;
    const res = await (deps.fetcher ?? fetchWithValidatedRedirect)(deps.url ?? KEV_URL, {
      headers,
      signal: controller.signal,
    });
    if (res.status === 304) {
      await res.body?.cancel().catch(() => {});
      return { kind: "not-modified" };
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return { kind: "error", retryAfterMs: parseRetryAfter(res.headers.get("retry-after"), now) };
    }
    const text = await readBodyWithCap(res, deps.maxRawBytes ?? KEV_MAX_RAW_BYTES, controller.signal);
    return {
      kind: "ok",
      json: JSON.parse(text) as unknown,
      lastModified: cleanValidator(res.headers.get("last-modified")),
    };
  } catch {
    return { kind: "error", retryAfterMs: null };
  } finally {
    clearTimeout(timer);
  }
}

export type KevLoadDeps = KevFetchDeps & {
  minEntries?: number;
  maxSlimBytes?: number;
  emit?: (line: string) => void;
};

/**
 * The KEV read for one regeneration from the two stored KV values (D-05, D-06).
 * A check runs only when no check record exists or `now >= nextAt`; otherwise
 * the stored copy is the answer. Every failed check keeps the stored copy and
 * only moves `nextAt` out. The returned map's `fetchedAt` is the last
 * successful check, so `kevHealth` applies D-31's 72 h trust window to it.
 * Never throws; the caller writes `writes` with one `setMany`.
 */
export async function loadKev(
  stored: { kev: string | null; chk: string | null },
  now: number,
  deps: KevLoadDeps = {}
): Promise<{ read: KevRead; writes: Record<string, string> }> {
  const kv = parseStoredKev(stored.kev);
  const chk = parseCheckRecord(stored.chk);
  const readOf = (checkedAt: number | null): KevRead =>
    kv === null
      ? { status: "unavailable" }
      : {
          status: "ok",
          map: checkedAt === null ? kv.map : { ...kv.map, fetchedAt: new Date(checkedAt).toISOString() },
        };
  if (chk !== null && now < chk.nextAt) return { read: readOf(chk.checkedAt), writes: {} };

  let retryAfterMs: number | null = null;
  try {
    const done = await withBudgetLine(
      "kev",
      async () => {
        const r = await fetchKevConditional(kv?.lastModified ?? null, now, deps);
        if (r.kind === "error") {
          retryAfterMs = r.retryAfterMs;
          return reject("check failed");
        }
        // A 304 means "your copy is current": with no copy there is nothing to be current.
        if (r.kind === "not-modified") return kv === null ? reject("not modified without a copy") : null;
        return { map: parseKev(r.json, now, deps), lastModified: r.lastModified };
      },
      (d) => {
        const map = d === null ? kv?.map : d.map;
        return {
          n: map ? Object.keys(map.entries).length : 0,
          bytes: d === null ? 0 : Buffer.byteLength(JSON.stringify(d.map), "utf-8"),
          rcW: 0,
          kvCmd: 0,
        };
      },
      deps.emit
    );
    const check = serializeCheckRecord({
      v: 1,
      checkedAt: now,
      nextAt: nextCheckAt(now, true, KEV_CHECK_INTERVAL_MS),
    });
    if (done === null) return { read: readOf(now), writes: { [KV_KEV_CHECK_KEY]: check } };
    const fresh: StoredKev = { v: 1, lastModified: done.lastModified, map: done.map };
    return {
      read: { status: "ok", map: done.map },
      writes: { [KV_KEV_KEY]: JSON.stringify(fresh), [KV_KEV_CHECK_KEY]: check },
    };
  } catch {
    const checkedAt = chk?.checkedAt ?? null;
    return {
      read: readOf(checkedAt),
      writes: {
        [KV_KEV_CHECK_KEY]: serializeCheckRecord({
          v: 1,
          checkedAt,
          nextAt: nextCheckAt(now, false, KEV_CHECK_INTERVAL_MS, retryAfterMs),
        }),
      },
    };
  }
}
