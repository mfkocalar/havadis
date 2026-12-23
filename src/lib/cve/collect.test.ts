import { test } from "node:test";
import assert from "node:assert/strict";
import { strToU8, zipSync } from "fflate";
import { NULL_STORE, type Store } from "../state/store.ts";
import { collectCves } from "./collect.ts";

const WRITABLE: Store = { ...NULL_STORE, writable: true };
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
  await collectCves(WRITABLE, NOW, { emit: (l) => lines.push(l) });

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
