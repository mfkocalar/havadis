import { test } from "node:test";
import assert from "node:assert/strict";
import { USER_AGENT } from "../config/crawler.ts";
import { parseBudgetLine } from "../budgetLine.ts";
import { KEV_CACHE_KEY, fetchKevConditional, loadKev, parseKev, parseStoredKev, produceKev } from "./kev.ts";
import { KEV_CHECK_INTERVAL_MS, SIGNAL_RETRY_MS } from "./config.ts";
import { KV_KEV_CHECK_KEY, KV_KEV_KEY } from "../state/kv.ts";
import { MAX_WAIT_MS } from "../ingest/health.ts";
import { RETRY_AFTER_CAP_MS } from "../ingest/outcome.ts";
import { serializeCheckRecord } from "../state/store.ts";

/**
 * Hermetic tests for the KEV validator and producer (ENR-01, D-19): no
 * network, no clock. Fetchers are injected and built from `new Response(...)`.
 */

const NOW = Date.parse("2026-10-09T12:00:00.000Z");

function raw(id: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    cveID: id,
    vendorProject: "Vendor",
    product: "Product",
    vulnerabilityName: "Name",
    dateAdded: "2024-05-01",
    shortDescription: "text",
    requiredAction: "text",
    dueDate: "2024-05-22",
    knownRansomwareCampaignUse: "Unknown",
    notes: "",
    cwes: [],
    ...over,
  };
}

function validId(i: number): string {
  return `CVE-2024-${String(1000 + i)}`;
}

function validEntries(n: number): Record<string, unknown>[] {
  return Array.from({ length: n }, (_, i) => raw(validId(i)));
}

function feedOf(vulns: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: "CISA Catalog of Known Exploited Vulnerabilities",
    catalogVersion: "2026.10.08",
    dateReleased: "2026-10-08T00:00:00.000Z",
    count: vulns.length,
    vulnerabilities: vulns,
    ...extra,
  };
}

const keys = (o: object): string[] => Object.keys(o).sort();

/**
 * Key sets of the cached KEV map, per KEV cache-key version. NEVER edit an
 * existing entry: a shape change adds a new entry under the next version
 * (havadis-kev-v2) and bumps KEV_CACHE_KEY in src/lib/enrichment/kev.ts in the
 * same commit, because Vercel's Data Cache persists across deployments and an
 * unchanged key would serve old-shape JSON to new code.
 */
const PINNED_KEV_SHAPES: Record<string, { map: string[]; entry: string[] }> = {
  "havadis-kev-v1": {
    map: ["catalogVersion", "entries", "fetchedAt", "version"],
    entry: ["added", "due", "ransomware"],
  },
};

test("parseKev slims a feed to added, due and ransomware per entry", () => {
  const feed = feedOf([
    raw("CVE-2024-0001", { knownRansomwareCampaignUse: "Known" }),
    raw("CVE-2024-0002", { knownRansomwareCampaignUse: "Unknown" }),
    raw("CVE-2024-0003", { knownRansomwareCampaignUse: "known" }),
    raw("CVE-2024-0004", { knownRansomwareCampaignUse: undefined, dueDate: "" }),
  ]);
  const map = parseKev(feed, NOW, { minEntries: 3 });
  assert.equal(map.version, 1);
  assert.equal(map.fetchedAt, new Date(NOW).toISOString());
  assert.equal(map.catalogVersion, "2026.10.08");
  assert.equal(Object.keys(map.entries).length, 4);
  for (const e of Object.values(map.entries)) {
    assert.deepStrictEqual(keys(e), ["added", "due", "ransomware"]);
  }
  assert.equal(map.entries["CVE-2024-0001"].ransomware, true);
  assert.equal(map.entries["CVE-2024-0002"].ransomware, false);
  assert.equal(map.entries["CVE-2024-0003"].ransomware, false);
  assert.equal(map.entries["CVE-2024-0004"].ransomware, false);
  assert.equal(map.entries["CVE-2024-0004"].due, "");
});

test("the parsed map survives a JSON round trip and matches its pinned shape", () => {
  const map = parseKev(feedOf(validEntries(4)), NOW, { minEntries: 3 });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(map)), map);

  const pinned = PINNED_KEV_SHAPES[KEV_CACHE_KEY];
  assert.ok(pinned, `no pinned shape for ${KEV_CACHE_KEY}: add one when bumping the key`);
  assert.deepStrictEqual(keys(map), pinned.map);
  assert.ok(Object.keys(map.entries).length > 0);
  for (const entry of Object.values(map.entries)) {
    assert.deepStrictEqual(keys(entry), pinned.entry);
  }
});

test("parseKev rejects feeds that are not a usable catalog", () => {
  const limits = { minEntries: 50 };
  const rejects = (json: unknown, l: { minEntries?: number; maxSlimBytes?: number } = limits) =>
    assert.throws(() => parseKev(json, NOW, l), /kev rejected/);

  rejects(null);
  rejects([]);
  rejects("text");
  rejects({ title: "no list" });
  rejects({ vulnerabilities: "nope" });
  // count disagrees with the array length
  rejects(feedOf(validEntries(60), { count: 61 }));
  rejects(feedOf(validEntries(60), { count: "60" }));
  // zero valid entries is rejected even with a floor of zero
  rejects(feedOf([]), { minEntries: 0 });
  // valid entries below the floor
  rejects(feedOf(validEntries(4)), { minEntries: 5 });
  // schema drift: 2 invalid among 100 valid is above 1 percent
  rejects(feedOf([...validEntries(100), raw("bad"), raw("worse")]));
  // slim map over its byte cap
  rejects(feedOf(validEntries(200)), { minEntries: 100, maxSlimBytes: 1000 });
});

test("parseKev tolerates a single invalid entry among many (under 1 percent)", () => {
  const map = parseKev(feedOf([...validEntries(200), raw("not-a-cve")]), NOW, {
    minEntries: 100,
  });
  assert.equal(Object.keys(map.entries).length, 200);
});

test("parseKev skips entries with a malformed ID, date or due date, without failing", () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ["CVE-2025-0001", { cveID: "cve-2025-0001" }],
    ["CVE-2025-0002", { cveID: "CVE-2025-0002 trailing" }],
    ["__proto__", { cveID: "__proto__" }],
    ["CVE-2025-0004", { dateAdded: "2026-02-30" }],
    ["CVE-2025-0005", { dateAdded: "2021-11-02" }],
    ["CVE-2025-0006", { dateAdded: "2026-10-11" }], // two days after NOW
    ["CVE-2025-0007", { dueDate: "soon" }],
  ];
  for (const [id, over] of cases) {
    const map = parseKev(feedOf([...validEntries(200), raw(id, over)]), NOW, { minEntries: 100 });
    assert.equal(Object.keys(map.entries).length, 200, `${JSON.stringify(over)} should be skipped`);
    assert.equal(Object.hasOwn(map.entries, id), false);
    assert.equal(Object.hasOwn(map.entries, "__proto__"), false);
    assert.equal(Object.getPrototypeOf(map.entries), Object.prototype);
  }
});

test("parseKev accepts the boundary dates and a UTC date one day ahead", () => {
  const map = parseKev(
    feedOf([
      ...validEntries(200),
      raw("CVE-2025-0101", { dateAdded: "2021-11-03" }),
      raw("CVE-2025-0102", { dateAdded: "2026-10-10" }), // UTC date of NOW plus one day
    ]),
    NOW,
    { minEntries: 100 }
  );
  assert.equal(map.entries["CVE-2025-0101"].added, "2021-11-03");
  assert.equal(map.entries["CVE-2025-0102"].added, "2026-10-10");
});

test("parseKev builds fresh literals: a hostile __proto__ key on an entry is never copied", () => {
  const hostile = JSON.parse(
    '{"cveID":"CVE-2025-0200","dateAdded":"2025-01-01","dueDate":"2025-01-22",' +
      '"knownRansomwareCampaignUse":"Known","__proto__":{"added":"2099-01-01","polluted":true}}'
  ) as unknown;
  const map = parseKev(feedOf([...validEntries(200), hostile]), NOW, { minEntries: 100 });
  const entry = map.entries["CVE-2025-0200"];
  assert.deepStrictEqual(keys(entry), ["added", "due", "ransomware"]);
  assert.equal(entry.added, "2025-01-01");
  assert.equal(Object.getPrototypeOf(entry), Object.prototype);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test("parseKev keeps the first valid entry of a duplicate cveID", () => {
  const map = parseKev(
    feedOf([
      ...validEntries(200),
      raw(validId(0), { dateAdded: "2025-09-09", knownRansomwareCampaignUse: "Known" }),
    ]),
    NOW,
    { minEntries: 100 }
  );
  assert.equal(Object.keys(map.entries).length, 200);
  assert.equal(map.entries[validId(0)].added, "2024-05-01");
  assert.equal(map.entries[validId(0)].ransomware, false);
});

test("parseKev replaces an unusable catalogVersion with 'unknown'", () => {
  const feed = feedOf(validEntries(4), { catalogVersion: "<script>alert(1)</script>" });
  assert.equal(parseKev(feed, NOW, { minEntries: 3 }).catalogVersion, "unknown");
  const noVersion = feedOf(validEntries(4), { catalogVersion: undefined });
  assert.equal(parseKev(noVersion, NOW, { minEntries: 3 }).catalogVersion, "unknown");
});

test("produceKev fetches the given URL with the crawler User-Agent and no next option", async () => {
  const calls: Array<{ url: string; init: RequestInit & { next?: unknown } }> = [];
  const url = "http://127.0.0.1:9/kev.json";
  const map = await produceKev(NOW, {
    url,
    minEntries: 3,
    fetcher: async (u, init) => {
      calls.push({ url: u, init: init ?? {} });
      return new Response(JSON.stringify(feedOf(validEntries(4))), { status: 200 });
    },
  });
  assert.equal(Object.keys(map.entries).length, 4);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, url);
  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(headers["User-Agent"], USER_AGENT);
  assert.equal("next" in calls[0].init, false);
});

test("produceKev rejects (so the cache keeps the last map) on every failure", async () => {
  const respond = (res: () => Response) => ({ fetcher: async () => res(), minEntries: 3 });
  await assert.rejects(
    produceKev(NOW, respond(() => new Response("nope", { status: 500 }))),
    /kev rejected: status 500/
  );
  await assert.rejects(
    produceKev(NOW, respond(() => new Response("<html>not json</html>", { status: 200 }))),
    /kev rejected: invalid JSON/
  );
  await assert.rejects(
    produceKev(NOW, respond(() => new Response(JSON.stringify(feedOf([])), { status: 200 }))),
    /kev rejected/
  );
  await assert.rejects(
    produceKev(NOW, {
      minEntries: 3,
      maxRawBytes: 50,
      fetcher: async () => new Response(JSON.stringify(feedOf(validEntries(4))), { status: 200 }),
    }),
    /kev rejected: Response body exceeded 50 byte cap/
  );
  await assert.rejects(
    produceKev(NOW, {
      fetcher: async () => {
        throw new Error("connect refused");
      },
    }),
    /kev rejected: connect refused/
  );
});

/**
 * produceKev logs exactly one budget line per call (PLAT-04, D-03). console.info
 * is mocked and its calls are parsed back.
 */
function budgetLinesOf(info: { mock: { calls: Array<{ arguments: unknown[] }> } }) {
  return info.mock.calls.map((c) => parseBudgetLine(String(c.arguments[0])));
}

test("produceKev logs one kev budget line on a valid feed with the map's own counts", async (t) => {
  const info = t.mock.method(console, "info", () => {});
  const map = await produceKev(NOW, {
    minEntries: 3,
    fetcher: async () => new Response(JSON.stringify(feedOf(validEntries(4))), { status: 200 }),
  });

  const lines = budgetLinesOf(info);
  assert.equal(lines.length, 1);
  const line = lines[0];
  assert.ok(line, "the logged line parses");
  assert.equal(line.p, "kev");
  assert.equal(line.ok, 1);
  assert.equal(line.n, Object.keys(map.entries).length);
  assert.equal(line.bytes, Buffer.byteLength(JSON.stringify(map), "utf-8"));
  assert.equal(line.rcW, 1);
});

test("produceKev on an HTTP 500 still rejects and logs one line with ok 0 and rcW 0", async (t) => {
  const info = t.mock.method(console, "info", () => {});
  await assert.rejects(
    produceKev(NOW, {
      minEntries: 3,
      fetcher: async () => new Response("nope", { status: 500 }),
    }),
    /kev rejected: status 500/
  );

  const lines = budgetLinesOf(info);
  assert.equal(lines.length, 1);
  assert.equal(lines[0]?.p, "kev");
  assert.equal(lines[0]?.ok, 0);
  assert.equal(lines[0]?.rcW, 0);
});

test("the kev line carries no CVE ID and no URL", async (t) => {
  const info = t.mock.method(console, "info", () => {});
  await produceKev(NOW, {
    minEntries: 3,
    url: "http://127.0.0.1:9/kev.json",
    fetcher: async () => new Response(JSON.stringify(feedOf(validEntries(4))), { status: 200 }),
  });
  assert.equal(info.mock.calls.length, 1);
  const text = String(info.mock.calls[0].arguments[0]);
  assert.ok(!text.includes("CVE-"));
  assert.ok(!text.includes("http"));
});

// ---- conditional check and the KV-backed loader (ENR-10, D-05, D-06) ----

const HOUR = 60 * 60 * 1000;
const LM = "Fri, 05 Dec 2026 10:00:00 GMT";
const quiet = () => {};
const goodFeed = () => JSON.stringify(feedOf(validEntries(4)));
const slim = (ids: string[], fetchedAt = new Date(NOW - 2 * HOUR).toISOString()) => ({
  version: 1,
  fetchedAt,
  catalogVersion: "2026.10.08",
  entries: Object.fromEntries(ids.map((id) => [id, { added: "2024-05-01", due: "2024-05-22", ransomware: false }])),
});
const stored = (ids: string[], lastModified: string | null = LM) =>
  JSON.stringify({ v: 1, lastModified, map: slim(ids) });
const check = (checkedAt: number | null, nextAt: number) => serializeCheckRecord({ v: 1, checkedAt, nextAt });
const respond = (status: number, body: string | null = null, headers: Record<string, string> = {}) => {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetcher = async (url: string, init: RequestInit = {}) => {
    calls.push({ url, headers: { ...(init.headers as Record<string, string>) } });
    return new Response(body, { status, headers });
  };
  return { fetcher, calls };
};
const deps = (fetcher: never) => ({ fetcher, minEntries: 3, emit: quiet });

test("fetchKevConditional sends If-Modified-Since only with a stored Last-Modified, never an ETag validator", async () => {
  const a = respond(200, goodFeed(), { "last-modified": LM });
  const ok = await fetchKevConditional(LM, NOW, { fetcher: a.fetcher as never });
  assert.equal(ok.kind, "ok");
  assert.equal(ok.kind === "ok" && ok.lastModified, LM);
  assert.equal(a.calls[0].headers["If-Modified-Since"], LM);
  assert.equal(a.calls[0].headers["User-Agent"], USER_AGENT);
  assert.equal(Object.keys(a.calls[0].headers).some((h) => h.toLowerCase() === "if-none-match"), false);

  const b = respond(200, goodFeed());
  await fetchKevConditional(null, NOW, { fetcher: b.fetcher as never });
  assert.equal("If-Modified-Since" in b.calls[0].headers, false);
});

test("fetchKevConditional: 304 is not-modified; a bad status carries Retry-After; a Last-Modified with a control character is dropped", async () => {
  assert.deepEqual(await fetchKevConditional(LM, NOW, { fetcher: respond(304).fetcher as never }), { kind: "not-modified" });
  assert.deepEqual(
    await fetchKevConditional(LM, NOW, { fetcher: respond(503, "x", { "retry-after": "7200" }).fetcher as never }),
    { kind: "error", retryAfterMs: 7_200_000 }
  );
  assert.deepEqual(await fetchKevConditional(LM, NOW, { fetcher: respond(500).fetcher as never }), { kind: "error", retryAfterMs: null });
  const bad = await fetchKevConditional(LM, NOW, {
    fetcher: (async () => ({
      status: 200,
      ok: true,
      body: null,
      text: async () => goodFeed(),
      headers: new Headers({ "last-modified": "ok" }) as Headers,
    })) as never,
  });
  assert.equal(bad.kind, "ok");
  // The header check itself: a value with a control character fails cleanValidator.
  const ctl = await fetchKevConditional(LM, NOW, {
    fetcher: (async () => {
      const res = new Response(goodFeed(), { status: 200 });
      Object.defineProperty(res, "headers", { value: { get: (n: string) => (n === "last-modified" ? "bad\x01value" : null) } });
      return res;
    }) as never,
  });
  assert.equal(ctl.kind === "ok" && ctl.lastModified, null);
});

test("fetchKevConditional: a throwing fetcher and an invalid JSON body are errors, not throws", async () => {
  const boom = await fetchKevConditional(LM, NOW, { fetcher: (async () => { throw new Error("net"); }) as never });
  assert.deepEqual(boom, { kind: "error", retryAfterMs: null });
  const junk = await fetchKevConditional(LM, NOW, { fetcher: respond(200, "{nope").fetcher as never });
  assert.deepEqual(junk, { kind: "error", retryAfterMs: null });
});

test("loadKev: 200 with no stored copy parses, writes both keys, and the entries are readable", async () => {
  const r = respond(200, goodFeed(), { "last-modified": LM });
  const out = await loadKev({ kev: null, chk: null }, NOW, deps(r.fetcher as never));
  assert.equal(out.read.status, "ok");
  assert.equal(out.read.status === "ok" && Object.keys(out.read.map.entries).length, 4);
  assert.deepEqual(Object.keys(out.writes).sort(), [KV_KEV_KEY, KV_KEV_CHECK_KEY].sort());
  const rec = parseStoredKev(out.writes[KV_KEV_KEY]);
  assert.equal(rec?.lastModified, LM);
  assert.equal(JSON.parse(out.writes[KV_KEV_CHECK_KEY]).nextAt, NOW + KEV_CHECK_INTERVAL_MS);
  assert.equal("If-Modified-Since" in r.calls[0].headers, false, "no stored copy, no validator");
});

test("loadKev: a 200 parseKev rejects keeps the stored copy and writes only the check record", async () => {
  const r = respond(200, JSON.stringify(feedOf(validEntries(2))));
  const out = await loadKev(
    { kev: stored(["CVE-2024-0001"]), chk: check(NOW - 2 * HOUR, NOW - 1) },
    NOW,
    deps(r.fetcher as never)
  );
  assert.deepEqual(Object.keys(out.writes), [KV_KEV_CHECK_KEY]);
  const chk = JSON.parse(out.writes[KV_KEV_CHECK_KEY]);
  assert.equal(chk.checkedAt, NOW - 2 * HOUR, "the old successful check time is kept");
  assert.equal(chk.nextAt, NOW + SIGNAL_RETRY_MS);
  assert.equal(out.read.status === "ok" && out.read.map.fetchedAt, new Date(NOW - 2 * HOUR).toISOString());
});

test("loadKev: failure backs off by Retry-After, capped by MAX_WAIT_MS, else SIGNAL_RETRY_MS", async () => {
  const run = async (headers: Record<string, string>) => {
    const out = await loadKev(
      { kev: stored(["CVE-2024-0001"]), chk: check(NOW - HOUR, NOW - 1) },
      NOW,
      deps(respond(503, "x", headers).fetcher as never)
    );
    return JSON.parse(out.writes[KV_KEV_CHECK_KEY]).nextAt as number;
  };
  assert.equal(await run({ "retry-after": "7200" }), NOW + 7_200_000);
  // parseRetryAfter caps at 12 h first, which is already under MAX_WAIT_MS (nextCheckAt's own cap is tested in store.test.ts).
  assert.equal(await run({ "retry-after": "9999999" }), NOW + RETRY_AFTER_CAP_MS);
  assert.ok(RETRY_AFTER_CAP_MS <= MAX_WAIT_MS);
  assert.equal(await run({}), NOW + SIGNAL_RETRY_MS);
});

test("loadKev: 304 with a stored copy rewrites only the check record and refreshes the copy's age", async () => {
  const r = respond(304);
  const out = await loadKev({ kev: stored(["CVE-2024-0001"]), chk: check(NOW - 2 * HOUR, NOW - 1) }, NOW, deps(r.fetcher as never));
  assert.deepEqual(Object.keys(out.writes), [KV_KEV_CHECK_KEY]);
  const chk = JSON.parse(out.writes[KV_KEV_CHECK_KEY]);
  assert.deepEqual([chk.checkedAt, chk.nextAt], [NOW, NOW + KEV_CHECK_INTERVAL_MS]);
  assert.equal(out.read.status === "ok" && out.read.map.fetchedAt, new Date(NOW).toISOString());
  assert.equal(r.calls[0].headers["If-Modified-Since"], LM);
});

test("loadKev: 304 with no stored copy is a failure, never an empty map", async () => {
  const out = await loadKev({ kev: null, chk: null }, NOW, deps(respond(304).fetcher as never));
  assert.deepEqual(out.read, { status: "unavailable" });
  assert.deepEqual(Object.keys(out.writes), [KV_KEV_CHECK_KEY]);
  assert.equal(JSON.parse(out.writes[KV_KEV_CHECK_KEY]).checkedAt, null);
  assert.equal(JSON.parse(out.writes[KV_KEV_CHECK_KEY]).nextAt, NOW + SIGNAL_RETRY_MS);
});

test("loadKev: no request at now = nextAt - 1, exactly one at now = nextAt", async () => {
  const rec = { kev: stored(["CVE-2024-0001"]), chk: check(NOW - HOUR, NOW) };
  const early = respond(304);
  const a = await loadKev(rec, NOW - 1, deps(early.fetcher as never));
  assert.equal(early.calls.length, 0);
  assert.deepEqual(a.writes, {});
  assert.equal(a.read.status, "ok");
  const due = respond(304);
  await loadKev(rec, NOW, deps(due.fetcher as never));
  assert.equal(due.calls.length, 1);
});

test("loadKev: an absent check record is due even when a copy is stored", async () => {
  const r = respond(304);
  await loadKev({ kev: stored(["CVE-2024-0001"]), chk: null }, NOW, deps(r.fetcher as never));
  assert.equal(r.calls.length, 1);
});

test("stored KEV records that are corrupt parse as absent (T-26-04)", () => {
  const good = JSON.parse(stored(["CVE-2024-0001"]));
  type Rec = { v: number; lastModified: string | null; map: { version: number; fetchedAt: string; entries: Record<string, { added: string; due: string; ransomware: unknown }> } };
  const bad = (mutate: (o: Rec) => void) => {
    const o = JSON.parse(JSON.stringify(good)) as Rec;
    mutate(o);
    return JSON.stringify(o);
  };
  assert.ok(parseStoredKev(JSON.stringify(good)));
  assert.equal(parseStoredKev(null), null);
  assert.equal(parseStoredKev("{not json"), null);
  assert.equal(parseStoredKev(bad((o) => (o.v = 2))), null);
  assert.equal(parseStoredKev(bad((o) => (o.map.version = 2))), null);
  assert.equal(parseStoredKev(bad((o) => (o.lastModified = "bad\x01"))), null);
  assert.equal(parseStoredKev(bad((o) => (o.map.entries["not-a-cve"] = o.map.entries["CVE-2024-0001"]))), null);
  assert.equal(parseStoredKev(bad((o) => (o.map.entries["CVE-2024-0001"].added = "2024-13-40"))), null);
  assert.equal(parseStoredKev(bad((o) => (o.map.entries["CVE-2024-0001"].ransomware = "yes"))), null);
  assert.equal(parseStoredKev(bad((o) => (o.map.fetchedAt = "never"))), null);
  assert.equal(parseStoredKev(JSON.stringify(good).replace(/^\{/, '{"__proto__":{"v":9},')) !== null, true, "a __proto__ member is ignored, not copied");
  assert.equal(({} as { v?: unknown }).v, undefined);
  assert.equal(parseStoredKev("x".repeat(300 * 1024)), null, "over the byte cap");
});
