import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { uniqueCves } from "../enrichment/enrich.ts";
import { composeFrontPage } from "../pipeline/getFrontPage.ts";
import type { EnrichmentSnapshot } from "../types.ts";
import { loadGoldenJson } from "../../../test/fixtures/golden/golden.ts";

/**
 * D-26, IMP-08: the real-day edition of 2026-12-05, composed with the signals
 * recorded once by scripts/capture-signals.ts, is at most 10% Critical. The
 * share is only checked here and logged as `crit` on the edition budget line;
 * nothing in production reads it. No network, no KV, no fixture switch.
 */

type Recording = { case: string; ids: string[]; enrichment: EnrichmentSnapshot };

test("the real-day edition stays at or under 10% Critical (D-26)", (t) => {
  const golden = loadGoldenJson("./real-2026-12-05.json");
  const record = JSON.parse(
    readFileSync(new URL("../../../test/fixtures/importance/signals-2026-12-05.json", import.meta.url), "utf8")
  ) as Recording;
  assert.equal(record.case, golden.name);

  // shortcut: the capture kept titles only, so subject CVEs ride in summary; recapture with summaries if extractCves gains new inputs
  const articles = golden.rows.map((row) => ({ ...row, summary: row.cves.join(" ") }));
  const edition = composeFrontPage(articles, Date.parse(golden.now), record.enrichment);
  assert.equal(edition.status, "ok");

  assert.deepEqual([...uniqueCves(edition.articles)].sort(), [...record.ids].sort());

  const n = edition.articles.length;
  const critical = edition.articles.filter((a) => a.importance === "critical").length;
  const high = edition.articles.filter((a) => a.importance === "high").length;
  t.diagnostic(
    `critical ${critical} of ${n} stories, high ${high}, edition bytes ${Buffer.byteLength(JSON.stringify(edition))}`
  );
  assert.ok(critical * 10 <= n, `${critical} Critical of ${n} stories is above 10%`);
});
