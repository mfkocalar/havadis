import { test } from "node:test";
import assert from "node:assert/strict";
import { homeSummary } from "./homeSummary.ts";

/** The copy of the home "My vendors" aside (ADV-01, Q10): counts come from the edition's CVE status, never from the feeds. */

const counts = [
  { id: "microsoft", name: "Microsoft", count: 5 },
  { id: "cisco", name: "Cisco", count: 3 },
  { id: "fortinet", name: "Fortinet", count: 1 },
];

test("followed vendors with records: the total and 'Name (n)' for each, in count order; one with no records is not listed", () => {
  assert.deepEqual(homeSummary({ counts, followed: ["cisco", "paloalto"], vendorCount: 140, available: true }), {
    headline: "3 CVEs in the last 24 hours",
    detail: "Cisco (3)",
    followed: true,
  });
  assert.deepEqual(homeSummary({ counts, followed: ["fortinet", "microsoft"], vendorCount: 140, available: true }), {
    headline: "6 CVEs in the last 24 hours",
    detail: "Microsoft (5) · Fortinet (1)",
    followed: true,
  });
});

test("a total of one reads 'CVE', not 'CVEs'", () => {
  assert.equal(homeSummary({ counts, followed: ["fortinet"], vendorCount: 140, available: true }).headline, "1 CVE in the last 24 hours");
});

test("followed vendors with no records in a healthy edition read zero, with nothing listed", () => {
  assert.deepEqual(homeSummary({ counts, followed: ["paloalto"], vendorCount: 140, available: true }), {
    headline: "0 CVEs in the last 24 hours",
    detail: null,
    followed: true,
  });
});

test("no followed vendors: the invitation with the vendor count, and the storage note", () => {
  assert.deepEqual(homeSummary({ counts, followed: [], vendorCount: 140, available: true }), {
    headline: "Follow CVE records for 140 vendors, including Cisco, Fortinet and AWS.",
    detail: "Saved only in this browser.",
    followed: false,
  });
  assert.equal(homeSummary({ counts, followed: [], vendorCount: 1, available: true }).headline, "Follow CVE records for 1 vendor, including Cisco, Fortinet and AWS.");
  assert.equal(homeSummary({ counts: [], followed: [], vendorCount: 0, available: true }).headline, "Follow CVE records for vendors including Cisco, Fortinet and AWS.");
});

test("unavailable CVE data is never a count: not '0 CVEs', whether or not vendors are followed", () => {
  for (const followed of [["cisco"], []]) {
    const s = homeSummary({ counts: [], followed, vendorCount: 0, available: false });
    assert.equal(s.headline, "CVE data is unavailable in this edition.");
    assert.equal(s.detail, null);
    assert.equal(s.followed, followed.length > 0);
    assert.doesNotMatch(JSON.stringify(s), /\d CVEs?\b/);
  }
  assert.equal(homeSummary({ counts, followed: ["cisco"], vendorCount: 140, available: false }).headline, "CVE data is unavailable in this edition.");
});

test("joint CVEs count once across any subset of followed vendors", () => {
  const input = { counts, vendorCount: 140, available: true, joint24h: [["microsoft", "cisco", "fortinet"], ["microsoft", "cisco"]] };
  for (const [followed, total] of [[["microsoft", "cisco", "fortinet"], 6], [["microsoft", "cisco"], 6], [["cisco"], 3]] as const) {
    assert.equal(homeSummary({ ...input, followed }).headline, `${total} CVEs in the last 24 hours`);
  }
});

test("incomplete data hides both stale and zero totals", () => {
  for (const followed of [["cisco"], ["oracle"]]) {
    const summary = homeSummary({ counts, followed, vendorCount: 140, available: true, incomplete: true });
    assert.equal(summary.headline, "CVE data may be incomplete.");
    assert.equal(summary.detail, null);
  }
});
