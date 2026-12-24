/**
 * The hand-written route expectation table for the UX-07 static-route gate.
 *
 * Test-only module: no file under `src` may import it (same convention as
 * `staticRouteGate.ts`). The table is written by hand on purpose and must never
 * be generated from the build output: a table derived from what was built would
 * make the gate certify whatever was built. Adding a page or route means adding
 * a row here, which is the point of the gate.
 *
 * Keys are the route patterns Next.js reports as `srcRoute` (dynamic segments
 * in brackets), compared by exact string equality. The value is the expected
 * `initialRevalidateSeconds`: a number of seconds, or `false` for a route that
 * is fully static and never revalidates. The one other value is "dynamic": a
 * route that must NOT be prerendered, which is how a route is allowed to run
 * per request (D-23 amends UX-07). Each such row is a deliberate exception: the
 * gate still fails any dynamic route that has no row, and any "dynamic" row whose
 * route got prerendered.
 */

export type RouteExpectation = number | false | "dynamic";

export const ROUTE_TABLE: Readonly<Record<string, RouteExpectation>> = {
  "/": 1800,
  "/archive/[days]": 1800,
  "/sources": 1800,
  "/advisories": 1800,
  // Day JSON for the CVE rows: CDN-cached by its own Cache-Control, never through ISR (D-23).
  "/advisories/cves/[day]": "dynamic",
  "/brief/[day]": "dynamic",
  "/feed.xml": 1800,
  "/feed.json": 1800,
  "/feed/[name]": 1800,
  "/about": false,
  "/feeds": false,
  "/_not-found": false,
  "/_global-error": false,
  "/favicon.ico": false,
  "/opengraph-image.png": false,
  "/icon.svg": false,
  "/apple-icon.png": false,
  "/manifest.webmanifest": false,
  "/sitemap.xml": false,
  "/robots.txt": false,
  "/.well-known/security.txt": false,
};
