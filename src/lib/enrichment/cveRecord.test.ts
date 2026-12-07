import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { cvssMetric, ssvcRecord } from "../../../test/fixtures/enrichmentServer.ts";
import { parseBudgetLine } from "../budgetLine.ts";
import {
  KV_CVE_CHECK_KEY,
  KV_EPSS_CHECK_KEY,
  KV_KEV_CHECK_KEY,
  KV_KEV_KEY,
  createStore,
  kvCveKey,
  type KvClient,
} from "../state/kv.ts";
import { serializeCheckRecord } from "../state/store.ts";
import { SSVC_RECORD_URL_BASE } from "./config.ts";
import { parseStoredCveRecord } from "./cveRecord.ts";
import { loadSignals } from "./signals.ts";

/**
 * CVE record lookups (ENR-12, ENR-13): SSVC and CVSS from one record per CVE,
 * kept in KV. No network, no clock: `now` is explicit, the fetcher is a stub.
 */

const NOW = Date.parse("2026-12-07T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const PROD = { VERCEL_ENV: "production", KV_REST_API_URL: "https://kv.invalid", KV_REST_API_TOKEN: "t-rw" };

function fakeClient(seed: Record<string, string> = {}) {
  const strings = new Map(Object.entries(seed));
  const calls: { op: "mget" | "mset"; arg: unknown }[] = [];
  const client: KvClient = {
    async hgetall() {
      throw new Error("hgetall is not used by the signal loaders");
    },
    async mget(...keys) {
      calls.push({ op: "mget", arg: keys });
      return keys.map((k) => strings.get(k) ?? null);
    },
    async hset() {
      throw new Error("hset is not used by the signal loaders");
    },
    async mset(entries) {
      calls.push({ op: "mset", arg: entries });
      for (const [k, v] of Object.entries(entries)) strings.set(k, v);
      return "OK";
    },
  };
  return { client, strings, calls, count: (op: "mget" | "mset") => calls.filter((c) => c.op === op).length };
}

const quietChk = (): string => serializeCheckRecord({ v: 1, checkedAt: NOW - HOUR, nextAt: NOW + HOUR });

const kevSeed = (ids: Record<string, string>): Record<string, string> => ({
  [KV_KEV_KEY]: JSON.stringify({
    v: 1,
    lastModified: null,
    map: {
      version: 1,
      fetchedAt: new Date(NOW - HOUR).toISOString(),
      catalogVersion: "2026.12.05",
      entries: Object.fromEntries(Object.entries(ids).map(([id, added]) => [id, { added, due: "2026-12-30", ransomware: false }])),
    },
  }),
  [KV_KEV_CHECK_KEY]: quietChk(),
  [KV_EPSS_CHECK_KEY]: quietChk(),
});

test("tracer: one record request answers SSVC and CVSS for a KEV-listed CVE, stored in KV under prod:v1:cve:<ID>", async () => {
  const lines: string[] = [];
  mock.method(console, "info", (line: string) => lines.push(line));
  const id = "CVE-2026-0001";
  const record = ssvcRecord(id, "active", { cna: [cvssMetric("cvssV3_1", "3.1", 9.8)] });
  const fake = fakeClient(kevSeed({ [id]: "2026-12-01" }));
  const urls: string[] = [];
  const fetcher = async (url: string) => {
    urls.push(url);
    return new Response(JSON.stringify(record), { status: 200 });
  };

  const snap = await loadSignals([id], createStore(PROD, () => fake.client), NOW, { fetcher: fetcher as never });

  assert.deepEqual(urls, [`${SSVC_RECORD_URL_BASE}/${id}`], "one request, to the CVE Program API, none to NVD");
  assert.equal(snap.byCve[id].kev.state, "listed", "a KEV-listed CVE is looked up too (D-32)");
  assert.deepEqual(snap.byCve[id].cvss, { state: "scored", score: 9.8, source: "CNA", version: "3.1" });
  assert.deepEqual(snap.byCve[id].ssvc, { state: "assessed", exploitation: "active", automatable: "yes", technicalImpact: "total" });
  assert.deepEqual(snap.health.ssvc, { status: "ok", requested: 1, unavailable: 0 });

  assert.equal(fake.count("mget"), 1);
  assert.deepEqual(fake.calls.find((c) => c.op === "mget")?.arg, [
    "prod:v1:kev",
    "prod:v1:kev:chk",
    "prod:v1:epss",
    "prod:v1:epss:chk",
    KV_CVE_CHECK_KEY,
    kvCveKey(id),
  ]);
  assert.equal(fake.count("mset"), 1);
  const written = fake.calls.find((c) => c.op === "mset")?.arg as Record<string, string>;
  assert.deepEqual(Object.keys(written), ["prod:v1:cve:CVE-2026-0001"]);
  assert.deepEqual(parseStoredCveRecord(written[kvCveKey(id)]), {
    v: 1,
    fetchedAt: NOW,
    ssvc: { state: "assessed", exploitation: "active", automatable: "yes", technicalImpact: "total" },
    cvss: { state: "scored", score: 9.8, source: "CNA", version: "3.1" },
  });

  const budget = lines.map(parseBudgetLine).filter((l) => l !== null && l.p === "cve");
  assert.equal(budget.length, 1, "one aggregated cve budget line");
  assert.equal(budget[0]?.n, 1);
  assert.equal(budget[0]?.rcW, 0, "no Runtime Cache write");
  assert.ok((budget[0]?.bytes ?? 0) > 0);
});
