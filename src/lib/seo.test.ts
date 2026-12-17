import { test } from "node:test";
import assert from "node:assert/strict";
import { SITEMAP_PATHS, builtSeoProblems, robotsFor, sitemapFor } from "./seo.ts";

type Env = Record<string, string | undefined>;

const ORIGIN = "https://havadis-news.vercel.app";
const PAGES = [ORIGIN + "/", ORIGIN + "/sources", ORIGIN + "/about", ORIGIN + "/feeds", ORIGIN + "/advisories"];
const urls = (env: Env) => sitemapFor(env).map((e) => e.url);

test("sitemapFor: production with SITE_URL lists the public pages in order", () => {
  assert.deepEqual(urls({ VERCEL_ENV: "production", SITE_URL: ORIGIN }), PAGES);
  assert.deepEqual([...SITEMAP_PATHS], ["/", "/sources", "/about", "/feeds", "/advisories"]);
});

test("sitemapFor: trailing slashes on SITE_URL leave one slash after the host", () => {
  const got = urls({ VERCEL_ENV: "production", SITE_URL: ORIGIN + "///" });
  assert.deepEqual(got, PAGES);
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

test("sitemapFor: preview with SITE_URL set lists the public pages on that origin", () => {
  assert.deepEqual(urls({ VERCEL_ENV: "preview", SITE_URL: ORIGIN }), PAGES);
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

const PROD: Env = { VERCEL_ENV: "production", SITE_URL: ORIGIN };

test("robotsFor: production allows / and names the sitemap on the SITE_URL origin", () => {
  assert.deepEqual(robotsFor(PROD), {
    rules: { userAgent: "*", allow: "/" },
    sitemap: ORIGIN + "/sitemap.xml",
  });
});

test("robotsFor: production without SITE_URL throws", () => {
  assert.throws(() => robotsFor({ VERCEL_ENV: "production" }), {
    message: "SITE_URL must be set for a Vercel production build",
  });
});

test("robotsFor: every other environment disallows everything with no sitemap key", () => {
  for (const VERCEL_ENV of ["preview", "development", undefined, "Production"]) {
    for (const SITE_URL of [undefined, ORIGIN]) {
      const got = robotsFor({ VERCEL_ENV, SITE_URL });
      assert.deepEqual(got, { rules: { userAgent: "*", disallow: "/" } });
      assert.ok(!("sitemap" in got));
      assert.ok(!/localhost|127\.0\.0\.1/.test(JSON.stringify(got)));
    }
  }
});

const sitemapXml = (urls: string[]) =>
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
  urls.map((u) => `<url>\n<loc>${u}</loc>\n</url>\n`).join("") +
  "</urlset>\n";
const prodRobots = (sitemapLine = `Sitemap: ${ORIGIN}/sitemap.xml`) =>
  `User-Agent: *\nAllow: /\n\n${sitemapLine}\n`;
const GOOD_SITEMAP = sitemapXml(PAGES);

test("builtSeoProblems: a production-shaped pair has no problem", () => {
  assert.deepEqual(builtSeoProblems(prodRobots(), GOOD_SITEMAP, PROD), []);
});

test("builtSeoProblems: a production pair generated from a non-normalised SITE_URL has no problem", () => {
  for (const SITE_URL of ["https://Havadis-News.vercel.app", "https://havadis-news.vercel.app:443", "https://havadis-news.vercel.app/news"]) {
    const env: Env = { VERCEL_ENV: "production", SITE_URL };
    const robots = robotsFor(env);
    const robotsTxt = `User-Agent: *\nAllow: /\n\nSitemap: ${robots.sitemap}\n`;
    assert.deepEqual(builtSeoProblems(robotsTxt, sitemapXml(sitemapFor(env).map((e) => e.url)), env), [], SITE_URL);
  }
});

test("builtSeoProblems: production rejects localhost, a preview host, a missing Sitemap line and Disallow: /", () => {
  const bad = (robots: string, sitemap = GOOD_SITEMAP) => builtSeoProblems(robots, sitemap, PROD);
  assert.ok(bad(prodRobots("Sitemap: http://localhost:4000/sitemap.xml")).length > 0);
  assert.ok(bad(prodRobots("Sitemap: https://havadis-git-x.vercel.app/sitemap.xml")).length > 0);
  assert.ok(bad("User-Agent: *\nAllow: /\n").length > 0);
  assert.ok(bad(prodRobots() + "Sitemap: " + ORIGIN + "/sitemap.xml\n").length > 0, "two Sitemap lines");
  assert.ok(bad("User-Agent: *\nDisallow: /\n\n" + `Sitemap: ${ORIGIN}/sitemap.xml\n`).length > 0);
});

test("builtSeoProblems: production rejects a fifth, reordered, localhost or other-host loc", () => {
  const bad = (urls: string[]) => builtSeoProblems(prodRobots(), sitemapXml(urls), PROD);
  assert.ok(bad([...PAGES, ORIGIN + "/extra"]).length > 0);
  assert.ok(bad([PAGES[1], PAGES[0], PAGES[2], PAGES[3], PAGES[4]]).length > 0);
  assert.ok(bad(PAGES.map((u) => u.replace(ORIGIN, "http://127.0.0.1:4000"))).length > 0);
  assert.ok(bad(PAGES.map((u) => u.replace(ORIGIN, "https://havadis-git-x.vercel.app"))).length > 0);
  assert.ok(bad([]).length > 0);
});

test("builtSeoProblems: a non-production pair needs Disallow: / and no Sitemap line", () => {
  const preview: Env = { VERCEL_ENV: "preview", SITE_URL: ORIGIN };
  const closed = "User-Agent: *\nDisallow: /\n";
  assert.deepEqual(builtSeoProblems(closed, GOOD_SITEMAP, preview), []);
  assert.deepEqual(builtSeoProblems(closed, sitemapXml([]), {}), []);
  assert.ok(builtSeoProblems(closed + `\nSitemap: ${ORIGIN}/sitemap.xml\n`, GOOD_SITEMAP, preview).length > 0);
  assert.ok(builtSeoProblems("User-Agent: *\nAllow: /\n", GOOD_SITEMAP, preview).length > 0);
  assert.ok(builtSeoProblems(closed, GOOD_SITEMAP, {}).length > 0, "blank SITE_URL: no URL may appear");
  assert.ok(builtSeoProblems(closed, sitemapXml(["http://localhost:4000/"]), preview).length > 0);
});
