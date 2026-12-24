import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRecord } from "./record.ts";
import { compareRevision } from "./changes.ts";

const id = "CVE-2026-1000";
const source = "https://vendor.example/advisory";
const en = (value: string) => ({ lang: "en", value });
const score = (baseScore: number) => ({ cvssV3_1: { version: "3.1", baseScore } });
const affected = (limit: string) => ({
  vendor: "Example", product: "Server",
  versions: [{ status: "affected", version: "1", lessThan: limit }],
});
function observation(day: number, fields: Record<string, unknown> = {}, meta = {}, adp: unknown[] = []) {
  return parseRecord({
    cveMetadata: { cveId: id, assignerOrgId: "example", state: "PUBLISHED", dateUpdated: `2026-12-${day}T08:00:00Z`, ...meta },
    containers: { cna: { title: "Server issue", descriptions: [en("Original text")], affected: [affected("2")],
      metrics: [score(7)], references: [{ url: source, tags: ["vendor-advisory"] }], ...fields }, adp },
  })!;
}
const first = observation(10);
const baseline = compareRevision(null, first).state!;
const compare = (fields: Record<string, unknown>) => compareRevision(baseline, observation(11, fields));

test("first observation, missing data, malformed records and stale catch-ups do not emit or overwrite", () => {
  assert.ok(baseline);
  assert.equal(compareRevision(null, first).change, null);
  for (const next of [null, first, observation(9, { title: "Old" }), observation(12, {}, { dateUpdated: "bad" }),
    observation(12, {}, { cveId: "CVE-2026-2000" }), observation(11, { affected: [null] })]) {
    assert.deepEqual(compareRevision(baseline, next), { state: baseline, change: null });
  }
  assert.equal(compareRevision(baseline, observation(12)).change, null);
});

test("CNA solution, workaround and range changes take precedence over a simultaneous correction", () => {
  for (const key of ["solutions", "workarounds"]) {
    const { state, change } = compare({ [key]: [en("Vendor guidance")], title: "Corrected" });
    assert.equal(change?.kind, "mitigation");
    assert.deepEqual(change.fields, ["title", key]);
    assert.equal(change.source, source);
    assert.equal(change.version, 1);
    assert.equal(change.id, id);
    assert.equal(JSON.stringify(state).includes("Vendor guidance"), false);
    assert.equal(compareRevision(state, observation(12, { title: "Corrected" })).change, null);
    assert.equal(compareRevision(state, observation(13, { title: "Corrected", [key]: [en("New guidance")] })).change?.kind, "mitigation");
  }
  const range = compare({ affected: [affected("3")] }).change;
  assert.equal(range?.kind, "mitigation");
  assert.deepEqual(range.fields, ["affected"]);
});

test("compare all products before the display cap, ignoring set and key order", () => {
  const products = Array.from({ length: 7 }, (_, i) => ({ ...affected("2"), product: String(i) }));
  const prior = compareRevision(null, observation(10, { affected: products })).state;
  assert.equal(compareRevision(prior, observation(11, { affected: [...products].reverse() })).change, null);
  products[6].versions[0].lessThan = "3";
  assert.equal(compareRevision(prior, observation(11, { affected: products })).change?.kind, "mitigation");
});

test("English text and CNA base scores are corrections, including a change to a secondary CVSS version", () => {
  for (const fields of [{ title: "Renamed" }, { descriptions: [en("Revised")] }, { metrics: [score(8)] }]) {
    assert.equal(compare(fields).change?.kind, "correction");
  }
  const v4 = { cvssV4_0: { version: "4.0", baseScore: 8 } };
  const prior = compare({ metrics: [v4, score(7)] }).state;
  assert.equal(compareRevision(prior, observation(12, { metrics: [score(8), v4] })).change?.kind, "correction");
});

test("metadata, translations, duplicate text, ADP scores, service tags and temporal metrics alone stay quiet", () => {
  const next = observation(11, {
    title: " Server  issue ", descriptions: [{ lang: "EN-us", value: "Original text" }, en("Original\ntext"), { lang: "fr", value: "Autre" }],
    providerMetadata: { dateUpdated: "2026-12-10" }, tags: ["exclusively-hosted-service"],
    metrics: [{ cvssV3_1: { ...score(7).cvssV3_1, vectorString: "CVSS:3.1/E:U" } }],
  }, {}, [{ metrics: [score(10)] }]);
  assert.equal(compareRevision(baseline, next).change, null);
});

test("reference-only updates refresh evidence, never announce a fix or change fact identity", () => {
  const replacement = [{ url: source + "/new", tags: ["patch"] }];
  const { state, change } = compare({ references: replacement });
  assert.equal(change, null);
  assert.notEqual(state?.hashes.references, baseline.hashes.references);
  assert.equal(state?.source, replacement[0].url);
  const a = compareRevision(state, observation(12, { title: "New", references: replacement }));
  const b = compare({ title: "New" });
  assert.ok(a.change?.fact);
  assert.equal(a.change.fact, b.change?.fact);
  assert.equal(compareRevision(a.state, observation(13, { title: "New" })).change, null);
  assert.equal(compare({ title: "New", references: [{ url: "javascript:alert(1)", tags: ["patch"] }] }).change?.source,
    "https://www.cve.org/CVERecord?id=" + id);
});

test("only explicit sourced withdrawal or REJECTED withdraws a published record, once", () => {
  const rejected = observation(11, {}, { state: "REJECTED" });
  const result = compareRevision(baseline, rejected);
  assert.equal(result.change?.kind, "withdrawn");
  assert.equal(result.change.source, "https://www.cve.org/CVERecord?id=" + id);
  assert.equal(compareRevision(null, rejected).change, null);
  assert.equal(compareRevision(result.state, observation(12, {}, { state: "REJECTED" })).change, null);
  const notice = { state: "WITHDRAWN" as const, id, dateUpdated: rejected.dateUpdated!, source };
  assert.equal(compareRevision(baseline, notice).change?.source, source);
  assert.equal(compareRevision(baseline, { ...notice, source: "javascript:alert(1)" }).change, null);
  assert.equal(compareRevision(baseline, { ...notice, id: "CVE-2026-2222" }).change, null);
  assert.equal(compare({ references: [], tags: ["withdrawn"] }).change, null);
});

test("malformed fields do not replace known evidence or block a valid older catch-up", () => {
  for (const fields of [
    { solutions: [{ lang: "en", value: 42 }] },
    { title: ["wrong type"] },
    { affected: [{ ...affected("2"), versions: [{ status: "invalid", version: "2" }] }] },
    { affected: [{ ...affected("2"), versions: [{ status: "affected", version: "1", lessThan: 2 }] }] },
    { metrics: [score(11)] },
  ]) {
    const bad = compare(fields);
    assert.deepEqual(bad, { state: baseline, change: null });
    assert.equal(compareRevision(bad.state, observation(11, { title: "Fixed" })).change?.kind, "correction");
  }
});

test("reordered ranges and changes do not alter identity, inclusive limits and status updates do", () => {
  const versions = [{ version: "1", status: "affected", lessThan: "2",
    changes: [{ at: "1.1", status: "unaffected" }, { at: "1.2", status: "affected" }] },
    { version: "3", status: "unaffected", lessThan: "4", changes: [] }];
  const revision = () => observation(12, { affected: [{ ...affected("2"), versions }] });
  const old = compareRevision(null, revision()).state;
  versions[0].changes.reverse();
  versions.reverse();
  const newer = () => ({ ...revision(), dateUpdated: old!.updated + 1 });
  assert.equal(compareRevision(old, newer()).change, null);
  versions[1].changes[0].status = "unknown";
  assert.equal(compareRevision(old, newer()).change?.kind, "mitigation");
  const inclusive = { status: "affected", version: "1", lessThanOrEqual: "2" };
  assert.equal(compare({ affected: [{ ...affected("2"), versions: [inclusive] }] }).change?.kind, "mitigation");
});
