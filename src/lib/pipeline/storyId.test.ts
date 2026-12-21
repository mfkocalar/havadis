import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalizeUrl } from "./canonicalizeUrl.ts";
import { articleId, storyId } from "./storyId.ts";

/** Hermetic tests for the story id helpers (D-07). `.test` hosts, no clock, no network. */

test("articleId is unchanged by the move out of getFrontPage.ts (pinned literal)", () => {
  assert.equal(articleId("https://example.test/a"), "N_WMMxW-eADZ");
});

test("storyId ignores scheme, host case, www, tracking params, fragment and trailing slash", () => {
  assert.equal(storyId("https://WWW.Example.test/a/?utm_source=rss#top"), storyId("http://www.example.test/a"));
});

test("storyId is articleId of the canonical URL", () => {
  for (const url of ["https://example.test/a", "http://www.Example.test/b/?utm_medium=x#y", "https://example.test/c?id=1"]) {
    assert.equal(storyId(url), articleId(canonicalizeUrl(url)));
  }
});

test("articleId and storyId of the same URL differ, because the scheme is not in the canonical URL", () => {
  assert.notEqual(articleId("https://example.test/a"), storyId("https://example.test/a"));
});

// Captured by running the unmodified storyId/articleId on main (b80f2e7); never recompute these in the test.
test("golden: storyId and articleId literals are byte-identical to main (HIST-05, D-12)", () => {
  const golden: ReadonlyArray<readonly [url: string, story: string, article: string]> = [
    ["https://example.test/news/plain-story", "p9qij7-qEd2g", "Jjcpl1azVgsu"],
    ["http://www.Example.test/Mixed/Case-Path", "7mSAzpICpd_1", "uOEwKdLKkT8K"],
    ["https://example.test/a?utm_source=rss&utm_medium=feed", "8ESG0GRDzY_C", "oMx-7ARbCX7B"],
    ["https://example.test/a#section-2", "8ESG0GRDzY_C", "OXMoQB3f_fpp"],
    ["https://example.test/a/", "8ESG0GRDzY_C", "JfHzjlJRFBiL"],
    ["https://example.test/article?id=42&page=2", "l441jKh6Fccz", "TAGCkJPdyDaO"],
    [
      "https://blog.vendor.test/2026/12/21/critical-remote-code-execution-vulnerability-in-widget-server-cve-2026-12345-exploited-in-the-wild",
      "BlP8Mvdub5lO",
      "q50inp3gfEaU",
    ],
  ];
  for (const [url, story, article] of golden) {
    assert.equal(storyId(url), story, `storyId(${url})`);
    assert.equal(articleId(url), article, `articleId(${url})`);
  }
});
