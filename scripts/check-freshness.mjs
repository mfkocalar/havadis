/**
 * Edition freshness check of the public URLs (FRESH-03; D-03).
 *
 * Fetches the public URLs, reads the edition timestamp each carries and prints
 * one line per reading. The verdict logic is src/lib/freshness.ts.
 *
 * Usage: SITE_URL=https://havadis-news.vercel.app node --experimental-strip-types scripts/check-freshness.mjs [--json]
 * Exit codes: 0 when every final verdict is fresh, 1 when any final verdict is
 * not fresh, 2 when SITE_URL is not set.
 */
import { appendFileSync } from "node:fs";
import { checkFreshness } from "../src/lib/freshness.ts";

if (!process.env.SITE_URL) {
  console.log("FRESHNESS_FAIL SITE_URL is not set");
  process.exit(2);
}

const rows = await checkFreshness(process.env.SITE_URL, {
  fetch: globalThis.fetch,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: Date.now,
});

const dash = (value) => value ?? "-";

// The final verdict per path is its highest-attempt row.
const final = new Map();
for (const row of rows) final.set(row.path, row);
const notFresh = [...final.values()].filter((row) => row.verdict !== "fresh").map((row) => row.path);

if (process.argv.includes("--json")) {
  // Evidence format sampled by plan 28-03: one JSON row per line, no FRESHNESS_ text lines.
  for (const row of rows) console.log(JSON.stringify(row));
} else {
  for (const row of rows) {
    console.log(
      `FRESHNESS ${row.path} attempt=${row.attempt} verdict=${row.verdict} edition_age_s=${dash(row.editionAgeS)} ` +
        `edition=${dash(row.edition)} http=${dash(row.http)} cache=${dash(row.cache)} age_header=${dash(row.ageHeader)}`,
    );
  }
  console.log(notFresh.length === 0 ? "FRESHNESS_OK" : `FRESHNESS_FAIL ${notFresh.join(" ")}`);
}

if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = [
    "| URL | attempt | verdict | edition age (min) | edition timestamp | x-vercel-cache | age |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...rows.map(
      (row) =>
        `| ${row.path} | ${row.attempt} | ${row.verdict}${row.reason ? ` (${row.reason})` : ""} | ` +
        `${row.editionAgeS === null ? "-" : (row.editionAgeS / 60).toFixed(1)} | ${dash(row.edition)} | ${dash(row.cache)} | ${dash(row.ageHeader)} |`,
    ),
    "",
    notFresh.length === 0 ? "Result: every URL is fresh." : `Result: not fresh: ${notFresh.join(", ")}.`,
    "",
  ];
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n"));
}

if (notFresh.length > 0) process.exit(1);
