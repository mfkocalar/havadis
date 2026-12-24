import { hash as digest } from "node:crypto";
import { clean, cnaOf, isObj, own, type ParsedRecord } from "./record.ts";
import { isSafeUrl } from "./row.ts";
import { cveOrgUrl } from "./view.ts";

const fields = ["title", "descriptions", "metrics", "affected", "solutions", "workarounds"] as const;
type Field = typeof fields[number];
type Hashes = Partial<Record<Field | "references", string>>;
export type Revision = { id: string; updated: number; withdrawn: boolean; source: string; hashes: Hashes };
export type RevisionChange = {
  version: 1;
  id: string;
  kind: "mitigation" | "correction" | "withdrawn";
  fields: (Field | "state")[];
  source: string;
  fact: string;
};

// Only a caller that verified an explicit withdrawal from the authority may supply this.
// Never derive it from a tag, a missing record or free text in a CVE.
type ConfirmedWithdrawal = { state: "WITHDRAWN"; id: string; dateUpdated: number; source: string };
type Result = { state: Revision | null; change: RevisionChange | null };
type Obj = Record<string, unknown>;
const hash = (value: unknown) => digest("sha256", JSON.stringify(value)).slice(0, 24);
const unique = (items: string[]) => [...new Set(items)].sort();
const objects = (v: unknown): Obj[] | null =>
  v === undefined ? [] : Array.isArray(v) && v.every(isObj) ? v : null;

const validStatus = (v: unknown) => v === "affected" || v === "unaffected" || v === "unknown";

function english(items: Obj[]): string[] {
  return unique(items.filter(x => /^en(-|$)/i.test(clean(own(x, "lang")))).map(x => clean(own(x, "value"))).filter(Boolean));
}

// Keep the entire version set, including exclusive vs inclusive limits and status transitions.
function ranges(items: Obj[]): string[] | null {
  const products: string[] = [];
  for (const item of items) {
    const versions = objects(own(item, "versions"));
    const platforms = own(item, "platforms") ?? [];
    if (!versions || !Array.isArray(platforms) || !platforms.every(x => typeof x === "string")) return null;
    const product = clean(own(item, "product")) || clean(own(item, "packageName"));
    const status = own(item, "defaultStatus");
    if (!product || (status !== undefined && !validStatus(status)) || (!versions.length && !status)) return null;
    const entries: string[] = [];
    for (const v of versions) {
      const changes = objects(own(v, "changes"));
      const version = clean(own(v, "version"));
      const status = own(v, "status");
      if (!changes || !version || !validStatus(status)) return null;
      if (changes.some(c => !clean(own(c, "at")) || !validStatus(own(c, "status")))) return null;
      if (["lessThan", "lessThanOrEqual", "versionType"].some(k => Object.hasOwn(v, k) && !clean(own(v, k)))) return null;
      entries.push(JSON.stringify([
        version, clean(own(v, "versionType")), status, clean(own(v, "lessThan")), clean(own(v, "lessThanOrEqual")),
        unique(changes.map(c => JSON.stringify([clean(own(c, "at")), clean(own(c, "status"))]))),
      ]));
    }
    products.push(JSON.stringify([
      clean(own(item, "vendor")), product, status, unique(platforms.map(clean)), unique(entries),
    ]));
  }
  return unique(products);
}

function scores(metrics: Obj[], org: string): string[] | null {
  const values: string[] = [];
  for (const item of metrics) {
    for (const version of ["2.0", "3.0", "3.1", "4.0"]) {
      const metric = own(item, "cvssV" + version.replace(".", "_"));
      if (metric === undefined) continue;
      if (!isObj(metric) || own(metric, "version") !== version) return null;
      const score = own(metric, "baseScore");
      if (typeof score !== "number" || !Number.isFinite(score) || score < 0 || score > 10) return null;
      values.push(JSON.stringify([org, version, score]));
    }
  }
  return unique(values);
}

function published(rec: ParsedRecord, previous: Revision | null, fallback: string): Revision | null {
  const cna = cnaOf(rec.json);
  if (!cna) return null;
  const descriptions = objects(own(cna, "descriptions"));
  const solutions = objects(own(cna, "solutions"));
  const workarounds = objects(own(cna, "workarounds"));
  const metrics = objects(own(cna, "metrics"));
  const affected = objects(own(cna, "affected"));
  const refs = objects(own(cna, "references"));
  if (!descriptions || !solutions || !workarounds || !metrics || !affected || !refs) return null;
  const products = ranges(affected);
  const cvss = scores(metrics, rec.assignerOrgId);
  if (!products || !cvss || (Object.hasOwn(cna, "title") && typeof own(cna, "title") !== "string")) return null;
  for (const list of [descriptions, solutions, workarounds]) {
    if (list.some(x => !clean(own(x, "lang")) || !clean(own(x, "value")))) return null;
  }
  const values = {
    title: clean(own(cna, "title")), descriptions: english(descriptions), metrics: cvss,
    affected: products, solutions: english(solutions), workarounds: english(workarounds),
  };
  if (!fields.some(k => values[k].length)) return null;

  // Omission is not a retraction. Keep the last known comparison value through partial reads.
  const hashes = { ...previous?.hashes };
  for (const key of fields) if (values[key].length) hashes[key] = hash(values[key]);
  const links: string[] = [];
  const evidence: string[] = [];
  for (const ref of refs) {
    const url = own(ref, "url");
    if (!isSafeUrl(url)) continue;
    const tags = own(ref, "tags");
    const labels = Array.isArray(tags) ? unique(tags.map(clean)) : [];
    links.push(JSON.stringify([url, labels]));
    if (labels.includes("vendor-advisory") || labels.includes("patch")) evidence.push(url);
  }
  hashes.references = hash(unique(links));
  return { id: rec.id, updated: rec.dateUpdated!, withdrawn: false, hashes, source: evidence.sort()[0] ?? fallback };
}

/** Compare before row truncation. A changed display hash alone is insufficient evidence of a CNA edit. */
export function compareRevision(previous: Revision | null, next: ParsedRecord | ConfirmedWithdrawal | null): Result {
  const unchanged = { state: previous, change: null };
  if (!next || next.dateUpdated === null || !Number.isSafeInteger(next.dateUpdated) || next.dateUpdated < 0) return unchanged;
  if (previous && (previous.id !== next.id || next.dateUpdated <= previous.updated)) return unchanged;
  const fallback = cveOrgUrl(next.id);
  if (!fallback) return unchanged;
  const id = next.id;
  if (next.state !== "PUBLISHED") {
    const source = next.state === "WITHDRAWN" ? next.source : fallback;
    if (!isSafeUrl(source)) return unchanged;
    const state = { id, updated: next.dateUpdated, withdrawn: true, source, hashes: {} };
    if (!previous || previous.withdrawn) return { state, change: null };
    return { state, change: { version: 1, id, kind: "withdrawn", fields: ["state"], source, fact: hash([id, "withdrawn"]) } };
  }
  const state = published(next, previous, fallback);
  if (!state) return unchanged;
  if (!previous || previous.withdrawn) return { state, change: null };
  const changed = fields.filter(k => state.hashes[k] !== previous.hashes[k]);
  if (!changed.length) return { state, change: null };
  const mitigation = changed.some(k => k === "solutions" || k === "workarounds" || k === "affected");
  const kind = mitigation ? "mitigation" : "correction";
  const fact = hash([id, kind, changed.map(k => [k, state.hashes[k]])]);
  return { state, change: { version: 1, id, kind, fields: changed, source: state.source, fact } };
}
