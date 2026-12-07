import { test } from "node:test";
import assert from "node:assert/strict";
import { ssvcRecord } from "../../../test/fixtures/enrichmentServer.ts";
import {
  CISA_ADP_ORG_ID,
  SSVC_CONCURRENCY,
  SSVC_MAX_LOOKUPS,
  SSVC_TIMEOUT_MS,
  SSVC_TOTAL_BUDGET_MS,
} from "./config.ts";
import { cveRecordUrl, isCacheableSsvc, isDneBody, parseSsvcRecord } from "./ssvc.ts";

/**
 * Hermetic tests for the SSVC record parser (ENR-06, ENR-07, D-10). The
 * request, the pool and the KV records live in cveRecord.test.ts.
 */

const ID = "CVE-2024-3400";

test("cveRecordUrl: joins an injected base, a slash and the ID", () => {
  assert.equal(cveRecordUrl(ID, "http://127.0.0.1:1/ssvc-ok"), `http://127.0.0.1:1/ssvc-ok/${ID}`);
});

test("isCacheableSsvc: accepts only not-assessed and a fully valid assessed object", () => {
  assert.equal(isCacheableSsvc({ state: "not-assessed" }), true);
  assert.equal(
    isCacheableSsvc({ state: "assessed", exploitation: "none", automatable: "yes", technicalImpact: "total" }),
    true
  );
  for (const bad of [
    null,
    undefined,
    "assessed",
    [],
    { state: "skipped" },
    { state: "unavailable" },
    { state: "assessed" },
    { state: "assessed", exploitation: "widespread", automatable: "yes", technicalImpact: "total" },
    { state: "assessed", exploitation: "none", automatable: "maybe", technicalImpact: "total" },
    { state: "assessed", exploitation: "none", automatable: "yes", technicalImpact: "huge" },
  ]) {
    assert.equal(isCacheableSsvc(bad), false);
  }
});

// ---- Task 3: the fail-closed parser table, the DNE rule and the fixture routes ----

type Content = { id: unknown; version: unknown; options: unknown };
type Container = { providerMetadata: { orgId: unknown }; metrics: unknown };
type Rec = { cveMetadata: unknown; containers: unknown };

/** A fresh deep copy of the assessed-active fixture record, safe to mutate. */
const fresh = (): Rec => JSON.parse(JSON.stringify(ssvcRecord(ID, "active"))) as Rec;
const adpOf = (r: Rec): Container[] => (r.containers as { adp: Container[] }).adp;
const metricsOf = (r: Rec) => adpOf(r)[0].metrics as Array<{ other: { type: string; content: Content } }>;
const contentOf = (r: Rec): Content => metricsOf(r)[0].other.content;
const optionsOf = (r: Rec): unknown[] => contentOf(r).options as unknown[];

const UNAVAILABLE = { state: "unavailable" };
const unavailable = (r: unknown) => assert.deepStrictEqual(parseSsvcRecord(r, ID), UNAVAILABLE);

test("parseSsvcRecord: a non-object body is unavailable", () => {
  for (const body of [null, undefined, "x", 7, true, []]) unavailable(body);
});

test("parseSsvcRecord: a missing cveMetadata is unavailable", () => {
  const r = fresh() as Partial<Rec>;
  delete r.cveMetadata;
  unavailable(r);
});

test("parseSsvcRecord: a wrong cveMetadata.cveId is unavailable", () => {
  const r = fresh();
  r.cveMetadata = { cveId: "CVE-2024-9999" };
  unavailable(r);
});

test("parseSsvcRecord: containers that are not an object are unavailable", () => {
  for (const containers of ["x", 1, null, []]) {
    const r = fresh();
    r.containers = containers;
    unavailable(r);
  }
});

test("parseSsvcRecord: adp that is not an array is unavailable", () => {
  const r = fresh();
  (r.containers as { adp: unknown }).adp = { providerMetadata: { orgId: CISA_ADP_ORG_ID } };
  unavailable(r);
});

test("parseSsvcRecord: two CISA-ADP containers are unavailable", () => {
  const r = fresh();
  adpOf(r).push(JSON.parse(JSON.stringify(adpOf(r)[0])) as Container);
  unavailable(r);
});

test("parseSsvcRecord: a CISA-ADP container without a metrics array is unavailable", () => {
  const r = fresh();
  adpOf(r)[0].metrics = "x";
  unavailable(r);
});

test("parseSsvcRecord: a CISA-ADP container with no ssvc metric is unavailable", () => {
  const r = fresh();
  adpOf(r)[0].metrics = [{ other: { type: "kev", content: { dateAdded: "2024-04-12" } } }];
  unavailable(r);
});

test("parseSsvcRecord: two ssvc metrics are unavailable", () => {
  const r = fresh();
  const metrics = metricsOf(r);
  metrics.push(JSON.parse(JSON.stringify(metrics[0])) as (typeof metrics)[number]);
  unavailable(r);
});

test("parseSsvcRecord: an ssvc content.id that differs from the requested ID is unavailable", () => {
  const r = fresh();
  contentOf(r).id = "CVE-2024-9999";
  unavailable(r);
});

test("parseSsvcRecord: version 3.0.0 is unavailable", () => {
  const r = fresh();
  contentOf(r).version = "3.0.0";
  unavailable(r);
});

test("parseSsvcRecord: a version that is not a string, or has no patch, is unavailable", () => {
  for (const version of [2, null, undefined, "2.0", "v2.0.3", "2.0.3-beta"]) {
    const r = fresh();
    contentOf(r).version = version;
    unavailable(r);
  }
});

test("parseSsvcRecord: options that are not an array are unavailable", () => {
  const r = fresh();
  contentOf(r).options = { Exploitation: "active", Automatable: "yes", "Technical Impact": "total" };
  unavailable(r);
});

test("parseSsvcRecord: an option with two keys is unavailable", () => {
  const r = fresh();
  optionsOf(r)[0] = { Exploitation: "active", Automatable: "yes" };
  unavailable(r);
});

test("parseSsvcRecord: a non-string option value is unavailable", () => {
  for (const value of [1, null, true, ["active"], { v: "active" }]) {
    const r = fresh();
    optionsOf(r)[0] = { Exploitation: value };
    unavailable(r);
  }
});

test("parseSsvcRecord: a duplicate Exploitation option is unavailable", () => {
  const r = fresh();
  optionsOf(r).push({ Exploitation: "none" });
  unavailable(r);
});

test("parseSsvcRecord: an extra option key is unavailable", () => {
  const r = fresh();
  optionsOf(r).push({ Mission: "essential" });
  unavailable(r);
});

test("parseSsvcRecord: a missing Technical Impact option is unavailable", () => {
  const renamed = fresh();
  optionsOf(renamed)[2] = { "Mission Prevalence": "minimal" };
  unavailable(renamed);
  const two = fresh();
  optionsOf(two).pop();
  unavailable(two);
});

test("parseSsvcRecord: an unknown Exploitation word is unavailable and never none", () => {
  for (const word of ["widespread", "ACTIVE", "None", "", "unknown"]) {
    const r = fresh();
    optionsOf(r)[0] = { Exploitation: word };
    unavailable(r);
  }
});

test("parseSsvcRecord: an unknown Automatable or Technical Impact word is unavailable", () => {
  const a = fresh();
  optionsOf(a)[1] = { Automatable: "maybe" };
  unavailable(a);
  const t = fresh();
  optionsOf(t)[2] = { "Technical Impact": "huge" };
  unavailable(t);
});

test("parseSsvcRecord: a __proto__ option key is unavailable and leaves Object.prototype untouched", () => {
  const extra = fresh();
  optionsOf(extra).push(JSON.parse('{"__proto__":"none"}'));
  unavailable(extra);

  const replaced = fresh();
  optionsOf(replaced)[0] = JSON.parse('{"__proto__":"none"}');
  unavailable(replaced);

  const nested = fresh();
  optionsOf(nested)[0] = JSON.parse('{"__proto__":{"polluted":true}}');
  unavailable(nested);

  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(({} as Record<string, unknown>).Exploitation, undefined);
  assert.deepStrictEqual(Object.keys(Object.prototype), []);
});

test("parseSsvcRecord: an assessed record is a fresh literal on Object.prototype with the scalars copied", () => {
  const r = fresh();
  const result = parseSsvcRecord(r, ID);
  assert.equal(Object.getPrototypeOf(result), Object.prototype);
  assert.deepStrictEqual(Object.keys(result).sort(), ["automatable", "exploitation", "state", "technicalImpact"]);
  optionsOf(r)[0] = { Exploitation: "none" };
  assert.equal((result as { exploitation: string }).exploitation, "active", "the result shares nothing with the record");
});

test("parseSsvcRecord: active, poc and none are assessed with automatable and technicalImpact copied", () => {
  for (const exploitation of ["active", "poc", "none"] as const) {
    assert.deepStrictEqual(parseSsvcRecord(ssvcRecord(ID, exploitation), ID), {
      state: "assessed",
      exploitation,
      automatable: "yes",
      technicalImpact: "total",
    });
  }
  const r = fresh();
  optionsOf(r)[1] = { Automatable: "no" };
  optionsOf(r)[2] = { "Technical Impact": "partial" };
  assert.deepStrictEqual(parseSsvcRecord(r, ID), {
    state: "assessed",
    exploitation: "active",
    automatable: "no",
    technicalImpact: "partial",
  });
});

test("parseSsvcRecord: option order does not matter", () => {
  const r = fresh();
  const [e, a, t] = optionsOf(r);
  contentOf(r).options = [t, e, a];
  assert.equal((parseSsvcRecord(r, ID) as { state: string }).state, "assessed");
});

test("parseSsvcRecord: a record with no adp key is not-assessed", () => {
  assert.deepStrictEqual(parseSsvcRecord(ssvcRecord(ID, null), ID), { state: "not-assessed" });
});

test("parseSsvcRecord: an adp array without the CISA org id is not-assessed, whatever the display name", () => {
  const r = fresh();
  adpOf(r).shift();
  assert.deepStrictEqual(parseSsvcRecord(r, ID), { state: "not-assessed" });
  const lookalike = fresh();
  adpOf(lookalike)[0].providerMetadata.orgId = "00000000-0000-0000-0000-000000000000";
  assert.deepStrictEqual(parseSsvcRecord(lookalike, ID), { state: "not-assessed" });
});

test("parseSsvcRecord: a REJECTED record without adp is not-assessed", () => {
  const rejected = { dataType: "CVE_RECORD", cveMetadata: { cveId: ID, state: "REJECTED" }, containers: { cna: {} } };
  assert.deepStrictEqual(parseSsvcRecord(rejected, ID), { state: "not-assessed" });
});

test("isDneBody: only an object whose own error field is CVE_RECORD_DNE", () => {
  assert.equal(isDneBody({ error: "CVE_RECORD_DNE", message: "x" }), true);
  assert.equal(isDneBody({ error: "NOT_FOUND" }), false);
  assert.equal(isDneBody({ message: "CVE_RECORD_DNE" }), false);
  assert.equal(isDneBody(["CVE_RECORD_DNE"]), false);
  assert.equal(isDneBody("CVE_RECORD_DNE"), false);
  assert.equal(isDneBody(null), false);
  assert.equal(isDneBody(Object.create({ error: "CVE_RECORD_DNE" })), false);
});

test("config bounds: budget at least the per-lookup timeout, concurrency within the cap", () => {
  assert.ok(SSVC_TOTAL_BUDGET_MS >= SSVC_TIMEOUT_MS, "the total budget covers one lookup");
  assert.ok(SSVC_CONCURRENCY >= 1 && SSVC_CONCURRENCY <= SSVC_MAX_LOOKUPS, `SSVC_CONCURRENCY ${SSVC_CONCURRENCY}`);
});
