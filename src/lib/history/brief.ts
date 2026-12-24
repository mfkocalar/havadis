import { fixtureEditionEnabled, fixtureVariant } from "../config/fixtureMode.ts";
import { fixtureBrief, fixtureHistory } from "../fixture/history.ts";
import { createStore } from "../state/kv.ts";
import type { Store } from "../state/store.ts";
import type { ChangeEvent } from "../types.ts";
import { dayKey, historyDays, parseChangeEvent, parseMeta } from "./record.ts";

const failure = (status: number) => Response.json({ error: status === 503 ? "unavailable" : "invalid-request" },
  { status, headers: { "Cache-Control": "no-store" } });

/** Only nonempty days in the edition manifest are requested. Never serve a partial bucket. */
export async function briefResponse(day: string, search: string, now: number,
  deps: { env?: Record<string, string | undefined>; store?: Store } = {}) {
  if (search) return failure(400);
  if (!historyDays(now).includes(day)) return failure(404);
  const env = deps.env ?? process.env;
  const events: ChangeEvent[] = [];
  if (fixtureEditionEnabled(env)) {
    const { changes } = fixtureHistory(now, fixtureVariant(env));
    events.push(...fixtureBrief(now, changes).filter(e => dayKey(e.at) === day));
  } else {
    const store = deps.store ?? createStore(env);
    const read = await store.history.read({ stories: [], cves: [], days: [day] }).catch(() => null);
    if (!read || !parseMeta(read.meta ?? "")) return failure(503);
    for (const raw of read.events) {
      const event = parseChangeEvent(raw);
      if (!event || dayKey(event.at) !== day) return failure(503);
      events.push(event);
    }
  }
  const recent = events.filter(e => e.at <= now && e.at >= now - 72 * 3_600_000);
  if (!recent.length) return failure(503);
  const body = JSON.stringify({ day, events: recent });
  if (Buffer.byteLength(body) > 4_500_000) return failure(503);
  return new Response(body, { headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": day === dayKey(now) ? "public, max-age=0, s-maxage=1800" : "public, max-age=0, s-maxage=21600",
  } });
}
