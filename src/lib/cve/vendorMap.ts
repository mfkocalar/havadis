import { BROAD_CNA_ORGS, VENDOR_ORGS } from "./vendorOrgs.data.ts";
import { UNMAPPED, aliasKey, isNotStated, normVendor } from "./vendors.ts";

/**
 * Server-side record to vendor key and the "vendor's own record" rule (MAP-01,
 * MAP-02, D-02). The assigner is identified by its org id (a UUID), never by a
 * display name. Broad CNAs own no key, so their records are never "own".
 */

const OWNERS = new Map(VENDOR_ORGS.map(([id, , keys]) => [id, keys] as const));
const BROAD = new Set(BROAD_CNA_ORGS.map(([id]) => id));
const SHORT_NAMES = new Map([...VENDOR_ORGS, ...BROAD_CNA_ORGS].map(([id, name]) => [id, name] as const));

/**
 * Every vendor key the record states, in order of first appearance, once each (a CVE affecting A and B is
 * both). When no entry states a vendor, the single key a non-broad CNA owns; else none.
 */
export function vendorKeysOf(input: { assignerOrgId: string; affectedVendors: readonly (string | undefined)[] }): string[] {
  let stated = false;
  const keys: string[] = [];
  for (const v of input.affectedVendors) {
    if (v === undefined || isNotStated(v)) continue;
    stated = true;
    const key = aliasKey(normVendor(v));
    if (key !== null && !keys.includes(key)) keys.push(key);
  }
  if (!stated) {
    const id = input.assignerOrgId.toLowerCase();
    const owned = OWNERS.get(id);
    if (owned?.length === 1 && !BROAD.has(id)) return [owned[0]];
  }
  return keys;
}

/** The grouping key of a record: the first of its vendor keys, else UNMAPPED. */
export function vendorKeyOf(input: { assignerOrgId: string; affectedVendors: readonly (string | undefined)[] }): string {
  return vendorKeysOf(input)[0] ?? UNMAPPED;
}

export function isOwnRecord(key: string, assignerOrgId: string): boolean {
  return key !== UNMAPPED && (OWNERS.get(assignerOrgId.toLowerCase())?.includes(key) ?? false);
}

/**
 * The exact host of each vendor's own advisory pages, as their records link to it without a tag (32-09 coverage
 * comparison). Hand-written: a host is added only after a real record of that vendor was seen linking it.
 */
const BULLETIN_HOSTS = new Map([
  ["cisco", ["sec.cloudapps.cisco.com"]],
  ["fortinet", ["fortiguard.fortinet.com"]],
  ["siemens", ["cert-portal.siemens.com"]],
]);

/** True for an https URL whose host is, exactly, a bulletin host of one of the keys the assigning CNA owns. */
export function isOwnBulletinUrl(url: string, ownedKeys: readonly string[]): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && ownedKeys.some((k) => BULLETIN_HOSTS.get(k)?.includes(u.hostname) ?? false);
  } catch {
    return false;
  }
}

const clean = (s: string) => Array.from(s.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim()).slice(0, 40).join("");

/** The publisher label: the record's own short name, else the table's, else a fixed phrase. */
export function cnaShortName(assignerOrgId: string, recordShortName: string | undefined): string {
  return clean(recordShortName ?? "") || clean(SHORT_NAMES.get(assignerOrgId.toLowerCase()) ?? "") || "an unnamed CNA";
}
