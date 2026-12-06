import { test } from "node:test";
import assert from "node:assert/strict";
import { makeArticle } from "../../../test/fixtures/makeArticle.ts";
import type { Article, ClassifiedArticle } from "../types.ts";
import { extractCves } from "./extractCves.ts";
import { clusterStories } from "./cluster.ts";
import { articleId, storyId } from "./storyId.ts";

/**
 * Hermetic fixture tests for clusterStories() (DUP-01, DUP-02, DUP-03,
 * SRC-17). Fixtures are full ClassifiedArticle objects built via the shared
 * makeArticle() builder, with fixed ISO timestamps and `.test` hostnames only:
 * no clock, no network.
 */

const NOW = Date.parse("2026-09-23T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const at = (hoursAgo: number): string => new Date(NOW - hoursAgo * HOUR).toISOString();

function article(overrides: Partial<ClassifiedArticle>): ClassifiedArticle {
  const base: Article = makeArticle(overrides);
  return {
    section: "Breaches",
    importance: "normal",
    importanceReason: null,
    id: storyId(base.url),
    cves: extractCves(base),
    ...base,
    ...overrides,
  };
}

function fooCorp(): ClassifiedArticle[] {
  return [
    article({
      title: "Foo Corp confirms data breach",
      url: "https://www.example-news.test/foo-corp-breach",
      source: "Bleeping Computer",
      publishedAt: at(2),
    }),
    article({
      title: "Foo Corp breach: what we know",
      url: "http://WWW.example-news.test/foo-corp-breach/?utm_source=rss#top",
      source: "The Hacker News",
      publishedAt: at(3),
    }),
    article({
      title: "FOO CORP CONFIRMS DATA BREACH!",
      url: "https://techcrunch.test/2026/09/23/foo",
      source: "TechCrunch Security",
      publishedAt: at(1),
    }),
  ];
}

test("Foo Corp, three outlets: one story, Bleeping Computer leads, rewriter not counted", () => {
  const input = fooCorp();
  const { stories } = clusterStories(input, NOW);
  assert.equal(stories.length, 1);
  const s = stories[0];
  assert.equal(s.title, "Foo Corp confirms data breach");
  assert.equal(s.source, "Bleeping Computer");
  assert.deepEqual(
    s.members.map((m) => m.source),
    ["The Hacker News", "TechCrunch Security"],
  );
  assert.equal(s.independentPublishers, 2);
  assert.equal(s.id, storyId(input[1].url), "id is the story id of the earliest copy");
  assert.equal(s.id, storyId(input[0].url), "the earliest copy shares the canonical URL with the lead");
});

test("the two ShinyHunters headlines are one story led by TechCrunch Security", () => {
  const hackerNews = article({
    title: "ShinyHunters Claims FBI Breach, Says It Stole Data on Agents and Job Applicants",
    url: "https://thehackernews.test/shinyhunters-fbi-breach",
    source: "The Hacker News",
    publishedAt: at(1),
  });
  const techCrunch = article({
    title: "Hacking group ShinyHunters claims it breached the FBI, stole agents' and applicants' data",
    url: "https://techcrunch.test/shinyhunters-claims-fbi-breach",
    source: "TechCrunch Security",
    publishedAt: at(1),
  });
  const { stories } = clusterStories([hackerNews, techCrunch], NOW);
  assert.equal(stories.length, 1);
  assert.equal(stories[0].source, "TechCrunch Security");
  assert.deepEqual(stories[0].members, [{ source: "The Hacker News", url: hackerNews.url }]);
  assert.equal(stories[0].independentPublishers, 1);
});

test("a single article is a story with no members, its own story id and both ids", () => {
  const a = article({ title: "Solo Story", url: "https://solo.test/story", source: "Bleeping Computer" });
  const { stories, capHits, comparisons } = clusterStories([a], NOW);
  assert.equal(stories.length, 1);
  assert.deepEqual(stories[0].members, []);
  assert.equal(stories[0].independentPublishers, 1);
  assert.equal(stories[0].id, storyId(a.url));
  assert.deepEqual(stories[0].memberIds, [...new Set([storyId(a.url), articleId(a.url)])]);
  assert.deepEqual(capHits, []);
  assert.equal(comparisons, 0);
});

test("a lone rewriter story counts zero independent publishers", () => {
  const a = article({ title: "Solo Story", url: "https://solo.test/story", source: "The Hacker News" });
  assert.equal(clusterStories([a], NOW).stories[0].independentPublishers, 0);
});

test("every input article's legacy id is in exactly one story's memberIds", () => {
  const input = [
    ...fooCorp(),
    article({ title: "Unrelated Zebra Herd Migration", url: "https://zebra.test/herd", source: "Krebs on Security" }),
  ];
  const { stories } = clusterStories(input, NOW);
  for (const a of input) {
    assert.equal(stories.filter((s) => s.memberIds.includes(articleId(a.url))).length, 1, a.url);
  }
});
