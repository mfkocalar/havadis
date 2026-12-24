import { type FixtureVariant, fixtureVariant } from "../config/fixtureMode.ts";
import { briefDays, eventId } from "../history/record.ts";
import type { ChangeEvent, EditionHistory } from "../types.ts";

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/**
 * Deterministic change history for the fixture edition (D-18): fictional events
 * on the fictional 2099 CVEs, read only behind the fixture switch, never from a
 * store. Fixture builds use NULL_STORE, so without this every CI page would
 * show the unavailable history line. Event times derive from `now`.
 */
export function fixtureHistory(
  now: number,
  variant: FixtureVariant = fixtureVariant(),
): { changes: ChangeEvent[]; history: EditionHistory } {
  if (variant === "outage") return { changes: [], history: { status: "unavailable", baselineAt: null } };
  if (variant === "empty") return { changes: [], history: { status: "ok", baselineAt: new Date(now).toISOString() } };
  const event = (t: ChangeEvent["t"], s: string, f: string, hoursAgo: number): ChangeEvent => ({
    id: eventId(t, s, f),
    t,
    s,
    f,
    at: now - hoursAgo * HOUR_MS,
  });
  const changes = [
    event("kev", "CVE-2099-10101", isoDay(now - 2 * DAY_MS), 30),
    event("ssvc-active", "CVE-2099-10002", "active", 20),
    event("ssvc-active", "CVE-2099-10201", "active", 10),
    event("claim", "CVE-2099-10201", "Fixture CERT", 8),
    // Longer than the 40-character mark cap on purpose.
    event("claim", "CVE-2099-10202", "Fixture Ministry of Digital Affairs Security Directorate", 2),
  ].sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
  return { changes, history: { status: "ok", baselineAt: new Date(now - 4 * DAY_MS).toISOString(),
    briefDays: briefDays(fixtureBrief(now, changes), now) } };
}

export function fixtureBrief(now: number, changes: ChangeEvent[]): ChangeEvent[] {
  if (!changes.length) return [];
  const extra = (["first", "correction", "withdrawn"] as const).map((t, i): ChangeEvent => {
    const s = "CVE-2099-1900" + i;
    const f = i ? String(i).repeat(24) : "";
    return { id: eventId(t, s, f), t, s, f, at: now - (i + 1) * HOUR_MS,
      evidence: { version: 1, vendors: ["microsoft", "oracle"], source: "https://www.cve.org/CVERecord?id=" + s,
        fields: i === 0 ? [] : [i === 1 ? "title" : "state"] } };
  });
  return [...changes, ...extra];
}
