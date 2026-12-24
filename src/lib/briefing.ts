import { isMarked, type ArticleMeta, type Marks, type BriefReview, type Follows } from "./readerState.ts";
import { vendorName } from "./cve/vendors.ts";
import { formatUtcDateTime } from "./formatUtcTime.ts";
import { isSafeUrl } from "./cve/row.ts";
import { CVE_ID_SHAPE } from "./cveChips.ts";
import type { ChangeEvent, EditionHistory, Importance, Section } from "./types.ts";

export type BriefItem = ArticleMeta & { section: Section; published: number; vendors: string[]; cves?: readonly string[]; url?: string; title?: string };
const rank = { critical: 0, high: 1, normal: 2 };

export function morning(items: BriefItem[], read: Marks, sections: readonly Section[], vendors: string[]) {
  const match = (item: BriefItem) => sections.includes(item.section) || item.vendors.some(id => vendors.includes(id));
  return items.filter(item => !isMarked(read, item.ids))
    .sort((a, b) => Number(b.importance === "critical") - Number(a.importance === "critical")
      || Number(match(b)) - Number(match(a)) || rank[a.importance] - rank[b.importance])
    .slice(0, 5);
}

type Edition = { at: string; bands: Record<string, Importance> };
type History = { latest: Edition; previous: Edition | null };

function valid(value: unknown): value is Edition {
  if (!value || typeof value !== "object" || !("at" in value) || typeof value.at !== "string"
    || !Number.isFinite(Date.parse(value.at)) || !("bands" in value) || !value.bands
    || typeof value.bands !== "object" || Array.isArray(value.bands)) return false;
  const bands = Object.values(value.bands);
  return bands.length > 0 && bands.every(b => b === "normal" || b === "high" || b === "critical");
}

// Keep the comparison stable across reloads of the same cached edition.
export function visit(raw: string | null, at: string, items: BriefItem[]): History | null {
  let stored;
  try { stored = JSON.parse(raw ?? "null"); } catch { stored = null; }
  const last = valid(stored?.latest) ? stored.latest : null;
  if (last && Date.parse(last.at) > Date.parse(at)) return null;
  const previous = last?.at === at ? valid(stored.previous) ? stored.previous : null : last;
  const bands = Object.fromEntries(items.flatMap(item => item.ids.map(id => [id, item.importance])));
  return { latest: { at, bands }, previous };
}

export function changes(items: BriefItem[], previous: Edition) {
  return items.flatMap(item => {
    const before = item.ids.filter(id => Object.hasOwn(previous.bands, id))
      .map(id => previous.bands[id]).sort((a, b) => rank[a] - rank[b])[0];
    if (before === item.importance) return [];
    return [{ item, label: before ? `${before} → ${item.importance}` : "New" }];
  }).sort((a, b) => b.item.published - a.item.published);
}

export type BriefInput = {
  end: number;
  history: EditionHistory;
  events: readonly ChangeEvent[];
  items: readonly BriefItem[];
  vendors: readonly string[];
  sections: readonly Section[];
  flags: Marks;
  follows: Follows;
  review: BriefReview;
  missingSources: readonly string[];
};

const DAY = 86_400_000;

/** Use the displayed edition clock, including for cached days that contain later events. */
export function dailyBrief(input: BriefInput) {
  const { end, history, review, flags, follows, vendors, sections, missingSources } = input;
  const baseline = Date.parse(history.baselineAt ?? "");
  const floor = Math.max(end - 3 * DAY, Number.isFinite(baseline) ? baseline : 0);
  const requested = review.completed ?? end - DAY;
  const start = Math.min(end, Math.max(floor, requested));
  const coverageStart = review.completed ?? review.since ?? requested;
  const gap = coverageStart < floor ? [coverageStart, floor] : null;
  const since = Math.max(floor, review.since ?? start);
  const events = new Map<string, ChangeEvent>();
  for (const event of input.events) {
    if (event.at < end - 3 * DAY || event.at > end) continue;
    const existing = events.get(event.id);
    if (!existing || existing.at > event.at) events.set(event.id, event);
  }
  const counts = new Map<string, number>();
  for (const event of events.values()) {
    const day = new Date(event.at).toISOString().slice(0, 10).replaceAll("-", "");
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  const missingDays = (history.briefDays ?? []).filter(d => (counts.get(d.day) ?? 0) < d.n).map(d => d.day);
  const flagged = Object.keys(flags);
  const blocked = history.status === "unavailable" ? "unavailable"
    : !Number.isFinite(baseline) || baseline >= end ? "baseline"
    : !vendors.length && !sections.length && !flagged.length ? "setup" : null;

  const stories = new Map<string, BriefItem[]>();
  for (const item of input.items) {
    for (const key of new Set([item.id, ...item.ids, ...(item.cves ?? [])])) {
      const group = stories.get(key) ?? [];
      group.push(item);
      stories.set(key, group);
    }
  }
  const matches = blocked ? [] : [...events.values()].flatMap(event => {
    if (event.at < since || Object.hasOwn(review.seen, event.id)) return [];
    const linked = stories.get(event.s) ?? [];
    const reasons = {
      vendors: [...new Set(event.evidence?.vendors.filter(v => vendors.includes(v)))].sort(),
      sections: [...new Set(linked.map(item => item.section).filter(s => sections.includes(s)))].sort(),
      flags: flagged.filter(id => id === event.s || follows[id]?.includes(event.s) || linked.some(item => item.ids.includes(id))).sort(),
    };
    if (!reasons.vendors.length && !reasons.sections.length && !reasons.flags.length) return [];
    const source = event.evidence?.source ?? (CVE_ID_SHAPE.test(event.s)
      ? "https://www.cve.org/CVERecord?id=" + event.s : linked[0]?.url);
    if (!isSafeUrl(source)) return [];
    const critical = !!event.evidence?.critical || event.t === "kev" || event.t === "ssvc-active" ||
      linked.some(item => item.importance === "critical");
    return [{ event, source, reasons, critical, carried: event.at < start }];
  }).sort((a, b) => Number(b.critical) - Number(a.critical) || b.event.at - a.event.at ||
    (a.event.id < b.event.id ? -1 : 1));
  const status = blocked ?? (missingDays.length || missingSources.length ? "partial" : matches.length ? "ready" : "empty");
  return { status, since, start, end, gap, missingDays, missingSources, matches, critical: matches.filter(m => m.critical).length };
}

/** Only an explicit review can advance coverage. Store identities so late arrivals remain eligible. */
export function reviewBrief(previous: BriefReview, brief: ReturnType<typeof dailyBrief>, displayed: readonly string[], complete: boolean): BriefReview {
  if (brief.end < (previous.completed ?? 0)) return previous;
  const ids = new Set(displayed);
  const reviewed = brief.matches.filter(m => ids.has(m.event.id));
  const advance = complete && (brief.status === "ready" || brief.status === "empty") && reviewed.length === brief.matches.length;
  // An interrupted first review must not drop its oldest items on the next visit.
  const interrupted = complete && brief.status === "partial";
  if (!advance && !reviewed.length && !interrupted) return previous;
  const seen = Object.fromEntries(Object.entries(previous.seen).filter(([, at]) => at >= brief.since));
  for (const { event } of reviewed) seen[event.id] = event.at;
  return { since: brief.since, completed: advance ? brief.end : previous.completed, seen };
}

const changeNames = {
  first: "First observed", correction: "Correction", mitigation: "Mitigation or affected versions changed",
  withdrawn: "Record withdrawn", kev: "Added to CISA KEV", "ssvc-active": "Active exploitation reported",
  "ssvc-poc": "Proof of concept reported", claim: "New exploitation claim",
};

export type DailyBrief = ReturnType<typeof dailyBrief>;
export type Match = DailyBrief["matches"][number];

export function finding({ event, source, reasons }: Match, title?: string) {
  const evidence = event.evidence;
  const detail = event.t === "claim" ? event.f : evidence?.fields.join(", ");
  const fact = changeNames[event.t] + (detail ? " · " + detail : "");
  const subject = title || event.s;
  const reason = [
    ...reasons.vendors.map(key => "Followed vendor " + vendorName(key)),
    ...reasons.sections.map(section => "Followed section " + section),
    ...(reasons.flags.length ? ["Flagged story"] : []),
  ].join(" · ");
  const observed = formatUtcDateTime(new Date(event.at).toISOString());
  const step = event.t === "withdrawn" ? "Check the withdrawal and any replacement ID in the source."
    : evidence?.action ? "CISA KEV — " + evidence.action + (evidence.due ? " Due " + evidence.due + "." : "")
    : evidence?.guidance ? "CNA guidance — " + evidence.guidance
    : CVE_ID_SHAPE.test(event.s) ? "Check affected versions and remediation in the source. Guidance is unverified."
    : "Check the original report for details.";
  const note = [subject, fact, "Observed " + observed, reason, step, source].join("\n");
  return { subject, fact, reason, observed, step, note };
}

/** A broken day must surface through the manifest count, never as an empty successful review. */
export function parseBriefDay(day: string, payload: unknown): ChangeEvent[] {
  if (!payload || typeof payload !== "object" || !("day" in payload) || payload.day !== day ||
      !("events" in payload) || !Array.isArray(payload.events)) return [];
  for (const e of payload.events) {
    if (!e || typeof e.id !== "string" || !/^[a-f0-9]{16}$/.test(e.id) || typeof e.s !== "string" ||
        typeof e.t !== "string" || !Object.hasOwn(changeNames, e.t) || typeof e.f !== "string" ||
        !Number.isSafeInteger(e.at) || Math.abs(e.at) > 8.64e15 ||
        new Date(e.at).toISOString().slice(0, 10).replaceAll("-", "") !== day) return [];
    const v = e.evidence;
    const strings = (list: unknown) => Array.isArray(list) && list.every(x => typeof x === "string");
    if (v !== undefined && (!v || v.version !== 1 || !isSafeUrl(v.source) || !strings(v.vendors) || !strings(v.fields) ||
        [v.action, v.guidance, v.due].some(x => x !== undefined && typeof x !== "string"))) return [];
  }
  return payload.events;
}
