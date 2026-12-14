import { test } from "node:test";
import assert from "node:assert/strict";
import * as freshness from "./freshness.ts"; // RED: constants not exported yet
import {
  checkFreshness,
  editionVerdict,
  extractEditionTimestamp,
  FRESH_MAX_AGE_MS,
  STALE_MAX_AGE_MS,
  type CheckDeps,
} from "./freshness.ts";

/**
 * Hermetic tests for the freshness verdict, extractors and check loop
 * (FRESH-02, FRESH-03; D-01): no network and no clock; `now` is injected.
 */

const NOW = Date.parse("2026-12-14T12:00:00.000Z");
const iso = (ageMs: number) => new Date(NOW - ageMs).toISOString();

test("editionVerdict: fresh through exactly 1 h, stale through exactly 3 h, failed beyond", () => {
  assert.equal(FRESH_MAX_AGE_MS, 3_600_000);
  assert.equal(STALE_MAX_AGE_MS, 10_800_000);
  assert.equal(editionVerdict(iso(0), NOW), "fresh");
  assert.equal(editionVerdict(iso(3_600_000), NOW), "fresh");
  assert.equal(editionVerdict(iso(3_600_001), NOW), "stale");
  assert.equal(editionVerdict(iso(10_800_000), NOW), "stale");
  assert.equal(editionVerdict(iso(10_800_001), NOW), "failed");
});

test("editionVerdict: a future-dated timestamp is unknown, never fresh (D-01 literal)", () => {
  assert.equal(editionVerdict(iso(-1), NOW), "unknown");
});

test("editionVerdict: missing or unreadable input is unknown", () => {
  for (const value of [undefined, null, "", "garbage", 1734170000000, {}]) {
    assert.equal(editionVerdict(value, NOW), "unknown", String(value));
  }
});

test("extractEditionTimestamp json: reads _havadis.generated_at, null for anything else", () => {
  const body = JSON.stringify({ _havadis: { generated_at: "2026-12-14T11:50:00.000Z", refresh_seconds: 900 } });
  assert.equal(extractEditionTimestamp("json", body), "2026-12-14T11:50:00.000Z");
  assert.equal(extractEditionTimestamp("json", "{not json"), null);
  assert.equal(extractEditionTimestamp("json", JSON.stringify({ items: [] })), null);
  assert.equal(extractEditionTimestamp("json", JSON.stringify({ _havadis: { generated_at: 5 } })), null);
  assert.equal(extractEditionTimestamp("json", "null"), null);
});

/** A fake fetch answering one response per call, in order; the last one repeats. */
function deps(responses: Response[], sleeps: number[] = []): CheckDeps & { urls: string[] } {
  const urls: string[] = [];
  let i = 0;
  return {
    urls,
    fetch: async (url) => {
      urls.push(url);
      return responses[Math.min(i++, responses.length - 1)].clone();
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    now: () => NOW,
  };
}

const jsonBody = (ageMs: number) => JSON.stringify({ _havadis: { generated_at: iso(ageMs) } });

test("checkFreshness: a fresh /feed.json yields one fresh row with the response headers", async () => {
  const d = deps([new Response(jsonBody(600_000), { status: 200, headers: { "x-vercel-cache": "HIT", age: "42" } })]);
  const rows = await checkFreshness("https://site.example/", d);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    path: "/feed.json",
    attempt: 1,
    verdict: "fresh",
    edition: iso(600_000),
    editionAgeS: 600,
    http: 200,
    cache: "HIT",
    ageHeader: "42",
    reason: null,
    at: new Date(NOW).toISOString(),
  });
  assert.deepEqual(d.urls, ["https://site.example/feed.json"]);
});

test("checkFreshness: a rejecting fetch is unknown with reason 'fetch failed'", async () => {
  const rows = await checkFreshness("https://site.example", {
    fetch: async () => {
      throw new Error("secret upstream text");
    },
    sleep: async () => {},
    now: () => NOW,
  });
  assert.equal(rows[0].verdict, "unknown");
  assert.equal(rows[0].reason, "fetch failed");
});

test("checkFreshness: a non-200 status is unknown with reason 'http 404'", async () => {
  const rows = await checkFreshness("https://site.example", deps([new Response("nope", { status: 404 })]));
  assert.equal(rows[0].verdict, "unknown");
  assert.equal(rows[0].reason, "http 404");
  assert.equal(rows[0].http, 404);
});

test("checkFreshness: a body without a timestamp is unknown with reason 'no timestamp'", async () => {
  const rows = await checkFreshness("https://site.example", deps([new Response("{}", { status: 200 })]));
  assert.equal(rows[0].verdict, "unknown");
  assert.equal(rows[0].reason, "no timestamp");
});

test("extractEditionTimestamp rss: the trimmed lastBuildDate text, null when absent", () => {
  const xml = "<rss><channel><title>t</title><lastBuildDate> Mon, 14 Dec 2026 15:31:40 GMT </lastBuildDate></channel></rss>";
  assert.equal(extractEditionTimestamp("rss", xml), "Mon, 14 Dec 2026 15:31:40 GMT");
  assert.equal(extractEditionTimestamp("rss", "<rss><channel></channel></rss>"), null);
});

test("extractEditionTimestamp html: the dateTime of the time tag carrying data-last-updated", () => {
  const want = "2026-12-14T15:26:37.495Z";
  const cases = [
    `<time data-last-updated="" dateTime="${want}" title="x">Updated 15:26 UTC</time>`,
    `<time data-last-updated="" datetime="${want}">Updated</time>`,
    `<time datetime="${want}" class="a" data-last-updated="">Updated</time>`,
  ];
  for (const html of cases) assert.equal(extractEditionTimestamp("html", `<main>${html}</main>`), want, html);
  assert.equal(extractEditionTimestamp("html", `<time dateTime="${want}">x</time>`), null, "no data-last-updated");
  assert.equal(extractEditionTimestamp("html", "<main>empty state</main>"), null, "no time tag");
});

/** A fake fetch answering per path: each path takes its responses in order, the last repeating. */
function byPath(table: Record<string, Response[]>, sleeps: number[] = []): CheckDeps & { calls: string[] } {
  const calls: string[] = [];
  const seen: Record<string, number> = {};
  return {
    calls,
    fetch: async (url) => {
      const path = new URL(url).pathname;
      calls.push(path);
      const list = table[path];
      const n = seen[path] ?? 0;
      seen[path] = n + 1;
      return list[Math.min(n, list.length - 1)].clone();
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    now: () => NOW,
  };
}

const rssBody = (ageMs: number) => `<rss><channel><lastBuildDate>${new Date(NOW - ageMs).toUTCString()}</lastBuildDate></channel></rss>`;
const htmlBody = (ageMs: number) => `<main><time data-last-updated="" dateTime="${iso(ageMs)}">u</time></main>`;
const ok = (body: string) => new Response(body, { status: 200 });

test("checkFreshness: a stale target is re-read once after RETRY_DELAY_MS and the retry is final", async () => {
  assert.equal((freshness as Record<string, unknown>).RETRY_DELAY_MS, 60_000);
  const sleeps: number[] = [];
  const d = byPath(
    {
      "/feed.json": [ok(jsonBody(0))],
      "/feed.xml": [ok(rssBody(2 * 3_600_000)), ok(rssBody(1_000))],
      "/": [ok(htmlBody(0))],
    },
    sleeps,
  );
  const rows = await checkFreshness("https://site.example", d);
  assert.deepEqual(
    rows.map((r) => [r.path, r.attempt, r.verdict]),
    [
      ["/feed.json", 1, "fresh"],
      ["/feed.xml", 1, "stale"],
      ["/feed.xml", 2, "fresh"],
      ["/", 1, "fresh"],
    ],
  );
  assert.deepEqual(sleeps, [60_000]);
  assert.equal(d.calls.filter((p) => p === "/feed.json").length, 1, "a fresh target is fetched exactly once");
});

test("checkFreshness: stale then stale is final stale after exactly one retry", async () => {
  const d = byPath({
    "/feed.json": [ok(jsonBody(0))],
    "/feed.xml": [ok(rssBody(2 * 3_600_000))],
    "/": [ok(htmlBody(0))],
  });
  const rows = await checkFreshness("https://site.example", d);
  const xml = rows.filter((r) => r.path === "/feed.xml");
  assert.deepEqual(xml.map((r) => [r.attempt, r.verdict]), [[1, "stale"], [2, "stale"]]);
});

test("checkFreshness: an unknown first reading is retried too, and never becomes fresh by itself", async () => {
  const d = byPath({
    "/feed.json": [new Response("x", { status: 503 })],
    "/feed.xml": [ok(rssBody(0))],
    "/": [ok(htmlBody(0))],
  });
  const rows = await checkFreshness("https://site.example", d);
  assert.deepEqual(rows.filter((r) => r.path === "/feed.json").map((r) => [r.verdict, r.reason]), [
    ["unknown", "http 503"],
    ["unknown", "http 503"],
  ]);
});

test("checkFreshness: a body over MAX_BODY_CHARS is unknown with reason 'body too large'", async () => {
  const big = "x".repeat(5_000_001);
  const d = byPath({ "/feed.json": [ok(big)], "/feed.xml": [ok(rssBody(0))], "/": [ok(htmlBody(0))] });
  const rows = await checkFreshness("https://site.example", d);
  assert.deepEqual([rows[0].verdict, rows[0].reason], ["unknown", "body too large"]);
});
