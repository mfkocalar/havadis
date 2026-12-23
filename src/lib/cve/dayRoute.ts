import { fixtureEditionEnabled, fixtureVariant } from "../config/fixtureMode.ts";
import { fixtureCveDay } from "../fixture/cves.ts";
import { dayKey } from "../history/record.ts";
import { kvCveDayKey, createStore } from "../state/kv.ts";
import type { Store } from "../state/store.ts";
import { CVE_WINDOW_DAYS } from "./collect.ts";
import { parseDayBlob, publicRows } from "./record.ts";
import type { DayPayload } from "./row.ts";

/**
 * `GET /advisories/cves/<YYYYMMDD>` (CVE-08, D-23): one day's compact rows as JSON, read with one Upstash
 * GET and cached by the CDN, so the rows never go through the ISR cache. Public and unauthenticated, so
 * every check that can reject a request runs before the store is touched (T-32-17, T-32-18): a query
 * string would only bust the CDN cache, and a day outside the window has nothing stored. No input, key or
 * error text ever reaches a body or a log line.
 */

export const DAY_CACHE_TODAY = "public, max-age=0, s-maxage=1800, stale-while-revalidate=300";
export const DAY_CACHE_PAST = "public, max-age=0, s-maxage=21600, stale-while-revalidate=3600";

/** Vercel's non-streaming function response limit; a stored day up to 8 MiB must fail clearly past it, never arrive cut. */
export const DAY_RESPONSE_MAX_BYTES = 4_500_000;

const DAY_MS = 86_400_000;
const JSON_TYPE = "application/json; charset=utf-8";

/** Fixed bodies, so the status says what went wrong and nothing else does. */
const failure = (status: number, error: "bad-request" | "not-found" | "unavailable" | "too-large"): Response =>
  new Response(JSON.stringify({ error }), { status, headers: { "Content-Type": JSON_TYPE, "Cache-Control": "no-store" } });

export type DayRequest = { day: string; search: string };
export type DayDeps = { env?: Record<string, string | undefined>; store?: Store };

export async function dayResponse(req: DayRequest, now: number, deps: DayDeps = {}): Promise<Response> {
  if (req.search !== "") return failure(400, "bad-request");
  const { day } = req;
  // The window plus one day: a row observed just before midnight is read until the next day's first regeneration.
  const known = Array.from({ length: CVE_WINDOW_DAYS + 1 }, (_, n) => dayKey(now - n * DAY_MS));
  if (!/^\d{8}$/.test(day) || !known.includes(day)) return failure(404, "not-found");

  const env = deps.env ?? process.env;
  let payload: DayPayload | null;
  if (fixtureEditionEnabled(env)) {
    payload = fixtureCveDay(day, now, fixtureVariant(env));
    if (payload === null) return failure(404, "not-found");
  } else {
    const store = deps.store ?? createStore(env);
    const got = await store.collector.get([kvCveDayKey(day)]).catch(() => null);
    if (got === null) return failure(503, "unavailable");
    if (got[0] === null) return failure(404, "not-found");
    const blob = parseDayBlob(got[0]);
    if (blob === null) return failure(503, "unavailable");
    payload = publicRows(blob);
  }

  const body = JSON.stringify(payload);
  if (Buffer.byteLength(body, "utf-8") > DAY_RESPONSE_MAX_BYTES) return failure(500, "too-large");
  return new Response(body, { status: 200, headers: { "Content-Type": JSON_TYPE, "Cache-Control": day === known[0] ? DAY_CACHE_TODAY : DAY_CACHE_PAST } });
}
