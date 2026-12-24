import { hash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { CVE_ID_SHAPE } from "../cveChips.ts";
import { parseCvss } from "../enrichment/cveRecord.ts";
import { CVE_ROW_CAPS, MAX_ROW_KEYS, capText, isSafeUrl, orderRow, parseRow, type CveRow, type DayPayload } from "./row.ts";
import { cnaShortName, isOwnBulletinUrl, isOwnRecord, vendorKeysOf } from "./vendorMap.ts";
import { UNMAPPED } from "./vendors.ts";

/**
 * cvelistV5 record to stored row (CVE-06, CVE-07, MAP-02), server only. A record is untrusted JSON:
 * every field is read as an own property and every row is a fresh object literal, so a "__proto__"
 * or "constructor" key can never reach a row. Strings are whitespace-collapsed, lose control and
 * format characters (bidi overrides, zero width) and are capped by code points before they are kept.
 */

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const own = (o: Record<string, unknown>, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);
export function clean(s: unknown): string {
  if (typeof s !== "string") return "";
  // Most publisher strings already contain only single ASCII spaces.
  if (!/[^\S ]|  |[\p{Cc}\p{Cf}]/u.test(s)) return s.trim();
  return s.replace(/\s+/g, " ").replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
}

export type ParsedRecord = {
  id: string;
  state: "PUBLISHED" | "REJECTED";
  /** Lowercased. */
  assignerOrgId: string;
  assignerShortName: string | undefined;
  /** Epoch ms, or null when absent or not a date. */
  datePublished: number | null;
  /** Epoch ms, or null when absent or not a date. */
  dateUpdated: number | null;
  json: Record<string, unknown>;
};

/** An ISO time without an offset is read as UTC, so the result never depends on the machine's zone. */
function parseTime(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(v) ? v + "Z" : v);
  return Number.isFinite(t) && t >= 0 && t <= 253_402_300_799_999 ? t : null;
}

/** Deepest nesting a record may have: CNA x_ fields are free-form and canon() recurses (real records stay under 15). */
const MAX_DEPTH = 64;
const shallow = (v: unknown, depth: number): boolean =>
  typeof v !== "object" || v === null || (depth < MAX_DEPTH && Object.values(v).every((x) => shallow(x, depth + 1)));

export function parseRecord(json: unknown): ParsedRecord | null {
  if (!isObj(json)) return null;
  const meta = own(json, "cveMetadata");
  if (!isObj(meta)) return null;
  const id = own(meta, "cveId");
  const state = own(meta, "state");
  const org = own(meta, "assignerOrgId");
  if (typeof id !== "string" || !CVE_ID_SHAPE.test(id)) return null;
  if (state !== "PUBLISHED" && state !== "REJECTED") return null;
  if (typeof org !== "string" || org === "") return null;
  if (!shallow(json, 0)) return null;
  const short = own(meta, "assignerShortName");
  return {
    id,
    state,
    assignerOrgId: org.toLowerCase(),
    assignerShortName: typeof short === "string" ? short : undefined,
    datePublished: parseTime(own(meta, "datePublished")),
    dateUpdated: parseTime(own(meta, "dateUpdated")),
    json,
  };
}

export const cnaOf = (json: Record<string, unknown>): Record<string, unknown> | null => {
  const containers = own(json, "containers");
  const cna = isObj(containers) ? own(containers, "cna") : undefined;
  return isObj(cna) ? cna : null;
};

const canon = (v: unknown): string =>
  Array.isArray(v)
    ? "[" + v.map(canon).join(",") + "]"
    : isObj(v)
      ? "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}"
      : JSON.stringify(v) ?? "null";

/**
 * 12 hex characters over the CNA container without its two churning timestamps, plus the derived
 * CVSS, so a later CISA-ADP score changes the hash (D-04, RESEARCH Pitfall 7).
 */
export function canonicalHash(json: unknown, cvss = parseCvss(json)): string {
  const cna = isObj(json) ? cnaOf(json) : null;
  const copy: Record<string, unknown> = cna === null ? {} : { ...cna };
  delete copy.x_cpeGeneratedAt;
  const pm = own(copy, "providerMetadata");
  if (isObj(pm)) {
    copy.providerMetadata = Object.fromEntries(Object.entries(pm).filter(([k]) => k !== "dateUpdated"));
  }
  return hash("sha256", canon(copy) + "|" + canon(cvss)).slice(0, 12);
}

/** h: canonical hash; u: cveMetadata.dateUpdated of the record that produced the row (0 when it had none). */
export type StoredRow = CveRow & { h: string; u: number };

const firstSentence = (s: string): string => /^.*?[.!?](?=\s|$)/.exec(s)?.[0] ?? s;

/** The first entry of a `{lang, value}` list whose language is English ("en", "en-US"), cleaned. */
function english(list: unknown): string {
  if (!Array.isArray(list)) return "";
  for (const x of list) {
    if (!isObj(x)) continue;
    const lang = own(x, "lang");
    if (typeof lang === "string" && /^en(-|$)/i.test(lang)) return clean(own(x, "value"));
  }
  return "";
}

/** "1.0 to before 2.0", "7.4.0–7.4.5" or the bare version, for `affected` entries only; never normalised. */
export function versionSummary(versions: unknown): string {
  if (!Array.isArray(versions)) return "";
  const parts: string[] = [];
  for (const x of versions) {
    if (!isObj(x) || own(x, "status") !== "affected") continue;
    const version = clean(own(x, "version"));
    if (version === "") continue;
    const lt = clean(own(x, "lessThan"));
    const lte = clean(own(x, "lessThanOrEqual"));
    parts.push(lt !== "" ? `${version} to before ${lt}` : lte !== "" ? `${version}–${lte}` : version);
  }
  return capText(parts.join(", "), CVE_ROW_CAPS.versions);
}

type Base = { i: string; o: string; k: string; own: 0 | 1; ks?: string[]; ow?: string[]; ob: number };

/** `k` is the first key; `ks` and `ow` are added only for two or more keys, so the common row is no larger than before. */
function baseOf(rec: ParsedRecord, vendors: (string | undefined)[], observedAt: number): Base {
  const keys = vendorKeysOf({ assignerOrgId: rec.assignerOrgId, affectedVendors: vendors }).slice(0, MAX_ROW_KEYS);
  const k = keys[0] ?? UNMAPPED;
  const owns = (key: string) => isOwnRecord(key, rec.assignerOrgId);
  return {
    i: rec.id,
    o: cnaShortName(rec.assignerOrgId, rec.assignerShortName),
    k,
    own: owns(k) ? 1 : 0,
    ...(keys.length > 1 ? { ks: keys, ow: keys.filter(owns) } : {}),
    ob: observedAt,
  };
}

/** A withdrawn row keeps the identity of the row it replaces (or of the rejected record) and nothing else. */
export function withdrawnRow(base: Base, reason: string, hash: string, updated: number): StoredRow {
  const { i, o, k, own, ks, ow, ob } = base;
  return { ...orderRow({ i, o, k, own, ks, ow, ob, w: 1, t: capText(firstSentence(reason), CVE_ROW_CAPS.title), d: "", a: [], an: 0, r: [], rn: 0, s: 0 }), h: hash, u: updated };
}

/** The row of a REJECTED record that was never stored, with no vendor to read. */
export function rejectedBase(rec: ParsedRecord, observedAt: number): Base {
  return baseOf(rec, [], observedAt);
}

export function rejectedReason(rec: ParsedRecord): string {
  const cna = cnaOf(rec.json);
  return cna === null ? "" : english(own(cna, "rejectedReasons"));
}

export function rowFromRecord(rec: ParsedRecord, observedAt: number): StoredRow {
  const cna = cnaOf(rec.json) ?? {};
  const affected = Array.isArray(own(cna, "affected")) ? (own(cna, "affected") as unknown[]).filter(isObj) : [];
  const vendorOf = (x: Record<string, unknown>) => {
    const v = own(x, "vendor");
    return typeof v === "string" ? v : undefined;
  };
  const base = baseOf(rec, affected.map(vendorOf), observedAt);
  const ownedKeys = (base.ks ?? [base.k]).filter((k) => isOwnRecord(k, rec.assignerOrgId));

  const description = english(own(cna, "descriptions"));
  const title = clean(own(cna, "title")) || firstSentence(description);

  const refs: [string, string][] = [];
  let rn = 0;
  const references = own(cna, "references");
  for (const x of Array.isArray(references) ? references : []) {
    if (!isObj(x)) continue;
    const tags = own(x, "tags");
    const tagged = Array.isArray(tags) && tags.some((t) => t === "vendor-advisory" || t === "patch");
    if (!tagged && !ownedKeys.length) continue;
    let href: string;
    try {
      href = new URL(String(own(x, "url"))).href;
    } catch {
      continue;
    }
    // Cisco, Fortinet and Siemens link their own bulletin without a tag: kept only on the owner's own host.
    if (!tagged && !isOwnBulletinUrl(href, ownedKeys)) continue;
    if (!isSafeUrl(href)) continue;
    rn++;
    if (refs.length < CVE_ROW_CAPS.refs) refs.push([capText(clean(own(x, "name")), CVE_ROW_CAPS.refName), href]);
  }

  const cvss = parseCvss(rec.json);
  const row = orderRow({
    ...base,
    t: capText(title, CVE_ROW_CAPS.title),
    d: capText(description, CVE_ROW_CAPS.description),
    ...(description.length > CVE_ROW_CAPS.description && Array.from(description).length > CVE_ROW_CAPS.description ? { dc: 1 as const } : {}),
    a: affected.slice(0, CVE_ROW_CAPS.affected).map((x) => [
      capText(clean(own(x, "vendor")), CVE_ROW_CAPS.vendor),
      capText(clean(own(x, "product")), CVE_ROW_CAPS.product),
      versionSummary(own(x, "versions")),
    ]),
    an: affected.length,
    r: refs,
    rn,
    s: cvss.state === "scored" ? [cvss.score, cvss.version, cvss.source] : 0,
  });
  return { ...row, h: canonicalHash(rec.json, cvss), u: rec.dateUpdated ?? 0 };
}

// --- day blobs ---------------------------------------------------------------------------

export type DayBlob = { v: 1; day: string; epssDate: string | null; rows: StoredRow[] };

/** The unzipped size of one day blob that every reader accepts (T-32-16). */
export const DAY_BLOB_MAX_BYTES = 8_388_608;

/**
 * base64 of gzip of the JSON; rows are written in canonical key order, so equal rows give equal bytes.
 * Null when the JSON is over DAY_BLOB_MAX_BYTES: such a blob would read back as no blob at all.
 */
export function serializeDayBlob(blob: DayBlob): string | null {
  const rows = blob.rows.map((r) => ({ ...orderRow(r), h: r.h, u: r.u }));
  const json = JSON.stringify({ v: 1, day: blob.day, epssDate: blob.epssDate, rows });
  return Buffer.byteLength(json, "utf-8") > DAY_BLOB_MAX_BYTES ? null : gzipSync(json).toString("base64");
}

/** A stored blob, or null for anything that is not exactly one; the unzipped size is capped. */
export function parseDayBlob(raw: string, maxBytes = DAY_BLOB_MAX_BYTES): DayBlob | null {
  try {
    const json: unknown = JSON.parse(gunzipSync(Buffer.from(raw, "base64"), { maxOutputLength: maxBytes }).toString("utf8"));
    if (!isObj(json) || Object.keys(json).length !== 4 || !Array.isArray(json.rows)) return null;
    const rows: StoredRow[] = [];
    for (const x of json.rows) {
      if (!isObj(x) || typeof x.h !== "string" || !/^[0-9a-f]{12}$/.test(x.h)) return null;
      if (typeof x.u !== "number" || !Number.isSafeInteger(x.u) || x.u < 0) return null;
      const { h, u, ...rest } = x;
      const row = parseRow(rest);
      if (row === null) return null;
      rows.push({ ...row, h, u });
    }
    const { v, day, epssDate } = json;
    if (v !== 1 || typeof day !== "string" || !/^\d{8}$/.test(day)) return null;
    if (epssDate !== null && !(typeof epssDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(epssDate))) return null;
    return { v: 1, day, epssDate, rows };
  } catch {
    return null;
  }
}

/** What the browser gets: the same rows without the server-side hash. */
export function publicRows(blob: DayBlob): DayPayload {
  return { v: 1, day: blob.day, epssDate: blob.epssDate, rows: blob.rows.map((r) => orderRow(r)) };
}
