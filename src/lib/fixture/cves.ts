import { type FixtureVariant, fixtureVariant } from "../config/fixtureMode.ts";
import { CVE_WINDOW_DAYS, tally, windowDays } from "../cve/collect.ts";
import { orderRow, type CveRow, type DayPayload } from "../cve/row.ts";
import { vendorName } from "../cve/vendors.ts";
import type { CveStatus } from "../types.ts";

const MIN_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const dayStart = (day: string): number => Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8));

/**
 * Deterministic CVE rows for the fixture edition and the fixture day route (D-23), read only behind the
 * fixture switch, never from a store. Ids are fictional CVE-2099-*. Every time derives from `now`; rows
 * are fresh literals, so no caller can change another's copy. The cases are the ADV-01, ADV-02 and ADV-05
 * boundaries the page is checked on, spread over the window days (index 0 is today):
 *   0 today   a 60-row Microsoft group (the score, EPSS and KEV boundaries), PAN (one of its rows withdrawn), Linux
 *   1         Fortinet with exactly 5 rows (the group threshold), one Linux row
 *   2         Cisco with exactly 4 rows (one under it), two unmapped rows, one with no title, no versions, no affected entry
 *   3         records naming several vendors: A then B, B then A, and a match beyond the sixth affected entry
 *   4         one Linux row; days 5 and 6 are empty
 */

type Cve = { id: number; o: string; k: string; own?: 0 | 1; ks?: string[]; ow?: string[] } & Partial<Omit<CveRow, "i" | "o" | "k" | "own" | "ks" | "ow">>;

const ADVISORY = (n: number): [string, string][] => [[`Fixture advisory ${n}`, `https://fixture.invalid/advisory/${n}`]];
const affected = (vendor: string, product: string, versions = "1.0 to before 2.0"): [string, string, string] => [vendor, product, versions];

function row(day: string, now: number, n: number, c: Cve): CveRow {
  const { id, ...rest } = c;
  // Spread through the day, never later than now.
  const ob = Math.min(now, dayStart(day) + ((n * 37 + 5) % 1380) * MIN_MS);
  const a = rest.a ?? [affected(vendorName(rest.k), "Product")];
  return orderRow({
    i: `CVE-2099-${id}`,
    ob,
    t: `Fixture vulnerability ${id}`,
    d: `Fixture description of CVE-2099-${id}.`,
    a,
    an: a.length,
    r: ADVISORY(id),
    rn: 1,
    s: [7.5, "3.1", "CNA"],
    own: 0,
    ...rest,
  });
}

function microsoftGroup(day: string, now: number): CveRow[] {
  // The named boundaries come first by id; the rest cycle through plain scores. EPSS and KEV: listed, not listed, unavailable.
  const special: Partial<Cve>[] = [
    { s: [6.9, "3.1", "CNA"], e: [0.0999, 0.5] },
    { s: [7.0, "3.1", "CNA"], e: [0.1, 0.6] },
    { s: [9.0, "3.1", "CNA"], e: [0.5, 0.97] },
    { s: [9.3, "2.0", "CNA"], e: 0, kv: 0 },
    { s: 0, e: undefined, kv: undefined },
    { s: [9.8, "3.1", "CISA-ADP"], kv: isoDay(now - 3 * DAY_MS), e: [0.9, 0.99] },
  ];
  return Array.from({ length: 60 }, (_, n) =>
    row(day, now, n, {
      id: 20000 + n,
      o: "microsoft",
      k: "microsoft",
      own: 1,
      a: [affected("Microsoft", "Windows 11"), affected("Microsoft", "Windows Server")],
      ...(special[n] ?? { s: [[4.3, "3.1", "CNA"], [5.5, "3.1", "CNA"], [8.8, "3.1", "CNA"]][n % 3] as CveRow["s"], kv: 0, e: [0.02, 0.4] }),
    })
  );
}

function rowsOf(day: string, now: number, index: number): CveRow[] {
  if (index === 0) {
    const withdrawn = row(day, now, 61, {
      id: 20100, o: "paloalto", k: "paloalto", own: 1, w: 1, t: "Rejected: duplicate of another CVE.", d: "", a: [], an: 0, r: [], rn: 0, s: 0,
    });
    return [
      ...microsoftGroup(day, now),
      row(day, now, 62, { id: 20101, o: "paloalto", k: "paloalto", own: 1, kv: 0, e: [0.03, 0.5] }),
      row(day, now, 63, { id: 20102, o: "paloalto", k: "paloalto", own: 1, s: [9.8, "3.1", "CNA"], kv: isoDay(now - DAY_MS), e: [0.7, 0.98] }),
      row(day, now, 64, { id: 20103, o: "Linux", k: "linux", own: 1, s: 0, kv: 0, e: 0 }),
      withdrawn,
    ];
  }
  if (index === 1) {
    return [
      ...Array.from({ length: 5 }, (_, n) =>
        row(day, now, n, { id: 21000 + n, o: "fortinet", k: "fortinet", own: 1, s: [[9.8, "3.1", "CNA"], [7.2, "3.1", "CNA"], [6.5, "3.1", "CNA"], [8.1, "3.1", "CNA"], [5.3, "3.1", "CNA"]][n] as CveRow["s"], kv: n === 0 ? isoDay(now - 5 * DAY_MS) : 0, e: [0.2 + n / 10, 0.7] })
      ),
      row(day, now, 9, { id: 21100, o: "Linux", k: "linux", own: 1, kv: 0, e: [0.01, 0.2] }),
    ];
  }
  if (index === 2) {
    return [
      ...Array.from({ length: 4 }, (_, n) =>
        row(day, now, n, { id: 22000 + n, o: "cisco", k: "cisco", own: 1, s: [[9.0, "3.1", "CNA"], [8.6, "3.1", "CNA"], [6.4, "3.1", "CNA"], [4.0, "3.1", "CNA"]][n] as CveRow["s"], kv: 0, e: [0.04, 0.3] })
      ),
      // Unmapped with a vendor stated; and "Vendor not stated": no title, no versions, no affected entry.
      row(day, now, 8, { id: 22100, o: "an unnamed CNA", k: "unmapped", a: [affected("Acme Widgets", "Widget", "")], kv: 0 }),
      row(day, now, 9, { id: 22101, o: "an unnamed CNA", k: "unmapped", t: "", d: "", a: [], an: 0, r: [], rn: 0, s: 0 }),
    ];
  }
  if (index === 3) {
    const six = ["a", "b", "c", "d", "e", "f"].map((p) => affected("Linux", `Component ${p}`));
    return [
      // A then B, and the same pair the other way round: each appears once, under both vendors.
      row(day, now, 0, { id: 23000, o: "microsoft", k: "microsoft", own: 1, ks: ["microsoft", "paloalto"], ow: ["microsoft"], a: [affected("Microsoft", "Edge"), affected("Palo Alto Networks", "PAN-OS")], kv: 0 }),
      row(day, now, 1, { id: 23001, o: "paloalto", k: "paloalto", own: 1, ks: ["paloalto", "microsoft"], ow: ["paloalto"], a: [affected("Palo Alto Networks", "PAN-OS"), affected("Microsoft", "Edge")], kv: 0 }),
      // The seventh affected entry names Fortinet: the row shows six entries and counts for both vendors.
      row(day, now, 2, { id: 23002, o: "Linux", k: "linux", own: 1, ks: ["linux", "fortinet"], ow: ["linux"], a: six, an: 7, kv: 0, e: [0.3, 0.8] }),
    ];
  }
  if (index === 4) return [row(day, now, 0, { id: 24000, o: "Linux", k: "linux", own: 1, kv: 0, e: [0.05, 0.4] })];
  return [];
}

/** The rows of one window day, or null for a day outside the window. */
export function fixtureCveDay(day: string, now: number, variant: FixtureVariant = fixtureVariant()): DayPayload | null {
  const index = windowDays(now).indexOf(day);
  if (index < 0) return null;
  return { v: 1, day, epssDate: variant === "default" || variant === "outage" ? isoDay(now) : null, rows: variant === "empty" ? [] : rowsOf(day, now, index) };
}

/** The collector status that goes with fixtureCveDay: day counts, vendor counts and timing all follow the rows. */
export function fixtureCveStatus(now: number, variant: FixtureVariant = fixtureVariant()): CveStatus {
  const window = windowDays(now);
  const all = window.flatMap((day) => fixtureCveDay(day, now, variant)!.rows);
  const { counts24h, vendors } = tally(all, now - DAY_MS);
  const outage = variant === "outage";
  const iso = (ms: number) => new Date(ms).toISOString();
  const hour = (ms: number) => ms - (ms % HOUR_MS);
  return {
    state: "ok",
    windowDays: CVE_WINDOW_DAYS,
    lastReadAt: iso(now - (outage ? 5 * HOUR_MS : 40 * MIN_MS)),
    okAt: iso(now - (outage ? 5 * HOUR_MS : 10 * MIN_MS)),
    failAt: outage ? iso(now - 10 * MIN_MS) : null,
    skipped: outage ? [iso(hour(now - 4 * HOUR_MS)), iso(hour(now - 3 * HOUR_MS))] : [],
    missingDays: outage ? [window[5], window[2]] : [],
    days: window.map((day) => ({ day, n: fixtureCveDay(day, now, variant)!.rows.length })),
    counts24h,
    vendors,
    vendorCount: vendors.length,
  };
}
