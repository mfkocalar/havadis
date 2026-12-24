import { withBudgetLine } from "../budgetLine.ts";
import { EPSS_MAX_AGE_MS } from "../enrichment/config.ts";
import { loadEpss, parseStoredEpss, type EpssLoadDeps } from "../enrichment/epss.ts";
import { kevHealth } from "../enrichment/enrich.ts";
import { parseStoredKev, storedKevRead } from "../enrichment/kev.ts";
import { dayKey } from "../history/record.ts";
import type { fetchWithValidatedRedirect } from "../pipeline/fetchWithValidatedRedirect.ts";
import { KV_CVE_CURSOR_KEY, KV_CVE_EPSS_CHECK_KEY, KV_CVE_EPSS_KEY, KV_KEV_CHECK_KEY, KV_KEV_KEY, kvCveDayKey } from "../state/kv.ts";
import { parseCheckRecord, type CollectorWrite, type Store } from "../state/store.ts";
import type { CveStatus, KevEntry } from "../types.ts";
import {
  canonicalHash,
  parseDayBlob,
  parseRecord,
  rejectedBase,
  rejectedReason,
  rowFromRecord,
  serializeDayBlob,
  withdrawnRow,
  type StoredRow,
  type ParsedRecord,
} from "./record.ts";
import { eodTag, expectedHourTags, parseTag, readRelease, type ReleaseFailure, type ReleaseRead, type ReleaseTag, type ZipCaps } from "./release.ts";
import { compareCveId, orderRow, rowKeys, type CveRow } from "./row.ts";

/**
 * The cvelistV5 collector for one edition regeneration (CVE-06, D-23). It reads the cursor with one
 * command, and when a newer release is due reads one zip, turns the in-window records into compact
 * rows, stores one gzip blob per observed UTC day and writes the cursor last. It logs one budget
 * line and one closed-value `vcve` line, never a URL or error text (the signed asset URL carries
 * `sig` and `jwt`), and holds no module-level mutable state, so concurrent regenerations cannot
 * interfere. Two concurrent runs may stamp a row one release cut apart; every hourly zip is
 * cumulative, so the newest release's rows win on the following read (accepted, RESEARCH Pattern 2).
 */

/** Preview-only (D-06): names one release to read instead of the newest hours. */
export const CVE_PROBE_TAG_ENV = "HAVADIS_CVE_PROBE_TAG";

/** The window, in UTC days ending today (D-12); budget.test.ts proves it fits every tripwire. */
export const CVE_WINDOW_DAYS = 7;

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** The window's UTC days ending with today, newest first. */
export function windowDays(now: number): string[] {
  return Array.from({ length: CVE_WINDOW_DAYS }, (_, n) => dayKey(now - n * DAY_MS));
}

// --- the cursor ---------------------------------------------------------------------------

export type Cursor = {
  v: 1;
  /** Cut of the newest hourly release read. */
  hour: number | null;
  /** Window days whose end-of-day release was read. */
  eod: string[];
  lastReadAt: number | null;
  okAt: number | null;
  failAt: number | null;
  /** Cuts of hourly releases that were never read. */
  skipped: number[];
  days: Record<string, number>;
  counts24h: [string, number][];
  /** One key list per multi-vendor CVE. Absent on older cursors. */
  joint24h?: string[][];
  vendors: [string, number][];
  vendorCount: number;
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const timeOrNull = (v: unknown): number | null | undefined =>
  v === null ? null : typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : undefined;
// Leave room for vendor totals in the two-unit edition status budget.
const OVERLAP_BYTES = 4096;
const DAY = /^\d{8}$/;
const countList = (v: unknown): [string, number][] | null => {
  if (!Array.isArray(v) || v.length > 1000) return null;
  const out: [string, number][] = [];
  for (const x of v) {
    if (!Array.isArray(x) || x.length !== 2 || typeof x[0] !== "string" || x[0].length > 64) return null;
    if (typeof x[1] !== "number" || !Number.isSafeInteger(x[1]) || x[1] < 0) return null;
    out.push([x[0], x[1]]);
  }
  return out;
};

/** A cursor, or null for anything that is not exactly one (the next run then starts from nothing). */
export function parseCursor(raw: string | null): Cursor | null {
  if (raw === null) return null;
  let o: unknown;
  try {
    o = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(o) || o.v !== 1) return null;
  const hour = timeOrNull(o.hour);
  const lastReadAt = timeOrNull(o.lastReadAt);
  const okAt = timeOrNull(o.okAt);
  const failAt = timeOrNull(o.failAt);
  if (hour === undefined || lastReadAt === undefined || okAt === undefined || failAt === undefined) return null;
  const { eod, skipped, days } = o;
  if (!Array.isArray(eod) || eod.length > 31 || !eod.every((d) => typeof d === "string" && DAY.test(d))) return null;
  if (!Array.isArray(skipped) || skipped.length > 48) return null;
  const cuts: number[] = [];
  for (const t of skipped) {
    const cut = timeOrNull(t);
    if (cut === undefined || cut === null) return null;
    cuts.push(cut);
  }
  if (!isObj(days) || Object.keys(days).length > 31) return null;
  const dayCounts: Record<string, number> = {};
  for (const [d, n] of Object.entries(days)) {
    if (!DAY.test(d) || typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) return null;
    dayCounts[d] = n;
  }
  const joint24h = o.joint24h;
  if (joint24h !== undefined && (!Array.isArray(joint24h) || joint24h.some((keys) =>
    !Array.isArray(keys) || keys.length < 2 || keys.some((key) => typeof key !== "string" || key.length > 64)
  ))) return null;
  const overlaps = joint24h && Buffer.byteLength(JSON.stringify(joint24h)) > OVERLAP_BYTES ? undefined : joint24h;
  const counts24h = countList(o.counts24h);
  const vendors = countList(o.vendors);
  if (counts24h === null || vendors === null || o.vendorCount !== vendors.length) return null;
  return { v: 1, hour, eod: [...eod], lastReadAt, okAt, failAt, skipped: cuts, days: dayCounts, counts24h, joint24h: overlaps, vendors, vendorCount: vendors.length };
}

export function serializeCursor(c: Cursor): string {
  return JSON.stringify({
    v: 1,
    hour: c.hour,
    eod: c.eod,
    lastReadAt: c.lastReadAt,
    okAt: c.okAt,
    failAt: c.failAt,
    skipped: c.skipped,
    days: c.days,
    counts24h: c.counts24h,
    joint24h: c.joint24h,
    vendors: c.vendors,
    vendorCount: c.vendorCount,
  });
}

const iso = (t: number | null): string | null => (t === null ? null : new Date(t).toISOString());

/** The edition-sized report of a cursor. `state` is the caller's: a cursor alone cannot say the store is down. */
export function statusFromCursor(c: Cursor | null, now: number, state: CveStatus["state"]): CveStatus {
  const window = windowDays(now);
  const eod = new Set(c?.eod ?? []);
  return {
    state,
    windowDays: CVE_WINDOW_DAYS,
    lastReadAt: iso(c?.lastReadAt ?? null),
    okAt: iso(c?.okAt ?? null),
    failAt: iso(c?.failAt ?? null),
    skipped: (c?.skipped ?? []).filter((t) => t >= now - DAY_MS).sort((a, b) => a - b).map((t) => new Date(t).toISOString()),
    missingDays: window.slice(1).filter((d) => !eod.has(d)).reverse(),
    days: window.map((day) => ({ day, n: c?.days[day] ?? 0 })),
    counts24h: c?.counts24h ?? [],
    joint24h: c?.joint24h ?? null,
    vendors: c?.vendors ?? [],
    vendorCount: c?.vendorCount ?? 0,
  };
}

/** Nothing is known: the store is down, not writable, or the collector has not run. */
export function unavailableCveStatus(now: number): CveStatus {
  return statusFromCursor(null, now, "unavailable");
}

// --- the run -----------------------------------------------------------------------------

export type RevisionBatch = { records: Map<string, ParsedRecord>; kev: Record<string, KevEntry> };

export type CollectDeps = {
  /** The edition commits history once for both news and CVEs before acknowledging the release. */
  beforeCommit?: (batch: RevisionBatch) => Promise<boolean>;
  fetcher?: typeof fetchWithValidatedRedirect;
  caps?: Partial<ZipCaps>;
  emit?: (line: string) => void;
  env?: Record<string, string | undefined>;
  /** Passed through to the EPSS download (tests inject a fetcher and small row floors). */
  epss?: EpssLoadDeps;
};

export type CollectorDiag = {
  kind: "hour" | "eod" | "none";
  hour: number;
  ageMin: number;
  http: "ok" | "404" | "other" | "none";
  fail: "none" | ReleaseFailure;
  entries: number;
  bytes: number;
  /** Records skipped as unusable: not JSON, not a valid record, or one that threw. */
  bad: number;
};

/** Built from a fresh object in key order, so no other field can ride along. */
export function formatCollectorLine(d: CollectorDiag): string {
  return "vcve " + JSON.stringify({
    kind: d.kind,
    hour: d.hour,
    ageMin: d.ageMin,
    http: d.http,
    fail: d.fail,
    entries: d.entries,
    bytes: d.bytes,
    bad: d.bad,
  });
}

const BLOB_TTL_SECONDS = (CVE_WINDOW_DAYS + 2) * 86_400;

const byCountThenKey = (a: [string, number], b: [string, number]) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

export function tally(rows: Iterable<Pick<CveRow, "k" | "ks" | "ob">>, since: number): { joint24h: string[][] | null; counts24h: [string, number][]; vendors: [string, number][] } {
  let joint24h: string[][] | null = [];
  let bytes = 2;
  const recent = new Map<string, number>();
  const all = new Map<string, number>();
  for (const r of rows) {
    // A CVE naming A and B counts once for each (criterion 6); unmapped rows have no key.
    const keys = rowKeys(r);
    if (joint24h && r.ob >= since && keys.length > 1) {
      bytes += Buffer.byteLength(JSON.stringify(keys)) + (joint24h.length ? 1 : 0);
      if (bytes > OVERLAP_BYTES) joint24h = null;
      else joint24h.push(keys);
    }
    for (const k of keys) {
      all.set(k, (all.get(k) ?? 0) + 1);
      if (r.ob >= since) recent.set(k, (recent.get(k) ?? 0) + 1);
    }
  }
  return { joint24h, counts24h: [...recent].sort(byCountThenKey), vendors: [...all].sort(byCountThenKey) };
}

function setDiag(diag: CollectorDiag, read: ReleaseRead): void {
  if (read.status === "ok") {
    diag.http = "ok";
    diag.entries = read.entries;
    diag.bytes = read.bytes;
  } else if (read.status === "missing") {
    diag.http = diag.kind === "none" ? "none" : "404";
  } else {
    diag.fail = read.kind;
    diag.http = read.kind === "http" ? "other" : "none";
  }
}

/** One regeneration's collector run against a writable store; returns the status and whether it ended healthy. */
async function runWritable(store: Store, now: number, deps: CollectDeps, diag: CollectorDiag): Promise<{ ok: boolean; status: CveStatus }> {
  const first = await store.collector.get([KV_CVE_CURSOR_KEY]);
  if (first === null) return { ok: false, status: unavailableCveStatus(now) };
  const cursor = parseCursor(first[0]);
  const state = cursor === null ? "unavailable" : "ok";
  const idle = { ok: true, status: statusFromCursor(cursor, now, state) };
  // failAt is memory only: no cursor is written, so the next run reads the same release again. Only a failure after a success counts.
  const failed = () => ({
    ok: false,
    status: statusFromCursor(cursor && { ...cursor, failAt: cursor.okAt === null ? null : now }, now, state),
  });

  const window = windowDays(now);
  const oldest = window[window.length - 1];
  // Hourly releases newer than the cursor first; when none is due, or all are not published yet, one end-of-day catch-up (D-24, Q5).
  const missing = window.slice(1).find((d) => !cursor?.eod.includes(d));
  const candidates: ReleaseTag[] = [
    ...expectedHourTags(now).filter((t) => cursor?.hour == null || t.cut > cursor.hour),
    ...(missing === undefined ? [] : [eodTag(missing)]),
  ];
  let read: ReleaseRead = { status: "missing" };
  let used: ReleaseTag | null = null;
  for (const t of candidates) {
    diag.kind = t.kind;
    diag.hour = t.kind === "eod" ? -1 : new Date(t.cut).getUTCHours();
    diag.ageMin = Math.floor((now - t.cut) / 60_000);
    read = await readRelease(t, deps);
    if (read.status !== "missing") {
      used = t;
      break;
    }
  }
  setDiag(diag, read);
  if (read.status === "missing") return idle;
  if (read.status === "failed" || used === null) return failed();

  const got = await store.collector.get([...window.map(kvCveDayKey), KV_KEV_KEY, KV_CVE_EPSS_KEY, KV_CVE_EPSS_CHECK_KEY, KV_KEV_CHECK_KEY]);
  if (got === null) return failed();

  const stored = new Map<string, string>();
  const rows = new Map<string, StoredRow>();
  for (const [n, day] of window.entries()) {
    const raw = got[n];
    if (raw === null) continue;
    // A stored day that does not parse is not an empty day: rebuilding it would drop its rows and observedAt.
    const blob = parseDayBlob(raw);
    if (blob === null) return failed();
    stored.set(day, raw);
    for (const r of blob.rows) rows.set(r.i, r);
  }

  const observedAt = (published: number) => Math.min(Math.max(used.cut, published), now);
  const inWindow = (published: number | null): published is number => published !== null && dayKey(published) >= oldest;
  const records = new Map<string, ParsedRecord>();
  for (const [id, bytes] of read.files) {
    // One bad record is skipped and counted; it must never fail the run, or the cursor never moves past it.
    try {
      const json: unknown = JSON.parse(new TextDecoder().decode(bytes));
      const rec = parseRecord(json);
      if (rec === null || rec.id !== id) {
        diag.bad++;
        continue;
      }
      if (deps.beforeCommit) records.set(id, rec);
      const prev = rows.get(id);
      const updated = rec.dateUpdated ?? 0;
      // A stored row changes only for a strictly newer record: an end-of-day catch-up is an older cut than the hourly reads.
      if (prev !== undefined && updated <= prev.u) continue;
      if (rec.state === "REJECTED") {
        // A rejection of a stored row withdraws it; a never-published one is no row at all (Q9).
        if (prev !== undefined) rows.set(id, withdrawnRow(prev, rejectedReason(rec), canonicalHash(json), updated));
        else if (inWindow(rec.datePublished)) rows.set(id, withdrawnRow(rejectedBase(rec, observedAt(rec.datePublished)), rejectedReason(rec), canonicalHash(json), updated));
      } else if (prev !== undefined) {
        // A re-touch changes only timestamps and so keeps its hash; a real change keeps the first observedAt.
        if (prev.h !== canonicalHash(json)) rows.set(id, rowFromRecord(rec, prev.ob));
      } else if (inWindow(rec.datePublished)) {
        rows.set(id, rowFromRecord(rec, observedAt(rec.datePublished)));
      }
    } catch {
      diag.bad++;
    }
  }

  // KEV comes from the stored record only (never a download); EPSS from the collector's own watch set, refreshed
  // when missing or old, never because new ids appeared (D-03). Neither touches the story signal path.
  const kev = parseStoredKev(got[window.length]);
  // Listed stays listed; "not listed" only while the copy is fresh by the story path's rule (kevHealth, D-31), else unavailable.
  const kevFresh = kevHealth(storedKevRead(kev, parseCheckRecord(got[window.length + 3])?.checkedAt ?? null), now).status === "ok";
  const live = [...rows.values()].filter((r) => r.w !== 1);
  const epss = await loadEpss({ epss: got[window.length + 1], chk: got[window.length + 2] }, live.map((r) => r.i), now, {
    ...deps.epss,
    keys: { epss: KV_CVE_EPSS_KEY, chk: KV_CVE_EPSS_CHECK_KEY },
    refreshOnMissing: false,
    emit: deps.emit,
  });
  const record = parseStoredEpss(epss.writes[KV_CVE_EPSS_KEY] ?? got[window.length + 1]);
  const usable = record !== null && now - Date.parse(record.scoreDate) <= EPSS_MAX_AGE_MS ? record : null;
  for (const r of live) {
    const score = usable !== null && Object.hasOwn(usable.rows, r.i) ? usable.rows[r.i] : undefined;
    const e = usable === null ? undefined : score === undefined ? (r.ob > usable.fetchedAt ? 0 : undefined) : (score ?? 0);
    rows.set(r.i, { ...orderRow({ ...r, kv: kev === null ? undefined : (kev.map.entries[r.i]?.added ?? (kevFresh ? 0 : undefined)), e }), h: r.h, u: r.u });
  }

  const byDay = new Map<string, StoredRow[]>();
  for (const r of rows.values()) {
    const day = dayKey(r.ob);
    byDay.set(day, [...(byDay.get(day) ?? []), r]);
  }
  const writes: CollectorWrite[] = [];
  for (const day of window) {
    const list = byDay.get(day);
    if (list === undefined) continue;
    list.sort((a, b) => compareCveId(a.i, b.i));
    const value = serializeDayBlob({ v: 1, day, epssDate: usable?.scoreDate.slice(0, 10) ?? null, rows: list });
    if (value === null) {
      diag.fail = "cap";
      return failed();
    }
    if (value !== stored.get(day)) writes.push({ key: kvCveDayKey(day), value, ttlSeconds: BLOB_TTL_SECONDS });
  }
  for (const [key, value] of Object.entries(epss.writes)) writes.push({ key, value, ttlSeconds: null });

  // An hourly cut that is not the next one after the last read leaves the hours between unread (a delay, not a loss);
  // a cut on a new UTC day records none, because the day's end-of-day release covers it.
  const skipped = (cursor?.skipped ?? []).filter((t) => t >= now - DAY_MS);
  if (used.kind === "hour" && cursor?.hour != null && dayKey(cursor.hour) === dayKey(used.cut)) {
    for (let h = cursor.hour + HOUR_MS; h < used.cut; h += HOUR_MS) skipped.push(h);
  }
  const hourly = used.kind === "hour";
  const { counts24h, joint24h, vendors } = tally(rows.values(), now - DAY_MS);
  const next: Cursor = {
    v: 1,
    hour: hourly ? used.cut : (cursor?.hour ?? null),
    eod: [...new Set([...(cursor?.eod ?? []), ...(hourly ? [] : [used.day])])].filter((d) => d >= oldest),
    // Lag is about the hourly stream; an end-of-day catch-up must not hide a stalled one.
    lastReadAt: hourly ? now : (cursor?.lastReadAt ?? null),
    okAt: now,
    failAt: null,
    skipped,
    days: Object.fromEntries(window.map((day) => [day, byDay.get(day)?.length ?? 0])),
    counts24h,
    joint24h: joint24h ?? undefined,
    vendors,
    vendorCount: vendors.length,
  };
  writes.push({ key: KV_CVE_CURSOR_KEY, value: serializeCursor(next), ttlSeconds: null });
  if (deps.beforeCommit && !(await deps.beforeCommit({ records, kev: kev?.map.entries ?? {} }))) return failed();
  if (!(await store.collector.put(writes))) return failed();
  return { ok: true, status: statusFromCursor(next, now, "ok") };
}

/** Preview (D-06): reads the probe tag, else the newest expected hours, for the diagnostic line only. */
async function previewRead(now: number, deps: CollectDeps, env: Record<string, string | undefined>, diag: CollectorDiag): Promise<boolean> {
  let read: ReleaseRead = { status: "missing" };
  // The raw value never reaches a URL: only a tag that parseTag accepts is used.
  const probe = parseTag(env[CVE_PROBE_TAG_ENV] ?? "");
  for (const t of probe ? [probe] : expectedHourTags(now)) {
    diag.kind = t.kind;
    diag.hour = t.kind === "eod" ? -1 : new Date(t.cut).getUTCHours();
    diag.ageMin = Math.floor((now - t.cut) / 60_000);
    read = await readRelease(t, deps);
    if (read.status !== "missing") break;
  }
  setDiag(diag, read);
  return read.status !== "failed";
}

/**
 * One collector run per edition regeneration. Production (a writable store) reads and stores; a
 * preview reads one release for diagnostics and writes nothing; local, CI and fixture builds make
 * no request. Never throws, and always returns the status the edition carries.
 */
export async function collectCves(store: Store, now: number, deps: CollectDeps = {}): Promise<CveStatus> {
  const env = deps.env ?? process.env;
  const preview = env.VERCEL_ENV === "preview";
  if (!preview && !store.writable) return unavailableCveStatus(now);
  const emit = deps.emit ?? ((line: string) => console.info(line));
  const diag: CollectorDiag = { kind: "none", hour: -1, ageMin: 0, http: "none", fail: "none", entries: 0, bytes: 0, bad: 0 };
  let status = unavailableCveStatus(now);
  const commands0 = store.commands();
  try {
    await withBudgetLine(
      "vcve",
      async () => {
        if (preview) return previewRead(now, deps, env, diag);
        const result = await runWritable(store, now, deps, diag);
        status = result.status;
        return result.ok;
      },
      (ok) => ({ n: diag.entries, bytes: diag.bytes, rcW: 0, kvCmd: store.commands() - commands0, ok: ok ? 1 : 0 }),
      emit
    );
  } catch {
    diag.fail = "http";
  }
  try {
    emit(formatCollectorLine(diag));
  } catch {
    // logging must never change the regeneration
  }
  return status;
}
