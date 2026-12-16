/**
 * The static security header set sent on every response (Phase 29, SEC-06),
 * wired in by `next.config.ts` `headers()`. The policy is one fixed string on
 * purpose, for three reasons:
 *
 * - D-04: `script-src` keeps 'unsafe-inline'. Next's inline bootstrap script
 *   (id `_R_`) and the `self.__next_f.push` RSC payloads cannot carry a nonce on
 *   a static/ISR page (a nonce would make `/` dynamic), and a per-build hash
 *   breaks on every ISR regeneration.
 * - D-03: there is no `style-src-attr` allowance, because the EPSS bar uses
 *   width classes and no page needs an inline style attribute.
 * - D-02: there is no reporting endpoint, so no `report-uri` or `report-to`.
 *   Violations are found by the Playwright pass and the browser console only.
 *
 * Error-fallback exception (D-03, maintainer choice): `style-src 'self'` stays
 * strict everywhere, so the style element in `src/app/global-error.tsx` and the
 * inline style attributes in Next's own `/_global-error` page are blocked. Those
 * two pages render unstyled once the CSP enforces, but their text and the
 * "Try again" button still work. They appear only when the root layout fails.
 *
 * Vercel sends HSTS itself, so none is set here, and this module sets no
 * Cache-Control, which would change the ISR caching of the pages.
 *
 * Imports nothing, so it loads under `node --test`, in `next.config.ts` and in
 * server code alike.
 */

export type CspMode = "report-only" | "enforce";

/** Switched to "enforce" after the zero-violation pass and the preview check (D-01). */
export const CSP_MODE: CspMode = "enforce";

/**
 * The Content-Security-Policy value. Analytics (`/_vercel/insights`) and
 * `next/font` files are same-origin, so 'self' covers them. No
 * upgrade-insecure-requests: local and CI Playwright use http://127.0.0.1.
 */
export function buildCsp(): string {
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self'",
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** The six security headers, the CSP first, keyed Report-Only unless `mode` is "enforce". */
export function securityHeaders(mode: CspMode = CSP_MODE): Array<{ key: string; value: string }> {
  return [
    {
      key: mode === "enforce" ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only",
      value: buildCsp(),
    },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ];
}
