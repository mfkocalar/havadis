import { unavailableCveStatus } from "../cve/collect.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  escapeXml,
  FEED_VARIANTS,
  feedPath,
  findFeedVariant,
  selectFeedArticles,
  toJsonFeed,
  toRss,
  type FeedContext,
} from "./buildFeed.ts";
import { unavailableSnapshot } from "../enrichment/enrich.ts";
import { extractEditionTimestamp } from "../freshness.ts";
import Parser from "rss-parser";
import { fixtureArticles, FIXTURE_EVERY_PART_TITLE } from "../fixture/edition.ts";
import { fixtureSignals } from "../fixture/enrichment.ts";
import { epssLabel } from "../importance/why.ts";
import { composeFrontPage } from "../pipeline/getFrontPage.ts";
import { groupBySection } from "../pipeline/groupBySection.ts";
import { makeArticle } from "../../../test/fixtures/makeArticle.ts";
import type { ClassifiedArticle, SectionedFrontPageResult, Story } from "../types.ts";

/**
 * Unit tests for buildFeed.ts: hostile feed text can never break the XML,
 * scopes select the right items newest first, and both formats carry the
 * triage fields. Fixed fixtures only; no network.
 */

function article(overrides: Partial<Story>): Story {
  const id = overrides.id ?? "id";
  return {
    title: "Title",
    url: "https://example.com/a",
    source: "Krebs on Security",
    sourceTier: "Security Research",
    sourceType: "news",
    publishedAt: "2026-10-22T08:00:00.000Z",
    summary: "Summary",
    mentionedCves: [],
    section: "Industry/Policy",
    cves: [],
    importance: "normal",
    importanceReason: null,
    id,
    members: [],
    independentPublishers: 1,
    memberIds: [id],
    why: null,
    ...overrides,
  };
}

const CRIT = article({
  title: `Zero-day <script>alert("x")</script> & "quotes"\u0000\u0008`,
  url: "https://example.com/crit?a=1&b=2",
  publishedAt: "2026-10-22T07:00:00.000Z",
  section: "Vulnerabilities",
  cves: ["CVE-2026-1234"],
  importance: "critical",
  importanceReason: "Zero-day",
  id: "c",
});
const HIGH = article({ url: "https://example.com/high", importance: "high", importanceReason: "Breach", section: "Breaches", publishedAt: "2026-10-22T09:00:00.000Z", id: "h" });
const NORMAL = article({ url: "https://example.com/n", summary: "", source: "Not A Configured Source", id: "n" });

const RESULT: SectionedFrontPageResult = {
  status: "ok",
  articles: [CRIT, HIGH, NORMAL],
  sections: [],
  generatedAt: "2026-10-22T09:30:00.000Z",
  enrichment: unavailableSnapshot([]),
  changes: [],
  history: { status: "unavailable", baselineAt: null },
  cves: unavailableCveStatus(Date.parse("2026-10-22T09:30:00.000Z")),
  bulletins: [],
  sources: [],
};

function ctx(slug: string, articles: ClassifiedArticle[]): FeedContext {
  return {
    variant: findFeedVariant(slug)!,
    articles,
    generatedAt: RESULT.status === "ok" ? RESULT.generatedAt : "",
    siteUrl: "https://news.example",
    siteName: "Havadis",
    siteDescription: "Desc & more",
  };
}

test("escapeXml escapes markup and drops XML-forbidden control characters", () => {
  assert.equal(escapeXml(`<a href="x">&'</a>\u0000\u001F￾ ok`), "&lt;a href=&quot;x&quot;&gt;&amp;&apos;&lt;/a&gt; ok");
  assert.equal(escapeXml("emoji 🐛 stays"), "emoji 🐛 stays");
});

test("variants: 'all' lives at /feed.<format>, others at /feed/<slug>.<format>, slugs are unique", () => {
  assert.equal(feedPath(findFeedVariant("all")!, "xml"), "/feed.xml");
  assert.equal(feedPath(findFeedVariant("threat-intelligence")!, "json"), "/feed/threat-intelligence.json");
  assert.equal(findFeedVariant("tools-techniques")?.title, "Tools/Techniques");
  assert.equal(new Set(FEED_VARIANTS.map((v) => v.slug)).size, FEED_VARIANTS.length);
});

test("selectFeedArticles scopes by importance or section and sorts newest first", () => {
  assert.deepEqual(selectFeedArticles(RESULT, { kind: "all" }).map((a) => a.id), ["h", "n", "c"]);
  assert.deepEqual(selectFeedArticles(RESULT, { kind: "importance", min: "high" }).map((a) => a.id), ["h", "c"]);
  assert.deepEqual(selectFeedArticles(RESULT, { kind: "importance", min: "critical" }).map((a) => a.id), ["c"]);
  assert.deepEqual(selectFeedArticles(RESULT, { kind: "section", section: "Breaches" }).map((a) => a.id), ["h"]);
  assert.deepEqual(selectFeedArticles({ status: "error", reason: "x" }, { kind: "all" }), []);
});

test("RSS output is escaped, self-linked and carries the triage fields", () => {
  const xml = toRss(ctx("critical", [CRIT]));
  assert.ok(xml.startsWith(`<?xml version="1.0" encoding="UTF-8"?>`));
  assert.ok(xml.includes(`<atom:link href="https://news.example/feed/critical.xml" rel="self"`));
  assert.ok(xml.includes("<title>Havadis: Critical only</title>"));
  assert.ok(xml.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &quot;quotes&quot;</title>"));
  assert.ok(!/[\u0000\u0008]/.test(xml), "control characters must be stripped");
  assert.ok(!xml.includes("<script>"));
  assert.ok(xml.includes("<link>https://example.com/crit?a=1&amp;b=2</link>"));
  assert.ok(xml.includes(`<guid isPermaLink="false">c</guid>`));
  assert.ok(xml.includes("<pubDate>Thu, 22 Oct 2026 07:00:00 GMT</pubDate>"));
  assert.ok(xml.includes(`<source url="https://krebsonsecurity.com/feed/">Krebs on Security</source>`));
  assert.ok(xml.includes("<havadis:importance>critical</havadis:importance>"));
  assert.ok(xml.includes("<havadis:reason>Zero-day</havadis:reason>"));
  assert.ok(xml.includes("<havadis:cve>CVE-2026-1234</havadis:cve>"));
  assert.ok(xml.includes("<description>Desc &amp; more</description>"));
});

test("RSS guid is XML-escaped", () => {
  const xml = toRss(ctx("all", [article({ id: `a<b&"c` })]));
  assert.ok(xml.includes(`<guid isPermaLink="false">a&lt;b&amp;&quot;c</guid>`));
});

test("a late copy joining a story leaves its guid and JSON id unchanged (D-07)", () => {
  const before = article({ id: "s", url: "https://example.com/s" });
  const after = article({
    id: "s",
    url: "https://example.com/s",
    members: [{ source: "Other", url: "https://other.example/s" }],
    memberIds: ["s", "m"],
  });
  const guid = (xml: string) => xml.match(/<guid[^>]*>[^<]*<\/guid>/)?.[0];
  assert.equal(guid(toRss(ctx("all", [after]))), guid(toRss(ctx("all", [before]))));
  assert.equal(JSON.parse(toJsonFeed(ctx("all", [after]))).items[0].id, JSON.parse(toJsonFeed(ctx("all", [before]))).items[0].id);
});

test("RSS omits an empty description and falls back to havadis:source for an unknown source", () => {
  const xml = toRss(ctx("all", [NORMAL]));
  const item = xml.slice(xml.indexOf("<item>"));
  assert.ok(!item.includes("<description>"));
  assert.ok(item.includes("<havadis:source>Not A Configured Source</havadis:source>"));
  assert.ok(!item.includes("<havadis:reason>"));
});

test("FRESH-04: /feed.json carries _havadis.generated_at and refresh_seconds for the freshness check", () => {
  const json = toJsonFeed(ctx("all", [CRIT, NORMAL]));
  const feed = JSON.parse(json);
  assert.equal(typeof feed._havadis.generated_at, "string");
  assert.equal(feed._havadis.refresh_seconds, 1800);
  assert.equal(extractEditionTimestamp("json", json), "2026-10-22T09:30:00.000Z");
  const rssStamp = extractEditionTimestamp("rss", toRss(ctx("all", [CRIT, NORMAL])));
  assert.equal(Date.parse(rssStamp ?? ""), Date.parse("2026-10-22T09:30:00.000Z"));
});

test("JSON Feed is valid 1.1 shape with the _havadis extension", () => {
  const feed = JSON.parse(toJsonFeed(ctx("all", [CRIT, NORMAL])));
  assert.equal(feed.version, "https://jsonfeed.org/version/1.1");
  assert.equal(feed.feed_url, "https://news.example/feed.json");
  assert.equal(feed._havadis.generated_at, "2026-10-22T09:30:00.000Z");
  assert.equal(feed.items[0].id, CRIT.id);
  assert.equal(feed.items[0].url, CRIT.url);
  assert.equal(feed.items[0].title, CRIT.title, "JSON keeps the raw title; JSON.stringify handles escaping");
  assert.deepEqual(feed.items[0]._havadis, {
    source: "Krebs on Security",
    source_tier: "Security Research",
    source_type: "news",
    section: "Vulnerabilities",
    importance: "critical",
    importance_reason: "Zero-day",
    cves: ["CVE-2026-1234"],
  });
  assert.equal(feed.items[1].content_text, NORMAL.title, "an item with no summary still has content_text");
  assert.equal(feed.items[1].summary, undefined);
});

test("a mixed section lists Critical, High, normal on the page and in both section feeds; the all feed stays newest first (IMP-07, D-30)", () => {
  const mk = (id: string, importance: Story["importance"], publishedAt: string) =>
    article({ id, importance, publishedAt, section: "Vulnerabilities", url: `https://example.com/${id}`, title: `T-${id}` });
  const stories = [
    mk("normal-newest", "normal", "2026-10-22T09:00:00.000Z"),
    mk("high-new", "high", "2026-10-22T08:00:00.000Z"),
    mk("crit-old", "critical", "2026-10-22T01:00:00.000Z"),
  ];
  const now = Date.parse("2026-10-22T09:30:00.000Z");
  const sections = groupBySection(stories, now);
  const result: SectionedFrontPageResult = {
    status: "ok",
    articles: sections.flatMap((g) => g.articles),
    sections,
    generatedAt: new Date(now).toISOString(),
    enrichment: unavailableSnapshot([]),
    changes: [],
    history: { status: "unavailable", baselineAt: null },
    cves: unavailableCveStatus(now),
    bulletins: [],
    sources: [],
  };
  const expected = ["crit-old", "high-new", "normal-newest"];
  assert.deepEqual(sections[0].articles.map((a) => a.id), expected, "page order");
  const scope = { kind: "section", section: "Vulnerabilities" } as const;
  const selected = selectFeedArticles(result, scope);
  const variant = ctx("vulnerabilities", selected);
  const rssIds = [...toRss(variant).matchAll(/<guid isPermaLink="false">([^<]+)<\/guid>/g)].map((m) => m[1]);
  const jsonIds = JSON.parse(toJsonFeed(variant)).items.map((i: { id: string }) => i.id);
  assert.deepEqual(rssIds, expected);
  assert.deepEqual(jsonIds, expected);
  assert.deepEqual(selectFeedArticles(result, { kind: "all" }).map((a) => a.id), ["normal-newest", "high-new", "crit-old"]);
});

const NOW = Date.parse("2026-12-07T09:00:00.000Z");

/** The feed sentence a composed story carries; the pipeline, not a literal, builds it. */
function storyFor(title: string, cves: string[], tweak?: (snap: ReturnType<typeof fixtureSignals>) => void): Story {
  const article = makeArticle({ title: `${title} ${cves.join(" ")}`, publishedAt: new Date(NOW - 3_600_000).toISOString(), summary: "" });
  const snap = fixtureSignals(cves, NOW);
  tweak?.(snap);
  const [story] = composeFrontPage([article], NOW, snap).articles;
  return story as Story;
}

async function readBack(story: Story) {
  const parser = new Parser({ customFields: { item: ["havadis:reason"] } });
  const rss = await parser.parseString(toRss(ctx("all", [story])));
  const json = JSON.parse(toJsonFeed(ctx("all", [story])));
  return { rss: (rss.items[0] as unknown as Record<string, unknown>)["havadis:reason"], json: json.items[0]._havadis.importance_reason };
}

test("the longest fixture sentence round-trips through RSS and JSON Feed unchanged (UI-SPEC long-text)", async () => {
  const now = Date.now();
  const articles = fixtureArticles(now);
  const ids = [...new Set(articles.flatMap((a) => a.title.match(/CVE-\d+-\d+/g) ?? []))];
  const composed = composeFrontPage(articles, now, fixtureSignals(ids, now)).articles;
  const longest = composed.find((a) => a.title === FIXTURE_EVERY_PART_TITLE) as Story;
  assert.match(longest.importanceReason ?? "", /^CVE-2099-10201 \(\+1 more CVE\) · /);
  const { rss, json } = await readBack(longest);
  assert.equal(rss, longest.importanceReason);
  assert.equal(json, longest.importanceReason);
});

test("a sentence with 'EPSS <0.01' is escaped in RSS, parses as XML and reads back equal; JSON carries the plain string (T-26-17)", async () => {
  const label = epssLabel(0.004);
  assert.equal(label, "<0.01");
  const story = article({ id: "lt", importance: "high", importanceReason: `In CISA KEV since 2 Dec · EPSS ${label}` });
  assert.ok(toRss(ctx("all", [story])).includes("EPSS &lt;0.01</havadis:reason>"));
  const { rss, json } = await readBack(story);
  assert.equal(rss, story.importanceReason);
  assert.equal(json, story.importanceReason);
});

test("a normal story has importance_reason null in JSON Feed and no havadis:reason element in RSS (UI-SPEC empty)", () => {
  assert.equal(JSON.parse(toJsonFeed(ctx("all", [NORMAL]))).items[0]._havadis.importance_reason, null);
  assert.ok(!toRss(ctx("all", [NORMAL])).includes("havadis:reason"));
});

test("a Critical or High story whose KEV source is down carries a sentence ending 'KEV data unavailable', never empty or null (UI-SPEC error)", async () => {
  const story = storyFor("Probe", ["CVE-2099-10004"], (snap) => {
    snap.byCve["CVE-2099-10004"] = { ...snap.byCve["CVE-2099-10004"], kev: { state: "unavailable" } };
  });
  assert.notEqual(story.importance, "normal");
  assert.ok(story.importanceReason?.endsWith("KEV data unavailable"), story.importanceReason ?? "null");
  const { rss, json } = await readBack(story);
  assert.equal(rss, story.importanceReason);
  assert.equal(json, story.importanceReason);
});

test("feed sentences follow the card's lead-part rule: none for one subject CVE, '(+2 more CVEs)' for three (UI-SPEC zero-one-many)", () => {
  const one = storyFor("Probe", ["CVE-2099-10001"]);
  const three = storyFor("Probe", ["CVE-2099-10001", "CVE-2099-10002", "CVE-2099-10003"]);
  assert.ok(one.importanceReason && !one.importanceReason.includes("more CVE"), one.importanceReason ?? "null");
  assert.ok(!/^CVE-/.test(one.importanceReason ?? ""));
  assert.match(three.importanceReason ?? "", /^CVE-2099-\d+ \(\+2 more CVEs\) · /);
  assert.equal(JSON.parse(toJsonFeed(ctx("all", [three]))).items[0]._havadis.importance_reason, three.importanceReason);
});

// Captured by running this extraction on unmodified main (b80f2e7); never recompute the expected list in the test.
// The fixture holds two stories published at the same minute (08:42), so the stable-order edge is covered.
const GOLDEN_FEED_IDS = [
    "6J-QxiQCsrL8",
    "KfIc4AoITsay",
    "qmP7CrAvc6yQ",
    "Qj8Y6syTQoim",
    "8OqDkVZXijdx",
    "GZL70VahyePF",
    "X3TfphB5Y3ue",
    "U93qEX5pabVL",
    "zilQS9H8gXyk",
    "Yr8-2UWyC_Hd",
    "W4KDXdMl7GnV",
    "cUXchddVexzd",
    "anzbXLC-KJdo",
    "xDivFbYoAz1P",
    "IVYYT_6KH8Gb",
    "XsWLjynMZJWV",
    "USiFVBmLPHda",
    "NW5fnLgfoWxd",
    "NlsYUdtHVR8s",
    "84oTod6C7h6I",
    "x5ptRwUvzErU",
    "6iiipbDQzKco",
    "oB--hDX0aaFo",
    "9U4g8nohY3hj",
    "LW5m23lHBCmR",
    "UhpnfsSOD4RN",
    "qCY71LZfXX4J",
    "-I9gJSaqvNYf",
    "WwDVIC3SPj9q",
    "tZqoJ0GFXn3q",
    "XUtcmVe_w872",
    "9w3K8_yC7ZMc",
    "UCvTW9haASi0",
    "zcWrqIfYIu84",
    "IFr2cV8agGVe",
    "mTtwogv-mjEd",
    "h0KFy4ltPhDL",
    "1mE9Q4F_Bgjc",
    "gIb_AQmfziKu",
    "1miCKl3pQsWg",
    "xAnqRBUdAauN",
    "GJICIUDbuJas",
    "ryWJY-wJqUNg",
];

test("golden: the fixture edition's RSS guids and JSON Feed ids are byte-identical to main, in order (HIST-05)", () => {
  const articles = fixtureArticles(NOW);
  const cveIds = [...new Set(articles.flatMap((a) => a.title.match(/CVE-\d+-\d+/g) ?? []))];
  const composed = composeFrontPage(articles, NOW, fixtureSignals(cveIds, NOW));
  const variant = ctx("all", selectFeedArticles({ ...composed, sources: [], cves: unavailableCveStatus(NOW) }, { kind: "all" }));
  const rssIds = [...toRss(variant).matchAll(/<guid isPermaLink="false">([^<]+)<\/guid>/g)].map((m) => m[1]);
  const jsonIds = JSON.parse(toJsonFeed(variant)).items.map((i: { id: string }) => i.id);
  assert.deepStrictEqual(rssIds, GOLDEN_FEED_IDS);
  assert.deepStrictEqual(jsonIds, GOLDEN_FEED_IDS);
  assert.deepStrictEqual(rssIds, jsonIds);
});
