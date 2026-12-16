import { test } from "node:test";
import assert from "node:assert/strict";
import { CSP_MODE, buildCsp, securityHeaders } from "../src/lib/config/securityHeaders.ts";
import nextConfig from "../next.config.ts";

/**
 * Phase 29 (SEC-06, D-02, D-03, D-04): the policy string and the headers()
 * switch are pinned exactly, so a loosened directive or a stray reporting
 * endpoint fails here before it ships.
 */

const EXPECTED_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self'; img-src 'self'; " +
  "font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; " +
  "frame-ancestors 'none'";

test("buildCsp is the exact static policy, the same on every call", () => {
  assert.equal(buildCsp(), EXPECTED_CSP);
  assert.equal(buildCsp(), buildCsp());
});

test("the policy repeats no directive and carries no nonce, hash, wildcard, eval or reporting token", () => {
  const names = buildCsp().split("; ").map((directive) => directive.split(" ")[0]);
  assert.equal(new Set(names).size, names.length, "a directive name repeats");
  for (const token of [
    "nonce-",
    "sha256-",
    "'unsafe-eval'",
    "report-uri",
    "report-to",
    "style-src-attr",
    "upgrade-insecure-requests",
  ]) {
    assert.ok(!buildCsp().includes(token), `policy must not contain ${token}`);
  }
  assert.ok(!/(^|\s)\*(\s|;|$)/.test(buildCsp()), "policy must not contain a bare * source");
});

test("securityHeaders holds one CSP header, Report-Only or enforcing by mode", () => {
  assert.equal(securityHeaders("report-only")[0].key, "Content-Security-Policy-Report-Only");
  assert.equal(securityHeaders("enforce")[0].key, "Content-Security-Policy");
  for (const mode of ["report-only", "enforce"] as const) {
    const csp = securityHeaders(mode).filter((h) => h.key.startsWith("Content-Security-Policy"));
    assert.equal(csp.length, 1, `${mode} must carry exactly one CSP header`);
    assert.equal(csp[0].value, buildCsp());
  }
});

test("the shipped mode is enforce and the CSP header leads the set (SEC-08, D-01)", () => {
  assert.equal(CSP_MODE, "enforce");
  assert.equal(securityHeaders()[0].key, "Content-Security-Policy");
});

test("securityHeaders is exactly the six header names, with no Cache-Control or HSTS", () => {
  const keys = securityHeaders("enforce").map((h) => h.key);
  assert.deepEqual(keys, [
    "Content-Security-Policy",
    "X-Content-Type-Options",
    "Referrer-Policy",
    "Permissions-Policy",
    "X-Frame-Options",
    "Cross-Origin-Opener-Policy",
  ]);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(!keys.includes("Cache-Control") && !keys.includes("Strict-Transport-Security"));
});

test("next.config headers() is empty outside production and one /:path* rule in production", async () => {
  assert.ok(nextConfig.headers, "next.config.ts must define headers()");
  const previous = process.env.NODE_ENV;
  try {
    Reflect.deleteProperty(process.env, "NODE_ENV");
    assert.deepEqual(await nextConfig.headers(), []);
    Object.assign(process.env, { NODE_ENV: "development" });
    assert.deepEqual(await nextConfig.headers(), []);
    Object.assign(process.env, { NODE_ENV: "production" });
    assert.deepEqual(await nextConfig.headers(), [
      { source: "/:path*", headers: securityHeaders() },
    ]);
  } finally {
    if (previous === undefined) Reflect.deleteProperty(process.env, "NODE_ENV");
    else Object.assign(process.env, { NODE_ENV: previous });
  }
});
