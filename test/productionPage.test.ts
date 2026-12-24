import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { SECTION_DISPLAY_ORDER } from "../src/lib/config/sections.ts";
import { SOURCE_TYPE_LABEL } from "../src/lib/config/sourceTypes.ts";
import { CRAWLER_CONTACT_CHANNEL_URL, USER_AGENT } from "../src/lib/config/crawler.ts";
import { FEED_VARIANTS, feedPath } from "../src/lib/feeds/buildFeed.ts";
import { extractEditionTimestamp } from "../src/lib/freshness.ts";
import {
  BUILD_INPUT_ROOT_FILES,
  assertStaticRoute,
  findStaleSources,
  isBuildInput,
  routeInventoryProblems,
  routePatternFromAppFile,
  type PrerenderManifest,
  type SourceStamp,
} from "./fixtures/staticRouteGate.ts";
import { ROUTE_TABLE } from "./fixtures/routeTable.ts";
import { buildCsp, securityHeaders } from "../src/lib/config/securityHeaders.ts";

/**
 * Drives a real `next start` production server and asserts the public
 * no-authentication contract and the cold-cache render (UI-06, INGEST-05
 * empty edge). RESEARCH.md Pitfall P1-4: Next.js never caches pages in
 * `next dev` — this criterion is unverifiable there, so this test spawns
 * the actual production build's start script instead.
 */

// Only probe the loopback address announced by our own Next process.
let BASE_URL: string;
const READY_TIMEOUT_MS = 30_000;
const READY_POLL_INTERVAL_MS = 500;

let server: ChildProcess | null = null;
let stderrLog = "";

/**
 * Detects "at least one article anchor rendered" tolerant of attribute
 * order, the same way the NVD-anchor check below already is: extract each
 * `<a>` tag first, then test each tag for both attributes independently
 * rather than relying on one exact adjacent-and-ordered string match (see
 * WR-04, 03-REVIEW.md) — a JSX attribute-order change or React/Next.js
 * serialization-order bump would otherwise silently break this signal.
 */
function hasArticleAnchorTag(body: string): boolean {
  const anchorTags = [...body.matchAll(/<a\b[^>]*>/g)].map((m) => m[0]);
  return anchorTags.some(
    (tag) => tag.includes('target="_blank"') && tag.includes('rel="noopener noreferrer"')
  );
}

/** Every `<tag ...>` opening tag in `html`. */
function openingTags(html: string, tagName: string): string[] {
  return [...html.matchAll(new RegExp(`<${tagName}\\b[^>]*>`, "g"))].map((m) => m[0]);
}

/** The quoted value of attribute `name` in an opening tag, or null. */
function attrValue(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? m[1] : null;
}

/** The slice of the document from the first `<main` to the first `</main>`. */
function mainHtml(body: string): string {
  const start = body.indexOf("<main");
  const end = body.indexOf("</main>");
  if (start === -1 || end === -1) return "";
  return body.slice(start, end);
}

type SignalSpan = { tag: string; kind: string; open: string; start: number; text: string };

/** Every signal tag span in `main` with its text (comments and tags stripped); spans nest, so depth is counted. */
function signalSpans(main: string): SignalSpan[] {
  const out: SignalSpan[] = [];
  for (const m of main.matchAll(/<span\b[^>]*\sdata-signal-tag="([^"]*)"[^>]*>/g)) {
    const kind = m[0].match(/\sdata-signal-kind="([^"]*)"/)?.[1] ?? "";
    let depth = 1;
    let i = (m.index as number) + m[0].length;
    const bodyStart = i;
    while (depth > 0) {
      const next = main.slice(i).search(/<\/?span\b/);
      assert.ok(next >= 0, "unbalanced span in a signal tag");
      i += next;
      depth += main.startsWith("</", i) ? -1 : 1;
      i = main.indexOf(">", i) + 1;
    }
    const inner = main.slice(bodyStart, i - "</span>".length);
    out.push({
      tag: m[1],
      kind,
      open: m[0],
      start: m.index as number,
      text: inner.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]*>/g, "").replace(/&lt;/g, "<"),
    });
  }
  return out;
}

type StoryRow = { section: string; main: string; detail: string };

/**
 * One entry per story `<tbody data-story>` in <main>, in document order (the
 * table is in importance order, not section order). `main` is the main row and
 * `detail` the in-place detail row; the Data status section is not a story.
 */
function storyRows(body: string): StoryRow[] {
  return [...mainHtml(body).matchAll(/<tbody\b[^>]*\sdata-story="[^"]*"[^>]*>[\s\S]*?<\/tbody>/g)].map((m) => {
    const detailAt = m[0].indexOf("<tr data-story-detail");
    return {
      section: attrValue(m[0].match(/^<tbody\b[^>]*>/)![0], "data-section") ?? "",
      main: m[0].slice(0, detailAt),
      detail: m[0].slice(detailAt),
    };
  });
}

/** The distinct sections of the story rows, in SECTION_DISPLAY_ORDER (the order the rail's topics use). */
function sectionsInDisplayOrder(rows: StoryRow[]): string[] {
  return SECTION_DISPLAY_ORDER.filter((section) => rows.some((r) => r.section === section));
}

async function pollUntilReady(): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (server?.exitCode !== null) throw new Error("Next exited before readiness. " + stderrLog);
    if (!BASE_URL) {
      await new Promise((resolve) => setTimeout(resolve, READY_POLL_INTERVAL_MS));
      continue;
    }
    try {
      const res = await fetch(BASE_URL, { signal: AbortSignal.timeout(2_000) });
      await res.body?.cancel();
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, READY_POLL_INTERVAL_MS));
    }
  }
  throw new Error(
    `Production server never answered on ${BASE_URL} within ${READY_TIMEOUT_MS}ms.\n` +
      `Captured stderr:\n${stderrLog}`
  );
}

before(async () => {
  const nextBin = path.join(process.cwd(), "node_modules", ".bin", "next");
  server = spawn(nextBin, ["start", "-H", "127.0.0.1", "-p", "0"], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env },
  });
  let output = "";
  server.stdout?.on("data", (chunk: Buffer) => {
    if (BASE_URL) return;
    output += chunk.toString();
    const local = output.match(/http:\/\/127\.0\.0\.1:\d+(?=\D)/);
    if (local) BASE_URL = local[0];
  });
  server.stderr?.on("data", (chunk: Buffer) => {
    stderrLog += chunk.toString();
  });

  try {
    await pollUntilReady();
  } catch (err) {
    server.kill();
    server = null;
    throw err;
  }
});

after(async () => {
  if (server) {
    server.kill();
    server = null;
  }
});

test("GET / returns 200 with no authentication surface anywhere", async () => {
  const res = await fetch(BASE_URL);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("set-cookie"), null, "a public page must never set a cookie");
  assert.equal(
    res.headers.get("www-authenticate"),
    null,
    "a public page must never challenge for credentials"
  );
  assert.notEqual(res.status, 401);
  assert.notEqual(res.status, 403);
});

test("body contains the Havadis masthead", async () => {
  const res = await fetch(BASE_URL);
  const body = await res.text();
  assert.ok(body.includes("Havadis"), "expected the masthead string in the rendered HTML");
});

test("body contains exactly one of the two valid render states — never neither, never both", async () => {
  const res = await fetch(BASE_URL);
  const body = await res.text();

  // Source-agnostic since Phase 2 widened SOURCES beyond a single hardcoded
  // origin (krebsonsecurity.com): any ArticleCard anchor carries
  // target="_blank" rel="noopener noreferrer" and no other element on the
  // page does (see src/components/ArticleCard.tsx, src/app/layout.tsx) —
  // this is the render-state signal, independent of which of the 13
  // sources actually contributed the article. Phase 3's CVE chip anchors
  // (src/components/CveChips.tsx) now also carry this exact attribute
  // pair, but a chip only ever renders inside an article card next to the
  // tier badge, so the signal still means "at least one article rendered".
  const hasArticleAnchor = hasArticleAnchorTag(body);
  const hasEmptyState = body.includes("No stories in the lookback window");

  assert.notEqual(
    hasArticleAnchor,
    hasEmptyState,
    "exactly one of {an article anchor from any configured source, the D-03 empty-state line} must be " +
      "present — neither means the blank-page failure this criterion exists to exclude, and both means " +
      "the empty state rendered alongside real articles"
  );
});

// Real-page CLASSIFY-03 check: every story tbody's data-section on the production
// HTML is a member of SECTION_DISPLAY_ORDER (the rail test covers the topic
// order). Present alongside an article anchor and absent from the empty state.
test("every story tbody's data-section is a SECTION_DISPLAY_ORDER member", async () => {
  const res = await fetch(BASE_URL);
  const body = await res.text();
  const rows = storyRows(body);

  for (const row of rows) {
    assert.ok(
      (SECTION_DISPLAY_ORDER as readonly string[]).includes(row.section),
      `expected data-section="${row.section}" to be a member of SECTION_DISPLAY_ORDER`
    );
  }

  if (hasArticleAnchorTag(body)) {
    assert.ok(rows.length > 0, "expected at least one story tbody when an article anchor is present");
  }
  if (body.includes("No stories in the lookback window")) {
    assert.equal(rows.length, 0, "expected no story tbody in the empty state");
    assert.ok(!body.includes("data-story-table"), "expected no story table in the empty state");
  }
});

// Real-page D-14 check: every anchor whose href references NVD's CVE detail
// page must match the exact shape and carry both target="_blank" and
// rel="noopener noreferrer", independent of attribute order in the emitted
// markup.
test("every NVD anchor on the real production page has the exact href shape and carries target/rel", async () => {
  const res = await fetch(BASE_URL);
  const body = await res.text();

  const anchorTags = [...body.matchAll(/<a\b[^>]*>/g)].map((m) => m[0]);
  const nvdAnchors = anchorTags.filter((tag) => tag.includes("nvd.nist.gov"));

  for (const tag of nvdAnchors) {
    const hrefMatch = tag.match(/href="([^"]*)"/);
    assert.ok(hrefMatch, `expected an href attribute on NVD anchor tag: ${tag}`);
    assert.match(
      hrefMatch![1],
      /^https:\/\/nvd\.nist\.gov\/vuln\/detail\/CVE-\d{4}-\d{4,7}$/,
      `expected NVD anchor href to match the exact detail-page shape, got ${hrefMatch![1]}`
    );
    assert.ok(tag.includes('target="_blank"'), `expected target="_blank" on NVD anchor: ${tag}`);
    assert.ok(
      tag.includes('rel="noopener noreferrer"'),
      `expected rel="noopener noreferrer" on NVD anchor: ${tag}`
    );
  }
});

// SRC-01 / D-02 label contract on the real production HTML: every detail row's
// source line holds the tier text, then exactly one plain-text source-type label,
// then a time element.
test("every detail row's source line shows the tier, exactly one source-type label, then a time", async (t) => {
  const res = await fetch(BASE_URL);
  const body = await res.text();
  const rows = storyRows(body);
  if (rows.length === 0) {
    assert.ok(
      body.includes("No stories in the lookback window"),
      "no story rows rendered, so the page must show the empty state"
    );
    return;
  }

  // Alternation built from the label map, so a new source type is accepted
  // the moment it gets a label (Phase 7.1 UI-SPEC Test and Gate Contract 1).
  // The visible word is lower-cased except an all-caps label such as CERT (D-14).
  const LABEL_ALTERNATION = Object.values(SOURCE_TYPE_LABEL)
    .map((label) => (label === label.toUpperCase() ? label : label.toLowerCase()))
    .map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  const LABEL_RE = new RegExp(
    `<span class="([^"]*)"><span class="sr-only">Source type: </span>(?:<!-- -->)?(${LABEL_ALTERNATION})</span>`,
    "g"
  );

  for (const row of rows) {
    const line = row.detail.match(/<p\b[^>]*\sdata-source-line[^>]*>[\s\S]*?<\/p>/)?.[0];
    assert.ok(line, "every detail row holds a source line");
    const labels = [...line.matchAll(LABEL_RE)];
    assert.equal(labels.length, 1, `expected exactly one source-type label in a source line, got ${labels.length}`);
    const label = labels[0];
    const labelIndex = label.index as number;

    for (const token of ["rounded-", "ring-", "bg-", "px-", "py-"]) {
      assert.ok(
        !label[1].includes(token),
        `label class "${label[1]}" must not contain pill geometry token "${token}"`
      );
    }

    const tierIndex = line.indexOf('title="Source category: ');
    assert.ok(tierIndex !== -1, "expected the tier text (title=\"Source category: ...\") in the source line");
    assert.ok(labelIndex > tierIndex, "the type label must come after the tier text");
    assert.ok(line.indexOf("<time", labelIndex) !== -1, "a time element must follow the type label");
  }
  t.diagnostic(`checked ${rows.length} source lines`);
});

test("two consecutive requests return byte-identical HTML", async () => {
  // Necessary, not sufficient: two independently-uncached renders taken
  // within the same second could also happen to match. The sufficient
  // proof of the 900s stale-while-revalidate window is the human-observed
  // x-vercel-cache backstop truth on a deployed preview (this plan's own
  // must_haves), not this assertion — this only catches a gross regression
  // cheaply and automatically.
  const [res1, res2] = await Promise.all([fetch(BASE_URL), fetch(BASE_URL)]);
  const [body1, body2] = await Promise.all([res1.text(), res2.text()]);
  assert.equal(body1, body2);
});

// Count invariants (RESEARCH Pitfall 9/12): every topic's count is the number of
// story rows in its section, and every story is in the initial HTML with no cap,
// even when a section is filtered out client-side (D-07).
test("every topic's data-count equals the number of story tbodies in its section, and every story is in the initial HTML", async () => {
  const res = await fetch(BASE_URL);
  const body = await res.text();
  const rows = storyRows(body);

  const pillTags = openingTags(body, "button").filter(
    (t) => t.includes("data-topic=") && !t.includes('data-topic="all"')
  );
  for (const tag of pillTags) {
    const section = attrValue(tag, "data-topic");
    assert.equal(
      attrValue(tag, "data-count"),
      String(rows.filter((r) => r.section === section).length),
      `${section}: topic count must equal the section's story tbody count`
    );
  }
  // No tbody sits outside a counted section, and none is dropped from the HTML.
  assert.equal(
    pillTags.reduce((sum, tag) => sum + Number(attrValue(tag, "data-count")), 0),
    rows.length,
    "the topics' counts must add up to every story tbody on the page"
  );
  assert.equal(
    (mainHtml(body).match(/<tbody\b[^>]*\sdata-story=/g) ?? []).length,
    rows.length,
    "every story tbody must parse into one row"
  );
});

test("the topic rail lists All stories and every section in display order with counts that match the story rows, before main", async () => {
  const res = await fetch(BASE_URL);
  const body = await res.text();
  const rows = storyRows(body);

  if (rows.length === 0) {
    assert.ok(body.includes("No stories in the lookback window"));
    assert.ok(!body.includes("data-topic-rail"), "the empty state must render no topic rail");
    return;
  }

  assert.equal(body.split("data-topic-rail").length - 1, 1, "expected exactly one topic rail");
  assert.ok(body.indexOf("data-topic-rail") < body.indexOf("<main"), "the rail must precede <main>");

  const topicTags = openingTags(body, "button").filter((t) => t.includes("data-topic="));
  assert.deepEqual(
    topicTags.map((t) => attrValue(t, "data-topic")),
    ["all", ...SECTION_DISPLAY_ORDER],
    "topics must be All stories, then every section in SECTION_DISPLAY_ORDER"
  );
  assert.equal(attrValue(topicTags[0], "aria-pressed"), "true", "All stories renders pressed");
  for (const tag of topicTags.slice(1)) {
    const section = attrValue(tag, "data-topic");
    const n = rows.filter((r) => r.section === section).length;
    assert.equal(attrValue(tag, "aria-pressed"), "false", `${section} renders unpressed before hydration`);
    assert.equal(attrValue(tag, "data-count"), String(n), `${section}: count must equal its story tbody count`);
    assert.equal(/\sdisabled(=|\s|>)/.test(tag), n === 0, `${section}: disabled exactly when it has no story`);
  }

  const readings = openingTags(body, "button")
    .filter((t) => t.includes("data-reading="))
    .map((t) => attrValue(t, "data-reading"));
  assert.deepEqual(readings, ["flagged", "unread"], "the Reading list holds Flagged and Unread");

  assert.ok(
    body.includes(`Showing all ${sectionsInDisplayOrder(rows).length} section`),
    "expected the initial live-region status message"
  );
});

test("the table bar sits in main above the story table, the keys line below it, and no sticky bar, pill or View disclosure remains", async () => {
  const res = await fetch(BASE_URL);
  const body = await res.text();
  const rows = storyRows(body);

  if (rows.length === 0) {
    assert.ok(body.includes("No stories in the lookback window"));
    for (const hook of ["data-table-bar", "data-keys-line", "data-console-header"]) {
      assert.ok(!body.includes(hook), `the empty state must render no ${hook}`);
    }
    return;
  }

  const at = (hook: string) => body.indexOf(hook);
  assert.ok(at("<main") > -1, "expected a main element");
  assert.ok(
    at("<main") < at("data-console-header") &&
      at("data-console-header") < at("data-table-bar") &&
      at("data-table-bar") < at("data-story-table") &&
      at("data-story-table") < at("data-keys-line"),
    "main must hold the console header, the table bar, the story table and the keys line, in that order"
  );

  const bar = body.slice(at("data-table-bar"), at("data-story-table"));
  assert.ok(bar.includes('aria-label="Importance filter"'), "the bar holds the importance selector");
  const [importanceGroup, sortGroup] = bar.split('aria-label="Sort by"');
  assert.equal(openingTags(importanceGroup, "button").filter((t) => t.includes("aria-pressed")).length, 3, "three importance buttons");
  assert.ok(importanceGroup.includes(">High</button>"), "the single-band High button is present");
  assert.ok(!importanceGroup.includes("High+"), "the former combined filter is absent");
  assert.ok(sortGroup !== undefined, "the bar holds the Sort by group");
  assert.ok(bar.includes("Showing "), "the bar holds the live summary");

  assert.ok(!body.includes("data-filter-bar"), "no sticky filter bar");
  assert.ok(!body.includes("data-filter-pill"), "no section pills");
  assert.ok(!body.includes("data-triage-toolbar"), "no toolbar above the stories");
  const outsideStories = body.replace(/<tbody\b[\s\S]*?<\/tbody>/g, "");
  const disclosures = openingTags(outsideStories, "button").filter(tag => tag.includes("aria-expanded"));
  assert.equal(disclosures.length, 2, "only the two daily briefing controls expand outside the rows");
  for (const tag of disclosures) {
    assert.ok(tag.includes('aria-controls="briefing-content"') && tag.includes('aria-expanded="false"'));
  }
});

test("the console header's Updated text is the snapshot's deterministic UTC time in the served HTML", async () => {
  const res = await fetch(BASE_URL);
  const body = await res.text();
  const rows = storyRows(body);

  if (rows.length === 0) {
    assert.ok(!body.includes("data-last-updated"), "the empty state must render no Updated text");
    assert.equal(extractEditionTimestamp("html", body), null, "the freshness extractor reads nothing on the empty state");
    return;
  }

  const timeTags = openingTags(body, "time").filter((t) => t.includes("data-last-updated"));
  assert.equal(timeTags.length, 1, "expected exactly one data-last-updated time element");
  const tag = timeTags[0];
  const tagIndex = body.indexOf(tag);
  assert.ok(
    tagIndex > body.indexOf("data-console-header") &&
      body.indexOf("data-console-header") > body.indexOf("<main") &&
      tagIndex < body.indexOf("data-table-bar"),
    "the Updated text must live inside the console header, in main, before the table bar"
  );

  const innerMatch = body.slice(tagIndex).match(/^<time\b[^>]*data-last-updated[^>]*>([^<]*)<\/time>/);
  assert.ok(innerMatch, "expected the time element to hold a single text node");
  const text = innerMatch![1];
  assert.match(text, /^Updated \d{2}:\d{2} UTC$/);
  assert.ok(!text.includes("ago") && !text.includes("just now"), "server HTML must never carry a relative string");

  const iso = attrValue(tag, "datetime") ?? attrValue(tag, "dateTime");
  assert.ok(iso, "expected a dateTime attribute");
  assert.equal(new Date(iso!).toISOString(), iso, "dateTime must be a canonical ISO string");
  assert.equal(extractEditionTimestamp("html", body), iso, "the freshness extractor reads the served dateTime");
  assert.equal(text, `Updated ${iso!.slice(11, 16)} UTC`, "text HH:MM must equal the ISO value's HH:MM");
  assert.equal(
    attrValue(tag, "title"),
    `${iso!.slice(0, 10)} ${iso!.slice(11, 16)} UTC`,
    "hover title must be the full UTC date and time"
  );

  const sources = body.match(/<span\b[^>]*data-source-count[^>]*>([^<]*)<\/span>/);
  assert.ok(sources, "expected the source count in the console header");
  assert.match(sources![1], /^ · [1-9]\d* sources$/);
});

/**
 * Every file the production build is made from (D-11, closing Phase 6 review
 * WR-01): non-test files under src/, every file under public/ when it exists,
 * and the root config and dependency files. Test files are excluded so editing a
 * test never demands a rebuild; isBuildInput owns that rule.
 */
function nonTestSourceStamps(): SourceStamp[] {
  const root = process.cwd();
  const stamps: SourceStamp[] = [];
  const addTree = (dir: string) => {
    if (!existsSync(path.join(root, dir))) return;
    for (const entry of readdirSync(path.join(root, dir), { recursive: true })) {
      const rel = path.join(dir, String(entry)).split(path.sep).join("/");
      const stat = statSync(path.join(root, rel));
      if (stat.isFile() && isBuildInput(rel)) stamps.push({ path: rel, mtimeMs: stat.mtimeMs });
    }
  };
  addTree("src");
  addTree("public");
  for (const file of BUILD_INPUT_ROOT_FILES) {
    stamps.push({ path: file, mtimeMs: statSync(path.join(root, file)).mtimeMs });
  }
  return stamps;
}

/** Route patterns of every page and route file under src/app. */
function appFileRoutes(): string[] {
  const routes: string[] = [];
  for (const entry of readdirSync(path.join(process.cwd(), "src", "app"), { recursive: true })) {
    const route = routePatternFromAppFile(path.join("src", "app", String(entry)));
    if (route !== null) routes.push(route);
  }
  return routes;
}

test("the front page is still statically prerendered with the 1800-second revalidation window", () => {
  let buildMtimeMs: number;
  try {
    buildMtimeMs = statSync(path.join(process.cwd(), ".next", "BUILD_ID")).mtimeMs;
  } catch {
    assert.fail("no production build in .next: run npm run build before npm test");
  }
  assert.deepStrictEqual(
    findStaleSources(buildMtimeMs, nonTestSourceStamps()),
    [],
    "stale .next build: run npm run build before npm test (these files are newer than .next/BUILD_ID)"
  );

  const manifestPath = path.join(process.cwd(), ".next", "prerender-manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as PrerenderManifest;
  assertStaticRoute(manifest, "/", 1800);
});

test("every response carries the static security headers and no nonce (SEC-06, SEC-10)", async () => {
  for (const route of ["/", "/about", "/feed.xml", "/no-such-page-22", "/.well-known/security.txt"]) {
    const res = await fetch(`${BASE_URL}${route}`);
    // A duplicated header would arrive comma-joined and fail the equalities.
    assert.equal(res.headers.get("content-security-policy"), buildCsp(), `${route}: CSP`);
    assert.equal(res.headers.get("content-security-policy-report-only"), null, `${route}: no report-only header`);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff", `${route}: nosniff`);
    assert.equal(res.headers.get("referrer-policy"), "strict-origin-when-cross-origin", `${route}: referrer`);
    assert.equal(
      res.headers.get("permissions-policy"),
      "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
      `${route}: permissions`
    );
    assert.equal(res.headers.get("x-frame-options"), "DENY", `${route}: x-frame-options`);
    assert.equal(res.headers.get("cross-origin-opener-policy"), "same-origin", `${route}: COOP`);
    assert.equal(res.headers.get("strict-transport-security"), null, `${route}: HSTS is Vercel's`);
    const body = await res.text();
    if (route === "/") {
      assert.ok(!/<script\b[^>]*\snonce=/.test(body), "a nonce on / would make it dynamic");
    }
  }
});

test("security.txt points to private vulnerability reporting (SEC-09)", async () => {
  const res = await fetch(`${BASE_URL}/.well-known/security.txt`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "text/plain; charset=utf-8");
  const lines = (await res.text()).split("\n");
  assert.ok(lines.includes("Contact: https://github.com/mfkocalar/havadis/security/advisories/new"));
  assert.ok(lines.includes("Preferred-Languages: en"));
  assert.ok(lines.includes("Policy: https://github.com/mfkocalar/havadis/blob/main/SECURITY.md"));
  assert.ok(lines.some((l) => /^Canonical: \S+\/\.well-known\/security\.txt$/.test(l)), "Canonical line");
  // Format and the one-year ceiling only: an absolute date would fail unrelated PRs later.
  const expires = lines.find((l) => l.startsWith("Expires: "))?.slice("Expires: ".length);
  assert.ok(expires && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(expires), `Expires format: ${expires}`);
  const ahead = Date.parse(expires) - Date.now();
  assert.ok(ahead > 0 && ahead <= 365 * 24 * 60 * 60 * 1000, `Expires must be within one year ahead, got ${expires}`);
});

test("the build's routes manifest applies the security headers to every path (SEC-06)", () => {
  const manifest = JSON.parse(
    readFileSync(path.join(process.cwd(), ".next", "routes-manifest.json"), "utf8")
  ) as { headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }> };
  assert.equal(manifest.headers.length, 1, "exactly one headers rule");
  assert.equal(manifest.headers[0].source, "/:path*");
  assert.deepStrictEqual(manifest.headers[0].headers, securityHeaders("enforce"));
});

test("every route in the app has a row in the gate table and matches it (UX-07)", () => {
  const nextDir = path.join(process.cwd(), ".next");
  const prerender = JSON.parse(
    readFileSync(path.join(nextDir, "prerender-manifest.json"), "utf8")
  ) as PrerenderManifest;
  const appPathRoutes = JSON.parse(
    readFileSync(path.join(nextDir, "app-path-routes-manifest.json"), "utf8")
  ) as Record<string, string>;
  const problems = routeInventoryProblems({
    table: ROUTE_TABLE,
    prerender,
    appPathRoutes,
    fileRoutes: appFileRoutes(),
  });
  assert.deepStrictEqual(
    problems,
    [],
    "route inventory mismatch: add or fix the row in test/fixtures/routeTable.ts"
  );

  // generateStaticParams skips the "all" variant, which is served by /feed.xml
  // and /feed.json, so the dynamic route expands to one xml and one json page
  // for every other variant.
  const expanded = Object.values(prerender.routes).filter(
    (entry) => entry.srcRoute === "/feed/[name]"
  );
  assert.equal(expanded.length, (FEED_VARIANTS.length - 1) * 2);
});

// Feeds read the shared snapshot (08-CONTEXT D-25) and rely on ISR for the
// rethrow policy: only an ISR route keeps its last good body when a
// regeneration throws. A feed that turned dynamic would read the snapshot on
// every poll and fail per request instead.
test("every feed route is statically prerendered with the 1800-second revalidation window", () => {
  const manifestPath = path.join(process.cwd(), ".next", "prerender-manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as PrerenderManifest;
  const routes = FEED_VARIANTS.flatMap((variant) => [
    feedPath(variant, "xml"),
    feedPath(variant, "json"),
  ]);
  assert.ok(routes.includes("/feed.xml") && routes.includes("/feed.json"));
  assert.equal(new Set(routes).size, FEED_VARIANTS.length * 2);
  for (const route of routes) assertStaticRoute(manifest, route, 1800);
});

test("GET /about returns 200 with no cookie, names HavadisBot, shows the exact User-Agent and the contact channel", async () => {
  const res = await fetch(`${BASE_URL}/about`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("set-cookie"), null, "/about must never set a cookie");
  const body = await res.text();
  assert.ok(body.includes("HavadisBot"), "expected the crawler name on /about");
  assert.ok(body.includes(USER_AGENT), "expected the exact User-Agent string on /about");
  assert.ok(
    body.includes(CRAWLER_CONTACT_CHANNEL_URL),
    "expected the contact/opt-out channel on /about"
  );
  if (!CRAWLER_CONTACT_CHANNEL_URL.startsWith("mailto:")) {
    assert.ok(!body.includes("mailto:"), "/about must not publish a mailto: link");
  }
});

test("/about is prerendered as a static route", () => {
  const manifestPath = path.join(process.cwd(), ".next", "prerender-manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    routes: Record<string, { initialRevalidateSeconds?: number | false; compute?: string }>;
  };
  const route = manifest.routes["/about"];
  assert.ok(route, 'expected "/about" in the prerender manifest');
  assert.equal(route.initialRevalidateSeconds, false);
  assert.equal(route.compute, "static");
});

test("an unknown URL returns 404 with the branded not-found page (UX-01)", async () => {
  const probe = "no-such-page-22";
  for (const route of [`/${probe}`, "/feed/zzz.xml"]) {
    const res = await fetch(`${BASE_URL}${route}`);
    assert.equal(res.status, 404, `${route} must be a real 404, not a soft 404`);
    assert.match(res.headers.get("content-type") ?? "", /^text\/html/, route);
    const body = await res.text();
    assert.ok(body.includes("noindex"), `${route} must carry noindex`);
    const main = mainHtml(body);
    assert.ok(main.includes("Page not found"), `${route}: heading`);
    assert.ok(
      main.includes("This address does not lead anywhere on Havadis. The front page has today&#x27;s security news.") ||
        main.includes("This address does not lead anywhere on Havadis. The front page has today's security news."),
      `${route}: body sentence`
    );
    const back = openingTags(main, "a").filter((tag) => attrValue(tag, "href") === "/");
    assert.equal(back.length, 1, `${route}: one link to /`);
    assert.match(main, /<a\b[^>]*href="\/"[^>]*>Back to the front page<\/a>/, route);
    if (route === `/${probe}`) {
      assert.ok(!main.includes(probe), "the requested path is never echoed into main");
    }
  }

  const manifest = JSON.parse(
    readFileSync(path.join(process.cwd(), ".next", "prerender-manifest.json"), "utf8")
  ) as { routes: Record<string, { initialStatus?: number }> };
  assert.equal(manifest.routes["/_not-found"]?.initialStatus, 404);
});

// ENR-03 / ENR-04 / ENR-05, Phase 7. These four tests read whatever the live
// build rendered, so they never require a KEV CVE to be in today's news; they
// record what they saw through t.diagnostic.

const NVD_HREF_SHAPE = /^https:\/\/nvd\.nist\.gov\/vuln\/detail\/CVE-\d{4}-\d{4,7}$/;
const FALSE_ASSURANCE =
  /not (?:in|listed in) kev|not exploited|no known exploitation|exploitation none|ssvc none|not assessed/i;

/**
 * The Data status lines (UI-SPEC copy contract, D-20), one per affected source
 * in the order KEV, EPSS, SSVC, CVSS. KEV stale carries a re-serialised time.
 */
const NOTICE_LINES: readonly RegExp[] = [
  /^KEV data unavailable\. Exploitation status may be missing\.$/,
  /^KEV data last refreshed [A-Z][a-z]{2} \d{1,2}, \d{2}:\d{2} UTC\. Newer exploitation listings may be missing\.$/,
  /^EPSS data unavailable\. Exploitation probability may be missing\.$/,
  /^EPSS unavailable for some CVEs\. Those show EPSS \?, not a low probability\.$/,
  /^CISA SSVC data unavailable\. CISA exploitation assessments may be missing\.$/,
  /^CISA SSVC unavailable for some CVEs\. Their assessment is missing from the rows, not a finding of none\.$/,
  /^CVSS data unavailable\. Severity scores may be missing\.$/,
  /^CVSS unavailable for some CVEs\. Their severity score is missing from the rows, not a low score\.$/,
];
/** Source rank of a notice line: KEV 0, EPSS 1, SSVC 2, CVSS 3 (indexes pair up in NOTICE_LINES). */
const noticeRank = (line: string): number => {
  const i = NOTICE_LINES.findIndex((re) => re.test(line));
  return i < 0 ? -1 : Math.floor(i / 2);
};

/**
 * The page's own markup: the document without scripts (the flight payload
 * repeats every row), row headlines and story summaries. Feed-authored text
 * may say "no known exploitation" legitimately, so only text the page itself
 * writes (chips, titles, notice, labels) is held to the no-false-assurance rule.
 */
function ownMarkup(body: string): string {
  let current = body;
  let previous: string;
  do {
    previous = current;
    current = current.replace(/[<>]/g, "");
  } while (current !== previous);
  return current;
}

test("the page's own markup never says a CVE is not in KEV or not exploited", async (t) => {
  const res = await fetch(BASE_URL);
  const body = await res.text();

  // The check can fail: it flags the wording it exists to forbid.
  assert.match("CVE is not in KEV", FALSE_ASSURANCE);
  assert.match("Not exploited", FALSE_ASSURANCE);
  assert.match("Exploitation none", FALSE_ASSURANCE);
  assert.match("SSVC none", FALSE_ASSURANCE);
  assert.match("Not assessed", FALSE_ASSURANCE);

  const own = ownMarkup(body);
  assert.ok(own.length > 0 && own.length < body.length, "the own-markup filter must remove something");
  assert.doesNotMatch(own, FALSE_ASSURANCE);
  t.diagnostic(`checked ${own.length} bytes of own markup of ${body.length}`);
});

/** The fixed vocabulary every signal tag's text must match, in a main row or a detail row. */
function assertSignalVocabulary(s: SignalSpan) {
  assert.ok(!s.open.includes("href="), "a signal tag is never a link");
  assert.doesNotMatch(s.text, FALSE_ASSURANCE, s.text);
  assert.ok(!s.text.includes("EPSS 0."), `a score is a percent, never a fraction: ${s.text}`);
  if (s.kind === "exploited") {
    assert.match(s.text, /^Exploited · (?:KEV [A-Z][a-z]{2} \d{1,2}(?:, \d{4})?|CISA SSVC)$/);
  } else if (s.kind === "poc") {
    assert.equal(s.text, "PoC public · CISA SSVC");
  } else if (s.kind === "probability") {
    assert.match(s.text, /^Exploitation probability, EPSS (?:<1|\d{1,2}|100)%$/);
  } else if (s.kind === "not-scored") {
    assert.equal(s.text, "EPSS not yet scored");
  } else if (s.kind === "severity") {
    assert.match(s.text, /^Technical severity, CVSS \d{1,2}\.\d$/);
  } else if (s.kind === "unknown") {
    assert.match(s.text, /^(?:KEV \?KEV|EPSS \?EPSS) data unavailable, status unknown$/);
    assert.ok(s.open.includes("title="), "an unknown token explains itself in its title");
  } else {
    assert.fail(`unexpected signal kind ${s.kind}`);
  }
}

test("every signal tag in a detail CVE line follows its own NVD anchor, from the fixed vocabulary", async (t) => {
  const res = await fetch(BASE_URL);
  const body = await res.text();

  let count = 0;
  for (const row of storyRows(body)) {
    const spans = signalSpans(row.detail);
    count += spans.length;
    for (const s of spans) {
      assertSignalVocabulary(s);
      const cveLines = [...row.detail.matchAll(/<p\b[^>]*\sdata-cve-line[^>]*>[\s\S]*?<\/p>/g)];
      assert.ok(
        cveLines.some((m) => s.start >= (m.index as number) && s.start < (m.index as number) + m[0].length),
        `a signal tag in a detail row belongs in its CVE line: ${s.text}`
      );
      const anchorStart = row.detail.lastIndexOf("<a ", s.start);
      const anchorTag = row.detail.slice(anchorStart, row.detail.indexOf(">", anchorStart) + 1);
      const href = attrValue(anchorTag, "href");
      assert.ok(href !== null && NVD_HREF_SHAPE.test(href), `a ${s.kind} tag must follow an NVD anchor, saw ${anchorTag}`);
    }
  }
  t.diagnostic(`detail signal tags: ${count}`);
});

// Column of each td in a main row (1-based, after the opening tr): 4 KEV, 5 EPSS, 6 CVSS; td 2 is the story cell.
const SIGNAL_COLUMN: Record<number, string> = { 4: "kev", 5: "epss", 6: "cvss" };

test("in main rows every signal tag sits in a KEV, EPSS or CVSS cell or the inline signal group and is never a link", async (t) => {
  const res = await fetch(BASE_URL);
  const body = await res.text();

  let count = 0;
  for (const row of storyRows(body)) {
    const cells = row.main.split(/<td\b/);
    cells.forEach((cellHtml, i) => {
      for (const s of signalSpans(cellHtml)) {
        count += 1;
        assertSignalVocabulary(s);
        const anchorOpen = cellHtml.lastIndexOf("<a ", s.start);
        assert.ok(
          anchorOpen === -1 || cellHtml.lastIndexOf("</a>", s.start) > anchorOpen,
          `a signal tag in a main row is never inside a link: ${s.text}`
        );
        if (i === 2) {
          const inlineStart = cellHtml.indexOf('<div data-inline-signals=""');
          assert.ok(inlineStart !== -1 && s.start > inlineStart && s.start < cellHtml.indexOf("</div>", inlineStart), `a tag in the story cell sits in the inline signal group: ${s.text}`);
          assert.ok(["kev", "epss"].includes(s.tag), `the inline signal group holds only KEV and EPSS: ${s.tag}`);
        } else {
          assert.equal(SIGNAL_COLUMN[i], s.tag, `a ${s.tag} tag sits in td ${i}, which is not its column`);
        }
      }
    });
  }
  t.diagnostic(`main-row signal tags: ${count}`);
});

test("at most one Data status section, in main before the story table, each li from the fixed vocabulary", async (t) => {
  // The line grammar can fail: it accepts the fixed lines and rejects the rest.
  assert.equal(noticeRank("KEV data unavailable. Exploitation status may be missing."), 0);
  assert.equal(
    noticeRank("CVSS unavailable for some CVEs. Their severity score is missing from the rows, not a low score."),
    3
  );
  assert.equal(noticeRank("SSVC is fine"), -1);
  assert.ok(
    noticeRank("CVSS data unavailable. Severity scores may be missing.") >
      noticeRank("CISA SSVC data unavailable. CISA exploitation assessments may be missing."),
    "a reordered pair is detected"
  );

  const res = await fetch(BASE_URL);
  const body = await res.text();

  assert.ok(!body.includes("data-enrichment-notice"), "the old filter-bar notice hook is gone");
  const sections = openingTags(body, "section").filter((s) => attrValue(s, "aria-label") === "Data status");
  assert.ok(sections.length <= 1, `expected at most one Data status section, got ${sections.length}`);
  if (sections.length === 0) {
    t.diagnostic("Data status: none (every source healthy, every CVSS read)");
    return;
  }

  const at = body.indexOf('aria-label="Data status"');
  const tableAt = body.indexOf("data-story-table");
  assert.ok(
    at > body.indexOf("<main") && (tableAt === -1 || at < tableAt),
    "the Data status notice must sit in main before the story table"
  );
  const inner = body.slice(at, body.indexOf("</section>", at));
  const lines = [...inner.matchAll(/<li>([^<]*)<\/li>/g)].map((m) => m[1]);
  assert.ok(lines.length > 0, "a Data status section holds at least one line");
  let last = -1;
  for (const line of lines) {
    const rank = noticeRank(line);
    assert.ok(rank >= 0, `not a fixed line: ${line}`);
    assert.ok(rank >= last, `out of order (KEV, EPSS, SSVC, CVSS): ${line}`);
    last = rank;
    assert.doesNotMatch(line, FALSE_ASSURANCE);
  }
  t.diagnostic(`Data status: ${lines.join(" | ")}`);
});
