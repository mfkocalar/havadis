import { test } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { CISA_ADP_ORG_ID } from "../enrichment/config.ts";
import { DAY_BLOB_MAX_BYTES, canonicalHash, parseDayBlob, parseRecord, rowFromRecord, serializeDayBlob, versionSummary, withdrawnRow, publicRows } from "./record.ts";
import { VENDOR_NAMES } from "./vendorNames.data.ts";
import { BROAD_CNA_ORGS, VENDOR_ORGS } from "./vendorOrgs.data.ts";

/** Real cvelistV5 shapes, inline. Untrusted input: the hostile cases are as important as the happy ones (T-32-10, T-32-11). */

const MS = VENDOR_ORGS.find(([, name]) => name === "microsoft")![0];
const OBSERVED = Date.UTC(2026, 11, 8, 23);

function record(cna: Record<string, unknown>, meta: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  return {
    dataType: "CVE_RECORD",
    cveMetadata: {
      cveId: "CVE-2026-1000",
      assignerOrgId: MS,
      assignerShortName: "microsoft",
      state: "PUBLISHED",
      datePublished: "2026-12-08T10:00:00.000Z",
      dateUpdated: "2026-12-08T10:00:00.000Z",
      ...meta,
    },
    containers: { cna: { providerMetadata: { orgId: MS, shortName: "microsoft", dateUpdated: "2026-12-08T10:00:00.000Z" }, ...cna }, ...extra },
  };
}
const rowOf = (cna: Record<string, unknown>, extra: Record<string, unknown> = {}) => rowFromRecord(parseRecord(record(cna, {}, extra))!, OBSERVED);
const en = (value: string, lang = "en") => ({ lang, value });

test("parseRecord: needs a CVE id, a known state and an assigner org id, and lowercases the org id", () => {
  assert.equal(parseRecord(record({}, { cveId: "CVE-26-1" })), null);
  assert.equal(parseRecord(record({}, { state: "RESERVED" })), null);
  assert.equal(parseRecord(record({}, { assignerOrgId: undefined })), null);
  assert.equal(parseRecord(null), null);
  assert.equal(parseRecord(record({}, { assignerOrgId: MS.toUpperCase() }))?.assignerOrgId, MS);
});

test("parseRecord: a time without an offset is read as UTC, and a bad date is null", () => {
  assert.equal(parseRecord(record({}, { datePublished: "2026-12-08T10:00:00" }))?.datePublished, Date.UTC(2026, 11, 8, 10));
  assert.equal(parseRecord(record({}, { datePublished: "not a date" }))?.datePublished, null);
  assert.equal(parseRecord(record({}, { datePublished: undefined }))?.datePublished, null);
});

test("parseRecord: a record nested deeper than 64 levels is invalid, never a stack overflow (CNA x_ fields are free-form)", () => {
  const nested = (n: number) => JSON.parse(JSON.stringify(record({ x_deep: 0 })).replace('"x_deep":0', `"x_deep":${"[".repeat(n)}${"]".repeat(n)}`));
  assert.ok(parseRecord(nested(40)));
  assert.equal(parseRecord(nested(100)), null);
  assert.equal(parseRecord(nested(200_000)), null);
});

test("title: the CNA title with whitespace collapsed", () => {
  assert.equal(rowOf({ title: "  A   title\n with\tspace " }).t, "A title with space");
});

test("title: without one, the first sentence of the first English description ('en-US' counts)", () => {
  const cna = { descriptions: [en("Une phrase.", "fr"), en("First sentence. Second one.", "en-US")] };
  assert.equal(rowOf(cna).t, "First sentence.");
  assert.equal(rowOf({ descriptions: [en("No full stop here")] }).t, "No full stop here");
});

test("format characters (bidi override and isolates, zero width space, BOM) are stripped from every row text, newlines still collapse (WR-06)", () => {
  const bidi = (s: string) => `\u202E${s.slice(0, 2)}\u2066${s.slice(2)}\u2069\u200B\uFEFF`;
  const r = rowOf({
    title: bidi("Title"),
    descriptions: [en(bidi("Desc") + "\n second\tline")],
    affected: [{ vendor: bidi("Vendor"), product: bidi("Product"), versions: [{ version: bidi("1.0"), lessThan: bidi("2.0"), status: "affected" }] }],
    references: [{ url: "https://x.test/ok", name: bidi("Name"), tags: ["patch"] }],
  });
  assert.equal(r.t, "Title");
  assert.equal(r.d, "Desc second line");
  assert.deepEqual(r.a[0].slice(0, 2), ["Vendor", "Product"]);
  assert.ok(r.a[0][2].includes("1.0") && !/\p{Cf}/u.test(r.a[0][2]), r.a[0][2]);
  assert.equal(r.r[0][0], "Name");
  assert.doesNotMatch(JSON.stringify(r), /\\u(202e|2066|2069|200b|feff)/i);
});

test("title: neither a title nor an English description gives an empty title; a 200-point title is cut to 160 with an ellipsis", () => {
  assert.equal(rowOf({ descriptions: [en("Une phrase.", "fr")] }).t, "");
  const cut = rowOf({ title: "x".repeat(200) }).t;
  assert.equal(Array.from(cut).length, 160);
  assert.ok(cut.endsWith("…"));
});

test("description: English, collapsed, capped at 400 code points with dc 1 when cut; none is empty (Q6)", () => {
  const r = rowOf({ descriptions: [en("A   long\n text.")] });
  assert.deepEqual([r.d, r.dc], ["A long text.", undefined]);
  const long = rowOf({ descriptions: [en("y".repeat(401))] });
  assert.equal(Array.from(long.d).length, 400);
  assert.deepEqual([long.d.endsWith("…"), long.dc], [true, 1]);
  const exact = rowOf({ descriptions: [en("y".repeat(400))] });
  assert.deepEqual([exact.d.length, exact.dc], [400, undefined]);
  assert.deepEqual([rowOf({}).d, rowOf({}).dc], ["", undefined]);
});

test("versionSummary: ranges are written as the record states them and never normalised", () => {
  assert.equal(versionSummary([{ version: "1.0.0.0", lessThan: "1.2.62.0", status: "affected" }]), "1.0.0.0 to before 1.2.62.0");
  assert.equal(versionSummary([{ version: "7.4.0", lessThanOrEqual: "7.4.5", status: "affected" }]), "7.4.0–7.4.5");
  assert.equal(versionSummary([{ version: "0", lessThan: "15.8.4", status: "affected" }]), "0 to before 15.8.4");
  assert.equal(versionSummary([{ version: "2.1", status: "affected" }]), "2.1");
});

test("versionSummary: only affected entries count; several are joined with ', ' and capped at 120", () => {
  assert.equal(versionSummary([{ version: "1", status: "unaffected" }, { version: "2", status: "unknown" }]), "");
  assert.equal(versionSummary("nope"), "");
  assert.equal(versionSummary([{ version: "1", status: "affected" }, { version: "2", status: "affected" }]), "1, 2");
  const many = Array.from({ length: 40 }, (_, n) => ({ version: `1.2.3.${n}`, status: "affected" }));
  const capped = versionSummary(many);
  assert.equal(Array.from(capped).length, 120);
  assert.ok(capped.endsWith("…"));
});

test("affected: at most 6 entries as [vendor, product, versions], an is the full count", () => {
  const affected = Array.from({ length: 9 }, (_, n) => ({
    vendor: n === 0 ? "V".repeat(50) : `Vendor ${n}`,
    product: "P".repeat(n === 0 ? 100 : 3),
    versions: [{ version: "1", status: "affected" }],
  }));
  const r = rowOf({ affected });
  assert.equal(r.a.length, 6);
  assert.equal(r.an, 9);
  assert.equal(Array.from(r.a[0][0]).length, 40);
  assert.equal(Array.from(r.a[0][1]).length, 80);
  assert.deepEqual(r.a[1], ["Vendor 1", "PPP", "1"]);
});

test("references: only vendor-advisory and patch, at most 5, rn counts every valid tagged one", () => {
  const ref = (n: number, tags: string[]) => ({ url: `https://x.test/${n}`, name: `Ref ${n}`, tags });
  const refs = [...Array.from({ length: 7 }, (_, n) => ref(n, ["vendor-advisory"])), ref(8, ["patch"]), ref(9, ["third-party-advisory"]), ref(10, [])];
  const r = rowOf({ references: refs });
  assert.equal(r.r.length, 5);
  assert.equal(r.rn, 8);
  assert.deepEqual(r.r[0], ["Ref 0", "https://x.test/0"]);
});

test("references: javascript:, userinfo and a URL over 300 characters are dropped; a name is capped at 80 or empty when missing", () => {
  const tags = ["patch"];
  const r = rowOf({
    references: [
      { url: "javascript:alert(1)", name: "bad", tags },
      { url: "https://user:pw@x.test/", name: "bad", tags },
      { url: "https://x.test/" + "a".repeat(300), name: "bad", tags },
      { url: "https://x.test/ok", tags },
      { url: "http://y.test/long", name: "n".repeat(100), tags },
    ],
  });
  assert.equal(r.rn, 2);
  assert.deepEqual(r.r[0], ["", "https://x.test/ok"]);
  assert.equal(Array.from(r.r[1][0]).length, 80);
});

// --- an untagged link to the assigning vendor's own bulletin (32-09 coverage comparison, maintainer-approved) ---

const ORG = (shortName: string) => [...VENDOR_ORGS, ...BROAD_CNA_ORGS].find(([, name]) => name.toLowerCase() === shortName)![0];
const rowBy = (cna: string, affected: string, urls: string[], tags?: string[]) =>
  rowFromRecord(
    parseRecord(record({ affected: [{ vendor: affected, product: "p", versions: [] }], references: urls.map((url) => ({ url, ...(tags ? { tags } : {}) })) }, { assignerOrgId: ORG(cna) }))!,
    OBSERVED
  );
const BULLETINS = [
  ["cisco", "Cisco", "https://sec.cloudapps.cisco.com/security/center/content/CiscoSecurityAdvisory/cisco-sa-asa"],
  ["fortinet", "Fortinet", "https://fortiguard.fortinet.com/psirt/FG-IR-26-280"],
  ["siemens", "Siemens", "https://cert-portal.siemens.com/productcert/html/ssa-579716.html"],
] as const;

test("an untagged link to the assigner's own bulletin host is kept and counted", () => {
  for (const [cna, vendor, url] of BULLETINS) {
    const r = rowBy(cna, vendor, [url]);
    assert.deepEqual([r.r.map((x) => x[1]), r.rn], [[url], 1], cna);
  }
  const mixed = rowBy("cisco", "Cisco", [BULLETINS[0][2], "https://x.test/other"]);
  assert.deepEqual(mixed.r.map((x) => x[1]), [BULLETINS[0][2]]);
});

test("the same host on another CNA's record, or for a vendor the assigner does not own, is dropped", () => {
  for (const [, , url] of BULLETINS) {
    assert.equal(rowBy("microsoft", "Microsoft", [url]).rn, 0, "another vendor's CNA");
    assert.equal(rowBy("hackerone", "Cisco", [url]).rn, 0, "a third-party CNA naming the vendor");
  }
  assert.equal(rowBy("cisco", "Cisco", [BULLETINS[1][2]]).rn, 0, "Cisco's CNA linking Fortinet's host");
  assert.equal(rowBy("cisco", "Microsoft", [BULLETINS[0][2]]).rn, 0, "Cisco's CNA, record about a vendor it does not own");
});

test("a lookalike host, a userinfo trick, a subdomain, http and an unlisted path on another host are dropped", () => {
  const bad = [
    "https://fortiguard.fortinet.com.evil.example/psirt/x",
    "https://fortiguard.fortinet.com@evil.example/psirt/x",
    "https://fortiguard.fortinet.com:pw@evil.example/psirt/x",
    "https://evil.example/https://fortiguard.fortinet.com/psirt/x",
    "https://evilfortiguard.fortinet.com/psirt/x",
    "https://sub.fortiguard.fortinet.com/psirt/x",
    "http://fortiguard.fortinet.com/psirt/x",
    "https://www.fortinet.com/psirt/x",
  ];
  assert.equal(rowBy("fortinet", "Fortinet", bad).rn, 0);
});

test("tagged references behave as before: any host is kept for vendor-advisory and patch, an untagged unlisted link is not", () => {
  assert.equal(rowBy("microsoft", "Microsoft", ["https://x.test/a"], ["vendor-advisory"]).rn, 1);
  assert.equal(rowBy("microsoft", "Microsoft", ["https://x.test/a"], ["patch"]).rn, 1);
  assert.equal(rowBy("microsoft", "Microsoft", ["https://x.test/a"], ["third-party-advisory"]).rn, 0);
  const r = rowBy("fortinet", "Fortinet", [BULLETINS[1][2]], ["vendor-advisory"]);
  assert.deepEqual([r.r.length, r.rn], [1, 1], "a tagged own-host link is counted once");
});

test("untagged own-host links share the cap of five with tagged ones", () => {
  const urls = Array.from({ length: 7 }, (_, n) => `https://fortiguard.fortinet.com/psirt/FG-IR-26-${n}`);
  const r = rowBy("fortinet", "Fortinet", urls);
  assert.deepEqual([r.r.length, r.rn], [5, 7]);
});

test("s: CNA score, CISA-ADP score flagged, or 0", () => {
  const metric = (v: string, score: number) => ({ metrics: [{ [`cvssV${v.replace(".", "_")}`]: { version: v, baseScore: score } }] });
  assert.deepEqual(rowOf(metric("3.1", 9.8)).s, [9.8, "3.1", "CNA"]);
  const adp = [{ providerMetadata: { orgId: CISA_ADP_ORG_ID }, ...metric("3.1", 7.5) }];
  assert.deepEqual(rowOf({}, { adp }).s, [7.5, "3.1", "CISA-ADP"]);
  assert.equal(rowOf({}).s, 0);
});

test("canonicalHash: timestamp-only changes keep it, content and score changes do not (D-04, Pitfall 7)", () => {
  const a = record({ title: "t", x_cpeGeneratedAt: "2026-12-08T10:00:00Z" });
  const touched = record({ title: "t", x_cpeGeneratedAt: "2026-12-09T10:00:00Z" }, { dateUpdated: "2026-12-09T10:00:00.000Z" });
  touched.containers.cna.providerMetadata.dateUpdated = "2026-12-09T10:00:00.000Z";
  assert.equal(canonicalHash(a), canonicalHash(touched));
  assert.match(canonicalHash(a), /^[0-9a-f]{12}$/);
  assert.notEqual(canonicalHash(a), canonicalHash(record({ title: "changed" })));
  const adp = [{ providerMetadata: { orgId: CISA_ADP_ORG_ID }, metrics: [{ cvssV3_1: { version: "3.1", baseScore: 8.1 } }] }];
  assert.notEqual(canonicalHash(a), canonicalHash(record({ title: "t", x_cpeGeneratedAt: "x" }, {}, { adp })));
});

test("canonicalHash: key order does not matter", () => {
  assert.equal(canonicalHash(record({ a: 1, b: { c: 2, d: 3 } })), canonicalHash(record({ b: { d: 3, c: 2 }, a: 1 })));
});

test("hostile keys: __proto__ and constructor at any level change no prototype and reach no row", () => {
  const raw = JSON.stringify(record({})).replace(
    '"providerMetadata"',
    '"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":2}},"title":"t","affected":[{"vendor":"Acme","__proto__":{"y":1},"product":"p"}],"providerMetadata"'
  );
  const rec = parseRecord(JSON.parse(raw))!;
  const r = rowFromRecord(rec, OBSERVED);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(Object.getPrototypeOf(r), Object.prototype);
  assert.deepEqual(r.a, [["Acme", "p", ""]]);
  assert.equal(r.t, "t");
  assert.match(canonicalHash(JSON.parse(raw)), /^[0-9a-f]{12}$/);
});

test("withdrawnRow: keeps the identity, sets w, takes the first sentence of the reason and nothing else", () => {
  const w = withdrawnRow({ i: "CVE-2026-1000", o: "microsoft", k: "microsoft", own: 1, ob: OBSERVED }, "Duplicate of CVE-2026-2000. See there.", "abcdef012345", 7);
  assert.deepEqual(w, {
    i: "CVE-2026-1000", o: "microsoft", k: "microsoft", own: 1, ob: OBSERVED, w: 1,
    t: "Duplicate of CVE-2026-2000.", d: "", a: [], an: 0, r: [], rn: 0, s: 0, h: "abcdef012345", u: 7,
  });
  assert.equal(withdrawnRow({ i: "CVE-2026-1000", o: "o", k: "k", own: 0, ob: 1 }, "", "abcdef012345", 0).t, "");
});

test("u: the row keeps the record's dateUpdated, 0 when it has none, so an older record never replaces it", () => {
  assert.equal(rowOf({}).u, Date.UTC(2026, 11, 8, 10));
  assert.equal(rowFromRecord(parseRecord(record({}, { dateUpdated: undefined }))!, OBSERVED).u, 0);
});

test("day blob: round trip, byte-identical serialization, public rows drop the hash", () => {
  const rows = [rowOf({ title: "one" }), { ...rowOf({ title: "two" }), i: "CVE-2026-1001" }];
  const blob = { v: 1 as const, day: "20261208", epssDate: "2026-12-08", rows };
  const raw = serializeDayBlob(blob)!;
  assert.equal(raw, serializeDayBlob(JSON.parse(JSON.stringify(blob))));
  assert.deepEqual(parseDayBlob(raw), blob);
  assert.equal(parseDayBlob(raw)?.rows[0].u, Date.UTC(2026, 11, 8, 10));
  assert.ok(publicRows(blob).rows.every((r) => !("h" in r) && !("u" in r)));
});

test("day blob: anything but exactly a blob is null, and the unzipped size is capped (T-32-16)", () => {
  assert.equal(parseDayBlob("not base64 gzip"), null);
  assert.equal(parseDayBlob(gzipSync("[]").toString("base64")), null);
  const bad = gzipSync(JSON.stringify({ v: 1, day: "20261208", epssDate: null, rows: [{ i: "CVE-2026-1" }] })).toString("base64");
  assert.equal(parseDayBlob(bad), null);
  const raw = serializeDayBlob({ v: 1, day: "20261208", epssDate: null, rows: [rowOf({ title: "one" })] })!;
  assert.ok(parseDayBlob(raw));
  assert.equal(parseDayBlob(raw, 10), null);
});

test("day blob: the writer refuses a day over the reader's cap, so a stored day is never read back as empty", () => {
  const big = rowOf({ title: "x".repeat(160), descriptions: [en("y".repeat(400))] });
  const per = Buffer.byteLength(JSON.stringify({ ...big, i: "CVE-2026-10000" })) + 1;
  const rows = Array.from({ length: Math.ceil(DAY_BLOB_MAX_BYTES / per) + 1 }, (_, k) => ({ ...big, i: `CVE-2026-${10000 + k}` }));
  assert.equal(serializeDayBlob({ v: 1, day: "20261208", epssDate: null, rows }), null);
  const fits = serializeDayBlob({ v: 1, day: "20261208", epssDate: null, rows: rows.slice(0, Math.floor((DAY_BLOB_MAX_BYTES - 100) / per)) });
  assert.ok(fits !== null && parseDayBlob(fits) !== null, "a day just under the cap is written and read back");
});

// --- every recognised vendor of a record (32-05 amendment) -----------------------------------------

const vendors = (...names: string[]) => names.map((vendor, n) => ({ vendor, product: `p${n}`, versions: [] }));

test("a record naming two vendors keeps both keys, k first, and ow holds the keys the assigner owns", () => {
  const ab = rowOf({ affected: vendors("Cisco", "Microsoft") });
  assert.deepEqual([ab.k, ab.own, ab.ks, ab.ow], ["cisco", 0, ["cisco", "microsoft"], ["microsoft"]]);
  const ba = rowOf({ affected: vendors("Microsoft", "Cisco") });
  assert.deepEqual([ba.k, ba.own, ba.ks, ba.ow], ["microsoft", 1, ["microsoft", "cisco"], ["microsoft"]]);
});

test("a vendor named after the sixth affected entry still counts: ks reads the full list, a is capped at six", () => {
  const row = rowOf({ affected: [...vendors("Microsoft", "Microsoft", "Microsoft", "Microsoft", "Microsoft", "Microsoft"), { vendor: "Fortinet", product: "x", versions: [] }] });
  assert.equal(row.a.length, 6);
  assert.equal(row.an, 7);
  assert.deepEqual(row.ks, ["microsoft", "fortinet"]);
});

test("a record with one recognised vendor carries neither ks nor ow, so the common row stays as small as before", () => {
  for (const cna of [{ affected: vendors("Microsoft") }, { affected: vendors("Microsoft", "Acme", "Microsoft Corporation") }, {}]) {
    const row = rowOf(cna);
    assert.equal(Object.hasOwn(row, "ks"), false);
    assert.equal(Object.hasOwn(row, "ow"), false);
  }
  assert.equal(rowOf({ affected: vendors("Acme", "Zzzz") }).k, "unmapped");
});

test("ks is capped at 64 keys; a record naming more keeps the first 64 in order", () => {
  const entries = VENDOR_NAMES.slice(0, 80);
  const row = rowOf({ affected: vendors(...entries.map(([, , aliases]) => aliases[0])) });
  assert.deepEqual(row.ks, entries.slice(0, 64).map(([key]) => key));
  assert.equal(row.k, entries[0][0]);
});

test("ks and ow survive a stored blob, a withdrawn replacement, and publicRows", () => {
  const stored = rowOf({ affected: vendors("Cisco", "Microsoft") });
  const blob = { v: 1 as const, day: "20261208", epssDate: null, rows: [stored, withdrawnRow(stored, "Duplicate.", "0123456789ab", 5)] };
  const back = parseDayBlob(serializeDayBlob(blob)!)!;
  assert.deepEqual(back.rows.map((r) => [r.ks, r.ow]), [[["cisco", "microsoft"], ["microsoft"]], [["cisco", "microsoft"], ["microsoft"]]]);
  assert.equal(back.rows[1].w, 1);
  assert.deepEqual(publicRows(back).rows.map((r) => r.ks), [["cisco", "microsoft"], ["cisco", "microsoft"]]);
});

test("a blob written before ks existed is read unchanged: no ks, and the row is still valid", () => {
  const old = rowOf({ affected: vendors("Microsoft") });
  const back = parseDayBlob(serializeDayBlob({ v: 1, day: "20261208", epssDate: null, rows: [old] })!)!;
  assert.deepEqual(back.rows[0], old);
});
