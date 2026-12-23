import { test } from "node:test";
import assert from "node:assert/strict";
import { strToU8, zipSync } from "fflate";
import { NULL_STORE, type Store } from "../state/store.ts";
import { memoryStore } from "../../../test/fixtures/memoryStore.ts";
import { KV_CVE_CURSOR_KEY, kvCveDayKey } from "../state/kv.ts";
import { collectCves, parseCursor } from "./collect.ts";
import { parseDayBlob } from "./record.ts";
import { VENDOR_ORGS } from "./vendorOrgs.data.ts";
import type { fetchWithValidatedRedirect } from "../pipeline/fetchWithValidatedRedirect.ts";

// A fresh in-memory store per use: the collector reads its cursor first, and the null store has none.
const writable = (): Store => memoryStore().store;
// 2026-12-23T15:25:00Z: the newest expected hour is 15:00Z.
const NOW = Date.UTC(2026, 11, 23, 15, 25);
const ASSET_URL = "https://release-assets.githubusercontent.com/github-production-release-asset/x?sig=SECRET&jwt=SECRET";

function zipOf(names: string[]): Uint8Array {
  return zipSync(Object.fromEntries(names.map((n) => [n, strToU8(`{"cveMetadata":{"cveId":"${n}"}}`)])));
}

test("tracer: one regeneration reads the newest hourly zip through the allowlisted redirect and logs two closed lines", async (t) => {
  const urls: string[] = [];
  const zip = zipOf(["deltaCves/CVE-2099-0001.json", "deltaCves/CVE-2099-0002.json"]);
  let call = 0;
  t.mock.method(globalThis, "fetch", async (input: string | URL) => {
    urls.push(String(input));
    return call++ === 0
      ? new Response(null, { status: 302, headers: { location: ASSET_URL } })
      : new Response(Buffer.from(zip), { status: 200 });
  });
  const lines: string[] = [];
  await collectCves(writable(), NOW, { emit: (l) => lines.push(l) });

  assert.equal(urls.length, 2);
  assert.ok(
    urls[0].startsWith("https://github.com/CVEProject/cvelistV5/releases/download/cve_2026-12-23_1500Z/"),
    "first request is the github.com release URL"
  );
  assert.ok(urls[1].startsWith("https://release-assets.githubusercontent.com/"), "second request is the asset host");

  const budget = lines.filter((l) => l.startsWith("budget "));
  assert.equal(budget.length, 1);
  const b = JSON.parse(budget[0].slice(7)) as { p: string; ok: number; n: number };
  assert.deepEqual([b.p, b.ok, b.n], ["vcve", 1, 2]);

  const diag = lines.filter((l) => l.startsWith("vcve "));
  assert.equal(diag.length, 1);
  const d = JSON.parse(diag[0].slice(5)) as { fail: string; entries: number };
  assert.deepEqual([d.fail, d.entries], ["none", 2]);

  assert.equal(lines.length, 2);
  for (const l of lines) assert.doesNotMatch(l, /SECRET|https:\/\/|sig=/, "no URL or signature in a log line");
});

// --- closed outcomes, with an injected fetcher ------------------------------------

type Fetcher = typeof fetchWithValidatedRedirect;
const DIAG_KEYS = ["kind", "hour", "ageMin", "http", "fail", "entries", "bytes"];
const ONE_ZIP = () => Buffer.from(zipOf(["deltaCves/CVE-2099-0001.json"]));

async function run(
  responses: Array<() => Response | Promise<never>>,
  over: { store?: Store; env?: Record<string, string | undefined> } = {}
) {
  const urls: string[] = [];
  const fetcher = (async (url: string) => {
    urls.push(url);
    return responses[Math.min(urls.length - 1, responses.length - 1)]();
  }) as Fetcher;
  const lines: string[] = [];
  await collectCves(over.store ?? writable(), NOW, { fetcher, env: over.env ?? {}, emit: (l) => lines.push(l) });
  const budget = lines.filter((l) => l.startsWith("budget ")).map((l) => JSON.parse(l.slice(7)) as Record<string, number | string>);
  const diag = lines.filter((l) => l.startsWith("vcve ")).map((l) => JSON.parse(l.slice(5)) as Record<string, number | string>);
  for (const l of lines) assert.doesNotMatch(l, /https?:|sig=|jwt=|Rejected/, "no URL, signature or error text in a log line");
  for (const d of diag) assert.deepEqual(Object.keys(d), DIAG_KEYS);
  return { urls, lines, budget, diag };
}

test("a store that is not writable outside preview makes no request and logs nothing", async () => {
  const r = await run([() => new Response(ONE_ZIP())], { store: NULL_STORE, env: {} });
  assert.deepEqual([r.urls.length, r.lines.length], [0, 0]);
});

test("a preview deployment reads even with a store that is not writable", async () => {
  const r = await run([() => new Response(ONE_ZIP())], { store: NULL_STORE, env: { VERCEL_ENV: "preview" } });
  assert.equal(r.urls.length, 1);
  assert.equal(r.diag[0].http, "ok");
});

test("a 404 for the newest hour falls back to the hour before, then stops", async () => {
  const r = await run([() => new Response(null, { status: 404 }), () => new Response(ONE_ZIP())]);
  assert.equal(r.urls.length, 2);
  assert.ok(r.urls[0].includes("cve_2026-12-23_1500Z") && r.urls[1].includes("cve_2026-12-23_1400Z"));
  assert.deepEqual([r.diag[0].http, r.diag[0].hour, r.diag[0].fail, r.diag[0].entries], ["ok", 14, "none", 1]);
});

test("both hours 404: two requests, a healthy budget line with n 0 and http 404", async () => {
  const r = await run([() => new Response(null, { status: 404 })]);
  assert.equal(r.urls.length, 2);
  assert.deepEqual([r.budget[0].ok, r.budget[0].n], [1, 0]);
  assert.deepEqual([r.diag[0].http, r.diag[0].fail], ["404", "none"]);
});

test("a failed read stops after one request, reports ok 0 and the failure kind", async () => {
  const r = await run([() => new Response("no", { status: 500 })]);
  assert.equal(r.urls.length, 1);
  assert.equal(r.budget[0].ok, 0);
  assert.deepEqual([r.diag[0].http, r.diag[0].fail], ["other", "http"]);
});

test("a rejected redirect is reported by kind only, never by its message", async () => {
  const r = await run([() => Promise.reject(new Error("Rejected redirect: host mismatch (https://x?sig=1 !== y)"))]);
  assert.equal(r.diag[0].fail, "redirect");
});

// --- preview-only probe tag (D-06) -------------------------------------------------

const EOD_TAG = "cve_2026-12-15_at_end_of_day";

test("probe: a preview with a valid tag reads exactly that release once and reports its kind", async () => {
  const r = await run([() => new Response(ONE_ZIP())], {
    store: NULL_STORE,
    env: { VERCEL_ENV: "preview", HAVADIS_CVE_PROBE_TAG: EOD_TAG },
  });
  assert.equal(r.urls.length, 1);
  assert.ok(r.urls[0].endsWith("/cve_2026-12-15_at_end_of_day/2026-12-15_delta_CVEs_at_end_of_day.zip"));
  assert.deepEqual([r.diag[0].kind, r.diag[0].hour, r.diag[0].http], ["eod", -1, "ok"]);
});

test("probe: the variable is ignored in production, even with a writable store", async () => {
  const r = await run([() => new Response(ONE_ZIP())], { env: { VERCEL_ENV: "production", HAVADIS_CVE_PROBE_TAG: EOD_TAG } });
  assert.ok(r.urls[0].includes("cve_2026-12-23_1500Z"));
  assert.equal(r.diag[0].kind, "hour");
});

test("probe: a preview ignores a traversal path or an absolute URL and falls back to hourly tags", async () => {
  for (const bad of [`${EOD_TAG}/../../x`, "https://evil.test/x"]) {
    const r = await run([() => new Response(ONE_ZIP())], {
      store: NULL_STORE,
      env: { VERCEL_ENV: "preview", HAVADIS_CVE_PROBE_TAG: bad },
    });
    assert.ok(r.urls[0].includes("cve_2026-12-23_1500Z"), bad);
    assert.ok(r.urls.every((u) => !u.includes("evil")), bad);
  }
});

test("probe: a preview never writes to a store, even a writable one", async () => {
  const mem = memoryStore();
  await run([() => new Response(ONE_ZIP())], { store: mem.store, env: { VERCEL_ENV: "preview", HAVADIS_CVE_PROBE_TAG: EOD_TAG } });
  assert.deepEqual(mem.calls, []);
  assert.equal(mem.kv.size, 0);
});

// --- rows and the cursor (CVE-06, D-23) ---------------------------------------------------

const MICROSOFT_ORG = VENDOR_ORGS.find(([, name]) => name === "microsoft")![0];
const iso = (ms: number) => new Date(ms).toISOString();

/** A cvelistV5 record in the real shape; `over` replaces top-level container fields. */
function record(id: string, published: number, over: { cna?: Record<string, unknown>; meta?: Record<string, unknown> } = {}) {
  return {
    dataType: "CVE_RECORD",
    dataVersion: "5.1",
    cveMetadata: {
      cveId: id,
      assignerOrgId: MICROSOFT_ORG,
      assignerShortName: "microsoft",
      state: "PUBLISHED",
      datePublished: iso(published),
      dateUpdated: iso(published),
      ...over.meta,
    },
    containers: {
      cna: {
        providerMetadata: { orgId: MICROSOFT_ORG, shortName: "microsoft", dateUpdated: iso(published) },
        title: `Title of ${id}`,
        affected: [{ vendor: "Microsoft", product: "Windows", versions: [{ version: "1.0", lessThan: "2.0", status: "affected" }] }],
        ...over.cna,
      },
    },
  };
}

function zipRecords(records: Array<{ cveMetadata: { cveId: string } }>): Uint8Array {
  return zipSync(Object.fromEntries(records.map((r) => [`deltaCves/${r.cveMetadata.cveId}.json`, strToU8(JSON.stringify(r))])));
}

/** Serves one zip per release tag found in the URL, 404 for any other release. */
function releases(byTag: Record<string, Uint8Array | (() => Response)>): { fetcher: Fetcher; urls: string[] } {
  const urls: string[] = [];
  const fetcher = (async (url: string) => {
    urls.push(url);
    const hit = Object.entries(byTag).find(([tag]) => url.includes(`/${tag}/`));
    if (hit === undefined) return new Response(null, { status: 404 });
    return typeof hit[1] === "function" ? hit[1]() : new Response(Buffer.from(hit[1]));
  }) as Fetcher;
  return { fetcher, urls };
}

const TODAY = "20261223";

test("tracer: one release becomes the day's rows, then the cursor, then an ok status (CVE-06)", async () => {
  const mem = memoryStore();
  const hourBefore = NOW - 3_600_000;
  const zip = zipRecords([
    record("CVE-2026-1001", hourBefore),
    record("CVE-2026-1002", hourBefore),
    record("CVE-2026-0900", NOW - 30 * 86_400_000),
  ]);
  const { fetcher } = releases({ "cve_2026-12-23_1500Z": zip });
  const status = await collectCves(mem.store, NOW, { fetcher, env: {}, emit: () => {} });

  const blob = parseDayBlob(mem.kv.get(kvCveDayKey(TODAY))!);
  assert.deepEqual(blob?.rows.map((r) => [r.i, r.k, r.own]), [["CVE-2026-1001", "microsoft", 1], ["CVE-2026-1002", "microsoft", 1]]);
  assert.equal(parseCursor(mem.kv.get(KV_CVE_CURSOR_KEY)!)?.hour, Date.UTC(2026, 11, 23, 15));
  assert.equal(status.state, "ok");
  assert.equal(status.days[0].n, 2);
  assert.deepEqual(mem.calls, ["collector.get", "collector.get", "collector.put"]);
});
