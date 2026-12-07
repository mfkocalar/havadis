import { test } from "node:test";
import assert from "node:assert/strict";
import { bestClaim, detectClaim, type Detected } from "./claims.ts";

/**
 * Hermetic tests for the claim and incident text rules (IMP-03, D-12 to D-16).
 * The speaker is always the registry publisher of the article that made the
 * claim (A9, T-26-20).
 */

test("tracer: a vendor's 'actively exploited' is an authority claim spoken by the registry publisher", () => {
  const claim = detectClaim({
    title: "Zero-click flaw in Exchange actively exploited",
    summary: "",
    source: "Microsoft Security Blog",
    sourceType: "vendor",
  });
  assert.deepEqual(claim, { speaker: "Microsoft", authority: true });
});

test("a news source making the same claim is a news claim spoken by its own publisher", () => {
  const claim = detectClaim({
    title: "Hackers exploited in the wild: Exchange flaw",
    summary: "",
    source: "Bleeping Computer",
    sourceType: "news",
  });
  assert.deepEqual(claim, { speaker: "Bleeping Computer", authority: false });
});

test("a trailing parenthesised acronym prints as the acronym; an unregistered source prints its name (A9)", () => {
  const text = { title: "Fortinet flaw exploited in attacks", summary: "" };
  assert.equal(detectClaim({ ...text, source: "CISA Alerts", sourceType: "cert" })?.speaker, "CISA");
  assert.equal(detectClaim({ ...text, source: "Unregistered Outlet", sourceType: "news" })?.speaker, "Unregistered Outlet");
});

test("the claim can sit in the summary, and text without a claim phrase gives none", () => {
  const base = { source: "SecurityWeek", sourceType: "news" } as const;
  assert.ok(detectClaim({ ...base, title: "Veeam flaw", summary: "It is being actively exploited." }));
  assert.equal(detectClaim({ ...base, title: "Veeam flaw", summary: "Patches are available." }), null);
});

const det = (source: string, claim: Detected["claim"], publishedAt: string): Detected => ({
  claim,
  incident: null,
  publishedAt,
  source,
});

test("bestClaim: authority before news, then earliest publishedAt, then source name", () => {
  const news = { speaker: "N", authority: false };
  const auth = { speaker: "A", authority: true };
  assert.equal(bestClaim([]), null);
  assert.equal(bestClaim([det("a", null, "2026-01-01T00:00:00Z")]), null);
  assert.deepEqual(bestClaim([det("a", news, "2026-01-01T00:00:00Z"), det("b", auth, "2026-01-02T00:00:00Z")]), auth);
  const early = { speaker: "E", authority: true };
  const late = { speaker: "L", authority: true };
  assert.deepEqual(bestClaim([det("a", late, "2026-01-02T00:00:00Z"), det("b", early, "2026-01-01T00:00:00Z")]), early);
  const x = { speaker: "X", authority: true };
  const y = { speaker: "Y", authority: true };
  assert.deepEqual(bestClaim([det("b", y, "2026-01-01T00:00:00Z"), det("a", x, "2026-01-01T00:00:00Z")]), x);
});
