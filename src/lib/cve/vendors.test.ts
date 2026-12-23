import { test } from "node:test";
import assert from "node:assert/strict";
import { UNMAPPED, VENDOR_KEYS, aliasKey, isNotStated, matchesVendorQuery, normVendor, vendorName } from "./vendors.ts";
import { VENDOR_NAMES } from "./vendorNames.data.ts";

const NORM: [string, string][] = [
  ["Microsoft", "microsoft"],
  ["Microsoft Corporation", "microsoft"],
  ["Microsoft, Inc.", "microsoft"],
  ["Cisco Systems, Inc.", "cisco systems"],
  ["Trend Micro, Inc.", "trend micro"],
  ["Oracle Corporation", "oracle"],
  ["Tenable, Inc.", "tenable"],
  ["Ｍｉｃｒｏｓｏｆｔ", "microsoft"], // fullwidth
  ["Señor Software GmbH", "senor software"],
  ["  Palo   Alto Networks ", "palo alto networks"],
  ["Company Co", "company"], // stops when one word is left
  ["Inc", "inc"],
  ["", ""],
];
for (const [input, expected] of NORM) {
  test(`normVendor(${JSON.stringify(input)}) is ${JSON.stringify(expected)}`, () => assert.equal(normVendor(input), expected));
}

for (const s of [undefined, "", "n/a", "N/A", "unknown", "Unknown", "none", "NONE", "not applicable", "-"]) {
  test(`isNotStated(${JSON.stringify(s)}) is true`, () => assert.equal(isNotStated(s), true));
}
test('isNotStated("Nonesuch") is false', () => assert.equal(isNotStated("Nonesuch"), false));
test('isNotStated("Microsoft") is false', () => assert.equal(isNotStated("Microsoft"), false));

test("spelling variants reach one key by exact equality", () => {
  for (const [v, key] of [
    ["Microsoft Corporation", "microsoft"],
    ["Cisco Systems, Inc.", "cisco"],
    ["PANW", "paloalto"],
    ["Palo Alto Networks", "paloalto"],
  ]) {
    assert.equal(aliasKey(normVendor(v)), key, v);
  }
});

test("adjacency edge: node, grandnode and Kinode never become nodejs (MAP-01)", () => {
  for (const v of ["node", "grandnode", "Kinode", "darknodebros"]) assert.equal(aliasKey(normVendor(v)), null, v);
  assert.equal(aliasKey(normVendor("Node.js")), "nodejs");
});

test("matchesVendorQuery searches name, aliases and key, never maps", () => {
  assert.equal(matchesVendorQuery("paloalto", "PANW"), true);
  assert.equal(matchesVendorQuery("paloalto", "alto"), true);
  assert.equal(matchesVendorQuery("paloalto", ""), true);
  assert.equal(matchesVendorQuery("cisco", "PANW"), false);
});

test("vendorName: table name, the unmapped label, else the key itself", () => {
  assert.equal(vendorName("paloalto"), "Palo Alto Networks");
  assert.equal(vendorName(UNMAPPED), "Unmapped vendors");
  assert.equal(vendorName("zz-unknown"), "zz-unknown");
});

test("prototype member names are plain strings, never table hits", () => {
  for (const v of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
    assert.equal(aliasKey(v), null, v);
    assert.equal(vendorName(v), v);
    assert.equal(VENDOR_KEYS.has(v), false);
  }
});

const LEGACY: [string, string][] = [
  ["cisco", "Cisco"],
  ["fortinet", "Fortinet"],
  ["paloalto", "Palo Alto Networks"],
  ["ivanti", "Ivanti"],
  ["aws", "AWS"],
  ["jenkins", "Jenkins"],
  ["nodejs", "Node.js"],
  ["siemens", "Siemens"],
  ["splunk", "Splunk"],
];
for (const [key, name] of LEGACY) {
  test(`legacy id ${key} is a key named ${name} (MAP-03)`, () => {
    assert.ok(VENDOR_KEYS.has(key));
    assert.equal(vendorName(key), name);
  });
}

test("table invariants: key shape, sorted by key, one key per alias", () => {
  const keys = VENDOR_NAMES.map(([k]) => k);
  assert.deepEqual(keys, [...keys].sort());
  assert.equal(new Set(keys).size, keys.length);
  const owner = new Map<string, string>();
  for (const [key, , aliases] of VENDOR_NAMES) {
    assert.match(key, /^[a-z0-9]{1,32}$/);
    for (const a of aliases) {
      assert.equal(normVendor(a), a, `alias ${a} is not normalised`);
      assert.equal(owner.get(a) ?? key, key, `alias ${a} maps to two keys`);
      owner.set(a, key);
    }
  }
});

test("every followed vendor has a key (D-15)", () => {
  for (const key of [
    "fortinet", "cisco", "paloalto", "checkpoint", "juniper", "f5", "ivanti", "sonicwall", "sophos", "citrix", "zscaler", "cloudflare",
    "microsoft", "vmware", "spring", "redhat", "canonical", "suse", "apple", "nutanix", "crowdstrike", "sentinelone", "trendmicro",
    "trellix", "okta", "cyberark", "beyondtrust", "duo", "oracle", "sap", "veeam", "commvault", "atlassian", "salesforce", "servicenow",
    "adobe", "apache", "docker", "kubernetes", "gitlab", "github", "jenkins", "aws", "google", "solarwinds", "manageengine", "mozilla",
    "zoom", "slack", "python", "nodejs", "php", "golang", "rails", "ruby", "openssl", "glibc", "rust", "siemens", "splunk", "linux",
  ]) {
    assert.ok(VENDOR_KEYS.has(key), key);
  }
});
