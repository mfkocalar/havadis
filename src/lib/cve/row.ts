import { CVE_ID_SHAPE } from "../cveChips.ts";

/**
 * The compact CVE row that reaches the browser (CVE-08, D-23). Browser-safe: no node: import, so
 * `parseDayRows` can re-check every day response before it is rendered. Keys are short because
 * they repeat thousands of times a day. Stored rows are untrusted, so the parser accepts exactly
 * the keys below, with their types and caps, and returns null for anything else.
 */

export type CveRow = {
  /** CVE id. */
  i: string;
  /** Publisher (CNA short name). */
  o: string;
  /** Vendor key, or "unmapped". */
  k: string;
  /** 1 when the assigning CNA is the vendor's own. */
  own: 0 | 1;
  /** Every recognised vendor key of the record, `k` first; present only when there are two or more. */
  ks?: string[];
  /** The keys of `ks` the assigning CNA owns; present exactly when `ks` is. */
  ow?: string[];
  /** Observed at, epoch ms. */
  ob: number;
  /** Withdrawn (rejected). */
  w?: 1;
  t: string;
  d: string;
  /** The description was cut at the cap. */
  dc?: 1;
  /** [vendor, product, version summary], at most 6. */
  a: [string, string, string][];
  /** The full count of affected entries. */
  an: number;
  /** [name, url] of vendor-advisory and patch references, at most 5. */
  r: [string, string][];
  /** The full count of valid tagged references. */
  rn: number;
  /** [score, version, source], or 0 for not scored. */
  s: [number, "4.0" | "3.1" | "3.0" | "2.0", "CNA" | "CISA-ADP"] | 0;
  /** KEV dateAdded, 0 for not listed, absent for unavailable. */
  kv?: string | 0;
  /** [EPSS score, percentile], 0 for not yet scored, absent for unavailable. */
  e?: [number, number] | 0;
};

export type DayPayload = { v: 1; day: string; epssDate: string | null; rows: CveRow[] };

export const CVE_ROW_CAPS = {
  title: 160,
  description: 400,
  vendor: 40,
  product: 80,
  versions: 120,
  affected: 6,
  refs: 5,
  refName: 80,
  url: 300,
  cna: 40,
} as const;

/** Most rows one day response may hold; far above the Patch Tuesday figure, so only a bad response reaches it. */
const MAX_DAY_ROWS = 50_000;

const length = (s: string): number => Array.from(s).length;

/** Caps by code points, never splitting a surrogate pair; a cut ends in "…" within the limit. */
export function capText(s: string, max: number): string {
  if (s.length <= max) return s;
  const points = Array.from(s);
  return points.length <= max ? s : points.slice(0, max - 1).join("") + "…";
}

/** The most vendor keys one row carries; a record naming more keeps the first ones. */
export const MAX_ROW_KEYS = 64;

/** Every vendor key of a row, `k` first; a row stored before `ks` existed has just `k`. Unmapped rows have none. */
export function rowKeys(row: Pick<CveRow, "k" | "ks">): string[] {
  return row.ks ?? (row.k === "unmapped" ? [] : [row.k]);
}

/** True when the assigning CNA owns this vendor key; for a row stored before `ow` existed, only `k` can be owned. */
export function rowOwns(row: CveRow, key: string): boolean {
  return row.ow === undefined ? row.own === 1 && key === row.k : row.ow.includes(key);
}

/** Year, then sequence number, both as numbers ("CVE-2026-999" before "CVE-2026-1000"). */
export function compareCveId(a: string, b: string): number {
  const [, ya, na] = a.split("-");
  const [, yb, nb] = b.split("-");
  return Number(ya) - Number(yb) || Number(na) - Number(nb);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): v is string => typeof v === "string" && length(v) <= max && !/[\p{Cc}\p{Cf}]/u.test(v);
const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const unit = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const VERSIONS = ["4.0", "3.1", "3.0", "2.0"];
const SOURCES = ["CNA", "CISA-ADP"];
const KEY_SHAPE = /^[a-z0-9][a-z0-9_.-]{0,63}$/;
const KEYS = new Set(["i", "o", "k", "own", "ks", "ow", "ob", "w", "t", "d", "dc", "a", "an", "r", "rn", "s", "kv", "e"]);
const REQUIRED = ["i", "o", "k", "own", "ob", "t", "d", "a", "an", "r", "rn", "s"];

/** Only http and https, no userinfo, at most 300 characters. */
export function isSafeUrl(v: unknown): v is string {
  if (typeof v !== "string" || v.length > CVE_ROW_CAPS.url) return false;
  try {
    const u = new URL(v);
    return (u.protocol === "https:" || u.protocol === "http:") && u.username === "" && u.password === "";
  } catch {
    return false;
  }
}

/** A fresh literal in the canonical key order, so two serializations of the same rows are byte-identical. */
export function orderRow(x: CveRow): CveRow {
  return {
    i: x.i,
    o: x.o,
    k: x.k,
    own: x.own,
    ...(x.ks !== undefined ? { ks: x.ks, ow: x.ow ?? [] } : {}),
    ob: x.ob,
    ...(x.w === 1 ? { w: 1 as const } : {}),
    t: x.t,
    d: x.d,
    ...(x.dc === 1 ? { dc: 1 as const } : {}),
    a: x.a,
    an: x.an,
    r: x.r,
    rn: x.rn,
    s: x.s,
    ...(x.kv !== undefined ? { kv: x.kv } : {}),
    ...(x.e !== undefined ? { e: x.e } : {}),
  };
}

/** `ks` and `ow` together or not at all: two to 64 distinct mapped keys led by `k`, and an `ow` that is a subset of them. */
function parseKeyLists(k: string, ks: unknown, ow: unknown): { ks?: string[]; ow?: string[] } | null {
  if (ks === undefined && ow === undefined) return {};
  if (!Array.isArray(ks) || !Array.isArray(ow) || ks.length < 2 || ks.length > MAX_ROW_KEYS || ks[0] !== k) return null;
  const keys = (list: unknown[]): list is string[] =>
    list.every((x) => typeof x === "string" && x !== "unmapped" && KEY_SHAPE.test(x)) && new Set(list).size === list.length;
  if (!keys(ks) || !keys(ow) || !ow.every((x) => ks.includes(x))) return null;
  return { ks: [...ks], ow: [...ow] };
}

/** One row, or null for anything that is not exactly a CveRow within its caps. */
export function parseRow(v: unknown): CveRow | null {
  if (!isObj(v)) return null;
  const keys = Object.keys(v);
  if (!keys.every((k) => KEYS.has(k)) || !REQUIRED.every((k) => keys.includes(k))) return null;
  const { i, o, k, own, ks, ow, ob, w, t, d, dc, a, an, r, rn, s, kv, e } = v;
  if (typeof i !== "string" || !CVE_ID_SHAPE.test(i)) return null;
  if (!text(o, CVE_ROW_CAPS.cna) || typeof k !== "string" || !KEY_SHAPE.test(k)) return null;
  if ((own !== 0 && own !== 1) || !count(ob) || ob > 8.64e15) return null;
  const keyList = parseKeyLists(k, ks, ow);
  if (keyList === null) return null;
  if (w !== undefined && w !== 1) return null;
  if (!text(t, CVE_ROW_CAPS.title) || !text(d, CVE_ROW_CAPS.description)) return null;
  if (dc !== undefined && dc !== 1) return null;
  if (!Array.isArray(a) || a.length > CVE_ROW_CAPS.affected || !count(an) || an < a.length) return null;
  const affected: CveRow["a"] = [];
  for (const x of a) {
    if (!Array.isArray(x) || x.length !== 3) return null;
    if (!text(x[0], CVE_ROW_CAPS.vendor) || !text(x[1], CVE_ROW_CAPS.product) || !text(x[2], CVE_ROW_CAPS.versions)) return null;
    affected.push([x[0], x[1], x[2]]);
  }
  if (!Array.isArray(r) || r.length > CVE_ROW_CAPS.refs || !count(rn) || rn < r.length) return null;
  const refs: CveRow["r"] = [];
  for (const x of r) {
    if (!Array.isArray(x) || x.length !== 2 || !text(x[0], CVE_ROW_CAPS.refName) || !isSafeUrl(x[1])) return null;
    refs.push([x[0], x[1]]);
  }
  let score: CveRow["s"];
  if (s === 0) score = 0;
  else if (
    Array.isArray(s) && s.length === 3 && typeof s[0] === "number" && Number.isFinite(s[0]) && s[0] >= 0 && s[0] <= 10 &&
    VERSIONS.includes(s[1] as string) && SOURCES.includes(s[2] as string)
  ) score = [s[0], s[1] as "4.0" | "3.1" | "3.0" | "2.0", s[2] as "CNA" | "CISA-ADP"];
  else return null;
  if (kv !== undefined && kv !== 0 && !(typeof kv === "string" && ISO_DATE.test(kv))) return null;
  let epss: CveRow["e"];
  if (e === undefined || e === 0) epss = e;
  else if (Array.isArray(e) && e.length === 2 && unit(e[0]) && unit(e[1])) epss = [e[0], e[1]];
  else return null;
  return orderRow({ i, o, k, own, ...keyList, ob, w, t, d, dc, a: affected, an, r: refs, rn, s: score, kv, e: epss });
}

/** A day response, or null for anything that is not exactly one (every row is re-checked). */
export function parseDayRows(json: unknown): DayPayload | null {
  if (!isObj(json) || Object.keys(json).length !== 4) return null;
  const { v, day, epssDate, rows } = json;
  if (v !== 1 || typeof day !== "string" || !/^\d{8}$/.test(day)) return null;
  if (epssDate !== null && !(typeof epssDate === "string" && ISO_DATE.test(epssDate))) return null;
  if (!Array.isArray(rows) || rows.length > MAX_DAY_ROWS) return null;
  const out: CveRow[] = [];
  for (const x of rows) {
    const row = parseRow(x);
    if (row === null) return null;
    out.push(row);
  }
  return { v: 1, day, epssDate, rows: out };
}
