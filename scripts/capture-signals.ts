/**
 * One-time live capture of the exploitation signals for the real-day golden
 * case (D-26). The recording feeds the Critical-share test
 * (src/lib/importance/criticalShare.test.ts) so it can run with no network.
 *
 * Run: node --experimental-strip-types scripts/capture-signals.ts
 *
 * Never imported by src or a test: it makes live requests. It lives in
 * scripts/ because node's default test pattern runs every `.ts` under test/.
 * The production loaders (SSRF-safe fetcher, byte caps, timeouts) do every
 * request. NULL_STORE means no KV credential is read and nothing is written.
 *
 * Exit codes: 0 recorded; 1 refused (fixture switch) or an upstream was not ok.
 */
import { writeFileSync } from "node:fs";
import { fixtureEditionEnabled } from "../src/lib/config/fixtureMode.ts";
import { uniqueCves } from "../src/lib/enrichment/enrich.ts";
import { loadSignals } from "../src/lib/enrichment/signals.ts";
import { extractCves } from "../src/lib/pipeline/extractCves.ts";
import { NULL_STORE } from "../src/lib/state/store.ts";
import { loadGoldenJson } from "../test/fixtures/golden/golden.ts";

if (fixtureEditionEnabled()) {
  console.error("refusing to capture: the fixture switch is on");
  process.exit(1);
}

const golden = loadGoldenJson("./real-2026-12-05.json");
// shortcut: the capture kept titles only, so subject CVEs ride in summary; recapture with summaries if extractCves gains new inputs
const articles = golden.rows.map((row) => ({ ...row, summary: row.cves.join(" ") }));
const ids = uniqueCves(articles.map((article) => ({ cves: extractCves(article) })));

const now = Date.now();
const enrichment = await loadSignals(ids, NULL_STORE, now, {});
const { kev, epss, ssvc } = enrichment.health;
if (kev.status !== "ok" || epss.status !== "ok" || ssvc.status !== "ok") {
  console.error(`kev: ${kev.status} epss: ${epss.status} ssvc: ${ssvc.status}`);
  process.exit(1);
}

const out = new URL("../test/fixtures/importance/signals-2026-12-05.json", import.meta.url);
const record = {
  case: golden.name,
  capturedAt: new Date(now).toISOString(),
  origin: "loadSignals over the subject CVEs of real-2026-12-05: live KEV, EPSS file and CVE Program records",
  ids,
  enrichment,
};
writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`);

const caseNow = Date.parse(golden.now);
const states = ids.map((id) => enrichment.byCve[id]);
const listed = ids.filter((id) => enrichment.byCve[id].kev.state === "listed");
const afterCase = listed.filter((id) => {
  const kevState = enrichment.byCve[id].kev;
  return kevState.state === "listed" && Date.parse(kevState.added) > caseNow;
});
const epssHigh = states.filter((s) => s.epss.state === "scored" && s.epss.score >= 0.1).length;
const cvss9 = states.filter((s) => s.cvss?.state === "scored" && s.cvss.score >= 9.0).length;
const ssvcActive = states.filter((s) => s.ssvc.state === "assessed" && s.ssvc.exploitation === "active").length;
console.log(
  `ids: ${ids.length} kev: ${listed.join(",") || "none"} kev-after-case: ${afterCase.join(",") || "none"} ssvc-active: ${ssvcActive} epss-high: ${epssHigh} cvss-9: ${cvss9}`,
);
