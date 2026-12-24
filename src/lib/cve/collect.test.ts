import { recordHistory } from "../history/record-history.ts";
import { parseChangeEvent } from "../history/record.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { strToU8, zipSync } from "fflate";
import { NULL_STORE, type Store } from "../state/store.ts";
import { memoryStore } from "../../../test/fixtures/memoryStore.ts";
import { KV_CVE_CURSOR_KEY, KV_CVE_EPSS_CHECK_KEY, KV_CVE_EPSS_KEY, KV_EPSS_KEY, KV_KEV_CHECK_KEY, KV_KEV_KEY, kvCveDayKey } from "../state/kv.ts";
import { serializeCheckRecord, type CollectorWrite } from "../state/store.ts";
import { epssBulkFile } from "../../../test/fixtures/enrichmentServer.ts";
import { collectCves, parseCursor, serializeCursor, tally, type CollectDeps, type Cursor } from "./collect.ts";
import { DAY_BLOB_MAX_BYTES, parseDayBlob, parseRecord, rowFromRecord, serializeDayBlob } from "./record.ts";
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
const DIAG_KEYS = ["kind", "hour", "ageMin", "http", "fail", "entries", "bytes", "bad"];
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

test("both hours 404: the end-of-day catch-up is tried once, then stop; a healthy budget line with n 0 and http 404", async () => {
  const r = await run([() => new Response(null, { status: 404 })]);
  assert.equal(r.urls.length, 3);
  assert.ok(r.urls[2].includes("cve_2026-12-22_at_end_of_day"));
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
  const offline = (async () => new Response(null, { status: 503 })) as never;
  const status = await collectCves(mem.store, NOW, { fetcher, env: {}, emit: () => {}, epss: { fetcher: offline } });

  const blob = parseDayBlob(mem.kv.get(kvCveDayKey(TODAY))!);
  assert.deepEqual(blob?.rows.map((r) => [r.i, r.k, r.own]), [["CVE-2026-1001", "microsoft", 1], ["CVE-2026-1002", "microsoft", 1]]);
  assert.equal(parseCursor(mem.kv.get(KV_CVE_CURSOR_KEY)!)?.hour, Date.UTC(2026, 11, 23, 15));
  assert.equal(status.state, "ok");
  assert.equal(status.days[0].n, 2);
  assert.deepEqual(mem.calls, ["collector.get", "collector.get", "collector.put"]);
});

// --- the full record and collector rules (CVE-06, CVE-07, MAP-02, D-03 to D-05, D-24, Q5, Q9) -------

const at = (h: number, m = 0, day = 23) => Date.UTC(2026, 11, day, h, m);
const tagOf = (h: number, day = 23) => `cve_2026-12-${String(day).padStart(2, "0")}_${String(h).padStart(2, "0")}00Z`;
const eodOf = (day: number) => `cve_2026-12-${String(day).padStart(2, "0")}_at_end_of_day`;
const EMPTY_ZIP = zipSync({});

function rejected(id: string, published: number | null, reason = "Duplicate of CVE-2026-2000. More text.") {
  return {
    dataType: "CVE_RECORD",
    dataVersion: "5.1",
    cveMetadata: {
      cveId: id,
      assignerOrgId: MICROSOFT_ORG,
      assignerShortName: "microsoft",
      state: "REJECTED",
      dateRejected: iso(NOW),
      dateUpdated: iso(NOW),
      ...(published === null ? {} : { datePublished: iso(published) }),
    },
    containers: { cna: { providerMetadata: { orgId: MICROSOFT_ORG }, rejectedReasons: [{ lang: "en", value: reason }] } },
  };
}

/** A store with every collector call recorded, the EPSS download mocked, and getMany watched (D-03). */
function world(epssLines: string[] = []) {
  const mem = memoryStore();
  const puts: CollectorWrite[][] = [];
  const gets: string[][] = [];
  const put = mem.store.collector.put;
  const get = mem.store.collector.get;
  mem.store.collector.put = async (w) => (puts.push([...w]), put(w));
  mem.store.collector.get = async (k) => (gets.push([...k]), get(k));
  let getMany = 0;
  mem.store.getMany = async () => (getMany++, null);
  const epssUrls: string[] = [];
  const epssFetcher = (async (url: string) => {
    epssUrls.push(url);
    return new Response(epssBulkFile({ rows: 5, lines: epssLines, scoreDate: "2026-12-23T00:30:00Z" }));
  }) as never;
  return { mem, puts, gets, epssUrls, epssFetcher, getMany: () => getMany };
}
type World = ReturnType<typeof world>;

async function go(w: World, now: number, byTag: Record<string, Uint8Array | (() => Response)>, over: Partial<CollectDeps> = {}) {
  const { fetcher, urls } = releases(byTag);
  const lines: string[] = [];
  const status = await collectCves(w.mem.store, now, {
    fetcher,
    env: {},
    emit: (l) => lines.push(l),
    epss: { fetcher: w.epssFetcher, minRows: 5, maxRows: 100, url: "https://epss.test/epss.csv.gz" },
    ...over,
  });
  return { status, urls, lines };
}

const rowsOf = (w: World, day = TODAY) => parseDayBlob(w.mem.kv.get(kvCveDayKey(day)) ?? "")?.rows ?? [];
const cursorOf = (w: World) => parseCursor(w.mem.kv.get(KV_CVE_CURSOR_KEY) ?? null);
const blobKeys = (p: CollectorWrite[]) => p.map((x) => x.key);

function seed(w: World, over: Partial<Cursor> = {}) {
  const c: Cursor = { v: 1, hour: null, eod: [], lastReadAt: null, okAt: null, failAt: null, skipped: [], days: {}, counts24h: [], vendors: [], vendorCount: 0, ...over };
  w.mem.kv.set(KV_CVE_CURSOR_KEY, serializeCursor(c));
}

test("re-touch: only dateUpdated changed writes no blob, and the cursor is still written (D-04)", async () => {
  const w = world();
  await go(w, at(15, 25), { [tagOf(15)]: zipRecords([record("CVE-2026-1001", at(14))]) });
  const touched = record("CVE-2026-1001", at(14), { meta: { dateUpdated: iso(at(15, 30)) } });
  (touched.containers.cna.providerMetadata as Record<string, unknown>).dateUpdated = iso(at(15, 30));
  w.puts.length = 0;
  await go(w, at(16, 25), { [tagOf(16)]: zipRecords([touched]) });
  assert.deepEqual(w.puts.map(blobKeys), [[KV_CVE_CURSOR_KEY]]);
});

test("a changed title writes the blob once and keeps the stored observedAt", async () => {
  const w = world();
  await go(w, at(15, 25), { [tagOf(15)]: zipRecords([record("CVE-2026-1001", at(14))]) });
  w.puts.length = 0;
  await go(w, at(16, 25), { [tagOf(16)]: zipRecords([record("CVE-2026-1001", at(14), { cna: { title: "A new title" }, meta: { dateUpdated: iso(at(15, 30)) } })]) });
  assert.deepEqual(w.puts.map(blobKeys), [[kvCveDayKey(TODAY), KV_CVE_CURSOR_KEY]]);
  assert.deepEqual(rowsOf(w).map((r) => [r.t, r.ob]), [["A new title", at(15)]]);
});

test("REJECTED for a stored id makes it a withdrawn row with the same observedAt (CVE-07)", async () => {
  const w = world();
  await go(w, at(15, 25), { [tagOf(15)]: zipRecords([record("CVE-2026-1001", at(14))]) });
  await go(w, at(16, 25), { [tagOf(16)]: zipRecords([rejected("CVE-2026-1001", at(14))]) });
  const [r] = rowsOf(w);
  assert.deepEqual([r.w, r.ob, r.t, r.s, r.a, r.k], [1, at(15), "Duplicate of CVE-2026-2000.", 0, [], "microsoft"]);
});

test("an older end-of-day release never rolls a row back: a newer rejection or a newer version read hourly is kept (dateUpdated)", async () => {
  const w = world();
  const published = at(20, 0, 22);
  await go(w, at(15, 25), {
    [tagOf(15)]: zipRecords([
      rejected("CVE-2026-1001", published),
      record("CVE-2026-1002", published, { cna: { title: "Version two" }, meta: { dateUpdated: iso(at(15, 10)) } }),
    ]),
  });
  // The catch-up of the 22nd is an older cut: it still holds the first published version of both.
  await go(w, at(15, 40), { [eodOf(22)]: zipRecords([record("CVE-2026-1001", published), record("CVE-2026-1002", published)]) });
  assert.deepEqual(cursorOf(w)?.eod, ["20261222"], "the catch-up was read");
  assert.deepEqual(rowsOf(w).map((r) => [r.i, r.w, r.t]), [["CVE-2026-1001", 1, "Duplicate of CVE-2026-2000."], ["CVE-2026-1002", undefined, "Version two"]]);
});

test("REJECTED with no stored row: dropped without a datePublished, a withdrawn row with one inside the window (Q9)", async () => {
  const w = world();
  await go(w, at(15, 25), { [tagOf(15)]: zipRecords([rejected("CVE-2026-1001", null)]) });
  assert.equal(w.mem.kv.has(kvCveDayKey(TODAY)), false, "a never-published rejection is no row");
  await go(w, at(16, 25), { [tagOf(16)]: zipRecords([rejected("CVE-2026-1002", at(14))]) });
  assert.deepEqual(rowsOf(w).map((r) => [r.i, r.w, r.own, r.k]), [["CVE-2026-1002", 1, 1, "microsoft"]]);
});

test("window edges: the first window day at 00:00:00.000Z is in, 1 ms earlier is out, a future date is observed now (CVE-08)", async () => {
  const w = world();
  const first = Date.UTC(2026, 11, 17);
  await go(w, NOW, {
    [tagOf(15)]: zipRecords([record("CVE-2026-1001", first), record("CVE-2026-1002", first - 1), record("CVE-2026-1003", NOW + 3 * 86_400_000)]),
  });
  assert.deepEqual(rowsOf(w).map((r) => [r.i, r.ob]), [["CVE-2026-1001", at(15)], ["CVE-2026-1003", NOW]]);
});

test("observedAt is clamped to the cut: an hourly cut at 15:00 and a datePublished of 14:30 gives 15:00; a row observed at 00:00:00.000Z belongs to that new day", async () => {
  const w = world();
  await go(w, at(15, 25), { [tagOf(15)]: zipRecords([record("CVE-2026-1001", at(14, 30))]) });
  assert.equal(rowsOf(w)[0].ob, at(15));
  const w2 = world();
  await go(w2, at(1, 25, 24), { [tagOf(1, 24)]: zipRecords([record("CVE-2026-1001", at(0, 0, 24))]) });
  assert.deepEqual(rowsOf(w2, "20261224").map((r) => r.ob), [at(1, 0, 24)]);
});

// KEV and EPSS decoration (D-03)

const kevRecord = (entries: Record<string, string>) =>
  JSON.stringify({
    v: 1,
    lastModified: null,
    map: {
      version: 1,
      fetchedAt: "2026-12-23T00:00:00.000Z",
      catalogVersion: "2026.12.23",
      entries: Object.fromEntries(Object.entries(entries).map(([id, added]) => [id, { added, due: "2026-12-30", ransomware: false }])),
    },
  });

test("KEV: a listed id gets its dateAdded, an unlisted one 0; a missing or unreadable KEV record leaves the field out", async () => {
  const zip = zipRecords([record("CVE-2026-1001", at(14)), record("CVE-2026-1002", at(14))]);
  const w = world();
  w.mem.kv.set(KV_KEV_KEY, kevRecord({ "CVE-2026-1001": "2026-12-02" }));
  await go(w, NOW, { [tagOf(15)]: zip });
  assert.deepEqual(rowsOf(w).map((r) => [r.i, r.kv]), [["CVE-2026-1001", "2026-12-02"], ["CVE-2026-1002", 0]]);
  for (const [stored, expected] of [[null, undefined], ["not json", undefined], [kevRecord({}), 0]] as const) {
    const x = world();
    if (stored !== null) x.mem.kv.set(KV_KEV_KEY, stored);
    await go(x, NOW, { [tagOf(15)]: zip });
    assert.deepEqual(rowsOf(x).map((r) => r.kv), [expected, expected], String(stored));
  }
});

test("KEV: a stale copy keeps listed ids and leaves unlisted ones out; its age is the last successful check, as kevHealth reads it (D-31)", async () => {
  const zip = zipRecords([record("CVE-2026-1001", at(14)), record("CVE-2026-1002", at(14))]);
  const old = JSON.parse(kevRecord({ "CVE-2026-1001": "2026-12-02" })) as { map: { fetchedAt: string } };
  old.map.fetchedAt = iso(NOW - 73 * 3_600_000);
  const stale = world();
  stale.mem.kv.set(KV_KEV_KEY, JSON.stringify(old));
  await go(stale, NOW, { [tagOf(15)]: zip });
  assert.deepEqual(rowsOf(stale).map((r) => r.kv), ["2026-12-02", undefined]);
  // A 304 never moves map.fetchedAt; the check record's checkedAt is the last successful check.
  const confirmed = world();
  confirmed.mem.kv.set(KV_KEV_KEY, JSON.stringify(old));
  confirmed.mem.kv.set(KV_KEV_CHECK_KEY, serializeCheckRecord({ v: 1, checkedAt: NOW - 3_600_000, nextAt: NOW + 3_600_000 }));
  await go(confirmed, NOW, { [tagOf(15)]: zip });
  assert.deepEqual(rowsOf(confirmed).map((r) => r.kv), ["2026-12-02", 0]);
});

test("EPSS: with no collector record it downloads once, stores under the collector keys and decorates rows", async () => {
  const w = world(["CVE-2026-1001,0.91000,0.99000"]);
  await go(w, NOW, { [tagOf(15)]: zipRecords([record("CVE-2026-1001", at(14)), record("CVE-2026-1002", at(14))]) });
  assert.equal(w.epssUrls.length, 1);
  assert.ok(w.mem.kv.has(KV_CVE_EPSS_KEY) && w.mem.kv.has(KV_CVE_EPSS_CHECK_KEY));
  assert.deepEqual(rowsOf(w).map((r) => r.e), [[0.91, 0.99], 0]);
  const blob = parseDayBlob(w.mem.kv.get(kvCveDayKey(TODAY))!);
  assert.equal(blob?.epssDate, "2026-12-23");
  assert.deepEqual(w.puts[0].map((x) => x.key), [kvCveDayKey(TODAY), KV_CVE_EPSS_KEY, KV_CVE_EPSS_CHECK_KEY, KV_CVE_CURSOR_KEY], "blobs, EPSS, then the cursor last");
  assert.deepEqual(w.puts[0].map((x) => x.ttlSeconds), [9 * 86_400, null, null, null]);
});

const epssRecord = (over: { scoreDate?: string; fetchedAt?: number; rows?: Record<string, [number, number] | null> } = {}) =>
  JSON.stringify({ v: 1, scoreDate: over.scoreDate ?? "2026-12-23T00:30:00Z", modelVersion: "v2025.03.14", fetchedAt: over.fetchedAt ?? at(15, 10), rows: over.rows ?? { "CVE-2026-1001": [0.5, 0.6] } });

test("EPSS: a fresh record missing a new id causes no download; the row reads 0 only when observed after the record was fetched", async () => {
  const w = world();
  w.mem.kv.set(KV_CVE_EPSS_KEY, epssRecord());
  await go(w, NOW, {
    [tagOf(15)]: zipRecords([record("CVE-2026-1001", at(14)), record("CVE-2026-1002", at(15, 20)), record("CVE-2026-1003", at(14))]),
  });
  assert.equal(w.epssUrls.length, 0, "new ids never trigger a download");
  assert.deepEqual(rowsOf(w).map((r) => [r.i, r.e]), [["CVE-2026-1001", [0.5, 0.6]], ["CVE-2026-1002", 0], ["CVE-2026-1003", undefined]]);
});

test("EPSS: a record older than 26 h downloads once; the story EPSS keys are never read or written by the collector", async () => {
  const w = world(["CVE-2026-1001,0.10000,0.20000"]);
  w.mem.kv.set(KV_CVE_EPSS_KEY, epssRecord({ scoreDate: "2026-12-21T23:00:00Z" }));
  await go(w, NOW, { [tagOf(15)]: zipRecords([record("CVE-2026-1001", at(14))]) });
  assert.equal(w.epssUrls.length, 1);
  assert.deepEqual(rowsOf(w).map((r) => r.e), [[0.1, 0.2]]);
  assert.equal(w.mem.kv.has(KV_EPSS_KEY), false);
  assert.ok(w.gets.flat().every((k) => k !== KV_EPSS_KEY), "the story key is never read");
  assert.ok(w.puts.flat().every((x) => x.key !== KV_EPSS_KEY), "the story key is never written");
});

test("D-03: the collector never calls getMany, which is the story signal path", async () => {
  const w = world();
  await go(w, NOW, { [tagOf(15)]: zipRecords([record("CVE-2026-1001", at(14))]) });
  assert.equal(w.getMany(), 0);
});

// catch-up (D-24, Q5)

test("catch-up: once the newest hour is read, the next run reads yesterday's end-of-day release and records it", async () => {
  const w = world();
  await go(w, at(15, 25), { [tagOf(15)]: zipRecords([record("CVE-2026-1001", at(14))]) });
  const r = await go(w, at(15, 40), { [eodOf(22)]: zipRecords([record("CVE-2026-1002", at(22, 30, 22))]) });
  assert.equal(r.urls.length, 1);
  assert.ok(r.urls[0].includes(eodOf(22)));
  assert.deepEqual(cursorOf(w)?.eod, ["20261222"]);
  assert.ok(!r.status.missingDays.includes("20261222"));
});

test("an end-of-day read observes at 23:59:59 of its day", async () => {
  const w = world();
  seed(w, { hour: at(15), okAt: at(15, 5), lastReadAt: at(15, 5) });
  await go(w, at(15, 40), { [eodOf(22)]: zipRecords([record("CVE-2026-1002", at(22, 30, 22))]) });
  assert.deepEqual(rowsOf(w, "20261222").map((r) => r.ob), [Date.UTC(2026, 11, 22, 23, 59, 59)]);
});

test("cold start: the first run reads the hourly zip, then one end-of-day release per run, newest first, until nothing is missing", async () => {
  const w = world();
  const first = await go(w, NOW, { [tagOf(15)]: zipRecords([record("CVE-2026-1001", at(14))]) });
  assert.deepEqual(first.status.missingDays, ["20261217", "20261218", "20261219", "20261220", "20261221", "20261222"]);
  const eods = Object.fromEntries([22, 21, 20, 19, 18, 17].map((d) => [eodOf(d), EMPTY_ZIP]));
  const read: string[] = [];
  let last = first.status;
  for (let n = 0; n < 6; n++) {
    const r = await go(w, NOW + (n + 1) * 60_000, eods);
    assert.equal(r.urls.length, 1);
    read.push(r.urls[0].split("/")[7]);
    last = r.status;
  }
  assert.deepEqual(read, [22, 21, 20, 19, 18, 17].map(eodOf));
  assert.deepEqual(last.missingDays, []);
  const idle = await go(w, NOW + 7 * 60_000, eods);
  assert.equal(idle.urls.length, 0, "nothing is due: no request");
});

test("an end-of-day 404 reads nothing and leaves the day missing for the next run", async () => {
  const w = world();
  seed(w, { hour: at(15) });
  const r = await go(w, at(15, 40), {});
  assert.equal(r.urls.length, 1);
  assert.equal(r.status.missingDays.at(-1), "20261222");
  assert.equal(w.puts.length, 0);
});

// skipped hours (CVE-07)

test("skipped: a gap of two hours on the same day records the hours between, ascending", async () => {
  const w = world();
  await go(w, at(12, 25), { [tagOf(12)]: EMPTY_ZIP });
  const r = await go(w, at(15, 25), { [tagOf(15)]: EMPTY_ZIP });
  assert.deepEqual(r.status.skipped, [iso(at(13)), iso(at(14))]);
});

test("skipped: consecutive cuts record nothing, and neither does a cut on a new UTC day (the day stays missing)", async () => {
  const w = world();
  await go(w, at(14, 25), { [tagOf(14)]: EMPTY_ZIP });
  assert.deepEqual((await go(w, at(15, 25), { [tagOf(15)]: EMPTY_ZIP })).status.skipped, []);
  const x = world();
  await go(x, at(23, 25, 22), { [tagOf(23, 22)]: EMPTY_ZIP });
  const next = await go(x, at(2, 25), { [tagOf(2)]: EMPTY_ZIP });
  assert.deepEqual(next.status.skipped, []);
  assert.ok(next.status.missingDays.includes("20261222"));
});

test("skipped entries older than 24 h are pruned", async () => {
  const w = world();
  seed(w, { hour: at(14), skipped: [NOW - 25 * 3_600_000, at(13)], okAt: at(14, 25), lastReadAt: at(14, 25) });
  const r = await go(w, NOW, { [tagOf(15)]: EMPTY_ZIP });
  assert.deepEqual(r.status.skipped, [iso(at(13))]);
});

// failures (CVE-07)

test("a cursor read that fails is state unavailable with no request", async () => {
  const w = world();
  w.mem.fail.collectorGet = true;
  const r = await go(w, NOW, { [tagOf(15)]: EMPTY_ZIP });
  assert.deepEqual([r.status.state, r.urls.length], ["unavailable", 0]);
  assert.equal(w.puts.length, 0);
});

test("a failed zip read records failAt, keeps okAt and writes no cursor, so the next run reads the same release", async () => {
  const w = world();
  seed(w, { hour: at(14), okAt: at(14, 25), lastReadAt: at(14, 25) });
  const before = w.mem.kv.get(KV_CVE_CURSOR_KEY);
  const r = await go(w, NOW, { [tagOf(15)]: () => new Response("no", { status: 500 }) });
  assert.deepEqual([r.status.state, r.status.failAt, r.status.okAt], ["ok", iso(NOW), iso(at(14, 25))]);
  assert.equal(w.puts.length, 0);
  assert.equal(w.mem.kv.get(KV_CVE_CURSOR_KEY), before);
  const again = await go(w, NOW + 60_000, { [tagOf(15)]: EMPTY_ZIP });
  assert.ok(again.urls[0].includes(tagOf(15)));
  assert.equal(again.status.failAt, null);
});

test("a failure before any success is unavailable and sets no failAt", async () => {
  const w = world();
  const r = await go(w, NOW, { [tagOf(15)]: () => new Response("no", { status: 500 }) });
  assert.deepEqual([r.status.state, r.status.failAt], ["unavailable", null]);
});

test("a failed write leaves the cursor alone, and the next run with the same release stores the same rows", async () => {
  const zip = zipRecords([record("CVE-2026-1001", at(14)), record("CVE-2026-1002", at(14, 30))]);
  const clean = world();
  await go(clean, NOW, { [tagOf(15)]: zip });
  const w = world();
  w.mem.fail.collectorPut = true;
  const failed = await go(w, NOW, { [tagOf(15)]: zip });
  assert.equal(w.mem.kv.has(KV_CVE_CURSOR_KEY), false);
  assert.equal(failed.status.state, "unavailable");
  w.mem.fail.collectorPut = false;
  await go(w, NOW, { [tagOf(15)]: zip });
  assert.equal(w.mem.kv.get(kvCveDayKey(TODAY)), clean.mem.kv.get(kvCveDayKey(TODAY)));
});

test("a day over the reader's cap fails the run with fail cap: nothing is written and the cursor stays (CVE-08)", async () => {
  const w = world();
  seed(w, { hour: at(14), okAt: at(14, 25), lastReadAt: at(14, 25) });
  const big = (id: string) => record(id, at(14), { cna: { title: "x".repeat(160), descriptions: [{ lang: "en", value: "y".repeat(400) }] } });
  const row = rowFromRecord(parseRecord(big("CVE-2026-10000"))!, at(14));
  const per = Buffer.byteLength(JSON.stringify(row)) + 1;
  const stored = Array.from({ length: Math.floor((DAY_BLOB_MAX_BYTES - 1000) / per) }, (_, k) => ({ ...row, i: `CVE-2026-${10000 + k}` }));
  w.mem.kv.set(kvCveDayKey(TODAY), serializeDayBlob({ v: 1, day: TODAY, epssDate: null, rows: stored })!);
  const before = new Map(w.mem.kv);
  const r = await go(w, NOW, { [tagOf(15)]: zipRecords(["CVE-2026-30001", "CVE-2026-30002", "CVE-2026-30003", "CVE-2026-30004"].map(big)) });
  assert.equal(w.puts.length, 0);
  assert.deepEqual(new Map(w.mem.kv), before);
  assert.equal(r.status.failAt, iso(NOW));
  const d = JSON.parse(r.lines.find((l) => l.startsWith("vcve "))!.slice(5)) as { fail: string };
  assert.equal(d.fail, "cap");
});

test("a stored day blob that does not parse fails the run instead of reading as an empty day", async () => {
  const w = world();
  seed(w, { hour: at(14), okAt: at(14, 25), lastReadAt: at(14, 25) });
  w.mem.kv.set(kvCveDayKey("20261222"), "not a blob");
  const before = new Map(w.mem.kv);
  const r = await go(w, NOW, { [tagOf(15)]: zipRecords([record("CVE-2026-1001", at(14))]) });
  assert.equal(w.puts.length, 0);
  assert.deepEqual(new Map(w.mem.kv), before);
  assert.deepEqual([r.status.state, r.status.failAt, r.status.okAt], ["ok", iso(NOW), iso(at(14, 25))]);
});

// status (CVE-07)

test("status: lastReadAt is the read time, days run newest first, and an empty zip advances okAt without a blob write", async () => {
  const w = world();
  seed(w, { hour: at(14), okAt: at(14, 25), lastReadAt: at(14, 25) });
  const r = await go(w, NOW, { [tagOf(15)]: EMPTY_ZIP });
  assert.deepEqual([r.status.lastReadAt, r.status.okAt], [iso(NOW), iso(NOW)]);
  assert.deepEqual(r.status.days.map((d) => d.day), ["20261223", "20261222", "20261221", "20261220", "20261219", "20261218", "20261217"]);
  assert.deepEqual(w.puts.map(blobKeys), [[KV_CVE_CURSOR_KEY]]);
});

test("status: counts24h holds only mapped keys observed in the last 24 h, vendors the whole window; both by count then key", async () => {
  const w = world();
  const oracle = (id: string, t: number) => record(id, t, { cna: { affected: [{ vendor: "Oracle Corporation", product: "x", versions: [] }] } });
  const unmapped = (id: string, t: number) => record(id, t, { cna: { affected: [{ vendor: "Zzzz Nobody", product: "x", versions: [] }] }, meta: { assignerOrgId: "00000000-0000-4000-8000-000000000000" } });
  await go(w, at(10, 25, 21), { [tagOf(10, 21)]: zipRecords([oracle("CVE-2026-1900", at(9, 0, 21))]) });
  const r = await go(w, NOW, {
    [tagOf(15)]: zipRecords([record("CVE-2026-1001", at(14)), record("CVE-2026-1002", at(14)), oracle("CVE-2026-1003", at(14)), unmapped("CVE-2026-1004", at(14))]),
  });
  assert.deepEqual(r.status.counts24h, [["microsoft", 2], ["oracle", 1]]);
  assert.deepEqual(r.status.vendors, [["microsoft", 2], ["oracle", 2]]);
  assert.equal(r.status.vendorCount, 2);
  assert.deepEqual(r.status.days.slice(0, 3).map((d) => d.n), [4, 0, 1]);
});

test("status: a CVE naming two vendors counts once for each, in counts24h and in vendors, and is one row (criterion 6)", async () => {
  const w = world();
  const two = (id: string, t: number, ...names: string[]) =>
    record(id, t, { cna: { affected: names.map((vendor) => ({ vendor, product: "x", versions: [] })) } });
  const r = await go(w, NOW, {
    [tagOf(15)]: zipRecords([two("CVE-2026-1001", at(14), "Microsoft", "Oracle"), two("CVE-2026-1002", at(14), "Oracle", "Microsoft", "Oracle Corporation"), record("CVE-2026-1003", at(14))]),
  });
  assert.deepEqual(r.status.counts24h, [["microsoft", 3], ["oracle", 2]]);
  assert.deepEqual(cursorOf(w)?.joint24h, r.status.joint24h);
  assert.deepEqual(r.status.joint24h?.map((keys) => [...keys].sort()), [["microsoft", "oracle"], ["microsoft", "oracle"]]);
  assert.deepEqual(r.status.vendors, [["microsoft", 3], ["oracle", 2]]);
  assert.equal(r.status.days[0].n, 3, "the day counts rows, not vendor matches");
  assert.equal(rowsOf(w).length, 3);
});

test("an older stored row without ks is kept through a run, and a newer version of its record rebuilds it with ks", async () => {
  const w = world();
  await go(w, at(15, 25), { [tagOf(15)]: zipRecords([record("CVE-2026-1001", at(14))]) });
  const [single] = rowsOf(w);
  assert.equal(Object.hasOwn(single, "ks"), false);
  const newer = record("CVE-2026-1001", at(14), {
    meta: { dateUpdated: iso(at(16, 10)) },
    cna: { affected: [{ vendor: "Microsoft", product: "a", versions: [] }, { vendor: "Oracle", product: "b", versions: [] }] },
  });
  await go(w, at(16, 25), { [tagOf(16)]: zipRecords([newer]) });
  const [rebuilt] = rowsOf(w);
  assert.deepEqual([rebuilt.k, rebuilt.ks, rebuilt.ob], ["microsoft", ["microsoft", "oracle"], single.ob]);
});

test("the budget line counts the store commands of the run, and no line carries an id, a URL or a title", async () => {
  const w = world();
  const r = await go(w, NOW, { [tagOf(15)]: zipRecords([record("CVE-2026-1001", at(14))]) });
  const b = JSON.parse(r.lines.find((l) => l.startsWith('budget {"p":"vcve"'))!.slice(7)) as { kvCmd: number };
  assert.equal(b.kvCmd, w.mem.calls.length);
  for (const l of r.lines) assert.doesNotMatch(l, /CVE-2026|Title of|https?:/);
});

test("rows in a blob are ordered by year then sequence number, and a window day with no rows has no blob and n 0 (CVE-08)", async () => {
  const w = world();
  const r = await go(w, NOW, { [tagOf(15)]: zipRecords([record("CVE-2026-10000", at(14)), record("CVE-2026-9990", at(14)), record("CVE-2025-99999", at(14))]) });
  assert.deepEqual(rowsOf(w).map((x) => x.i), ["CVE-2025-99999", "CVE-2026-9990", "CVE-2026-10000"]);
  assert.deepEqual([...w.mem.kv.keys()].filter((k) => k.includes(":v:j:")), [kvCveDayKey(TODAY)]);
  assert.deepEqual(r.status.days.map((d) => d.n), [3, 0, 0, 0, 0, 0, 0]);
});

test("two runs at once that read different releases end with the newest release's rows after the next read (CVE-06)", async () => {
  const w = world();
  const x = record("CVE-2026-1001", at(14));
  const y = record("CVE-2026-1002", at(15, 30));
  await Promise.all([
    go(w, at(15, 25), { [tagOf(15)]: zipRecords([x]) }),
    go(w, at(16, 25), { [tagOf(16)]: zipRecords([x, y]) }),
  ]);
  await go(w, at(16, 40), { [tagOf(16)]: zipRecords([x, y]) });
  const rows = rowsOf(w);
  assert.deepEqual(rows.map((r) => r.i), ["CVE-2026-1001", "CVE-2026-1002"]);
  // observedAt may differ by one release cut between the two orders; both are accepted.
  assert.ok(rows[0].ob === at(15) || rows[0].ob === at(16));
});

test("a poison record is skipped and counted: the valid record beside it is stored and the cursor advances", async () => {
  const w = world();
  const n = 200_000;
  const deep = JSON.stringify(record("CVE-2026-1002", at(14), { cna: { x_deep: 0 } })).replace('"x_deep":0', `"x_deep":${"[".repeat(n)}${"]".repeat(n)}`);
  const zip = zipSync({
    "deltaCves/CVE-2026-1001.json": strToU8(JSON.stringify(record("CVE-2026-1001", at(14)))),
    "deltaCves/CVE-2026-1002.json": strToU8(deep),
  });
  const r = await go(w, NOW, { [tagOf(15)]: zip });
  assert.deepEqual(rowsOf(w).map((x) => x.i), ["CVE-2026-1001"]);
  assert.equal(cursorOf(w)?.hour, at(15));
  assert.equal(r.status.state, "ok");
  const d = JSON.parse(r.lines.find((l) => l.startsWith("vcve "))!.slice(5)) as { bad: number; fail: string };
  assert.deepEqual([d.bad, d.fail], [1, "none"]);
});

test("a stored row is never duplicated by a second read of the same record", async () => {
  const w = world();
  const zip = zipRecords([record("CVE-2026-1001", at(14))]);
  await go(w, at(15, 25), { [tagOf(15)]: zip });
  await go(w, at(16, 25), { [tagOf(16)]: zip });
  assert.equal(rowsOf(w).length, 1);
});

test("revision history precedes the cursor, retries without duplicates and tracks old CVEs outside news", async () => {
  const w = world();
  const id = "CVE-2026-1200";
  const old = at(12, 0, 3);
  const rec = (hour: number, title: string) => record(id, old, {
    meta: { dateUpdated: iso(at(hour)) },
    cna: { title, affected: ["Microsoft", "Oracle"].map(vendor => ({ vendor, product: "Server", defaultStatus: "affected" })) },
  });
  const read = (hour: number, item: ReturnType<typeof record> | ReturnType<typeof rejected>) =>
    go(w, at(hour, 25), { [tagOf(hour)]: zipRecords([item]) }, {
      beforeCommit: async batch => (await recordHistory(w.mem.store, at(hour, 25), {
        stories: [], byCve: {}, detected: new Map(), batch,
      })).history.status === "ok",
    });
  await read(11, rec(11, "Original"));
  assert.equal(w.mem.events.size, 0);
  assert.ok(w.mem.cves.has(id));
  assert.equal(rowsOf(w).length, 0);
  const events = () => [...w.mem.events.values()].flatMap(bucket => [...bucket.values()].map(raw => parseChangeEvent(raw)!));
  w.mem.fail.commitEvents = true;
  await read(12, rec(12, "Corrected"));
  assert.equal(cursorOf(w)?.hour, at(11));
  assert.equal(events().length, 0);
  w.mem.fail.commitEvents = false;
  w.mem.fail.commitState = true;
  await read(12, rec(12, "Corrected"));
  assert.equal(cursorOf(w)?.hour, at(11));
  assert.equal(events().length, 1);
  w.mem.fail.commitState = false;
  await Promise.all([read(12, rec(12, "Corrected")), read(12, rec(12, "Corrected"))]);
  assert.equal(cursorOf(w)?.hour, at(12));
  assert.deepEqual(events().map(e => e.t), ["correction"]);
  assert.deepEqual(events()[0].evidence?.vendors.slice().sort(), ["microsoft", "oracle"]);
  assert.deepEqual(events()[0].evidence?.fields, ["title"]);
  await read(13, rec(11, "Old catch-up"));
  await read(14, rec(14, "Corrected"));
  assert.equal(events().length, 1);
  await read(15, rejected(id, old));
  assert.deepEqual(events().map(e => e.t), ["correction", "withdrawn"]);
  assert.deepEqual(events()[1].evidence?.vendors, events()[0].evidence?.vendors);
  w.mem.wipe();
  await read(16, rec(16, "Reset"));
  assert.equal(events().length, 0);
});

test("the 72-hour brief keeps CNA guidance, prefers a new KEV instruction and never repeats first", async () => {
  const mem = memoryStore();
  const id = "CVE-2026-1201";
  const input = { stories: [], byCve: {}, detected: new Map() };
  await recordHistory(mem.store, at(11), input);
  const rec = parseRecord(record(id, at(12), {
    meta: { dateUpdated: iso(at(12)) },
    cna: { title: "Server update", solutions: [{ lang: "en", value: "Use the vendor update." }] },
  }))!;
  const records = new Map([[id, rec]]);
  const first = await recordHistory(mem.store, at(13), { ...input, batch: { records, kev: {} } });
  assert.equal(first.history.briefDays?.[0].n, 1);
  const entry = { added: iso(at(14)).slice(0, 10), due: "2027-01-10", ransomware: false, action: "Apply the update today." };
  const batch = { records, kev: { [id]: entry } };
  await recordHistory(mem.store, at(14), { ...input, batch });
  const result = await recordHistory(mem.store, at(15), { ...input, batch });
  const events = [...mem.events.values()].flatMap(bucket => [...bucket.values()].map(raw => parseChangeEvent(raw)!));
  assert.deepEqual(events.map(e => e.t), ["first", "kev"]);
  assert.equal(events[0].evidence?.guidance, "Use the vendor update.");
  assert.equal(events[1].evidence?.action, entry.action);
  assert.equal(events[1].evidence?.due, entry.due);
  assert.equal(events[1].evidence?.guidance, undefined);
  assert.equal(result.history.briefDays?.[0].n, 2);
  assert.equal((await recordHistory(mem.store, at(15) + 72 * 3_600_000, input)).history.briefDays, undefined);
});
test("oversized vendor overlaps disable unique totals without losing per-vendor counts", () => {
  const row = { k: "microsoft", ks: ["microsoft", "oracle"], ob: NOW };
  const result = tally(Array(2755).fill(row), NOW);
  assert.equal(result.joint24h, null);
  assert.deepEqual(result.counts24h, [["microsoft", 2755], ["oracle", 2755]]);
  assert.deepEqual(tally([row], NOW).joint24h, [row.ks]);
});
