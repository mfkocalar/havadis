import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { COVERAGE_GAPS, REMOVED_SOURCES } from "../src/lib/config/sourceLog.ts";
import { SOURCES } from "../src/lib/config/sources.ts";
import { FIXTURE_MARKER_TITLE } from "../src/lib/fixture/edition.ts";
import { ALL_UNKNOWN_SENTENCE, STATUS_LABEL } from "../src/lib/sources/sourcesView.ts";

/**
 * Reads the prerendered `/sources` of a fixture build (`npm run build:fixture`)
 * from disk, with no server, and pins what a reader sees there (SRC-15). The
 * pure decisions are tested in `sourcesView.test.ts`; this proves they reach
 * the built HTML. The source scan of `page.tsx` is the accepted reading of the
 * UI-SPEC's "hermetic render test" (no TSX test runner is added).
 *
 * In GitHub Actions the fixture marker is mandatory. Outside CI a build without
 * the marker is not a fixture build and the built-HTML tests skip with a
 * diagnostic.
 */

const APP = path.join(process.cwd(), ".next", "server", "app");
const IN_CI = process.env.GITHUB_ACTIONS === "true";

function read(file: string): string {
  try {
    return readFileSync(path.join(APP, file), "utf8");
  } catch {
    return "";
  }
}

const indexHtml = read("index.html");
const sourcesHtml = read("sources.html");
const isFixtureBuild = indexHtml.includes(FIXTURE_MARKER_TITLE);
const NOT_FIXTURE = "not a fixture build: run npm run build:fixture first";

function mainHtml(body: string): string {
  const start = body.indexOf("<main");
  const end = body.indexOf("</main>");
  return start === -1 || end === -1 ? "" : body.slice(start, end);
}

function decode(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

const ENABLED = SOURCES.filter((s) => s.enabled);

test("in CI the built /sources exists and the build is the fixture edition", () => {
  if (!IN_CI) return;
  assert.ok(sourcesHtml.length > 0, "sources.html is missing: CI must build before testing");
  assert.ok(isFixtureBuild, "CI must build the fixture edition (npm run build:fixture)");
});

test("sources.html: heading, key, counts and the as-of line", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const main = mainHtml(sourcesHtml);
  assert.match(main, /<h1[^>]*>Sources<\/h1>/);
  for (const label of Object.values(STATUS_LABEL)) assert.ok(main.includes(label), `status ${label}`);
  const counts = [...main.matchAll(/data-status-count="[a-z-]+"[^>]*>(\d+)</g)].map((m) => Number(m[1]));
  assert.equal(counts.length, 5);
  assert.equal(counts.reduce((a, b) => a + b, 0), ENABLED.length);
  assert.ok(!decode(main).includes(ALL_UNKNOWN_SENTENCE), "the fixture mix is not all Unknown");
  assert.ok(main.includes("Status as of"));
});

test("sources.html: both logs are present and closed", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const main = mainHtml(sourcesHtml);
  assert.ok(main.includes(`Removed sources (${REMOVED_SOURCES.length})`));
  assert.ok(main.includes(`Coverage gaps (${COVERAGE_GAPS.length})`));
  assert.ok(main.includes("Removed sources (13)") && main.includes("Coverage gaps (19)"));
  const details = [...main.matchAll(/<details\b[^>]*>/g)].map((m) => m[0]);
  assert.equal(details.length, 2);
  for (const tag of details) assert.ok(!/\bopen\b/.test(tag), `details must be closed: ${tag}`);
});

test("sources.html: cap, filter, both detail lines, empty cells and both time forms", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const main = decode(mainHtml(sourcesHtml));
  for (const text of [
    "Capped at 5 items",
    "Filtered by title",
    "Rate-limited. Next try",
    "Fetch failed. Next try at the next update.",
    "None seen",
    "Not recorded",
  ]) {
    assert.ok(main.includes(text), `missing: ${text}`);
  }
  assert.match(main, /<time[^>]*>\d{4}-\d{2}-\d{2}<\/time>/, "a date-only time more than 300 days old");
  assert.match(main, /<time[^>]*>[A-Z][a-z]{2} \d{1,2}, \d{2}:\d{2} UTC<\/time>/);
});

test("sources.html: every enabled source name is listed", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const main = decode(mainHtml(sourcesHtml));
  for (const source of ENABLED) assert.ok(main.includes(`>${source.name}<`), `missing: ${source.name}`);
});

test("sources.html: every new-tab anchor is an https registry homepage (T-23-09)", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const homepages = new Set(SOURCES.map((s) => s.homepage));
  const anchors = [...mainHtml(sourcesHtml).matchAll(/<a\b[^>]*>/g)].map((m) => m[0]).filter((a) => /target="_blank"/.test(a));
  assert.equal(anchors.length, ENABLED.length);
  for (const tag of anchors) {
    const href = decode(tag.match(/\shref="([^"]*)"/)?.[1] ?? "");
    assert.ok(href.startsWith("https://"), href);
    assert.ok(homepages.has(href), `not a registry homepage: ${href}`);
    assert.match(tag, /rel="noopener noreferrer"/);
  }
});

test("sources.html: no internal registry field or feed url is public (T-23-10)", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const main = mainHtml(sourcesHtml).toLowerCase();
  for (const word of ["trust weight", "priority", "licence", "redistribution"]) {
    assert.ok(!main.includes(word), `page prints ${word}`);
  }
  for (const source of SOURCES) assert.ok(!main.includes(source.url.toLowerCase()), `page prints the feed url of ${source.id}`);
});

const PAGE = readFileSync(path.join(process.cwd(), "src", "app", "sources", "page.tsx"), "utf8");
const CODE = PAGE.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("page.tsx stays a static server component (T-23-09, T-23-12)", () => {
  assert.ok(!PAGE.includes("use client"), "no client directive");
  assert.ok(!PAGE.includes("useState") && !PAGE.includes("useEffect"), "no state or effect hooks");
  assert.ok(!PAGE.includes("dangerouslySetInnerHTML"), "no raw HTML injection");
  assert.ok(!/export\s+const\s+(revalidate|dynamic)\b/.test(PAGE), "no segment config");
  for (const [, from] of PAGE.matchAll(/from\s+"([^"]+)"/g)) {
    assert.ok(!from.includes("/state/") && !from.includes("@upstash"), `forbidden import ${from}`);
    assert.ok(!from.includes("/ingest/"), `forbidden import ${from}`);
  }
});

test("page.tsx reads the cached edition once and shows the all-Unknown sentence only when allUnknown", () => {
  assert.equal(CODE.split("getSnapshot(").length - 1, 1, "exactly one getSnapshot( call");
  const use = CODE.indexOf("{ALL_UNKNOWN_SENTENCE}");
  assert.ok(use > 0, "the sentence is rendered");
  assert.ok(CODE.slice(0, use).includes("view.allUnknown ?"), "gated by view.allUnknown ?");
  assert.equal(CODE.split("buildSourcesView(").length - 1, 1, "exactly one buildSourcesView( call");
});
