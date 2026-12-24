import { createHash } from "node:crypto";
import { CVE_ID_SHAPE } from "../cveChips.ts";
import { STORY_ID_SHAPE, isObject, isTime, tryParse } from "../state/store.ts";
import { cveOrgUrl } from "../cve/view.ts";
import type { Revision } from "../cve/changes.ts";
import { MAX_ROW_KEYS, isSafeUrl } from "../cve/row.ts";
import { VENDOR_KEYS } from "../cve/vendors.ts";
import type { ChangeEvent, ChangeType, ChangeEvidence } from "../types.ts";

/** What `h:meta` stores: when history began (D-03, D-17). */
export type HistoryMeta = { v: 1; baselineAt: number };

/** A meta record, or null for anything that is not exactly one: corrupt meta is never a new baseline (T-31-04). */
export function parseMeta(raw: string): HistoryMeta | null {
  const o = tryParse(raw);
  if (!isObject(o) || o.v !== 1 || !isTime(o.baselineAt) || !Number.isInteger(o.baselineAt)) return null;
  return { v: 1, baselineAt: o.baselineAt };
}

export function serializeMeta(baselineAt: number): string {
  return JSON.stringify({ v: 1, baselineAt });
}

/** The event id: 16 hex characters of sha256 over the type, subject and upstream fact, never the time (D-15). */
export function eventId(t: ChangeType, s: string, f: string): string {
  return createHash("sha256").update(`${t}|${s}|${f}`).digest("hex").slice(0, 16);
}

const DAY_MS = 86_400_000;

/** The UTC YYYYMMDD key of an epoch ms. */
export function dayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10).replaceAll("-", "");
}

/** The four event-bucket days a 72 h window spans, newest first: now, now-1d, now-2d, now-3d. */
export function historyDays(now: number): string[] {
  return [0, 1, 2, 3].map((n) => dayKey(now - n * DAY_MS));
}

export function briefDays(events: ChangeEvent[], now: number) {
  const counts = new Map<string, number>();
  for (const e of events) {
    const day = dayKey(e.at);
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  return historyDays(now).filter(day => counts.has(day)).map(day => ({ day, n: counts.get(day)! }));
}

/** What a stored speaker may hold, in code points; the UI shows fewer (UI-SPEC). */
export const SPEAKER_MAX = 80;

/** A speaker as stored: whitespace collapsed, trimmed, capped at SPEAKER_MAX code points (T-31-12). */
export function cleanSpeaker(s: string): string {
  return [...s.replace(/\s+/g, " ").trim()].slice(0, SPEAKER_MAX).join("");
}

/** A story's record: `cl` holds the authority speakers already recorded on the story id (CVE-less stories only). */
export type StoryState = { v: 1; first: number; last: number; sig: string; cl: string[] };
/** A CVE's ratchet: kev null = unknown, false = observed not listed, else the dateAdded; ssvc null = unknown. */
export type CveState = {
  v: 1;
  first: number;
  last: number;
  kev: null | false | string;
  ssvc: null | "none" | "poc" | "active";
  cl: string[];
  revision?: Revision & { vendors: string[] };
};

const DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;
/** A calendar date the KEV feed could have published. */
export const isDateAdded = (v: unknown): v is string => typeof v === "string" && DATE_SHAPE.test(v) && Number.isFinite(Date.parse(`${v}T00:00:00.000Z`));
const isStamp = (v: unknown): v is number => isTime(v) && Number.isInteger(v);
const isSpeaker = (v: unknown): v is string => typeof v === "string" && [...v].length <= SPEAKER_MAX;
const isSpeakers = (v: unknown): v is string[] => Array.isArray(v) && v.every(isSpeaker);
const SSVC_VALUES = ["none", "poc", "active"];

/** A story state, or null for anything that is not exactly one. */
export function parseStoryState(raw: string | null): StoryState | null {
  if (raw === null) return null;
  const o = tryParse(raw);
  if (!isObject(o) || o.v !== 1 || !isStamp(o.first) || !isStamp(o.last) || o.last < o.first) return null;
  if (typeof o.sig !== "string" || !STORY_ID_SHAPE.test(o.sig) || !isSpeakers(o.cl)) return null;
  return { v: 1, first: o.first, last: o.last, sig: o.sig, cl: [...o.cl] };
}

export function serializeStoryState(s: StoryState): string {
  return JSON.stringify({ v: 1, first: s.first, last: s.last, sig: s.sig, cl: s.cl });
}

const revisionFields = ["title", "descriptions", "metrics", "affected", "solutions", "workarounds"];
const digest = /^[a-f0-9]{24}$/;
const vendorsOk = (v: unknown): v is string[] => Array.isArray(v) && v.length <= MAX_ROW_KEYS && v.every(k => VENDOR_KEYS.has(k));

function parseRevision(v: unknown): CveState["revision"] {
  if (!isObject(v) || typeof v.id !== "string" || !CVE_ID_SHAPE.test(v.id) || !isStamp(v.updated) ||
      typeof v.withdrawn !== "boolean" || !isSafeUrl(v.source) || !vendorsOk(v.vendors) || !isObject(v.hashes)) return;
  if (!v.withdrawn && !v.hashes.references) return;
  for (const [k, h] of Object.entries(v.hashes)) {
    if ((!revisionFields.includes(k) && k !== "references") || typeof h !== "string" || !digest.test(h)) return;
  }
  return { id: v.id, updated: v.updated, withdrawn: v.withdrawn, source: v.source, vendors: v.vendors, hashes: v.hashes };
}

/** A CVE state, or null for anything that is not exactly one. */
export function parseCveState(raw: string | null): CveState | null {
  if (raw === null) return null;
  const o = tryParse(raw);
  if (!isObject(o) || o.v !== 1 || !isStamp(o.first) || !isStamp(o.last) || o.last < o.first) return null;
  if (!(o.kev === null || o.kev === false || isDateAdded(o.kev))) return null;
  if (!(o.ssvc === null || (typeof o.ssvc === "string" && SSVC_VALUES.includes(o.ssvc))) || !isSpeakers(o.cl)) return null;
  const revision = parseRevision(o.revision);
  if (o.revision !== undefined && !revision) return null;
  return { v: 1, first: o.first, last: o.last, kev: o.kev, ssvc: o.ssvc as CveState["ssvc"], cl: [...o.cl], ...(revision && { revision }) };
}

export function serializeCveState(s: CveState): string {
  return JSON.stringify({ v: 1, first: s.first, last: s.last, kev: s.kev, ssvc: s.ssvc, cl: s.cl, revision: s.revision });
}

const CHANGE_TYPES: readonly ChangeType[] = ["first", "kev", "ssvc-poc", "ssvc-active", "claim", "correction", "mitigation", "withdrawn"];

export const isRevision = (t: ChangeType) => t === "correction" || t === "mitigation" || t === "withdrawn";

function parseEvidence(v: unknown): ChangeEvidence | null {
  if (!isObject(v) || v.version !== 1 || !vendorsOk(v.vendors) || !isSafeUrl(v.source) ||
      !Array.isArray(v.fields) || v.fields.length > 6 || !v.fields.every(k => k === "state" || revisionFields.includes(k))) return null;
  for (const text of [v.action, v.guidance]) {
    if (text !== undefined && (typeof text !== "string" || text.length > 400 || /[\p{Cc}\p{Cf}]/u.test(text))) return null;
  }
  if (v.due !== undefined && !isDateAdded(v.due)) return null;
  if (v.critical !== undefined && typeof v.critical !== "boolean") return null;
  return { version: 1, vendors: v.vendors, source: v.source, fields: v.fields, ...(typeof v.action === "string" && { action: v.action }),
    ...(typeof v.guidance === "string" && { guidance: v.guidance }),
    ...(v.due && { due: v.due }), ...(v.critical && { critical: true }) };
}

const factOk = (t: ChangeType, f: string): boolean =>
  isRevision(t) ? digest.test(f) : t === "first" ? f === "" : t === "kev" ? isDateAdded(f) : t === "ssvc-poc" ? f === "poc" : t === "ssvc-active" ? f === "active" : isSpeaker(f);

/** A change event, or null for anything that is not exactly one; the id must equal eventId(t, s, f) (T-31-09). */
export function parseChangeEvent(raw: string | null): ChangeEvent | null {
  if (raw === null) return null;
  const o = tryParse(raw);
  if (!isObject(o) || typeof o.t !== "string" || !CHANGE_TYPES.includes(o.t as ChangeType)) return null;
  const t = o.t as ChangeType;
  if (typeof o.s !== "string" || !(CVE_ID_SHAPE.test(o.s) || STORY_ID_SHAPE.test(o.s))) return null;
  if (typeof o.f !== "string" || !factOk(t, o.f) || !isStamp(o.at)) return null;
  if (typeof o.id !== "string" || o.id !== eventId(t, o.s, o.f)) return null;
  const evidence = parseEvidence(isObject(o.evidence) && o.evidence.source === "cve.org"
    ? { ...o.evidence, source: cveOrgUrl(o.s) } : o.evidence);
  if (o.evidence !== undefined && !evidence) return null;
  if (isRevision(t) && (!CVE_ID_SHAPE.test(o.s) || !evidence?.fields.length)) return null;
  return { id: o.id, t, s: o.s, f: o.f, at: o.at, ...(evidence && { evidence }) };
}

export function serializeChangeEvent(e: ChangeEvent): string {
  // Avoid repeating the subject and URL prefix on every read of the four daily buckets.
  const evidence = e.evidence?.source === cveOrgUrl(e.s) ? { ...e.evidence, source: "cve.org" } : e.evidence;
  return JSON.stringify({ id: e.id, t: e.t, s: e.s, f: e.f, at: e.at, evidence });
}
