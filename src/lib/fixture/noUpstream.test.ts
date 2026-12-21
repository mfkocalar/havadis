import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { produceEdition } from "../edition.ts";
import { loadSignals } from "../enrichment/signals.ts";
import { getFrontPage } from "../pipeline/getFrontPage.ts";
import { FIXTURE_MARKER_TITLE } from "./edition.ts";

/**
 * With the fixture switch on, the cut points make zero outbound requests,
 * and an injected fetcher still wins at each producer (D-01, D-02, MOB-01).
 *
 * The switch is set here at file top, in this file's own process only:
 * node:test runs each test file in its own child process, so it cannot leak into
 * other files (fixtureMode.test.ts checks the npm test process stays clean).
 * Both env values and globalThis.fetch are restored in `after`.
 */

process.env.HAVADIS_FIXTURE_EDITION = "1";
process.env.HAVADIS_FIXTURE_LOCAL = "1";

const NOW = Date.parse("2099-06-01T12:00:00.000Z");
const realFetch = globalThis.fetch;
const fetchCalls: string[] = [];

before(() => {
  globalThis.fetch = (async (input: unknown) => {
    fetchCalls.push(String(input));
    throw new Error("outbound request attempted in fixture mode");
  }) as typeof fetch;
});

after(() => {
  globalThis.fetch = realFetch;
  delete process.env.HAVADIS_FIXTURE_EDITION;
  delete process.env.HAVADIS_FIXTURE_LOCAL;
});

test("getFrontPage composes the fixture edition with no request", async () => {
  const result = await getFrontPage(NOW);
  assert.equal(result.status, "ok");
  assert.ok(result.status === "ok" && result.articles.some((a) => a.title === FIXTURE_MARKER_TITLE));
  assert.ok(result.status === "ok" && result.history.status === "ok");
  assert.equal(fetchCalls.length, 0);
});

test("produceEdition with the default store resolves in fixture mode with zero KV or other requests", async () => {
  const edition = await produceEdition(NOW);
  assert.ok(edition.articles.length > 0);
  assert.equal(fetchCalls.length, 0);
});

test("loadSignals returns the fixture snapshot with no request and no KV call", async () => {
  const store = { getMany: async () => { throw new Error("KV call attempted in fixture mode"); } } as never;
  const snap = await loadSignals(["CVE-2099-10001", "CVE-2099-10099"], store, NOW);
  assert.equal(snap.byCve["CVE-2099-10001"].kev.state, "listed");
  assert.equal(snap.byCve["CVE-2099-10099"].kev.state, "not-listed");
  assert.equal(snap.health.kev.status, "ok");
  assert.equal(fetchCalls.length, 0);
});

test("no producer touched globalThis.fetch across the whole file", () => {
  assert.deepEqual(fetchCalls, []);
});
