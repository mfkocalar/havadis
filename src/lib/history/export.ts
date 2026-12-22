import { dayKey } from "./record.ts";
import type { Store } from "../state/store.ts";

/** Today plus the 91 earlier UTC days: covers the 91-day event-bucket TTL, so no stored bucket is missed (HIST-04). */
export const EXPORT_DAYS = 92;
const DAY_MS = 86_400_000;

/**
 * The JSON text of every stored history record (meta, story state, CVE state, event days), values kept
 * as the raw stored strings so a restore can write them back unchanged. Null when the listing failed:
 * the caller must then write nothing, so a partial dump never looks like a backup (D-14).
 */
export async function exportHistory(store: Store, now: number): Promise<string | null> {
  const days = Array.from({ length: EXPORT_DAYS }, (_, i) => dayKey(now - i * DAY_MS));
  const dump = await store.history.dump(days);
  if (dump === null) return null;
  return JSON.stringify({ exportedAt: new Date(now).toISOString(), meta: dump.meta, stories: dump.stories, cves: dump.cves, events: dump.events });
}
