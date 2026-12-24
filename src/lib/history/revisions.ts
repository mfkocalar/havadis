import { compareRevision } from "../cve/changes.ts";
import type { RevisionBatch } from "../cve/collect.ts";
import { clean, cnaOf, isObj, own, type ParsedRecord } from "../cve/record.ts";
import { MAX_ROW_KEYS, isSafeUrl } from "../cve/row.ts";
import { vendorKeysOf } from "../cve/vendorMap.ts";
import { cveOrgUrl } from "../cve/view.ts";
import { parseCvss } from "../enrichment/cveRecord.ts";
import type { CveEnrichment, Story } from "../types.ts";
import type { Derived } from "./diff.ts";
import { eventId, type CveState } from "./record.ts";

function vendorsOf(rec: ParsedRecord, prior?: string[]) {
  const affected = own(cnaOf(rec.json) ?? {}, "affected");
  if (prior && (!Array.isArray(affected) || !affected.length)) return prior;
  const affectedVendors = Array.isArray(affected) ? affected.filter(isObj).map(x => clean(own(x, "vendor"))) : [];
  return vendorKeysOf({ assignerOrgId: rec.assignerOrgId, affectedVendors }).slice(0, MAX_ROW_KEYS);
}

/** Merge into the news-derived state before its single commit. No raw publisher records are persisted. */
export function includeRevisions(
  out: Derived, prior: Map<string, CveState>, batch: RevisionBatch, now: number, baselineAt: number, baseline: boolean,
) {
  for (const [id, rec] of batch.records) {
    const old = baseline ? undefined : prior.get(id);
    const previous = old?.revision ?? null;
    const { state, change } = compareRevision(previous, rec);
    const listed = batch.kev[id];
    if (!state || (state === previous && (!listed || typeof old?.kev === "string" || state.withdrawn))) continue;
    const vendors = state.withdrawn || state === previous ? previous?.vendors ?? [] : vendorsOf(rec, previous?.vendors);
    const current = out.cves[id] ?? old;
    const updated: CveState = {
      ...(current ?? { v: 1, first: now, last: now, kev: null, ssvc: null, cl: [] }),
      revision: { ...state, vendors },
    };
    out.cves[id] = updated;
    const newListing = listed && typeof updated.kev !== "string";
    if (newListing) updated.kev = listed.added;
    if (baseline) continue;

    const emit = (t: "first" | "kev" | "mitigation" | "correction" | "withdrawn", f: string) => {
      updated.last = now;
      out.events.push({ id: eventId(t, id, f), t, s: id, f, at: now,
        evidence: { version: 1, vendors, source: state.source, fields: change && t === change.kind ? change.fields : [] } });
    };
    // A re-touch of an old record on rollout establishes a baseline, never a new publication.
    if (!current && !state.withdrawn && rec.datePublished !== null && rec.datePublished >= baselineAt) emit("first", "");
    if (change) emit(change.kind, change.fact);
    if (newListing && !state.withdrawn && (old?.kev === false || Date.parse(listed.added) >= now - 72 * 3_600_000)) emit("kev", listed.added);
  }
}

function guidance(rec: ParsedRecord) {
  const cna = cnaOf(rec.json);
  if (!cna) return;
  const tags = own(cna, "tags");
  if (Array.isArray(tags) && tags.includes("exclusively-hosted-service")) return;
  for (const key of ["solutions", "workarounds"]) {
    const items = own(cna, key);
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      if (!isObj(item) || !/^en(-|$)/i.test(clean(own(item, "lang")))) continue;
      const value = clean(own(item, "value"));
      if (value && value.length <= 400) return value;
    }
  }
}

/** Enrich the persisted facts without changing their identities or the home-page signal payload. */
export function attachEvidence(out: Derived, prior: Map<string, CveState>, input: {
  stories: readonly Story[]; byCve: Readonly<Record<string, CveEnrichment>>; batch?: RevisionBatch;
}) {
  const stories = new Map(input.stories.map(s => [s.id, s]));
  for (const event of out.events) {
    const id = event.s;
    const revision = (out.cves[id] ?? prior.get(id))?.revision;
    const story = stories.get(id);
    const source = revision?.source ?? cveOrgUrl(id) ?? story?.url;
    if (!isSafeUrl(source)) continue;
    const kev = input.byCve[id]?.kev;
    const listing = revision?.withdrawn ? undefined : kev?.state === "listed" ? kev : input.batch?.kev[id];
    const record = input.batch?.records.get(id);
    const current = record && record.state === "PUBLISHED" && record.dateUpdated === revision?.updated ? record : null;
    const cvss = current ? parseCvss(current.json) : input.byCve[id]?.cvss;
    const advice = current && !listing?.action ? guidance(current) : undefined;
    const critical = event.t === "kev" || event.t === "ssvc-active" || story?.importance === "critical" || !!listing ||
      (cvss?.state === "scored" && cvss.score >= 9);
    event.evidence = {
      version: 1, vendors: revision?.vendors ?? [], source, fields: event.evidence?.fields ?? [],
      ...(critical && { critical: true }),
      ...(listing?.action && { action: listing.action }),
      ...(advice && { guidance: advice }),
      ...(listing?.due && { due: listing.due }),
    };
  }
}
