import { EPSS_EMPHASIS_THRESHOLD } from "../enrichment/config.ts";
import { assessStory, type Assessment } from "../importance/assess.ts";
import type { AdvisoryFilters } from "../readerState.ts";
import { signalCell, type SignalContext, type SignalTag } from "../signalTags.ts";
import type { CveEnrichment } from "../types.ts";
import { CVE_ID_SHAPE } from "../cveChips.ts";
import { formatUtcDay } from "../formatUtcTime.ts";
import { capText, compareCveId, rowKeys, rowOwns, type CveRow, type DayPayload } from "./row.ts";
import { UNMAPPED, aliasKey, normVendor, vendorName } from "./vendors.ts";

/**
 * The /advisories view model (ADV-01 to ADV-05): pure functions over day rows, importable from the
 * browser (no node: import) and clock-free. Every window, range and KEV-recency check takes its time
 * from the edition's `generatedAt`, so the server render and the hydrated page agree.
 */

const DAY_MS = 86_400_000;
const dayKey = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const dayStart = (day: string): number => Date.parse(`${day}T00:00:00Z`);

/** The row's own signals as the existing importance rules read them. SSVC is not read on this page. */
export function rowEnrichment(row: CveRow, epssDate: string | null): CveEnrichment {
  return {
    kev: row.kv === undefined ? { state: "unavailable" } : row.kv === 0 ? { state: "not-listed" } : { state: "listed", added: row.kv, due: "", ransomware: false },
    epss:
      row.e === undefined
        ? { state: "unavailable" }
        : row.e === 0
          ? { state: "no-row" }
          : { state: "scored", score: row.e[0], percentile: row.e[1], date: epssDate ?? "an unknown date" },
    ssvc: { state: "not-assessed" },
    // A parsed row always carries `s`; a missing one reads as unavailable, never as unscored.
    cvss: (row.s as CveRow["s"] | undefined) === undefined ? { state: "unavailable" } : row.s === 0 ? { state: "unscored" } : { state: "scored", score: row.s[0], source: row.s[2], version: row.s[1] },
  };
}

/** The importance band and why line from the existing rules; a withdrawn row is normal with no why line. */
export function rowAssessment(row: CveRow, generatedAt: string, epssDate: string | null = null): Assessment {
  if (row.w === 1) return { importance: "normal", why: null };
  return assessStory(
    { cves: [row.i], independentPublishers: 0, claim: null, incident: null },
    { [row.i]: rowEnrichment(row, epssDate) },
    Date.parse(generatedAt)
  );
}

/** Rows of day payloads, one per CVE id; the row from the newer day wins. */
export function mergeDays(payloads: DayPayload[]): CveRow[] {
  const byId = new Map<string, CveRow>();
  for (const p of [...payloads].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))) for (const r of p.rows) byId.set(r.i, r);
  return [...byId.values()];
}

const inWindow = (row: CveRow, window: AdvisoryFilters["window"], generatedAt: string): boolean => {
  const gen = Date.parse(generatedAt);
  if (window === "24h") return row.ob >= gen - DAY_MS;
  return row.ob >= dayStart(dayKey(gen)) - (window - 1) * DAY_MS;
};

const cvssPasses = (row: CveRow, min: number): boolean => row.s !== 0 && row.s[1] !== "2.0" && row.s[0] >= min;
const epssPasses = (row: CveRow, min: number): boolean => row.e !== undefined && row.e !== 0 && row.e[0] >= min;

/** Every vendor key of a row for selection and counting; an unmapped row counts as the one key "unmapped". */
const keysOf = (row: CveRow): string[] => (row.k === UNMAPPED ? [UNMAPPED] : rowKeys(row));

/** Rows that name at least one selected vendor key (any affected key, not only the grouping key `k`). */
export function selectRows(rows: readonly CveRow[], selected: readonly string[]): CveRow[] {
  return rows.filter((row) => keysOf(row).some((key) => selected.includes(key)));
}

/** The selected key a row is read under (its first selected key, in the row's own order), else its grouping key. */
export function viewKey(row: CveRow, selected: readonly string[] = []): string {
  return keysOf(row).find((key) => selected.includes(key)) ?? row.k;
}

/** The own-record label and filter follow the selected vendor, else the grouping key. */
const ownsFor = (row: CveRow, selected: readonly string[]): boolean => rowOwns(row, viewKey(row, selected));

/**
 * The window and the signal filters. Thresholds compare the stored numbers with >=, unrounded.
 * `hiddenCvss` and `hiddenEpss` count rows that pass every other filter but have no such signal.
 * `selected` only decides which vendor's own-record status the Publisher filter reads.
 */
export function filterRows(
  rows: readonly CveRow[],
  filters: AdvisoryFilters,
  generatedAt: string,
  selected: readonly string[] = []
): { rows: CveRow[]; hiddenCvss: number; hiddenEpss: number } {
  const cvssMin = filters.cvss === "any" ? null : Number(filters.cvss);
  const epssMin = filters.epss === "any" ? null : filters.epss === "10" ? EPSS_EMPHASIS_THRESHOLD : 0.5;
  const out: CveRow[] = [];
  let hiddenCvss = 0;
  let hiddenEpss = 0;
  for (const row of rows) {
    if (!inWindow(row, filters.window, generatedAt)) continue;
    const withdrawn = row.w === 1;
    const kevOk = !filters.kev || (!withdrawn && typeof row.kv === "string");
    const ownOk = !filters.own || ownsFor(row, selected);
    const cvssOk = cvssMin === null || (!withdrawn && cvssPasses(row, cvssMin));
    const epssOk = epssMin === null || (!withdrawn && epssPasses(row, epssMin));
    if (kevOk && ownOk && epssOk && !cvssOk && !withdrawn && row.s === 0) hiddenCvss += 1;
    if (kevOk && ownOk && cvssOk && !epssOk && !withdrawn && (row.e === undefined || row.e === 0)) hiddenEpss += 1;
    if (kevOk && ownOk && cvssOk && epssOk) out.push(row);
  }
  return { rows: out, hiddenCvss, hiddenEpss };
}

type Item = { row: CveRow; a: Assessment };
export type DayItem =
  | { kind: "row"; row: CveRow; a: Assessment }
  | { kind: "group"; key: string; header: string; shown: Item[]; rest: Item[]; more: string; moreLabel: string };

export const SHOW_FEWER = "Show fewer";
/** Rows of one vendor on one UTC day from which a bulk group forms (D-16). */
const GROUP_MIN = 5;

const cmp = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** 0 KEV listed, 1 Critical band, 2 the rest. */
const rank = ({ row, a }: Item): number => (typeof row.kv === "string" ? 0 : a.importance === "critical" ? 1 : 2);
const byBest = (x: Item, y: Item): number => rank(x) - rank(y) || y.row.ob - x.row.ob || cmp(x.row.k, y.row.k) || compareCveId(x.row.i, y.row.i);
const byNewest = (x: Item, y: Item): number => y.row.ob - x.row.ob || compareCveId(x.row.i, y.row.i);

/** A group shows these: KEV listed, Critical band, or a CVSS 3.x/4.0 base score of 9.0 or more. */
const alwaysShown = (x: Item): boolean => rank(x) < 2 || (x.row.s !== 0 && x.row.s[1] !== "2.0" && x.row.s[0] >= 9);

/** "{Vendor} · {n} CVEs · {k} KEV · {c} critical"; zero parts are left out and c counts the Critical band only. */
export function groupHeader(key: string, items: readonly Item[]): string {
  const kev = items.filter((x) => typeof x.row.kv === "string").length;
  const critical = items.filter((x) => x.a.importance === "critical").length;
  return [`${vendorName(key)}`, `${items.length} CVEs`, kev > 0 ? `${kev} KEV` : "", critical > 0 ? `${critical} critical` : ""].filter(Boolean).join(" · ");
}

/** The items of one UTC day: rows, and groups of 5 or more rows of one mapped vendor key. Best item first. */
export function layoutDay(rows: readonly CveRow[], generatedAt: string): DayItem[] {
  const items: Item[] = rows.map((row) => ({ row, a: rowAssessment(row, generatedAt) }));
  const byKey = new Map<string, Item[]>();
  for (const x of items) byKey.set(x.row.k, [...(byKey.get(x.row.k) ?? []), x]);
  const out: { item: DayItem; best: Item }[] = [];
  for (const [key, list] of byKey) {
    if (key === UNMAPPED || list.length < GROUP_MIN) {
      for (const x of list) out.push({ item: { kind: "row", ...x }, best: x });
      continue;
    }
    const shown = list.filter(alwaysShown).sort(byBest);
    const rest = list.filter((x) => !alwaysShown(x)).sort(byNewest);
    const name = vendorName(key);
    out.push({
      item: {
        kind: "group", key, header: groupHeader(key, list), shown, rest,
        more: rest.length > 0 ? `Show ${rest.length} more` : "", moreLabel: rest.length > 0 ? `Show ${rest.length} more ${name} CVEs` : "",
      },
      best: [...list].sort(byBest)[0],
    });
  }
  return out.sort((x, y) => byBest(x.best, y.best)).map((x) => x.item);
}

/** Days newest first, each with its laid-out items. */
export function layoutDays(rows: readonly CveRow[], generatedAt: string): { day: string; label: string; count: string; items: DayItem[] }[] {
  const byDay = new Map<string, CveRow[]>();
  for (const r of rows) byDay.set(dayKey(r.ob), [...(byDay.get(dayKey(r.ob)) ?? []), r]);
  return [...byDay.keys()]
    .sort()
    .reverse()
    .map((day) => {
      const list = byDay.get(day)!;
      return { day, label: formatUtcDay(`${day}T00:00:00Z`), count: plural(list.length, "CVE", "CVEs"), items: layoutDay(list, generatedAt) };
    });
}

// --- windows, vendor list and status lines ---------------------------------------------------

/** The date presets this edition can serve: 24 hours, 3 and 7 days when available, and the edition's own N. */
export function windowOptions(n: number): { value: "24h" | number; label: string }[] {
  const days = [3, 7, n].filter((d, i, all) => d >= 1 && d <= n && all.indexOf(d) === i).sort((a, b) => a - b);
  return [{ value: "24h", label: "24 hours" }, ...days.map((d) => ({ value: d, label: plural(d, "day", "days") }))];
}

/** The default window: 7 days, or the whole edition when it is shorter. */
const defaultWindow = (n: number): "24h" | number => (n >= 1 ? Math.min(7, n) : "24h");

/** How many of the five filters differ from their default (the mobile "Filters ({n})" button and "Reset filters"). */
export function activeFilterCount(filters: AdvisoryFilters, n: number): number {
  return [filters.window !== defaultWindow(n), filters.cvss !== "any", filters.kev, filters.epss !== "any", filters.own].filter(Boolean).length;
}

/** A saved window that is not an option here falls back to the default. */
export function effectiveFilters(saved: AdvisoryFilters, n: number): AdvisoryFilters {
  return windowOptions(n).some((o) => o.value === saved.window) ? saved : { ...saved, window: defaultWindow(n) };
}

/**
 * The vendor list: every key with a row in the edition window plus every saved key, counted over the filtered rows
 * (a CVE counts once for each vendor it names). Count desc, name asc, key asc; "Unmapped vendors" is always last.
 * With `own` (the Publisher filter) pass the rows filtered WITHOUT it: a CVE then counts under a vendor only when that
 * vendor's own CNA assigned it, so a joint CVE is not lost under its secondary vendor.
 */
export function vendorCounts(
  windowRows: readonly CveRow[],
  filteredRows: readonly CveRow[],
  saved: readonly string[],
  own = false
): { key: string; name: string; count: number }[] {
  const keys = new Set([...windowRows.flatMap(keysOf), ...saved]);
  keys.delete(UNMAPPED);
  const count = (key: string) => filteredRows.filter((r) => keysOf(r).includes(key) && (!own || rowOwns(r, key))).length;
  const mapped = [...keys].map((key) => ({ key, name: vendorName(key), count: count(key) }));
  mapped.sort((a, b) => b.count - a.count || cmp(a.name.toLowerCase(), b.name.toLowerCase()) || cmp(a.name, b.name) || cmp(a.key, b.key));
  return [...mapped, { key: UNMAPPED, name: vendorName(UNMAPPED), count: count(UNMAPPED) }];
}

/**
 * "{n} CVEs from {v} vendors, {D Mon YYYY} to {D Mon YYYY} (UTC)"; the range is the window ending at generatedAt, `selected` limits the vendor count.
 * "Unmapped" is not a vendor (the page intro counts mapped vendors only), so unmapped rows add "unmapped vendors" instead of a number.
 */
export function countLine(rows: readonly CveRow[], filters: AdvisoryFilters, generatedAt: string, selected: readonly string[] = []): string {
  const gen = Date.parse(generatedAt);
  const start = filters.window === "24h" ? gen - DAY_MS : dayStart(dayKey(gen)) - (filters.window - 1) * DAY_MS;
  // With a selection the vendors counted are the selected ones, so "My vendors (1)" never reads "from 2 vendors".
  const keys = new Set(rows.flatMap(keysOf).filter((key) => selected.length === 0 || selected.includes(key)));
  const unmapped = keys.delete(UNMAPPED);
  const from = [keys.size > 0 || !unmapped ? plural(keys.size, "vendor", "vendors") : "", unmapped ? "unmapped vendors" : ""].filter(Boolean).join(" and ");
  const range = `${formatUtcDay(new Date(start).toISOString())} to ${formatUtcDay(generatedAt)}`;
  return `${plural(rows.length, "CVE", "CVEs")} from ${from}, ${range} (UTC)`;
}

/** "Filters: ..." naming only the active filters, or null when none is active. */
export function filterLine(filters: AdvisoryFilters, n: number): string | null {
  const parts = [
    filters.cvss === "any" ? "" : `CVSS ${filters.cvss}.0+`,
    filters.kev ? "KEV listed" : "",
    filters.epss === "any" ? "" : `EPSS ${filters.epss}% or more`,
    filters.own ? "vendor's own records only" : "",
    filters.window === defaultWindow(n) ? "" : filters.window === "24h" ? "last 24 hours" : `last ${plural(filters.window, "day", "days")}`,
  ].filter(Boolean);
  return parts.length === 0 ? null : `Filters: ${parts.join(", ")}`;
}

/** The rows a signal filter hid for lack of that signal, worded as "not yet scored or unavailable", never as zero. */
export function hiddenLines(result: { hiddenCvss: number; hiddenEpss: number }, filters: AdvisoryFilters): string[] {
  const line = (n: number, name: string) => `${plural(n, "CVE", "CVEs")} hidden because ${name} is not yet scored or unavailable.`;
  return [
    filters.cvss !== "any" && result.hiddenCvss > 0 ? line(result.hiddenCvss, "CVSS") : "",
    filters.epss !== "any" && result.hiddenEpss > 0 ? line(result.hiddenEpss, "EPSS") : "",
  ].filter(Boolean);
}

// --- row copy ----------------------------------------------------------------------------------

const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();

const NOT_SCORED: SignalTag = {
  signal: "cvss", kind: "not-scored", shape: "plain", label: "CVSS not yet scored", value: null, text: "CVSS not yet scored", srText: "",
  title: "The CVE record carries no CVSS score yet", strong: false,
};
const CVSS_UNKNOWN: SignalTag = {
  signal: "cvss", kind: "unknown", shape: "dashed", label: "CVSS ?", value: null, text: "CVSS ?", srText: "CVSS data unavailable, status unknown",
  title: "CVSS data unavailable, status unknown", strong: false,
};

/** KEV, EPSS and CVSS tags in that order; a withdrawn row has none. Nothing here words a missing signal as safety. */
export function advisoryTags(row: CveRow, ctx: SignalContext, epssDate: string | null = null): SignalTag[] {
  if (row.w === 1) return [];
  const e = rowEnrichment(row, epssDate);
  const cvss = e.cvss.state === "unavailable" ? CVSS_UNKNOWN : e.cvss.state === "unscored" ? NOT_SCORED : signalCell("cvss", e, ctx);
  return [signalCell("kev", e, ctx), signalCell("epss", e, ctx), cvss].filter((t) => t.kind !== "none");
}

/** The CNA title, else the first sentence of the description; fixed words for a withdrawn or empty record. */
export function rowTitle(row: CveRow): string {
  const t = oneLine(row.t);
  if (t !== "") return capText(t, 160);
  if (row.w === 1) return "This CVE record was rejected by its CNA.";
  const first = oneLine(row.d).split(/(?<=[.!?])\s/)[0];
  return first === "" ? "No title in the record" : capText(first, 160);
}

/**
 * Why a row is listed under `key` when that is not its grouping vendor: the affected entry that names it, or, when the record
 * keeps only six entries and the match is past them, a fixed sentence. Null for the grouping vendor, unmapped and any key the row lacks.
 */
export function matchReason(row: CveRow, key: string): string | null {
  if (key === row.k || key === UNMAPPED || !rowKeys(row).includes(key)) return null;
  const entry = row.a.find(([vendor]) => aliasKey(normVendor(vendor)) === key);
  const name = vendorName(key);
  return entry === undefined ? `Matched on ${name}, named in an affected entry not shown here. See the CVE record.` : `Matched on ${name}: ${entry[1]}`;
}

/** The publisher line; `key` is the vendor the reader is looking under (see viewKey), default the grouping key. */
export function publisherLabel(row: CveRow, key: string = row.k): { text: string; title: string | null; own: boolean } {
  if (rowOwns(row, key)) return { text: "Vendor's own record", title: `Assigned by the vendor's own CNA, ${row.o}.`, own: true };
  return { text: row.o === "" ? "Published by an unnamed CNA" : `Published by ${row.o}`, title: null, own: false };
}

const NO_VERSIONS = "versions not stated in the record";

/** "{product} {versions} · +{n} products", with the count taken from the record's full count. */
export function productsLine(row: CveRow): string {
  if (row.a.length === 0) return "Affected products not stated in the record";
  const [, product, versions] = row.a[0];
  const first = versions === "" ? `${product} · ${NO_VERSIONS}` : `${product} ${versions}`;
  return row.an > 1 ? `${first} · +${plural(row.an - 1, "product", "products")}` : first;
}

/** The detail region's strings; every value is plain text for React text children. */
export function rowDetail(row: CveRow): {
  description: string;
  affected: string[];
  affectedNote: string | null;
  references: { text: string; url: string }[];
  referencesNote: string | null;
} {
  const host = (url: string) => {
    try {
      return new URL(url).hostname;
    } catch {
      return url;
    }
  };
  return {
    description: row.d === "" ? "The record has no English description." : row.d,
    affected: row.a.length === 0 ? ["Affected products not stated in the record"] : row.a.map(([v, p, ver]) => `${v} ${p}: ${ver === "" ? NO_VERSIONS : ver}`),
    affectedNote: row.an > row.a.length ? "List shortened in this edition. See the CVE record for all entries." : null,
    // The host always shows, because the name is the CNA's own text and may say something the link does not.
    references: row.r.map(([name, url]) => ({ text: name === "" ? host(url) : `${name} (${host(url)})`, url })),
    referencesNote: row.rn === 0 && row.r.length === 0 ? "The record lists no vendor reference." : row.rn > row.r.length ? `+${row.rn - row.r.length} more in the CVE record` : null,
  };
}

/** The cve.org link, only for an id that passes the CVE id shape. */
export function cveOrgUrl(id: string): string | null {
  return CVE_ID_SHAPE.test(id) ? `https://www.cve.org/CVERecord?id=${id}` : null;
}

