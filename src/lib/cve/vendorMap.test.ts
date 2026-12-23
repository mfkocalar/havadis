import { test } from "node:test";
import assert from "node:assert/strict";
import { cnaShortName, isOwnRecord, vendorKeyOf } from "./vendorMap.ts";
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

test("tracer: a Veeam record assigned by hackerone maps to veeam and is not own (D-02)", () => {
  assert.deepEqual(map("hackerone", "Veeam"), { key: "veeam", own: false });
});

test("tracer: the publisher label comes from the record, else the generated table", () => {
  assert.equal(cnaShortName(org("microsoft"), "microsoft"), "microsoft");
  assert.equal(cnaShortName(org("microsoft"), ""), "microsoft");
});
