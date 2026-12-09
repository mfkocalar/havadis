import { test } from "node:test";
import assert from "node:assert/strict";
import { SITEMAP_PATHS, sitemapFor } from "./seo.ts";

type Env = Record<string, string | undefined>;

const ORIGIN = "https://havadis-news.vercel.app";
const FOUR = [ORIGIN + "/", ORIGIN + "/sources", ORIGIN + "/about", ORIGIN + "/feeds"];
const urls = (env: Env) => sitemapFor(env).map((e) => e.url);

test("sitemapFor: production with SITE_URL lists the four pages in order", () => {
  assert.deepEqual(urls({ VERCEL_ENV: "production", SITE_URL: ORIGIN }), FOUR);
  assert.deepEqual([...SITEMAP_PATHS], ["/", "/sources", "/about", "/feeds"]);
});

test("sitemapFor: trailing slashes on SITE_URL leave one slash after the host", () => {
  const got = urls({ VERCEL_ENV: "production", SITE_URL: ORIGIN + "///" });
  assert.deepEqual(got, FOUR);
  assert.equal(got[0], ORIGIN + "/");
});

test("sitemapFor: production without SITE_URL throws the siteUrl message", () => {
  for (const SITE_URL of [undefined, "", "   "]) {
    assert.throws(() => sitemapFor({ VERCEL_ENV: "production", SITE_URL }), {
      message: "SITE_URL must be set for a Vercel production build",
    });
  }
});

test("sitemapFor: outside production a blank SITE_URL gives an empty sitemap", () => {
  for (const VERCEL_ENV of [undefined, "preview", "development"]) {
    for (const SITE_URL of [undefined, "", "   "]) assert.deepEqual(sitemapFor({ VERCEL_ENV, SITE_URL }), []);
  }
});

test("sitemapFor: preview with SITE_URL set lists the four pages on that origin", () => {
  assert.deepEqual(urls({ VERCEL_ENV: "preview", SITE_URL: ORIGIN }), FOUR);
});

test("sitemapFor: no URL names localhost, entries are unique, output is deterministic, no extra fields", () => {
  for (const env of [
    { VERCEL_ENV: "production", SITE_URL: ORIGIN },
    { VERCEL_ENV: "preview", SITE_URL: ORIGIN },
    { SITE_URL: "" },
  ]) {
    const got = sitemapFor(env);
    assert.deepEqual(got, sitemapFor(env));
    assert.equal(new Set(got.map((e) => e.url)).size, got.length);
    for (const e of got) {
      assert.deepEqual(Object.keys(e), ["url"]);
      assert.ok(!/localhost|127\.0\.0\.1/.test(e.url));
    }
  }
});
