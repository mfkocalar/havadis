import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
  FIXTURE_WORST_CASE_TITLE,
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

/** Every `<article ...>...</article>` chunk in `main`. */
function articleChunks(main: string): string[] {
  return [...main.matchAll(/<article\b[\s\S]*?<\/article>/g)].map((m) => m[0]);
}

/** Every `<tbody ... data-story="...">...</tbody>` chunk in `main`: one story each. */
function storyChunks(main: string): string[] {
  return [...main.matchAll(/<tbody\b[^>]*\sdata-story="[^"]*"[\s\S]*?<\/tbody>/g)].map((m) => m[0]);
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

test("each MOB-03 title appears verbatim inside an article in the main element", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const articles = articleChunks(mainHtml(html));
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

test("the front page is one story table in importance order", (t) => {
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
  const rank: Record<string, number> = { critical: 0, high: 1, normal: 2 };
  const bands = chunks.map((c) => c.match(/\sdata-importance="(\w+)"/)![1]!);
  assert.deepEqual(bands, [...bands].sort((a, b) => rank[a]! - rank[b]!), "importance order");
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

test("at least two section expanders and seven distinct sections render", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const main = mainHtml(html);
  const expanders = [...main.matchAll(/<button\b[^>]*\sdata-expander="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(expanders.length >= 2, `expanders ${expanders.length}`);
  const sections = new Set([...main.matchAll(/<section\b[^>]*\sdata-section="([^"]*)"/g)].map((m) => m[1]));
  assert.equal(sections.size, 7);
});

test("no row renders a summary paragraph", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const main = mainHtml(html);
  assert.ok(articleChunks(main).some((c) => c.includes(`>${FIXTURE_EMPTY_SUMMARY_TITLE}<`)), "empty-summary story is not rendered");
  for (const summary of ["A fictional write-up of a fictional vulnerability", "A fictional write-up of two fictional flaws"]) {
    assert.ok(!main.includes(summary), `a summary renders: ${summary}`);
  }
});

/** The text of the "Also mentions" line in one article chunk, or null (ENR-09). */
function mentionedLine(chunk: string): string | null {
  const m = chunk.match(/<p\b[^>]*\sdata-mentioned-cves[^>]*>([\s\S]*?)<\/p>/);
  return m ? m[1]!.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]*>/g, "") : null;
}

test("the Also mentions line shows 3 plain IDs and a count, or 1 ID with no count, and never repeats a subject ID", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const articles = articleChunks(mainHtml(html));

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
  const articles = articleChunks(mainHtml(html));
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

/** The row trigger of one kind in an article chunk, with the hidden panel it controls, or null. */
function rowExpander(chunk: string, key: "publishers" | "cves") {
  const m = chunk.match(new RegExp(`<button\\b([^>]*\\sdata-row-expander="${key}"[^>]*)>([\\s\\S]*?)</button>`));
  if (!m) return null;
  const id = m[1]!.match(/\saria-controls="([^"]+)"/)?.[1];
  assert.ok(id, `the ${key} trigger has no aria-controls`);
  const at = chunk.indexOf(`id="${id}"`);
  assert.ok(at >= 0, `no element with id ${id}`);
  const open = chunk.slice(chunk.lastIndexOf("<", at), chunk.indexOf(">", at) + 1);
  const panel = chunk.slice(at, chunk.indexOf("</div>", at));
  return { attrs: m[1]!, label: chunkText(m[2]!), open, panel };
}

test("each row trigger is collapsed and controls a hidden panel in the server HTML", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const articles = articleChunks(mainHtml(html));
  const row = (title: string) => {
    const chunk = articles.find((c) => c.includes(`>${title}<`));
    assert.ok(chunk, `not rendered: ${title.slice(0, 40)}`);
    return chunk;
  };

  const lead = row(FIXTURE_CLUSTER_TITLES[2]!);
  const pub = rowExpander(lead, "publishers");
  assert.ok(pub, "the cluster row has no publishers trigger");
  assert.ok(pub.attrs.includes('aria-expanded="false"'), "the trigger is not collapsed");
  assert.ok(/\shidden(?:=|\s|>)/.test(pub.open), "the controlled panel is not hidden");
  assert.equal(pub.label, "+4 publishers");
  assert.ok(chunkText(pub.panel).includes("Fixture Wire"), "the fourth outlet is not in the hidden panel");

  const twelve = rowExpander(row(FIXTURE_TWELVE_CVE_TITLE), "cves");
  assert.ok(twelve, "the twelve-CVE row has no CVEs trigger");
  assert.ok(twelve.attrs.includes('aria-expanded="false"') && /\shidden(?:=|\s|>)/.test(twelve.open));
  // 2 shown + 9 folded other subject CVEs, plus 3 shown + 7 capped mentioned ones.
  assert.equal(twelve.label, "+21 CVEs");
  assert.ok(chunkText(twelve.panel).includes("and 9 more"), "the folded subject CVEs are not counted in the panel");

  const none = row(FIXTURE_EMPTY_SUMMARY_TITLE);
  assert.ok(!none.includes("data-row-expander"), "a row with no other outlet and no CVE has a trigger");

  const worst = row(FIXTURE_WORST_CASE_TITLE);
  assert.ok(rowExpander(worst, "publishers") && rowExpander(worst, "cves"), "the worst-case row needs both triggers");
});

test("below 768 px a row with an expander moves its type and time into the panels, and a row without one keeps them inline (D-43)", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const articles = articleChunks(mainHtml(html));
  const row = (title: string) => {
    const chunk = articles.find((c) => c.includes(`>${title}<`));
    assert.ok(chunk, `not rendered: ${title.slice(0, 40)}`);
    return chunk;
  };

  const none = row(FIXTURE_EMPTY_SUMMARY_TITLE);
  assert.ok(!none.includes("max-md:hidden"), "a row with no expander hides type or time below 768 px");
  assert.ok(!none.includes("md:hidden"), "a row with no expander has a details line");

  const every = row(FIXTURE_EVERY_PART_TITLE);
  const groups = every.split('<span class="contents max-md:hidden">').slice(1);
  assert.ok(groups.length >= 2, "the strip wraps type and time in max-md:hidden groups");
  assert.ok(groups[0]!.startsWith('<span aria-hidden="true" class="text-ink-subtle">·</span><span class="whitespace-nowrap"><span class="sr-only">Source type: '), "the first group holds the source type");
  assert.ok(/^[^]*?<time\b/.test(groups[1]!.slice(0, 400)), "the second group holds the time");
  for (const key of ["publishers", "cves"] as const) {
    const exp = rowExpander(every, key);
    assert.ok(exp, `every-part row has no ${key} trigger`);
    const line = exp.panel.match(/<p class="md:hidden">([\s\S]*?)<\/p>/);
    assert.ok(line, `the ${key} panel has no md:hidden details line`);
    assert.ok(line[1]!.includes("Source type: ") && /<time\b/.test(line[1]!), `the ${key} details line lacks type or time`);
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
  const chunk = articleChunks(mainHtml(html)).find((c) => c.includes(title));
  assert.ok(chunk, `no article for ${title.slice(0, 40)}`);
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
  const chunk = articleChunks(mainHtml(html)).find((c) => c.includes(FIXTURE_KEV_CRITIQUE_TITLE)) ?? "";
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

test("band-first order: Critical stories come before High, and High before normal, in the built Vulnerabilities section", (t) => {
  if (!isFixtureBuild) return t.skip(NOT_FIXTURE);
  const bands = articleChunks(mainHtml(html))
    .filter((c) => c.includes("Fixture ") && /CVE-2099-10[0-3]\d\d|Fixture Labs reports a parser flaw/.test(c))
    .map((c) => c.match(/data-importance="(\w+)"/)?.[1]);
  assert.ok(bands.length >= 3, `found ${bands.length} vulnerability chunks`);
  const rank: Record<string, number> = { critical: 0, high: 1, normal: 2 };
  assert.deepEqual(bands, [...bands].sort((a, b) => rank[a!] - rank[b!]));
  assert.ok(bands.includes("critical") && bands.includes("high") && bands.includes("normal"));
});
