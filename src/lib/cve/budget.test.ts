import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { strToU8, zipSync } from "fflate";
import { memoryStore } from "../../../test/fixtures/memoryStore.ts";
import { epssBulkFile } from "../../../test/fixtures/enrichmentServer.ts";
import { dayKey } from "../history/record.ts";
import type { fetchWithValidatedRedirect } from "../pipeline/fetchWithValidatedRedirect.ts";
import { KV_CVE_CURSOR_KEY, KV_KEV_KEY, kvCveDayKey } from "../state/kv.ts";
import type { CollectorWrite } from "../state/store.ts";
import { CVE_WINDOW_DAYS, collectCves, parseCursor, serializeCursor } from "./collect.ts";
import { parseDayBlob, parseRecord, publicRows, serializeDayBlob } from "./record.ts";
import { MAX_ROW_KEYS } from "./row.ts";
import { UNMAPPED, VENDOR_KEYS } from "./vendors.ts";

/**
 * The CVE collector against the recorded Patch Tuesday of 2026-12-08 (CVE-08, D-12): 2,752 new
 * PUBLISHED records, 300 re-touches of older ones and the REJECTED ones, through the real collector
 * on an in-memory store. The figures are printed as one `cve-budget` line and set the window length.
 * CVE records are from the CVE Program's cvelistV5 repository (test/fixtures/cve/README.md).
 */

type Fetcher = typeof fetchWithValidatedRedirect;

const NOW = Date.UTC(2026, 11, 8, 23, 30);
const DAY = "20261208";
const REGEN = 3_795; // 126.5 regenerations a day x 30, platform-budget.md
const READ_RUNS = 25 * 30; // one release read per hour plus the end-of-day catch-up, every day of the month
const PHASE31_COMMANDS = 16 * REGEN; // (6 existing + 10 history) x regenerations, Phase 31 re-run
// News and story history with evidence, from the budget-rerun fixture in state/kv.test.ts.
const PHASE31_BANDWIDTH = (162_000 + 29_725) * REGEN;
const COMMAND_TRIPWIRE = 300_000;
const BANDWIDTH_TRIPWIRE = 6_000_000_000;
const RESPONSE_LIMIT = 4_500_000; // Vercel non-streaming function response
const WRITE_LIMIT = 10_000_000; // largest single Upstash request
const CPU_LIMIT_MS = 1_500;
const STATUS_LIMIT = 8_192; // one ISR write unit
const bytes = (s: string) => Buffer.byteLength(s, "utf-8");

const records = gunzipSync(readFileSync(new URL("../../../test/fixtures/cve/patch-tuesday-2026-12-08.jsonl.gz", import.meta.url)))
  .toString("utf8")
  .trim()
  .split("\n");

test("the recorded Patch Tuesday stays inside every tripwire and fixes the window length", async (t) => {
  const zip = zipSync(
    Object.fromEntries(
      records.map((line) => [`deltaCves/${(JSON.parse(line) as { cveMetadata: { cveId: string } }).cveMetadata.cveId}.json`, strToU8(line)])
    )
  );
  const parsed = records.map((line) => parseRecord(JSON.parse(line))!);
  const oldest = dayKey(NOW - (CVE_WINDOW_DAYS - 1) * 86_400_000);
  const inWindow = parsed.filter((r) => r.state === "PUBLISHED" && r.datePublished !== null && dayKey(r.datePublished) >= oldest);
  const retouches = parsed.filter((r) => r.state === "PUBLISHED" && r.datePublished !== null && dayKey(r.datePublished) < oldest);
  // 2,752 were published on the day; 3 of the 300 re-touched records were published inside the window, so they are rows too.
  assert.deepEqual([inWindow.length, retouches.length], [2_755, 297]);

  const fetcher = (async (url: string) =>
    url.includes("/cve_2026-12-08_2300Z/") ? new Response(Buffer.from(zip)) : new Response(null, { status: 404 })) as Fetcher;
  const epssFetcher = (async () => new Response(epssBulkFile({ rows: 5, scoreDate: "2026-12-08T00:30:00Z" }))) as never;

  const mem = memoryStore();
  const puts: CollectorWrite[][] = [];
  const put = mem.store.collector.put;
  mem.store.collector.put = async (w) => (puts.push([...w]), put(w));
  mem.kv.set(
    KV_KEV_KEY,
    JSON.stringify({
      v: 1,
      lastModified: null,
      map: {
        version: 1,
        fetchedAt: "2026-12-08T00:00:00.000Z",
        catalogVersion: "2026.12.08",
        entries: Object.fromEntries(inWindow.slice(0, 5).map((r) => [r.id, { added: "2026-12-08", due: "2026-12-29", ransomware: false }])),
      },
    })
  );
  const lines: string[] = [];
  const deps = { fetcher, env: {}, emit: (l: string) => lines.push(l), epss: { fetcher: epssFetcher, minRows: 5, maxRows: 100, url: "https://epss.test/e.csv.gz" } };

  const cpu0 = process.cpuUsage();
  const status = await collectCves(mem.store, NOW, deps);
  const cpu = process.cpuUsage(cpu0);
  const cpuMs = Math.round((cpu.user + cpu.system) / 1000);
  const callsFirst = mem.calls.length;
  // The in-memory store counts one call per put; the Upstash adapter sends one SET per write, so commands are the gets plus the writes.
  const commandsOf = (calls: number, writes: number) => calls - 1 + writes;
  const cmdFirst = commandsOf(callsFirst, puts[0].length);

  const blobs = [...mem.kv].filter(([k]) => k.includes(":v:j:"));
  const blob = parseDayBlob(mem.kv.get(kvCveDayKey(DAY))!)!;
  const live = blob.rows.filter((r) => r.w !== 1);
  assert.equal(live.length, inWindow.length, "every in-window PUBLISHED record is a row");
  assert.equal(blob.rows.filter((r) => retouches.some((x) => x.id === r.i)).length, 0, "no re-touch of a record published before the window is a row");
  assert.equal(live.filter((r) => typeof r.kv === "string").length, 5, "KEV reaches exactly the listed ids");
  assert.equal(blobs.length, 1, "the whole day is one blob");

  const blobBytes = Math.max(...blobs.map(([, v]) => bytes(v)));
  const responseBytes = bytes(JSON.stringify(publicRows(blob)));
  const largestWrite = Math.max(...puts[0].map((w) => bytes(w.value)));
  // The recorded day has no record naming two known vendors, so ks costs nothing here. Size what it would cost if
  // every row did: n real keys on each row (ks plus ow), as the day response and as the stored blob.
  const withKeys = (n: number): [number, number] => {
    const keys = [...VENDOR_KEYS].filter((k) => k !== UNMAPPED).slice(0, n);
    const rows = blob.rows.map((r) => ({ ...r, k: keys[0], ks: keys, ow: keys.slice(0, 1) }));
    const day = { ...blob, rows };
    return [bytes(JSON.stringify(publicRows(day))), bytes(serializeDayBlob(day) ?? "")];
  };
  const [response2, blob2] = withKeys(2);
  const [response3, blob3] = withKeys(3);
  const [response64, blob64] = withKeys(MAX_ROW_KEYS);
  const statusBytes = bytes(JSON.stringify(status));
  // The fixture is one busy day; a week can touch more vendors. Every vendor of the table with rows, and 150 of them in counts24h:
  const all = [...VENDOR_KEYS].filter((k) => k !== UNMAPPED).map((k): [string, number] => [k, 999]);
  const statusBytesMax = bytes(JSON.stringify({ ...status, vendors: all, vendorCount: all.length, counts24h: all.slice(0, 150) }));
  const budget = JSON.parse(lines.find((l) => l.startsWith('budget {"p":"vcve"'))!.slice(7)) as { rcW: number; kvCmd: number; ok: number };
  assert.deepEqual([budget.rcW, budget.ok, budget.kvCmd], [0, 1, callsFirst], "no ISR write, healthy, and the line counts the store's commands");

  // Replay: the same release read again (cursor one hour back) writes no blob and no row changes.
  puts.length = 0;
  const cursor = parseCursor(mem.kv.get(KV_CVE_CURSOR_KEY)!)!;
  mem.kv.set(KV_CVE_CURSOR_KEY, serializeCursor({ ...cursor, hour: Date.UTC(2026, 11, 8, 22) }));
  const before = mem.kv.get(kvCveDayKey(DAY));
  const callsBefore = mem.calls.length;
  await collectCves(mem.store, NOW + 60_000, deps);
  const cmdReplay = commandsOf(mem.calls.length - callsBefore, puts[0].length);
  assert.deepEqual(puts.map((p) => p.map((w) => w.key)), [[KV_CVE_CURSOR_KEY]], "a replay writes the cursor only");
  assert.equal(mem.kv.get(kvCveDayKey(DAY)), before);

  // Months: the Phase 31 load, a cursor read on every regeneration, and every release read at the Patch Tuesday size.
  const kvMonth = PHASE31_COMMANDS + REGEN + READ_RUNS * cmdFirst;
  const bandwidthAt = (days: number) => PHASE31_BANDWIDTH + READ_RUNS * days * blobBytes + READ_RUNS * largestWrite;
  const bandwidthMonth = bandwidthAt(CVE_WINDOW_DAYS);
  const maxWindowDays = Math.floor((BANDWIDTH_TRIPWIRE - PHASE31_BANDWIDTH - READ_RUNS * largestWrite) / (READ_RUNS * blobBytes));

  t.diagnostic(
    "cve-budget " +
      JSON.stringify({
        rows: blob.rows.length,
        blobBytes,
        responseBytes,
        allRowsKeys: { response2, response3, response64, blob2, blob3, blob64 },
        largestWrite,
        cmdFirst,
        cmdReplay,
        cpuMs,
        statusBytes,
        statusBytesMax,
        kvMonth,
        bandwidthMonth,
        windowDays: CVE_WINDOW_DAYS,
        maxWindowDays,
      })
  );

  assert.ok(responseBytes <= RESPONSE_LIMIT, `day response ${responseBytes} B is over the ${RESPONSE_LIMIT} B function response limit`);
  assert.ok(response3 <= RESPONSE_LIMIT, `a day response with three keys on every row is ${response3} B, over ${RESPONSE_LIMIT} B`);
  assert.ok(blob64 <= WRITE_LIMIT, `a blob with 64 keys on every row is ${blob64} B, over ${WRITE_LIMIT} B`);
  assert.ok(largestWrite <= WRITE_LIMIT, `largest write ${largestWrite} B is over ${WRITE_LIMIT} B`);
  assert.ok(cpuMs <= CPU_LIMIT_MS, `collector cpu ${cpuMs} ms is over ${CPU_LIMIT_MS} ms`);
  assert.ok(statusBytes <= STATUS_LIMIT, `status ${statusBytes} B is over one write unit`);
  assert.ok(statusBytesMax <= 2 * STATUS_LIMIT, `status with every vendor ${statusBytesMax} B is over two write units`);
  assert.ok(kvMonth <= COMMAND_TRIPWIRE, `${kvMonth} commands a month is over ${COMMAND_TRIPWIRE}`);
  assert.ok(bandwidthMonth <= BANDWIDTH_TRIPWIRE, `${bandwidthMonth} B a month is over ${BANDWIDTH_TRIPWIRE}`);
  assert.ok(CVE_WINDOW_DAYS <= maxWindowDays, `CVE_WINDOW_DAYS ${CVE_WINDOW_DAYS} is above the measured limit ${maxWindowDays}`);

  // Cost of the same release through the shared history writer.
  const { recordHistory } = await import("../history/record-history.ts");
  const historyMem = memoryStore();
  const base = { stories: [], byCve: {}, detected: new Map() };
  await recordHistory(historyMem.store, NOW - 86_400_000, base);
  const batch = { records: new Map(parsed.map(rec => [rec.id, rec])), kev: {} };
  const start = process.cpuUsage();
  const result = await recordHistory(historyMem.store, NOW, { ...base, batch });
  const elapsed = process.cpuUsage(start);
  const historyCpu = (elapsed.user + elapsed.system) / 1000;
  const eventBytes = bytes(JSON.stringify(Object.fromEntries(historyMem.events.get(DAY)!)));
  const stateBytes = bytes(JSON.stringify(Object.fromEntries(historyMem.cves)));
  const editionBytes = bytes(JSON.stringify(result));
  assert.equal(historyMem.cves.size, 3056);
  assert.ok(historyMem.events.get(DAY)!.size >= 2752);
  assert.ok(eventBytes < RESPONSE_LIMIT && stateBytes < WRITE_LIMIT && editionBytes <= STATUS_LIMIT);
  assert.equal(result.changes.length, 0);
  assert.equal(result.history.briefDays?.[0].n, historyMem.events.get(DAY)!.size);
  historyMem.calls.length = 0;
  await recordHistory(historyMem.store, NOW + 60_000, { ...base, batch });
  assert.deepEqual(historyMem.calls, ["read"]);
  const { briefResponse } = await import("../history/brief.ts");
  const response = await briefResponse(DAY, "", NOW, { store: historyMem.store, env: {} });
  assert.equal(response.status, 200);
  const dayBytes = bytes(await response.text());
  // 30-day delta log sample. Model 1% of updates as material, three full buckets plus half of today
  // per regeneration, one CDN region (48 current + 3 x 4 closed day reads daily), and both state directions.
  const dayReads = 30 * (48 + 3 * 4);
  const touches = 20_887 + 65_096;
  const monthlyEvents = 20_887 + Math.ceil(65_096 * 0.01);
  const avgDay = eventBytes / historyMem.events.get(DAY)!.size * monthlyEvents / 30;
  const commands = kvMonth + dayReads * 2;
  const bandwidth = Math.ceil(bandwidthMonth + 2 * touches * stateBytes / records.length + avgDay * (30 + 3.5 * REGEN + dayReads));
  const twoRegionBandwidth = Math.ceil(bandwidth + avgDay * dayReads);
  t.diagnostic("history-budget " + JSON.stringify({
    stateBytes, eventBytes, editionBytes, dayBytes, historyCpu, commands, bandwidth, twoRegionBandwidth,
  }));
  assert.ok(commands <= COMMAND_TRIPWIRE && bandwidth <= BANDWIDTH_TRIPWIRE);
  assert.ok(cpuMs + historyCpu <= CPU_LIMIT_MS && dayBytes <= RESPONSE_LIMIT);
});
