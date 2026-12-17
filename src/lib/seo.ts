/**
 * Pure builders for robots.txt and sitemap.xml (UX-05; D-30, D-36). The origin
 * comes only from `siteUrl()`, so no URL here can name a host other than
 * SITE_URL, and a Vercel production build without SITE_URL throws.
 *
 * Entries carry a url only, no date or hint fields: a fabricated
 * value would be a false claim. No canonical link is added anywhere (D-36).
 */
import { siteUrl } from "./config/site.ts";

type Env = Record<string, string | undefined>;

/** The public pages, in sitemap order. */
export const SITEMAP_PATHS = ["/", "/sources", "/about", "/feeds", "/advisories"] as const;

/**
 * Empty when SITE_URL is blank outside production: the only fallback origin is
 * localhost and no sitemap may name it.
 */
export function sitemapFor(env: Env = process.env): { url: string }[] {
  if (!env.SITE_URL?.trim() && env.VERCEL_ENV !== "production") return [];
  const origin = siteUrl(env as NodeJS.ProcessEnv);
  return SITEMAP_PATHS.map((path) => ({ url: origin + path }));
}

/**
 * Only a Vercel production deployment opens robots.txt and names the sitemap;
 * every other environment disallows everything so previews are never indexed.
 */
export function robotsFor(env: Env = process.env) {
  if (env.VERCEL_ENV === "production") {
    return {
      rules: { userAgent: "*", allow: "/" },
      sitemap: siteUrl(env as NodeJS.ProcessEnv) + "/sitemap.xml",
    };
  }
  return { rules: { userAgent: "*", disallow: "/" } };
}

const LOCAL_HOST = /localhost|127\.0\.0\.1/i;

/**
 * Rules for the built robots.txt and sitemap.xml bodies (D-30, D-36); one
 * fixed-text problem per broken rule, empty when the pair is fine for `env`.
 * Run by scripts/check-built-seo.mjs at the end of every build, so a production
 * deploy fails before a bad robots or sitemap ships.
 */
export function builtSeoProblems(robots: string, sitemap: string, env: Env = process.env): string[] {
  const problems: string[] = [];
  const production = env.VERCEL_ENV === "production";
  const hasOrigin = production || Boolean(env.SITE_URL?.trim());
  // The generators build URLs from this raw string, so the expected lines do too.
  const base = siteUrl(env as NodeJS.ProcessEnv);
  const origin = new URL(base);

  // The sitemap namespace is an http URL that belongs to no page.
  const urls = (robots + "\n" + sitemap.replace(/\sxmlns(:\w+)?="[^"]*"/g, "")).match(/https?:\/\/[^\s<"']+/g) ?? [];
  if (urls.some((u) => LOCAL_HOST.test(u))) problems.push("a URL names localhost or 127.0.0.1");
  if (!hasOrigin) {
    if (urls.length > 0) problems.push("a URL is present although SITE_URL is blank");
  } else if (urls.some((u) => !LOCAL_HOST.test(u) && new URL(u).host !== origin.host)) {
    problems.push("a URL names a host other than the SITE_URL host");
  }

  const lines = robots.split(/\r?\n/);
  const sitemapLines = lines.filter((l) => /^sitemap:/i.test(l));
  if (production) {
    const locs = [...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
    if (!lines.includes("Allow: /")) problems.push("production robots.txt lacks the line Allow: /");
    if (lines.includes("Disallow: /")) problems.push("production robots.txt disallows everything");
    if (sitemapLines.length !== 1 || sitemapLines[0] !== `Sitemap: ${base}/sitemap.xml`) {
      problems.push("production robots.txt must hold exactly one Sitemap line for the SITE_URL origin");
    }
    if (locs.join("\n") !== SITEMAP_PATHS.map((p) => base + p).join("\n")) {
      problems.push("production sitemap.xml must list the public pages on the SITE_URL origin, in order");
    }
  } else {
    if (!lines.includes("Disallow: /")) problems.push("non-production robots.txt lacks the line Disallow: /");
    if (sitemapLines.length > 0) problems.push("non-production robots.txt must not carry a Sitemap line");
  }
  return problems;
}
