import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { CVE_ID_SHAPE } from "../cveChips.ts";
import { parseCvss } from "../enrichment/cveRecord.ts";
import { CVE_ROW_CAPS, capText, orderRow, parseRow, type CveRow, type DayPayload } from "./row.ts";
import { cnaShortName, isOwnRecord, vendorKeyOf } from "./vendorMap.ts";

/**
 * cvelistV5 record to stored row (CVE-06, CVE-07, MAP-02), server only. A record is untrusted JSON:
 * every field is read as an own property and every row is a fresh object literal, so a "__proto__"
 * or "constructor" key can never reach a row. Strings are whitespace-collapsed, lose control
 * characters and are capped by code points before they are kept.
 */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const own = (o: Record<string, unknown>, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);
const clean = (s: unknown): string => (typeof s === "string" ? s.replace(/\s+/g, " ").replace(/\p{Cc}/gu, "").trim() : "");

export type ParsedRecord = {
  id: string;
  state: "PUBLISHED" | "REJECTED";
  /** Lowercased. */
  assignerOrgId: string;
  assignerShortName: string | undefined;
  /** Epoch ms, or null when absent or not a date. */
  datePublished: number | null;
  json: Record<string, unknown>;
};

/** An ISO time without an offset is read as UTC, so the result never depends on the machine's zone. */
function parseTime(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(v) ? v + "Z" : v);
  return Number.isFinite(t) && t >= 0 && t <= 253_402_300_799_999 ? t : null;
}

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
  const short = own(meta, "assignerShortName");
  return {
    id,
    state,
    assignerOrgId: org.toLowerCase(),
    assignerShortName: typeof short === "string" ? short : undefined,
    datePublished: parseTime(own(meta, "datePublished")),
    json,
  };
}

const cnaOf = (json: Record<string, unknown>): Record<string, unknown> | null => {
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
export function canonicalHash(json: unknown): string {
  const cna = isObj(json) ? cnaOf(json) : null;
  const copy: Record<string, unknown> = cna === null ? {} : { ...cna };
  delete copy.x_cpeGeneratedAt;
  const pm = own(copy, "providerMetadata");
  if (isObj(pm)) {
    copy.providerMetadata = Object.fromEntries(Object.entries(pm).filter(([k]) => k !== "dateUpdated"));
  }
  return createHash("sha256").update(canon(copy) + "|" + canon(parseCvss(json))).digest("hex").slice(0, 12);
}

export type StoredRow = CveRow & { h: string };

type Base = { i: string; o: string; k: string; own: 0 | 1; ob: number };

/** Task 1 fills the identity, title and score; the products, references and description come with the full rules. */
export function rowFromRecord(rec: ParsedRecord, observedAt: number): StoredRow {
  const cna = cnaOf(rec.json) ?? {};
  const affected = Array.isArray(own(cna, "affected")) ? (own(cna, "affected") as unknown[]).filter(isObj) : [];
  const vendors = affected.map((x) => {
    const v = own(x, "vendor");
    return typeof v === "string" ? v : undefined;
  });
  const k = vendorKeyOf({ assignerOrgId: rec.assignerOrgId, affectedVendors: vendors });
  const cvss = parseCvss(rec.json);
  const base: Base = {
    i: rec.id,
    o: cnaShortName(rec.assignerOrgId, rec.assignerShortName),
    k,
    own: isOwnRecord(k, rec.assignerOrgId) ? 1 : 0,
    ob: observedAt,
  };
  const row = orderRow({
    ...base,
    t: capText(clean(own(cna, "title")), CVE_ROW_CAPS.title),
    d: "",
    a: [],
    an: 0,
    r: [],
    rn: 0,
    s: cvss.state === "scored" ? [cvss.score, cvss.version, cvss.source] : 0,
  });
  return { ...row, h: canonicalHash(rec.json) };
}

// RED stubs, replaced by the full rules in the GREEN commit.
export const versionSummary = (_versions: unknown): string => "";
export const withdrawnRow = (_base: Base, _reason: string, _hash: string): StoredRow =>
  ({ i: "", o: "", k: "", own: 0, ob: 0, t: "", d: "", a: [], an: 0, r: [], rn: 0, s: 0, h: "" });

// --- day blobs ---------------------------------------------------------------------------

export type DayBlob = { v: 1; day: string; epssDate: string | null; rows: StoredRow[] };

/** base64 of gzip of the JSON; rows are written in canonical key order, so equal rows give equal bytes. */
export function serializeDayBlob(blob: DayBlob): string {
  const rows = blob.rows.map((r) => ({ ...orderRow(r), h: r.h }));
  return gzipSync(JSON.stringify({ v: 1, day: blob.day, epssDate: blob.epssDate, rows })).toString("base64");
}

/** A stored blob, or null for anything that is not exactly one; the unzipped size is capped. */
export function parseDayBlob(raw: string, maxBytes = 8_388_608): DayBlob | null {
  try {
    const json: unknown = JSON.parse(gunzipSync(Buffer.from(raw, "base64"), { maxOutputLength: maxBytes }).toString("utf8"));
    if (!isObj(json) || Object.keys(json).length !== 4 || !Array.isArray(json.rows)) return null;
    const rows: StoredRow[] = [];
    for (const x of json.rows) {
      if (!isObj(x) || typeof x.h !== "string" || !/^[0-9a-f]{12}$/.test(x.h)) return null;
      const { h, ...rest } = x;
      const row = parseRow(rest);
      if (row === null) return null;
      rows.push({ ...row, h });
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
