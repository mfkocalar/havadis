import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { withBudgetLine } from "../budgetLine.ts";
import { USER_AGENT } from "../config/crawler.ts";
import { CVE_ID_SHAPE } from "../cveChips.ts";
import { parseRetryAfter } from "../ingest/outcome.ts";
import { fetchWithValidatedRedirect } from "../pipeline/fetchWithValidatedRedirect.ts";
import { nextCheckAt, parseCheckRecord, serializeCheckRecord } from "../state/store.ts";
import { KV_EPSS_CHECK_KEY, KV_EPSS_KEY } from "../state/kv.ts";
import type { EnrichmentHealth, EpssState } from "../types.ts";
import {
  EPSS_CHECK_INTERVAL_MS,
  EPSS_FILE_TIMEOUT_MS,
  EPSS_FILE_URL,
  EPSS_MAX_AGE_MS,
  EPSS_MAX_COMPRESSED_BYTES,
  EPSS_MAX_DECOMPRESSED_BYTES,
  EPSS_MAX_ROWS,
  EPSS_MIN_ROWS,
  EPSS_REFRESH_AGE_MS,
} from "./config.ts";

/**
 * EPSS from FIRST's daily bulk file (ENR-11, D-05, D-32). Plain TypeScript, no
 * React import, never reads the wall clock (`now` is the caller's; elapsed time
 * and CPU only through `withBudgetLine`), `loadEpss` never throws.
 *
 * The file is scanned in full inside the edition and kept in KV as a watch set:
 * one record for the edition's current CVE ids, where `null` means a validated
 * file had no row for the id, so "no EPSS score" is provable and never read as
 * low. A file that fails any check (comment line, header, row shape, row count,
 * score date, byte caps, clean gzip end) is unavailable as a whole and nothing
 * but the check record is written; the stored record stays as it was.
 *
 * Two instances refreshing at once each write a complete record and the last
 * MSET wins: a partial record cannot exist because one MSET carries it whole.
 */

const COMMENT_LINE = /^#model_version:([^,]{1,32}),score_date:(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)$/;
const HEADER_LINE = "cve,epss,percentile";
/** Strict decimals only: no exponent, sign or spaces; the range check is separate. */
const DECIMAL = /^[01](?:\.\d+)?$/;
const MODEL_VERSION = /^[^,]{1,32}$/;
const SCORE_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const HOUR_MS = 3600 * 1000;
/** A stored watch set is at most a few hundred ids; anything past 1 MiB is not ours. */
const STORED_MAX_BYTES = 1024 * 1024;

export type EpssCaps = {
  minRows: number;
  maxRows: number;
  maxCompressedBytes: number;
  maxDecompressedBytes: number;
  signal?: AbortSignal;
};

const DEFAULT_CAPS: EpssCaps = {
  minRows: EPSS_MIN_ROWS,
  maxRows: EPSS_MAX_ROWS,
  maxCompressedBytes: EPSS_MAX_COMPRESSED_BYTES,
  maxDecompressedBytes: EPSS_MAX_DECOMPRESSED_BYTES,
};

export type EpssScan = {
  scoreDate: string;
  modelVersion: string;
  rows: number;
  compressedBytes: number;
  found: Map<string, [number, number]>;
};

function reject(reason: string): never {
  throw new Error(`epss rejected: ${reason}`);
}

/** The instant of a `YYYY-MM-DDTHH:MM:SSZ` string that names a real date, else null (it must round-trip). */
function realInstant(value: string): number | null {
  const t = Date.parse(value);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 19) + "Z" === value ? t : null;
}

function unit(text: string): number {
  if (!DECIMAL.test(text)) reject("bad number");
  const n = Number(text);
  if (!(n >= 0 && n <= 1)) reject("number out of range");
  return n;
}

/**
 * Validates and scans the gzipped bulk file as a stream. Returns the rows for
 * the `wanted` ids or throws an Error starting "epss rejected: " (or the
 * stream's own error for a truncated gzip or an abort). Compressed bytes are
 * counted before gunzip and decoded characters after it, so neither a large
 * download nor a small bomb gets past its cap.
 */
export async function scanEpss(
  body: ReadableStream<Uint8Array>,
  wanted: ReadonlySet<string>,
  now: number,
  caps: Partial<EpssCaps> = {}
): Promise<EpssScan> {
  const c = { ...DEFAULT_CAPS, ...caps };
  let compressedBytes = 0;
  let decoded = 0;
  let lineNo = 0;
  let rows = 0;
  let scoreDate = "";
  let modelVersion = "";
  const found = new Map<string, [number, number]>();

  const line = (text: string): void => {
    lineNo++;
    if (lineNo === 1) {
      const m = COMMENT_LINE.exec(text);
      if (m === null) reject("comment line");
      const t = realInstant(m[2]);
      if (t === null || t > now + HOUR_MS) reject("score date");
      modelVersion = m[1];
      scoreDate = m[2];
      return;
    }
    if (lineNo === 2) {
      if (text !== HEADER_LINE) reject("header");
      return;
    }
    if (text === "") return;
    rows++;
    if (rows > c.maxRows) reject("too many rows");
    const c1 = text.indexOf(",");
    const c2 = text.indexOf(",", c1 + 1);
    if (c1 < 0 || c2 < 0 || text.indexOf(",", c2 + 1) !== -1) reject("row shape");
    const id = text.slice(0, c1);
    if (!CVE_ID_SHAPE.test(id)) reject("row id");
    if (wanted.has(id) && !found.has(id)) {
      found.set(id, [unit(text.slice(c1 + 1, c2)), unit(text.slice(c2 + 1))]);
    }
  };

  const counter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      compressedBytes += chunk.length;
      if (compressedBytes > c.maxCompressedBytes) cb(new Error("epss rejected: compressed cap"));
      else cb(null, chunk);
    },
  });

  let carry = "";
  const gunzip = createGunzip();
  gunzip.setEncoding("utf8");
  await pipeline(
    Readable.fromWeb(body as never),
    counter,
    gunzip,
    async (source: AsyncIterable<string>) => {
      for await (const chunk of source) {
        decoded += chunk.length;
        if (decoded > c.maxDecompressedBytes) reject("decompressed cap");
        const text = carry + chunk;
        let start = 0;
        for (let nl = text.indexOf("\n", start); nl !== -1; nl = text.indexOf("\n", start)) {
          line(text.charCodeAt(nl - 1) === 13 ? text.slice(start, nl - 1) : text.slice(start, nl));
          start = nl + 1;
        }
        carry = text.slice(start);
      }
      if (carry !== "") line(carry.endsWith("\r") ? carry.slice(0, -1) : carry);
    },
    c.signal ? { signal: c.signal } : {}
  );

  if (lineNo < 2) reject("no header");
  if (rows < c.minRows || rows > c.maxRows) reject("row count");
  return { scoreDate, modelVersion, rows, compressedBytes, found };
}

/** The watch-set record kept in KV: `null` is a validated "no row" (D-32). */
export type StoredEpss = {
  v: 1;
  scoreDate: string;
  modelVersion: string;
  fetchedAt: number;
  rows: Record<string, [number, number] | null>;
};

const isUnit = (n: unknown): n is number => typeof n === "number" && n >= 0 && n <= 1;

/** A stored record, or null for anything that is not exactly one. */
export function parseStoredEpss(raw: string | null): StoredEpss | null {
  if (raw === null || Buffer.byteLength(raw, "utf-8") > STORED_MAX_BYTES) return null;
  let o: unknown;
  try {
    o = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof o !== "object" || o === null || Array.isArray(o)) return null;
  const r = o as Record<string, unknown>;
  if (!Object.hasOwn(r, "v") || r.v !== 1) return null;
  if (typeof r.scoreDate !== "string" || !SCORE_DATE.test(r.scoreDate) || realInstant(r.scoreDate) === null) return null;
  if (typeof r.modelVersion !== "string" || !MODEL_VERSION.test(r.modelVersion)) return null;
  if (typeof r.fetchedAt !== "number" || !Number.isInteger(r.fetchedAt)) return null;
  const src = r.rows;
  if (typeof src !== "object" || src === null || Array.isArray(src)) return null;
  const rows: StoredEpss["rows"] = Object.create(null);
  for (const id of Object.keys(src)) {
    const v = (src as Record<string, unknown>)[id];
    if (!CVE_ID_SHAPE.test(id)) return null;
    if (v === null) rows[id] = null;
    else if (Array.isArray(v) && v.length === 2 && isUnit(v[0]) && isUnit(v[1])) rows[id] = [v[0], v[1]];
    else return null;
  }
  return { v: 1, scoreDate: r.scoreDate, modelVersion: r.modelVersion, fetchedAt: r.fetchedAt, rows };
}

export type EpssLoadDeps = Partial<Omit<EpssCaps, "signal">> & {
  url?: string;
  fetcher?: typeof fetchWithValidatedRedirect;
  timeoutMs?: number;
  emit?: (line: string) => void;
  /** Where the record and its check record are written; the story keys by default. The CVE collector keeps its own. */
  keys?: { epss: string; chk: string };
  /** False: an id missing from a fresh record never triggers a download (default true). */
  refreshOnMissing?: boolean;
};

class RetryError extends Error {
  retryAfterMs: number | null;
  constructor(retryAfterMs: number | null) {
    super("epss request failed");
    this.retryAfterMs = retryAfterMs;
  }
}

async function download(ids: ReadonlySet<string>, now: number, deps: EpssLoadDeps): Promise<EpssScan> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("epss timeout")), deps.timeoutMs ?? EPSS_FILE_TIMEOUT_MS);
  try {
    const res = await (deps.fetcher ?? fetchWithValidatedRedirect)(deps.url ?? EPSS_FILE_URL, {
      headers: { "User-Agent": USER_AGENT },
      signal: controller.signal,
    });
    if (!res.ok || res.body === null) {
      await res.body?.cancel().catch(() => {});
      throw new RetryError(parseRetryAfter(res.headers.get("retry-after"), now));
    }
    return await scanEpss(res.body, ids, now, { ...deps, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export type EpssLoad = {
  states: Record<string, EpssState>;
  health: EnrichmentHealth["epss"];
  writes: Record<string, string>;
};

/**
 * The EPSS read for one regeneration from the two stored KV values (ENR-11,
 * A2). A download happens only when `ids` is non-empty and the record is
 * missing, lacks an id, or has a score date over `EPSS_REFRESH_AGE_MS`, and the
 * check record allows it (none, or `now >= nextAt`). Success replaces the record
 * with rows for `ids` only; any failure writes only the check record and keeps
 * the stored one. A score date over `EPSS_MAX_AGE_MS` old reads unavailable for
 * every id. Never throws; the caller writes `writes` with one `setMany`.
 */
export async function loadEpss(
  stored: { epss: string | null; chk: string | null },
  ids: readonly string[],
  now: number,
  deps: EpssLoadDeps = {}
): Promise<EpssLoad> {
  const wanted = new Set(ids);
  let record = parseStoredEpss(stored.epss);
  const chk = parseCheckRecord(stored.chk);
  const writes: Record<string, string> = {};
  const keys = deps.keys ?? { epss: KV_EPSS_KEY, chk: KV_EPSS_CHECK_KEY };

  const stale = (r: StoredEpss): boolean => now - Date.parse(r.scoreDate) > EPSS_REFRESH_AGE_MS;
  const needed =
    wanted.size > 0 &&
    (record === null ||
      stale(record) ||
      (deps.refreshOnMissing !== false && [...wanted].some((id) => !Object.hasOwn(record!.rows, id))));
  if (needed && (chk === null || now >= chk.nextAt)) {
    let retryAfterMs: number | null = null;
    try {
      const scan = await withBudgetLine(
        "epss",
        () => download(wanted, now, deps),
        (s) => ({ n: wanted.size, bytes: s.compressedBytes, rcW: 0, kvCmd: 0 }),
        deps.emit
      );
      const rows: StoredEpss["rows"] = Object.create(null);
      for (const id of wanted) rows[id] = scan.found.get(id) ?? null;
      record = { v: 1, scoreDate: scan.scoreDate, modelVersion: scan.modelVersion, fetchedAt: now, rows };
      writes[keys.epss] = JSON.stringify(record);
      writes[keys.chk] = serializeCheckRecord({
        v: 1,
        checkedAt: now,
        nextAt: nextCheckAt(now, true, EPSS_CHECK_INTERVAL_MS),
      });
    } catch (err) {
      if (err instanceof RetryError) retryAfterMs = err.retryAfterMs;
      writes[keys.chk] = serializeCheckRecord({
        v: 1,
        checkedAt: chk?.checkedAt ?? null,
        nextAt: nextCheckAt(now, false, EPSS_CHECK_INTERVAL_MS, retryAfterMs),
      });
    }
  }

  const usable = record !== null && now - Date.parse(record.scoreDate) <= EPSS_MAX_AGE_MS ? record : null;
  const states: Record<string, EpssState> = {};
  let unavailable = 0;
  for (const id of wanted) {
    const row = usable !== null && Object.hasOwn(usable.rows, id) ? usable.rows[id] : undefined;
    if (usable === null || row === undefined) {
      states[id] = { state: "unavailable" };
      unavailable++;
    } else if (row === null) {
      states[id] = { state: "no-row" };
    } else {
      states[id] = { state: "scored", score: row[0], percentile: row[1], date: usable.scoreDate.slice(0, 10) };
    }
  }
  const status = unavailable === 0 ? "ok" : unavailable === wanted.size ? "unavailable" : "partial";
  return { states, health: { status, requested: wanted.size, unavailable }, writes };
}
