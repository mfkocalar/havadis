import { test } from "node:test";
import assert from "node:assert/strict";
import { cnaShortName, isOwnRecord, vendorKeyOf, vendorKeysOf } from "./vendorMap.ts";
import { VENDOR_KEYS } from "./vendors.ts";
import { BROAD_CNA_ORGS, VENDOR_ORGS } from "./vendorOrgs.data.ts";

/** The org id the generator found for a CNA short name, so these tests prove the generated table. */
function org(shortName: string): string {
  const hit = [...VENDOR_ORGS, ...BROAD_CNA_ORGS].find(([, s]) => s.toLowerCase() === shortName.toLowerCase());
  assert.ok(hit, `no org id generated for ${shortName}`);
  return hit[0];
}

const map = (cna: string, ...affectedVendors: (string | undefined)[]) => {
  const assignerOrgId = org(cna);
  const key = vendorKeyOf({ assignerOrgId, affectedVendors });
  return { key, own: isOwnRecord(key, assignerOrgId) };
};

test("tracer: a Microsoft record maps to microsoft and is its own", () => {
  assert.deepEqual(map("microsoft", "Microsoft"), { key: "microsoft", own: true });
});

test("tracer: a Splunk record assigned by Cisco maps to splunk and is Cisco's own (Splunk has no CNA)", () => {
  assert.deepEqual(map("cisco", "Splunk"), { key: "splunk", own: true });
});

test("the AWS CNA's FreeRTOS records (CVE-2026-144287) map to aws and are AWS's own", () => {
  assert.deepEqual(map("AMZN", "FreeRTOS"), { key: "aws", own: true });
  assert.deepEqual(map("hackerone", "FreeRTOS"), { key: "aws", own: false });
});

test("tracer: a Veeam record assigned by hackerone maps to veeam and is not own (D-02)", () => {
  assert.deepEqual(map("hackerone", "Veeam"), { key: "veeam", own: false });
});

test("tracer: the publisher label comes from the record, else the generated table", () => {
  assert.equal(cnaShortName(org("microsoft"), "microsoft"), "microsoft");
  assert.equal(cnaShortName(org("microsoft"), ""), "microsoft");
});

const UNSEEN_ORG = "00000000-0000-4000-8000-000000000000";

const CASES: [cna: string, vendors: (string | undefined)[], key: string, own: boolean][] = [
  ["Google_Devices", ["Google"], "google", true],
  ["GoogleCloud", ["Google Cloud"], "google", true],
  ["Chrome", ["Chrome"], "google", true],
  ["openjs", ["Node.js"], "nodejs", true],
  ["GitHub_M", ["Node.js"], "nodejs", false],
  ["vmware", ["Spring"], "spring", true],
  ["vmware", ["VMware"], "vmware", true],
  ["Linux", ["Linux"], "linux", true], // Q8
  ["Linux", ["Acme"], "unmapped", false],
  ["GitLab", ["GitLab"], "gitlab", false], // D-02
  ["VulDB", ["Microsoft"], "microsoft", false],
  ["VulnCheck", ["Microsoft"], "microsoft", false],
  ["GitHub_M", ["Microsoft"], "microsoft", false],
  ["mitre", ["Cisco"], "cisco", false],
  ["cisco", ["Duo"], "duo", true],
  ["cisco", ["Cisco"], "cisco", true],
  ["microsoft", ["n/a", "Microsoft"], "microsoft", true], // a placeholder is skipped
  ["VulDB", ["Acme", "Microsoft"], "microsoft", false], // first mapped entry in order
  ["VulDB", ["Cisco", "Microsoft"], "cisco", false],
  ["VulDB", ["Microsoft", "Cisco"], "microsoft", false],
  ["microsoft", [], "microsoft", true], // no vendor stated: the CNA's single key
  ["microsoft", ["Unknown"], "microsoft", true],
  ["microsoft", [undefined, ""], "microsoft", true],
  ["cisco", [], "unmapped", false], // owns three keys
  ["VulnCheck", [], "unmapped", false],
  ["VulnCheck", ["Unknown"], "unmapped", false],
  ["hackerone", ["n/a"], "unmapped", false],
  ["microsoft", ["__proto__"], "unmapped", false],
  ["microsoft", ["constructor"], "unmapped", false],
  ["microsoft", ["Acme"], "unmapped", false], // a stated unknown vendor is not rescued by the CNA
];
for (const [cna, vendors, key, own] of CASES) {
  test(`${cna} with ${JSON.stringify(vendors)} is ${key}${own ? ", own" : ", not own"}`, () => {
    assert.deepEqual(map(cna, ...vendors), { key, own });
  });
}

test("the own flag ignores the order of affected entries beyond the key choice (MAP-02)", () => {
  assert.deepEqual(map("microsoft", "Microsoft", "Acme"), map("microsoft", "Acme", "Microsoft"));
});

test("an unknown org id is never own and maps nothing without a stated vendor", () => {
  assert.equal(vendorKeyOf({ assignerOrgId: UNSEEN_ORG, affectedVendors: [] }), "unmapped");
  assert.equal(vendorKeyOf({ assignerOrgId: UNSEEN_ORG, affectedVendors: ["Microsoft"] }), "microsoft");
  assert.equal(isOwnRecord("microsoft", UNSEEN_ORG), false);
  assert.equal(isOwnRecord("unmapped", org("microsoft")), false);
});

test("an org id is matched case-insensitively and a display name is never an org id", () => {
  assert.equal(isOwnRecord("microsoft", org("microsoft").toUpperCase()), true);
  assert.equal(isOwnRecord("microsoft", "microsoft"), false);
});

test("cnaShortName: the record's name, else the table's, else a fixed phrase, capped at 40 code points", () => {
  assert.equal(cnaShortName(org("microsoft"), ""), "microsoft");
  assert.equal(cnaShortName(org("microsoft"), undefined), "microsoft");
  assert.equal(cnaShortName(UNSEEN_ORG, undefined), "an unnamed CNA");
  assert.equal(cnaShortName(UNSEEN_ORG, "  \n "), "an unnamed CNA");
  assert.equal(cnaShortName(UNSEEN_ORG, "x".repeat(60)), "x".repeat(40));
  assert.equal(Array.from(cnaShortName(UNSEEN_ORG, "😀".repeat(60))).length, 40);
  assert.equal(cnaShortName(UNSEEN_ORG, "a\u202Eb\n c"), "a b c");
});

test("table invariants: no broad CNA owns a key, and the org ids are lowercase UUIDs", () => {
  const broad = new Set(BROAD_CNA_ORGS.map(([id]) => id));
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  for (const [id, , keys] of VENDOR_ORGS) {
    assert.equal(broad.has(id), false, id);
    assert.match(id, UUID);
    assert.ok(keys.length > 0 && keys.every((k) => VENDOR_KEYS.has(k)));
  }
  for (const [id] of BROAD_CNA_ORGS) assert.match(id, UUID);
  const ids = VENDOR_ORGS.map(([id]) => id);
  assert.deepEqual(ids, [...ids].sort());
  for (const name of ["GitHub_M", "GitLab", "VulDB", "VulnCheck", "mitre", "hackerone"]) assert.ok(broad.has(org(name)), name);
});

test("legacy owner groups: Cisco owns cisco, duo and splunk; openjs and nodejs own nodejs; the Google CNAs own google", () => {
  const owners = (cna: string) => VENDOR_ORGS.find(([, s]) => s.toLowerCase() === cna.toLowerCase())?.[2];
  assert.deepEqual(owners("cisco"), ["cisco", "duo", "splunk"]);
  assert.deepEqual(owners("openjs"), ["nodejs"]);
  assert.deepEqual(owners("nodejs") ?? ["nodejs"], ["nodejs"]);
  for (const c of ["Chrome", "google_android", "GoogleCloud", "Google_Devices", "Google"]) assert.deepEqual(owners(c), ["google"], c);
});

// --- every recognised vendor of a record (32-05 amendment, MAP-01 criterion 6) ----------------

const keys = (cna: string, ...affectedVendors: (string | undefined)[]) => vendorKeysOf({ assignerOrgId: org(cna), affectedVendors });

test("vendorKeysOf: every recognised vendor in order of first appearance, once each", () => {
  assert.deepEqual(keys("VulDB", "Microsoft", "Cisco"), ["microsoft", "cisco"]);
  assert.deepEqual(keys("VulDB", "Cisco", "Microsoft"), ["cisco", "microsoft"]);
  assert.deepEqual(keys("VulDB", "Microsoft", "Microsoft Corporation", "Cisco", "microsoft"), ["microsoft", "cisco"]);
  assert.deepEqual(keys("VulDB", "Acme", "n/a", undefined, "Microsoft"), ["microsoft"]);
});

test("vendorKeysOf: no stated vendor gives the CNA's single key, else nothing; a stated unknown vendor gives nothing", () => {
  assert.deepEqual(keys("microsoft"), ["microsoft"]);
  assert.deepEqual(keys("cisco"), []);
  assert.deepEqual(keys("microsoft", "Acme"), []);
  assert.deepEqual(keys("microsoft", "__proto__", "constructor"), []);
});

test("vendorKeyOf is the first of vendorKeysOf, or unmapped", () => {
  for (const [cna, vendors] of [["VulDB", ["Cisco", "Microsoft"]], ["VulDB", ["Acme"]], ["microsoft", []], ["cisco", []]] as const) {
    const input = { assignerOrgId: org(cna), affectedVendors: vendors };
    assert.equal(vendorKeyOf(input), vendorKeysOf(input)[0] ?? "unmapped");
  }
});
