import { test } from "node:test";
import assert from "node:assert/strict";
import { strToU8, zipSync } from "fflate";
import {
  CVE_LAG_THRESHOLD_MS,
  eodTag,
  expectedHourTags,
  hourTag,
  parseTag,
  readRelease,
  releaseUrl,
  type ReleaseTag,
} from "./release.ts";

const TAG: ReleaseTag = hourTag(Date.UTC(2026, 11, 23, 15));
type Fetcher = NonNullable<Parameters<typeof readRelease>[1]>["fetcher"];

const ok = (body: BodyInit | null, init: ResponseInit = {}) => (async () => new Response(body, init)) as Fetcher;
const json = (id: string) => strToU8(`{"cveMetadata":{"cveId":"${id}"}}`);

function zipWith(entries: Record<string, Uint8Array | [Uint8Array, { level: 0 }]>) {
  return new Uint8Array(zipSync(entries));
}

function chunkedBody(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(c) {
      for (const x of chunks) c.enqueue(x);
      c.close();
    },
  });
}

// --- tags -----------------------------------------------------------------

test("hourTag names the tag, asset, day and cut of an hourly release", () => {
  const t = hourTag(Date.UTC(2026, 11, 23, 15));
  assert.deepEqual(t, {
    tag: "cve_2026-12-23_1500Z",
    asset: "2026-12-23_delta_CVEs_at_1500Z.zip",
    kind: "hour",
    day: "20261223",
    cut: Date.UTC(2026, 11, 23, 15),
  });
  assert.equal(
    releaseUrl(t),
    "https://github.com/CVEProject/cvelistV5/releases/download/cve_2026-12-23_1500Z/2026-12-23_delta_CVEs_at_1500Z.zip"
  );
});

test("eodTag names the end-of-day release and cuts at 23:59:59Z", () => {
  const t = eodTag("20261222");
  assert.equal(t.tag, "cve_2026-12-22_at_end_of_day");
  assert.equal(t.asset, "2026-12-22_delta_CVEs_at_end_of_day.zip");
  assert.equal(t.kind, "eod");
  assert.equal(t.cut, Date.UTC(2026, 11, 22, 23, 59, 59));
});

test("parseTag round-trips both kinds and rejects a bad date, hour or trailing path", () => {
  assert.deepEqual(parseTag(TAG.tag), TAG);
  assert.deepEqual(parseTag(eodTag("20261222").tag), eodTag("20261222"));
  assert.equal(parseTag("cve_2026-02-30_0100Z"), null);
  assert.equal(parseTag("cve_2026-12-23_2400Z"), null);
  assert.equal(parseTag("cve_2026-12-23_1500Z/../x"), null);
});

const hours = (now: number) => expectedHourTags(now).map((t) => t.tag);

test("expectedHourTags at 15:19:59.999Z asks for 14:00Z and 13:00Z", () => {
  assert.deepEqual(hours(Date.UTC(2026, 11, 23, 15, 19, 59, 999)), ["cve_2026-12-23_1400Z", "cve_2026-12-23_1300Z"]);
});

test("expectedHourTags at 15:20:00.000Z asks for 15:00Z and 14:00Z", () => {
  assert.deepEqual(hours(Date.UTC(2026, 11, 23, 15, 20)), ["cve_2026-12-23_1500Z", "cve_2026-12-23_1400Z"]);
});

test("expectedHourTags at 01:25Z drops the always-empty 00:00Z tag", () => {
  assert.deepEqual(hours(Date.UTC(2026, 11, 23, 1, 25)), ["cve_2026-12-23_0100Z"]);
});

test("expectedHourTags at 00:30Z asks only for the previous day's 23:00Z", () => {
  assert.deepEqual(hours(Date.UTC(2026, 11, 23, 0, 30)), ["cve_2026-12-22_2300Z"]);
});

// --- readRelease: closed outcomes ----------------------------------------------

test("a 404 is missing, not a failure, and its body is cancelled", async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({ cancel: () => void (cancelled = true) });
  assert.deepEqual(await readRelease(TAG, { fetcher: ok(body, { status: 404 }) }), { status: "missing" });
  assert.equal(cancelled, true);
});

test("a 500 fails as http", async () => {
  assert.deepEqual(await readRelease(TAG, { fetcher: ok("no", { status: 500 }) }), { status: "failed", kind: "http" });
});

test("a TypeError from the fetcher fails as network", async () => {
  const fetcher = (async () => {
    throw new TypeError("fetch failed");
  }) as Fetcher;
  assert.deepEqual(await readRelease(TAG, { fetcher }), { status: "failed", kind: "network" });
});

test("a rejected redirect fails as redirect", async () => {
  const fetcher = (async () => {
    throw new Error("Rejected redirect: host mismatch (a !== b)");
  }) as Fetcher;
  assert.deepEqual(await readRelease(TAG, { fetcher }), { status: "failed", kind: "redirect" });
});

test("a Content-Length over the cap fails as cap before any body read", async () => {
  let pulls = 0;
  const body = new ReadableStream<Uint8Array>(
    { pull: () => void pulls++ },
    { highWaterMark: 0 }
  );
  const res = await readRelease(TAG, { fetcher: ok(body, { headers: { "content-length": "30000000" } }) });
  assert.deepEqual(res, { status: "failed", kind: "cap" });
  assert.equal(pulls, 0, "the body was never read");
});

test("a body that streams past the byte cap fails as cap", async () => {
  const body = chunkedBody([new Uint8Array(600), new Uint8Array(600)]);
  const res = await readRelease(TAG, { fetcher: ok(body), caps: { maxBytes: 1000 } });
  assert.deepEqual(res, { status: "failed", kind: "cap" });
});

test("a body that never ends fails as timeout inside the budget", async () => {
  const body = new ReadableStream<Uint8Array>({ pull: () => new Promise(() => {}) }, { highWaterMark: 0 });
  const t0 = performance.now();
  const res = await readRelease(TAG, { fetcher: ok(body), caps: { budgetMs: 50 } });
  assert.deepEqual(res, { status: "failed", kind: "timeout" });
  assert.ok(performance.now() - t0 < 1000);
});

test("random bytes that are not a zip fail as zip", async () => {
  const junk = Uint8Array.from({ length: 200 }, (_, i) => (i * 7) % 256);
  assert.deepEqual(await readRelease(TAG, { fetcher: ok(junk) }), { status: "failed", kind: "zip" });
});

// --- readRelease: unzip caps and entry filter -------------------------------------

test("more entries than the entry cap fails as cap", async () => {
  const zip = zipWith({
    "deltaCves/CVE-2026-0001.json": json("CVE-2026-0001"),
    "deltaCves/CVE-2026-0002.json": json("CVE-2026-0002"),
    "deltaCves/CVE-2026-0003.json": json("CVE-2026-0003"),
    "deltaCves/CVE-2026-0004.json": json("CVE-2026-0004"),
  });
  const res = await readRelease(TAG, { fetcher: ok(zip), caps: { maxEntries: 3 } });
  assert.deepEqual(res, { status: "failed", kind: "cap" });
});

test("a declared uncompressed total over the cap fails as cap", async () => {
  const zip = zipWith({
    "deltaCves/CVE-2026-0001.json": strToU8("x".repeat(400)),
    "deltaCves/CVE-2026-0002.json": strToU8("x".repeat(400)),
  });
  const res = await readRelease(TAG, { fetcher: ok(zip), caps: { maxTotalBytes: 500 } });
  assert.deepEqual(res, { status: "failed", kind: "cap" });
});

test("only deflated deltaCves/CVE-*.json entries under the file cap are kept, keyed by CVE id", async () => {
  const zip = zipWith({
    "deltaCves/../x.json": json("CVE-2026-0001"),
    "CVE-2026-1234.json": json("CVE-2026-1234"),
    "deltaCves/CVE-2026-1234.txt": json("CVE-2026-1234"),
    "deltaCves/CVE-2026-5555.json": [json("CVE-2026-5555"), { level: 0 }],
    "deltaCves/CVE-2026-6666.json": strToU8("x".repeat(500)),
    "deltaCves/CVE-2026-1234.json": json("CVE-2026-1234"),
  });
  const res = await readRelease(TAG, { fetcher: ok(zip), caps: { maxFileBytes: 200 } });
  assert.equal(res.status, "ok");
  if (res.status === "ok") {
    assert.deepEqual([...res.files.keys()], ["CVE-2026-1234"]);
    assert.equal(res.entries, 6);
    assert.equal(res.bytes, zip.byteLength);
  }
});

test("the lag threshold is the 3 h default and never drops below the 2.5 h floor", () => {
  assert.equal(CVE_LAG_THRESHOLD_MS, 10_800_000);
  assert.ok(CVE_LAG_THRESHOLD_MS >= 9_000_000);
});
