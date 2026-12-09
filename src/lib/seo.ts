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

/** The four public pages, in sitemap order. */
export const SITEMAP_PATHS = ["/", "/sources", "/about", "/feeds"] as const;

/**
 * Empty when SITE_URL is blank outside production: the only fallback origin is
 * localhost and no sitemap may name it.
 */
export function sitemapFor(env: Env = process.env): { url: string }[] {
  if (!env.SITE_URL?.trim() && env.VERCEL_ENV !== "production") return [];
  const origin = siteUrl(env as NodeJS.ProcessEnv);
  return SITEMAP_PATHS.map((path) => ({ url: origin + path }));
}
