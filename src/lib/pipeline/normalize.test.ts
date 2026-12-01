import { test } from "node:test";
import assert from "node:assert/strict";
import type Parser from "rss-parser";
import { normalize } from "./normalize.ts";
import { parseFeedDate } from "./parseFeedDate.ts";
import { SUMMARY_MAX_CHARS } from "./truncateSummary.ts";
import { makeSource } from "../../../test/fixtures/makeArticle.ts";

/**
 * Unit tests for normalize.ts's edge cases (NORM-01 adjacency/empty/ordering
 * edges, owned by this plan per 01-01-PLAN.md's Edge Coverage Resolution
 * table). The live e2e test only exercises the well-formed, populated
 * path against the real feed — these prove the defensive guards.
 */

const source = makeSource({
  id: "krebs",
  name: "Krebs on Security",
  tier: "Security Research",
  sourceType: "news",
  url: "https://krebsonsecurity.com/feed/",
});

function item(overrides: Partial<Parser.Item>): Parser.Item {
  return {
    title: "A headline",
    link: "https://krebsonsecurity.com/2026/01/a-headline/",
    isoDate: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

test("a well-formed item normalizes to an Article with every field populated and the title trimmed", () => {
  const article = normalize(
    item({
      title: "  Microsoft Plugs Nearly 1,000 Security Holes  ",
      link: "https://krebsonsecurity.com/2026/09/microsoft-plugs-nearly-1000-security-holes/",
      isoDate: "2026-09-08T21:44:22.000Z",
      contentSnippet: "Microsoft Corp. today issued updates to plug at least 974 security holes.",
    }),
    source
  );
  assert.deepEqual(article, {
    title: "Microsoft Plugs Nearly 1,000 Security Holes",
    url: "https://krebsonsecurity.com/2026/09/microsoft-plugs-nearly-1000-security-holes/",
    source: "Krebs on Security",
    sourceTier: "Security Research",
    sourceType: "news",
    publishedAt: "2026-09-08T21:44:22.000Z",
    summary: "Microsoft Corp. today issued updates to plug at least 974 security holes.",
    mentionedCves: [],
  });
});

test("carries the source's sourceType onto the normalized article", () => {
  const article = normalize(item({}), makeSource({ sourceType: "cert" }));
  assert.equal(article?.sourceType, "cert");
});

test("title's HTML entities decode exactly once (D-04); non-entity markup stays literal", () => {
  const article = normalize(
    item({ title: "R&amp;D team ships <patch> for CVE-2026-0001" }),
    source
  );
  assert.equal(
    article?.title,
    "R&D team ships <patch> for CVE-2026-0001",
    "normalize decodes the title's HTML entities once per D-04; <patch> is not an entity and stays literal"
  );
});

test("title trademark entity decodes to the trademark sign (closes the STATE.md CrowdStrike blocker)", () => {
  const article = normalize(
    item({ title: "CrowdStrike Falcon&trade; Adds X" }),
    source
  );
  assert.equal(article?.title, "CrowdStrike Falcon™ Adds X");
});

test("title decodes before trimming: a leading/trailing &nbsp; is trimmed away", () => {
  const article = normalize(item({ title: "&nbsp;Headline&nbsp;" }), source);
  assert.equal(article?.title, "Headline");
});

test("returns null when the title is entity-encoded whitespace only", () => {
  assert.equal(normalize(item({ title: "&nbsp;&nbsp;" }), source), null);
});

test("summary is not entity-decoded again: contentSnippet already-decoded text passes through unchanged", () => {
  const article = normalize(item({ contentSnippet: "5 &lt; 6" }), source);
  assert.equal(article?.summary, "5 &lt; 6");
});

test("returns null when title is missing", () => {
  assert.equal(normalize(item({ title: undefined }), source), null);
});

test("returns null when link is missing", () => {
  assert.equal(normalize(item({ link: undefined }), source), null);
});

test("returns null when neither isoDate nor a parseable pubDate is present", () => {
  assert.equal(normalize(item({ isoDate: undefined }), source), null);
  assert.equal(normalize(item({ isoDate: undefined, pubDate: "not a date" }), source), null);
});

test("falls back to parseFeedDate for a CEST pubDate when isoDate is missing (SRC-03, D-10)", () => {
  const pubDate = "Sun, 27 Sep 2026 19:40:52 CEST";
  const article = normalize(item({ isoDate: undefined, pubDate }), source);
  assert.ok(article !== null);
  assert.equal(article.publishedAt, parseFeedDate(pubDate));
});

test("isoDate wins over pubDate when both are present", () => {
  const article = normalize(
    item({ isoDate: "2026-01-01T00:00:00.000Z", pubDate: "Sun, 27 Sep 2026 19:40:52 CEST" }),
    source
  );
  assert.equal(article?.publishedAt, "2026-01-01T00:00:00.000Z");
});

test("a padded link is stored trimmed (SRC-03, D-10)", () => {
  const article = normalize(item({ link: "\n   https://cert.europa.eu/x/\n  " }), source);
  assert.equal(article?.url, "https://cert.europa.eu/x/");
});

test("a whitespace-only link returns null", () => {
  assert.equal(normalize(item({ link: "  \n " }), source), null);
});

test("a padded javascript: link still returns null (T-05-10)", () => {
  assert.equal(normalize(item({ link: "\n  javascript:alert(1)\n " }), source), null);
});

test("returns null when link protocol is neither http nor https", () => {
  assert.equal(
    normalize(item({ link: "javascript:alert(1)" }), source),
    null,
    "a non-http(s) scheme must never reach the Article shape"
  );
});

test("returns null when link does not parse as a URL at all", () => {
  assert.equal(normalize(item({ link: "not a url" }), source), null);
});

test("accepts a plain http:// link (not just https://)", () => {
  const article = normalize(
    item({ link: "http://krebsonsecurity.com/2026/01/a-headline/" }),
    source
  );
  assert.notEqual(article, null);
});

test("falls back to an empty string summary when no description/content is present", () => {
  const article = normalize(
    item({ contentSnippet: undefined, content: undefined }),
    source
  );
  assert.notEqual(article, null);
  assert.equal(article?.summary, "");
});

test("does not fall back to raw item.content when contentSnippet is absent (WR-01): summary stays empty rather than rendering unstripped markup", () => {
  const article = normalize(
    item({
      contentSnippet: undefined,
      content: "<p>Raw <strong>unstripped</strong> markup &amp; entities</p>",
    }),
    source
  );
  assert.notEqual(article, null);
  assert.equal(
    article?.summary,
    "",
    "item.content is never HTML-stripped by rss-parser, so it must not be used as a summary fallback"
  );
});

test("carries the source name and tier onto the normalized article", () => {
  const article = normalize(item({}), source);
  assert.equal(article?.source, "Krebs on Security");
  assert.equal(article?.sourceTier, "Security Research");
});

test("two items with identical title and link both normalize successfully (no dedupe here)", () => {
  const a = normalize(item({}), source);
  const b = normalize(item({}), source);
  assert.notEqual(a, null);
  assert.notEqual(b, null);
  assert.deepEqual(a, b, "identical inputs normalize identically; merging is NORM-02, not this phase");
});

test("normalize preserves feed order when mapped over an array (no reordering)", () => {
  const items = [
    item({ title: "First", isoDate: "2026-01-03T00:00:00.000Z" }),
    item({ title: "Second", isoDate: "2026-01-01T00:00:00.000Z" }),
    item({ title: "Third", isoDate: "2026-01-02T00:00:00.000Z" }),
  ];
  const titles = items.map((it) => normalize(it, source)?.title);
  assert.deepEqual(titles, ["First", "Second", "Third"]);
});

test("a well-under-cap summary passes through byte-identically (D-08 wiring, non-regression)", () => {
  const shortSnippet = "Microsoft Corp. today issued updates to plug at least 974 security holes.";
  const article = normalize(item({ contentSnippet: shortSnippet }), source);
  assert.equal(article?.summary, shortSnippet);
});

test("an over-cap summary arrives on the Article at no more than SUMMARY_MAX_CHARS code points (D-08 wiring)", () => {
  const longSnippet = "word ".repeat(SUMMARY_MAX_CHARS * 2);
  const article = normalize(item({ contentSnippet: longSnippet }), source);
  assert.ok(article !== null);
  assert.ok(
    Array.from(article!.summary).length <= SUMMARY_MAX_CHARS,
    `expected capped summary, got ${Array.from(article!.summary).length} code points`
  );
});

test("mentionedCves holds IDs from content:encodedSnippet that are not subject CVEs (ENR-09)", () => {
  const article = normalize(
    item({
      contentSnippet: "Patch CVE-2026-0001 now.",
      ...({ "content:encodedSnippet": "Patch CVE-2026-0001 now. Also CVE-2026-0002." } as object),
    }),
    source
  );
  assert.deepEqual(article?.mentionedCves, ["CVE-2026-0002"]);
});

test("without content:encodedSnippet, contentSnippet is scanned past the summary cap (ENR-09)", () => {
  const article = normalize(
    item({ contentSnippet: `${"word ".repeat(300)}CVE-2026-7777` }),
    source
  );
  assert.deepEqual(article?.mentionedCves, ["CVE-2026-7777"]);
  assert.ok(!article?.summary.includes("CVE-2026-7777"));
});

test("an item that names no CVE has mentionedCves [] (ENR-09)", () => {
  assert.deepEqual(normalize(item({ contentSnippet: "plain text" }), source)?.mentionedCves, []);
});
