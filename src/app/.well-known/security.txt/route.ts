import { siteUrl } from "@/lib/config/site";

/**
 * RFC 9116 security.txt pointing researchers to private vulnerability
 * reporting (SEC-09). A route handler, not a file in public/, because an
 * reporting (SEC-09). A route handler, not a file in public/, because Expires
 * is computed at build time, which a static file cannot do. Expires is the
 * build time plus 330 days, so every deploy renews it and it lapses after
 * 330 days without a deploy.
 */
export const dynamic = "force-static";

const EXPIRES_DAYS = 330;

export function GET() {
  const expires = new Date(Date.now() + EXPIRES_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const body =
    [
      "Contact: https://github.com/mfkocalar/havadis/security/advisories/new",
      `Expires: ${expires}`,
      "Preferred-Languages: en",
      `Canonical: ${siteUrl()}/.well-known/security.txt`,
      "Policy: https://github.com/mfkocalar/havadis/blob/main/SECURITY.md",
    ].join("\n") + "\n";
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
