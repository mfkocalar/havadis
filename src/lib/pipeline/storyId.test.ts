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
