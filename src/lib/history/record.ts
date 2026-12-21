import { createHash } from "node:crypto";
import { isObject, isTime, tryParse } from "../state/store.ts";
import type { ChangeType } from "../types.ts";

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
