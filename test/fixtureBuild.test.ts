import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import {
  FIXTURE_CLUSTER_TITLES,
  FIXTURE_CLUSTER_URLS,
  FIXTURE_CVSS_CRITIQUE_TITLE,
  FIXTURE_CVSS_UNAVAILABLE_TITLE,
  FIXTURE_EMPTY_SUMMARY_TITLE,
  FIXTURE_EVERY_PART_TITLE,
  FIXTURE_KEV_CRITIQUE_TITLE,
  FIXTURE_LONG_TITLE,
  FIXTURE_MARKER_TITLE,
  FIXTURE_TOKEN,
  FIXTURE_TOKEN_TITLE,
  FIXTURE_TWELVE_CVE_TITLE,
  FIXTURE_UNBROKEN_TITLE,
} from "../src/lib/fixture/edition.ts";
import { nvdUrl } from "../src/lib/cveChips.ts";
import { storyId } from "../src/lib/pipeline/storyId.ts";

/**
 * Reads the prerendered `/` of a fixture build (`npm run build:fixture`) from
 * disk, with no server, and proves each MOB-03 case reaches the built page
 * inside the main element, so the viewport check measures it (MOB-03, T-22-24).
 *
 * In GitHub Actions the fixture marker is mandatory: a live build can never
 * certify the layout. Outside CI a build without the marker is not a fixture
 * build, and the remaining tests skip with a diagnostic.
 */

const INDEX_HTML = path.join(process.cwd(), ".next", "server", "app", "index.html");
const IN_CI = process.env.GITHUB_ACTIONS === "true";

let html = "";
try {
  html = readFileSync(INDEX_HTML, "utf8");
} catch {
  html = "";
}
const isFixtureBuild = html.includes(FIXTURE_MARKER_TITLE);

function readBuilt(name: string): string {
  try {
    return readFileSync(path.join(process.cwd(), ".next", "server", "app", name), "utf8");
  } catch {
    return "";
  }
}
const FEED_XML = readBuilt("feed.xml.body");
const FEED_JSON = readBuilt("feed.json.body");
const FEEDS_HTML = readBuilt("feeds.html");

/** The slice from the first `<main` to the first `</main>`, so RSC payload scripts after it do not count. */
function mainHtml(body: string): string {
  const start = body.indexOf("<main");
  const end = body.indexOf("</main>");
  if (start === -1 || end === -1) return "";
  return body.slice(start, end);
}

/** Every `<tbody ... data-story="...">...</tbody>` chunk in `main`: one story each. */
function storyChunks(main: string): string[] {
  return [...main.matchAll(/<tbody\b[^>]*\sdata-story="[^"]*"[\s\S]*?<\/tbody>/g)].map((m) => m[0]);
}

/** The story chunk holding `title` as a headline. */
function storyOf(main: string, title: string): string {
  const chunk = storyChunks(main).find((c) => c.includes(`>${title}<`));
  assert.ok(chunk, `not rendered: ${title.slice(0, 40)}`);
  return chunk;
}

/** A story chunk's detail row (`tr[data-story-detail]`), or null. */
function detailRow(chunk: string): string | null {
  return chunk.match(/<tr\b[^>]*\sdata-story-detail[^>]*>[\s\S]*?<\/tr>/)?.[0] ?? null;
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

const NOT_FIXTURE = "not a fixture build: run npm run build:fixture first";

test("in CI the built / is the fixture edition", () => {
  if (!IN_CI) return;
  assert.ok(html.length > 0, `${INDEX_HTML} is missing: CI must build before testing`);
  assert.ok(isFixtureBuild, "CI must build the fixture edition (npm run build:fixture)");
});

test("each MOB-03 title appears verbatim inside a story row in the main element", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const articles = storyChunks(mainHtml(html));
  for (const title of [
    FIXTURE_LONG_TITLE,
    FIXTURE_UNBROKEN_TITLE,
    FIXTURE_TOKEN_TITLE,
    FIXTURE_TWELVE_CVE_TITLE,
    FIXTURE_CLUSTER_TITLES[2],
  ]) {
    assert.ok(
      articles.some((chunk) => chunk.includes(`>${title}<`)),
      `not rendered in main: ${title.slice(0, 50)}`,
    );
  }
  assert.ok(FIXTURE_TOKEN_TITLE.includes(FIXTURE_TOKEN));
  assert.ok(mainHtml(html).includes(FIXTURE_TOKEN));
});

test("the front page is one story table in publication order", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const main = mainHtml(html);
  const chunks = storyChunks(main);
  assert.equal(main.match(/<table\b/g)?.length, 1, "one table");
  assert.equal(main.match(/<caption\b/g)?.length, 1, "one caption");
  assert.equal(main.match(/<th scope="col"/g)?.length, 8, "eight column headers");
  const rows = main.match(/<tr\b[^>]*\sdata-story-row/g)?.length ?? 0;
  assert.ok(rows > 0, "no story rows");
  assert.equal(rows, chunks.length, "one main row per story tbody");
  for (const title of [FIXTURE_LONG_TITLE, FIXTURE_UNBROKEN_TITLE, FIXTURE_TOKEN_TITLE, FIXTURE_TWELVE_CVE_TITLE, FIXTURE_EMPTY_SUMMARY_TITLE]) {
    assert.ok(chunks.some((c) => c.includes(`>${title}<`)), `not in a story tbody: ${title.slice(0, 50)}`);
  }
  const dates = chunks.map(c => Date.parse(c.match(/<time[^>]+dateTime="([^"]+)"/i)![1]));
  assert.ok(dates.every(Number.isFinite));
  assert.deepEqual(dates, [...dates].sort((a,b) => b - a));
  // Missing data never reads as a safe word: strip the headline link, then look for the banned words.
  for (const chunk of chunks) {
    const row = chunk.match(/<tr\b[^>]*\sdata-story-row[\s\S]*?<\/tr>/)![0];
    const text = chunkText(row.replace(/<h2\b[\s\S]*?<\/h2>/, ""));
    assert.doesNotMatch(text, /\b(?:not exploited|none|low)\b/i, `a banned word in a main row: ${text.slice(0, 80)}`);
  }
});

test("the default fixture's only notice is the CVSS line", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  // KEV, EPSS and SSVC health stay ok (Pitfall 2); CVE-2099-10301's CVSS reads
  // unavailable (FIXTURE_UNAVAILABLE), so the CVSS partial line is the one notice.
  const sections = [...html.matchAll(/<section\b[^>]*aria-label="Data status"[^>]*>([\s\S]*?)<\/section>/g)];
  assert.equal(sections.length, 1);
  const items = [...sections[0][1].matchAll(/<li>([^<]*)<\/li>/g)].map((m) => m[1]);
  assert.deepStrictEqual(items, [
    "CVSS unavailable for some CVEs. Their severity score is missing from the rows, not a low score.",
  ]);
  for (const notice of ["KEV data", "EPSS data", "EPSS unavailable", "CISA SSVC"]) {
    assert.ok(!sections[0][1].includes(notice), notice);
  }
  assert.ok(!html.includes("data-enrichment-notice"));
});

test("the rows show every signal shape with its fixed wording", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const main = mainHtml(html);
  const spans = signalSpans(main);
  const textsOf = (kind: string) => spans.filter((s) => s.kind === kind).map((s) => s.text);
  assert.ok(textsOf("exploited").some((x) => x.startsWith("Exploited · KEV ")), "KEV exploited tag");
  assert.ok(textsOf("exploited").includes("Exploited · CISA SSVC"), "SSVC exploited tag");
  assert.ok(textsOf("poc").includes("PoC public · CISA SSVC"), "PoC tag");
  assert.ok(textsOf("not-scored").includes("EPSS not yet scored"), "EPSS not scored");
  assert.ok(textsOf("severity").some((x) => x.startsWith("Technical severity, CVSS ")), "CVSS tag");
  assert.ok(
    textsOf("probability").some((x) => /^Exploitation probability, EPSS (?:<1|\d{1,2}|100)%$/.test(x)),
    "EPSS probability tag"
  );
  assert.ok(main.includes("and 9 more") || main.includes("and <!-- -->9<!-- --> more"), "overflow text for the twelve-CVE story");
  assert.equal(textsOf("unknown").length, 0, "the default fixture's KEV and EPSS are healthy");
});

test("seven distinct sections appear on the story tbodies", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const sections = new Set([...mainHtml(html).matchAll(/<tbody\b[^>]*\sdata-section="([^"]*)"/g)].map((m) => m[1]));
  assert.equal(sections.size, 7);
});

test("the summary renders only inside a detail row, and a story with no summary renders no paragraph", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const main = mainHtml(html);
  const empty = storyOf(main, FIXTURE_EMPTY_SUMMARY_TITLE);
  assert.ok(!empty.includes("data-summary"), "the empty-summary story renders a summary paragraph");
  for (const chunk of storyChunks(main)) {
    const detail = detailRow(chunk);
    assert.ok(detail, "a story has no detail row");
    assert.ok(!chunk.replace(detail, "").includes("data-summary"), "a summary renders outside the detail row");
  }
  for (const summary of ["A fictional write-up of a fictional vulnerability", "A fictional vendor confirms two fictional flaws"]) {
    const holders = storyChunks(main).filter((c) => c.includes(summary));
    assert.ok(holders.length > 0, `no summary renders: ${summary}`);
    for (const c of holders) {
      const p = detailRow(c)!.match(/<p\b[^>]*\sdata-summary[^>]*>([^<]*)</)?.[1] ?? "";
      assert.ok(p.includes(summary), `summary outside data-summary: ${summary}`);
    }
  }
});

/** The text of the "Also mentions" line in one article chunk, or null (ENR-09). */
function mentionedLine(chunk: string): string | null {
  const m = chunk.match(/<p\b[^>]*\sdata-mentioned-cves[^>]*>([\s\S]*?)<\/p>/);
  return m ? m[1]!.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]*>/g, "") : null;
}

test("the Also mentions line shows 3 plain IDs and a count, or 1 ID with no count, and never repeats a subject ID", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const articles = storyChunks(mainHtml(html));

  const twelve = articles.find((c) => c.includes(`>${FIXTURE_TWELVE_CVE_TITLE}<`));
  assert.ok(twelve, "twelve-CVE story is not rendered");
  const twelveLine = mentionedLine(twelve);
  assert.ok(twelveLine, "twelve-CVE story has no Also mentions line");
  for (const part of ["Also mentions", "CVE-2099-40001", "CVE-2099-40002", "CVE-2099-40003", "and 7 more"]) {
    assert.ok(twelveLine.includes(part), `line lacks ${part}: ${twelveLine}`);
  }
  assert.ok(!twelveLine.includes("CVE-2099-40004"), "only 3 IDs print");
  const twelveTag = twelve.match(/<p\b[^>]*\sdata-mentioned-cves[^>]*>[\s\S]*?<\/p>/)![0];
  assert.ok(!twelveTag.includes("<a"), "the line carries no link");

  const login = articles.find((c) => c.includes(">Fixture Labs explains a fictional vulnerability in a sample login library<"));
  assert.ok(login, "login-library story is not rendered");
  const loginLine = mentionedLine(login);
  assert.ok(loginLine, "login-library story has no Also mentions line");
  assert.ok(loginLine.includes("CVE-2099-40011"), "login-library line lacks its ID");
  assert.ok(!loginLine.includes("more"), "a single ID prints with no count");

  for (const chunk of articles) {
    const line = mentionedLine(chunk);
    if (line === null) continue;
    for (const [, id] of chunk.matchAll(/nvd\.nist\.gov\/vuln\/detail\/(CVE-\d{4}-\d{4,7})/g)) {
      assert.ok(!line.includes(id!), `the line repeats the subject ${id}`);
    }
  }
});

/** An article chunk's visible text: comments and tags stripped. */
function chunkText(chunk: string): string {
  return chunk.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]*>/g, "");
}

test("the cluster card's publishers panel shows Also reported by with names in order and the independent count, never 1", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const articles = storyChunks(mainHtml(html));
  const lead = articles.find((c) => c.includes(`>${FIXTURE_CLUSTER_TITLES[2]}<`));
  assert.ok(lead, "cluster lead is not rendered");
  assert.ok(lead.includes("data-also-reported"), "the cluster card has no also-reported line");
  const text = chunkText(lead);
  let from = text.indexOf("Also reported by");
  assert.ok(from >= 0, "no 'Also reported by' text");
  for (const name of ["Fixture Intel Brief", "Fixture Vendor Blog", "Fixture Executive Digest", "Fixture Wire"]) {
    const at = text.indexOf(name, from);
    assert.ok(at >= 0, `${name} missing or out of order`);
    from = at;
  }
  const panel = lead.match(/<p\b[^>]*\sdata-also-reported[^>]*>[\s\S]*?<\/p>/)![0];
  const anchors = [...panel.matchAll(/<a\b[^>]*>/g)].map((m) => m[0]);
  assert.equal(anchors.length, 4, "each of the four outlets is a link");
  for (const a of anchors) {
    assert.ok(a.includes('target="_blank"') && a.includes('rel="noopener noreferrer"'), `unsafe outlet link: ${a}`);
  }
  assert.ok(text.includes("5 independent publishers"), "the independent count is missing");
  for (const chunk of articles) {
    assert.ok(!chunkText(chunk).includes("1 independent publisher"), "a card reads '1 independent publisher'");
  }
});

test("each row toggle is collapsed, named Details, and controls the hidden detail row in the server HTML", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const chunks = storyChunks(mainHtml(html));
  assert.ok(chunks.length > 0);
  for (const chunk of chunks) {
    const toggles = [...chunk.matchAll(/<button\b([^>]*\sdata-row-toggle[^>]*)>([\s\S]*?)<\/button>/g)];
    assert.equal(toggles.length, 1, "one row toggle per story");
    const [, attrs, inner] = toggles[0]!;
    assert.ok(attrs!.includes('aria-expanded="false"'), "the toggle is not collapsed");
    assert.equal(chunkText(inner!).trim(), "Details");
    const id = attrs!.match(/\saria-controls="([^"]+)"/)?.[1];
    assert.ok(id, "the toggle has no aria-controls");
    assert.equal(chunk.match(/<tr\b[^>]*\sdata-story-detail/g)?.length, 1, "exactly one detail row");
    const detail = detailRow(chunk)!;
    assert.ok(detail.startsWith("<tr") && detail.slice(0, detail.indexOf(">")).includes(`id="${id}"`), "the detail row id is not the toggle's aria-controls");
    assert.ok(/\shidden(?:=|\s|>)/.test(detail.slice(0, detail.indexOf(">"))), "the detail row is not hidden");
  }
});

test("the every-part detail row lists its CVEs with their tags, and the twelve-CVE row folds the rest", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const main = mainHtml(html);
  const every = detailRow(storyOf(main, FIXTURE_EVERY_PART_TITLE))!;
  const line = every.match(/<p\b[^>]*\sdata-cve-line[^>]*>[\s\S]*?<\/p>/)?.[0];
  assert.ok(line, "the every-part detail row has no CVE line");
  assert.ok(chunkText(line).startsWith("CVEs in this story:"));
  const links = [...line.matchAll(/<a\b[^>]*>(CVE-\d{4}-\d+)<\/a>/g)].map((m) => m[1]);
  assert.deepEqual(links, ["CVE-2099-10201", "CVE-2099-10202"], "the strongest CVE comes first, then the other visible one");
  const spans = signalSpans(line);
  assert.ok(spans.some((x) => x.kind === "exploited") && spans.some((x) => x.kind === "probability") && spans.some((x) => x.kind === "not-scored"), "each CVE's tags follow its link");
  const twelve = detailRow(storyOf(main, FIXTURE_TWELVE_CVE_TITLE))!;
  assert.ok(chunkText(twelve).includes("and 9 more"), "the folded subject CVEs are not counted");
});

test("every detail row carries a source line with the type, a time and a safe Open article link", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  for (const chunk of storyChunks(mainHtml(html))) {
    const detail = detailRow(chunk)!;
    const line = detail.match(/<p\b[^>]*\sdata-source-line[^>]*>[\s\S]*?<\/p>/)?.[0];
    assert.ok(line, "a detail row has no source line");
    assert.ok(line.includes("Source type: ") && /<time\b/.test(line), "the source line lacks the type or the time");
    const link = line.match(/<a\b[^>]*\sdata-source-link[^>]*>[\s\S]*?<\/a>/)?.[0];
    assert.ok(link, "no Open article link");
    assert.ok(link.includes('target="_blank"') && link.includes('rel="noopener noreferrer"'), `unsafe link: ${link}`);
    assert.equal(chunkText(link).trim(), "Open article");
  }
});

test("a scored EPSS cell holds a bar whose width class is the floored percent shown beside it", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  let bars = 0;
  for (const chunk of storyChunks(mainHtml(html))) {
    for (const m of chunk.matchAll(/data-epss-bar[^>]*><span\b[^>]*\sclass="[^"]*\bw-\[(\d+)%\][^"]*"/g)) {
      bars++;
      const text = chunkText(chunk.slice(m.index! + m[0].length, m.index! + m[0].length + 700));
      const shown = text.match(/EPSS (<1|\d{1,3})%/);
      assert.ok(shown, `no EPSS percent beside the bar: ${text.slice(0, 60)}`);
      assert.equal(Number(m[1]), shown[1] === "<1" ? 0 : Number(shown[1]));
    }
  }
  assert.ok(bars > 0, "no EPSS bar renders");
});

test("the built stylesheet holds the w-[N%] width rules the EPSS bar relies on (SEC-07)", () => {
  const dir = path.join(process.cwd(), ".next", "static", "chunks");
  const css = readdirSync(dir)
    .filter((f) => f.endsWith(".css"))
    .map((f) => readFileSync(path.join(dir, f), "utf8"))
    .join("\n");
  assert.ok(css.length > 0, "no built stylesheet: run npm run build first");
  for (const n of [0, 37, 100]) {
    assert.ok(css.includes(`.w-\\[${n}\\%\\]`), `built CSS lacks the w-[${n}%] rule`);
  }
});

test("built pages carry no inline style attribute and no style element (SEC-07, D-03)", () => {
  // _global-error.html is left out: its inline styles are the error-fallback exception decided before enforcement (plan 29-04).
  for (const name of ["index.html", "advisories.html", "about.html", "feeds.html", "sources.html", "_not-found.html"]) {
    const page = readBuilt(name);
    assert.ok(page.includes("<html"), `${name} is missing or empty: run npm run build first`);
    assert.ok(!/\sstyle="/.test(page), `${name} carries a style attribute`);
    assert.ok(!/<style[\s>]/.test(page), `${name} carries a style element`);
  }
});

test("built feeds carry the story id as guid and id, and /feeds announces the change (DUP-05, D-07)", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const url = FIXTURE_CLUSTER_URLS[2];
  const id = storyId(url);
  const item = FEED_XML.split("<item>").find((chunk) => chunk.includes(`<link>${url}</link>`));
  assert.ok(item, "feed.xml has the fixture cluster item");
  assert.ok(item.includes(`<guid isPermaLink="false">${id}</guid>`));
  assert.equal(FEED_XML.match(/<guid /g)?.length, FEED_XML.match(/<guid isPermaLink="false">/g)?.length);
  const jsonItem = JSON.parse(FEED_JSON).items.find((i: { url: string }) => i.url === url);
  assert.equal(jsonItem?.id, id);
  assert.ok(FEEDS_HTML.includes('id="changes"'));
  assert.ok(FEEDS_HTML.includes("Slack RSS"));
});

/** The `data-why-it-matters` paragraph of the article holding `title`: its inner HTML and its visible text. */
function whyLine(title: string): { inner: string; text: string } | null {
  const chunk = storyChunks(mainHtml(html)).find((c) => c.includes(title));
  assert.ok(chunk, `no story for ${title.slice(0, 40)}`);
  const m = chunk.match(/<p data-why-it-matters[^>]*>([\s\S]*?)<\/p>/);
  if (m === null) return null;
  return { inner: m[1], text: m[1].replace(/<!-- -->/g, "").replace(/<[^>]+>/g, "") };
}

test("the critique stories show their sentence under the title, with the exact classes and no accent colour", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const kev = whyLine(FIXTURE_KEV_CRITIQUE_TITLE);
  assert.ok(kev, "the KEV critique story has a sentence");
  assert.match(kev.text, /^In CISA KEV since \d{1,2} [A-Z][a-z]{2} \u00b7 CVSS not yet scored$/);
  assert.equal(whyLine(FIXTURE_CVSS_CRITIQUE_TITLE)?.text, "Severity: CVSS 10.0 (CNA, v3.1)");
  assert.ok(whyLine(FIXTURE_CVSS_UNAVAILABLE_TITLE)?.text.endsWith("CVSS data unavailable"));
  const chunk = storyChunks(mainHtml(html)).find((c) => c.includes(FIXTURE_KEV_CRITIQUE_TITLE)) ?? "";
  const tag = chunk.match(/<p data-why-it-matters[^>]*>/)?.[0] ?? "";
  assert.match(tag, /class="mt-1 max-w-prose text-meta text-ink-muted break-words"/);
  assert.doesNotMatch(tag, /crit|high|identity|accent|line-clamp/);
});

test("a normal story renders no sentence line and no placeholder", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  assert.equal(whyLine(FIXTURE_EMPTY_SUMMARY_TITLE), null);
  assert.equal(whyLine(FIXTURE_LONG_TITLE), null);
});

test("the every-part story leads with the strongest CVE as the only link in its sentence", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const line = whyLine(FIXTURE_EVERY_PART_TITLE);
  assert.ok(line, "the every-part story has a sentence");
  assert.match(line.text, /^CVE-2099-10201 \(\+1 more CVE\) \u00b7 In CISA KEV since /);
  assert.match(line.text, / \u00b7 CISA SSVC: exploitation active \u00b7 Fixture Ministry Bulletin reports exploitation \u00b7 EPSS 0\.42 \(97th percentile\) \u00b7 CVSS 9\.8 \(CNA, v3\.1\) \u00b7 2 independent publishers$/);
  assert.equal([...line.inner.matchAll(/<a\b/g)].length, 1);
  assert.match(line.inner, /<a href="https:\/\/nvd\.nist\.gov\/vuln\/detail\/CVE-2099-10201" target="_blank" rel="noopener noreferrer" class="[^"]*min-h-6[^"]*font-mono"/);
});

test("an id that fails the CVE shape gets no link (nvdUrl returns null)", () => {
  for (const bad of ["CVE-2099-123", "cve-2099-10201", "CVE-2099-10201 ", "CVE-2099-10201\"><b>", "", "javascript:alert(1)"]) {
    assert.equal(nvdUrl(bad), null, bad);
  }
  assert.equal(nvdUrl("CVE-2099-10201"), "https://nvd.nist.gov/vuln/detail/CVE-2099-10201");
});

test("all three priority levels appear among the built Vulnerabilities rows", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const bands = storyChunks(mainHtml(html))
    .filter((c) => /<tbody\b[^>]*\sdata-section="Vulnerabilities"/.test(c))
    .map((c) => c.match(/\sdata-importance="(\w+)"/)?.[1]);
  assert.ok(bands.length >= 3, `found ${bands.length} vulnerability rows`);
  assert.ok(bands.includes("critical") && bands.includes("high") && bands.includes("normal"));
});

test("the console header holds the search box before the Updated line", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const main = mainHtml(html);
  assert.equal(main.match(/\sdata-search-input/g)?.length, 1, "one search box");
  const input = main.match(/<input\b[^>]*\sdata-search-input[^>]*>/)![0];
  assert.match(input, /type="search"/);
  assert.match(input, /aria-label="Search stories"/);
  assert.match(input, /placeholder="Search titles, CVEs, sources"/);
  const at = main.indexOf("data-search-input");
  assert.ok(at < main.indexOf("data-last-updated"), "before the Updated line");
  assert.ok(at < main.indexOf("data-table-bar"), "before the table bar");
  const keys = main.match(/<ul\b[^>]*aria-label="Keyboard shortcuts"[\s\S]*?<\/ul>/)![0];
  assert.match(keys, /^[\s\S]*?<li\b[^>]*>\s*<kbd\b[^>]*>\/<\/kbd>\s*search/, "/ is the first key");
});

test("the table sorts from its headers and a Sort by group, latest first", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const main = mainHtml(html);
  const head = main.match(/<thead\b[\s\S]*?<\/thead>/)![0];
  const ths = head.match(/<th\b[\s\S]*?<\/th>/g)!;
  for (const key of ["latest", "importance", "epss", "cvss"]) {
    const th = ths.find((h) => h.includes(`data-sort="${key}"`));
    assert.ok(th, `no ${key} header button`);
    assert.equal(th.match(/data-sort=/g)?.length, 1, `${key}: one sort button`);
    assert.equal(/aria-sort="descending"/.test(th), key === "latest", `${key}: aria-sort`);
  }
  assert.equal(head.match(/aria-sort=/g)?.length, 1, "exactly one aria-sort");
  const group = main.match(/<div\b[^>]*aria-label="Sort by"[^>]*>[\s\S]*?<\/div>/)![0];
  assert.match(group, /role="group"/);
  assert.match(group, /data-sort-group/);
  const pressed = Object.fromEntries(
    [...group.matchAll(/<button\b[^>]*aria-pressed="(true|false)"[^>]*>([^<]*)<\/button>/g)].map((m) => [m[2], m[1]]),
  );
  assert.deepEqual(pressed, { Latest: "true", Priority: "false", EPSS: "false", CVSS: "false" });
});

test("the count strip shows four tiles whose Critical and High values match the story rows", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const main = mainHtml(html);
  const at = main.indexOf("data-count-strip");
  assert.ok(main.indexOf("data-console-header") < at && at < main.indexOf("data-table-bar"), "between the console header and the table bar");
  const strip = main.match(/<section\b[^>]*aria-label="Counts"[^>]*data-count-strip[\s\S]*?<\/section>/)![0];
  assert.doesNotMatch(strip, /<svg\b/, "no sparkline");
  const tiles = [...strip.matchAll(/<div\b[^>]*\sdata-count="(\w+)"[\s\S]*?<\/dd>/g)];
  assert.deepEqual(tiles.map((m) => m[1]), ["critical", "high", "kev", "recent"]);
  const value = (key: string) => tiles.find((m) => m[1] === key)![0].match(/<dd\b[^>]*>(\d+)<\/dd>/)?.[1];
  const bodies = storyChunks(main);
  const inBand = (band: string) => bodies.filter((c) => new RegExp(`\\sdata-importance="${band}"`).test(c)).length;
  assert.equal(Number(value("critical")), inBand("critical"));
  assert.equal(Number(value("high")), inBand("high"));
  assert.match(value("kev") ?? "", /^\d+$/, "the default fixture's KEV value is an integer");
  assert.ok(Number(value("recent")) <= bodies.length, "recent is at most the story count");
  assert.match(strip, /data-importance-stat="critical"/);
  assert.match(strip, /data-importance-stat="high"/);
});

test("the history line and the exploitation marks reach the built home page (CHG-02, D-01)", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  assert.ok(html.includes("History since"), "the history line");
  assert.match(
    html,
    /History since[^<]*<span class="sr-only">\. Havadis has recorded changes since this date\. First-seen times are not earlier than this\.<\/span>/,
    "the history line explanation is DOM text, not a title only (WR-03)",
  );
  const main = mainHtml(html);

  const kev = storyOf(main, FIXTURE_KEV_CRITIQUE_TITLE);
  assert.ok(kev.includes('data-change-mark="kev"') && kev.includes("Newly exploited · KEV"));
  assert.match(kev, /Newly exploited · KEV<span class="sr-only">\. First recorded [^<]+ UTC for CVE-2099-\d+<\/span>/, "time and CVE are DOM text (WR-03)");

  const advisory = storyOf(main, "Fixture Advisory Desk tracks CVE-2099-10002 in a demo product");
  assert.ok(advisory.includes('data-change-mark="ssvc-active"'));

  const every = storyOf(main, FIXTURE_EVERY_PART_TITLE);
  assert.equal(every.match(/data-change-mark=/g)?.length, 2);
  assert.ok(every.includes('data-change-mark="ssvc-active"') && every.includes('data-change-mark="claim"'));
  assert.ok(every.includes("+1 more"));
  assert.match(every, /\+1 more<span class="sr-only">: Newly exploited · [^<]+\. First recorded [^<]+<\/span>/, "the omitted mark is DOM text (WR-03)");
  assert.ok(every.includes("Newly exploited · Fixture Ministry of Digital Affairs Sec…"));

  for (const chunk of storyChunks(main)) {
    assert.ok(!chunk.includes("Newly exploited · reported by source"), "the fixture has no empty speaker");
  }
});

test("the archive pages render no change marks (D-05)", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const archive = readBuilt("archive/3d.html");
  assert.ok(archive.length > 0, "archive/3d.html is built");
  assert.ok(!archive.includes("data-change-mark"));
});
