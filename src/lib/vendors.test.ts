import { test } from "node:test";
import assert from "node:assert/strict";
import { makeArticle } from "../../test/fixtures/makeArticle.ts";
import { composeFrontPage } from "./pipeline/getFrontPage.ts";
import { vendors, vendorBulletins, vendorOverview } from "./vendors.ts";

test("only curated first-party sources qualify, regardless of vendor mentions", () => {
  assert.deepEqual(vendors.map((v) => v.id), [
    "aws", "cisco", "fortinet", "ivanti", "jenkins", "nodejs", "paloalto", "siemens", "splunk",
  ]);
  assert.deepEqual(vendorBulletins([
    makeArticle({ title: "Cisco and Fortinet advisories" }),
    makeArticle({ source: "Cisco Talos", sourceType: "vendor" }),
    makeArticle({ source: "Zero Day Initiative Published Advisories", sourceType: "advisory" }),
    makeArticle({ source: "Cisco Security Advisories", sourceType: "cert" }),
  ]), []);
});

test("original notices survive clustering without CVEs, newest first and once per URL", () => {
  const title = "Security update for sample routers";
  const cisco = makeArticle({ source: "Cisco Security Advisories", sourceType: "advisory", title });
  const fortinet = makeArticle({ source: "Fortinet Security Advisories", sourceType: "advisory", title,
    publishedAt: "2026-01-01T01:00:00.000Z" });
  const edition = composeFrontPage([makeArticle({ title }), cisco, fortinet, cisco], Date.parse("2026-01-01T02:00:00Z"));
  assert.deepEqual(edition.bulletins, [
    { vendorId: "fortinet", title, url: fortinet.url, publishedAt: fortinet.publishedAt },
    { vendorId: "cisco", title, url: cisco.url, publishedAt: cisco.publishedAt },
  ]);
});

test("edition counts stay separate from missing and interrupted source health", () => {
  const overview = vendorOverview([
    { id: "cisco-psirt", status: "degraded", lastSuccessAt: null, lastNewItemAt: null, reason: "server-error", nextTryAt: null },
  ], [{ vendorId: "cisco" }, { vendorId: "cisco" }, { vendorId: "aws" }]);
  assert.deepEqual(overview.slice(0, 3).map((v) => [v.id, v.count, v.status]), [
    ["aws", 1, "unknown"], ["cisco", 2, "degraded"], ["fortinet", 0, "unknown"],
  ]);
});
