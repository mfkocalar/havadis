/**
 * Vendor table generator (MAP-01, MAP-02, MAP-03, D-02, D-15): turns the
 * hand-written FOLLOWED and BROAD seeds, the CVE Program CNA list and the
 * assigners seen in real end-of-day releases into the two committed data
 * files. The CNA list has no org ids, so org ids come from records only.
 *
 * Usage:
 *     node --experimental-strip-types scripts/build-vendor-table.ts \
 *         [--days 14] [--cnas <local CNAsList.json>] [--report]
 *
 * --days is how many UTC days before today to sample (default 14). --cnas
 * reads a local copy of CNAsList.json instead of downloading it. --report
 * prints the maintainer review and writes nothing.
 *
 * Releases are read through the same allowlisted, capped reader as the
 * collector, one at a time, in memory only: no zip and no record touches disk.
 * Output is sorted and holds no clock; a clash of keys or aliases stops the
 * script instead of merging.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { USER_AGENT } from "../src/lib/config/crawler.ts";
import { eodTag, readRelease } from "../src/lib/cve/release.ts";
import { isNotStated, normVendor } from "../src/lib/cve/vendors.ts";
import { readBodyWithCap } from "../src/lib/pipeline/boundedFetch.ts";
import { fetchWithValidatedRedirect } from "../src/lib/pipeline/fetchWithValidatedRedirect.ts";

const CNAS_URL = "https://raw.githubusercontent.com/CVEProject/cve-website/dev/src/assets/data/CNAsList.json";
const CNAS_MAX_BYTES = 4 * 1024 * 1024;

type Seed = { key: string; name: string; aliases: string[]; cnas: string[] };
const f = (key: string, name: string, aliases: string[], cnas: string[]): Seed => ({ key, name, aliases, cnas });

/** The maintainer's followed vendors (D-15). `cnas` are CNA short names (case-insensitive) that own the key; [] means alias only. */
const FOLLOWED: Seed[] = [
  f("fortinet", "Fortinet", ["Fortinet"], ["fortinet"]),
  f("cisco", "Cisco", ["Cisco", "Cisco Systems"], ["cisco"]),
  f("paloalto", "Palo Alto Networks", ["Palo Alto Networks", "PANW", "Palo Alto"], ["palo_alto"]),
  f("checkpoint", "Check Point", ["Check Point", "Check Point Software"], ["checkpoint"]),
  f("juniper", "Juniper Networks", ["Juniper", "Juniper Networks"], ["juniper"]),
  f("f5", "F5", ["F5", "F5 Networks", "NGINX"], ["f5"]),
  f("ivanti", "Ivanti", ["Ivanti"], ["ivanti"]),
  f("sonicwall", "SonicWall", ["SonicWall"], ["sonicwall"]),
  f("sophos", "Sophos", ["Sophos"], ["sophos"]),
  f("citrix", "Citrix", ["Citrix", "NetScaler", "Cloud Software Group"], ["citrix", "NetScaler"]),
  f("zscaler", "Zscaler", ["Zscaler"], ["zscaler"]),
  f("cloudflare", "Cloudflare", ["Cloudflare"], ["cloudflare"]),
  f("microsoft", "Microsoft", ["Microsoft"], ["microsoft"]),
  f("vmware", "VMware", ["VMware", "VMware by Broadcom"], ["vmware"]),
  f("spring", "Spring", ["Spring", "Spring by VMware Tanzu"], ["vmware"]),
  f("redhat", "Red Hat", ["Red Hat"], ["redhat"]),
  f("canonical", "Canonical", ["Canonical", "Ubuntu"], ["canonical"]),
  f("suse", "SUSE", ["SUSE", "openSUSE"], ["suse"]),
  f("apple", "Apple", ["Apple"], ["apple"]),
  f("nutanix", "Nutanix", ["Nutanix"], ["nutanix"]),
  f("crowdstrike", "CrowdStrike", ["CrowdStrike"], ["crowdstrike"]),
  f("sentinelone", "SentinelOne", ["SentinelOne"], []),
  f("trendmicro", "Trend Micro", ["Trend Micro"], ["trendmicro"]),
  f("trellix", "Trellix", ["Trellix", "McAfee"], ["trellix"]),
  f("okta", "Okta", ["Okta"], ["okta"]),
  f("cyberark", "CyberArk", ["CyberArk"], ["cyberark"]),
  f("beyondtrust", "BeyondTrust", ["BeyondTrust"], ["beyondtrust", "BT"]),
  f("duo", "Duo", ["Duo", "Duo Security"], ["cisco"]),
  f("oracle", "Oracle", ["Oracle", "OpenJDK"], ["oracle"]),
  f("sap", "SAP", ["SAP", "SAP SE"], ["sap"]),
  f("veeam", "Veeam", ["Veeam", "Veeam Software"], []),
  f("commvault", "Commvault", ["Commvault"], ["commvault"]),
  f("atlassian", "Atlassian", ["Atlassian"], ["atlassian"]),
  f("salesforce", "Salesforce", ["Salesforce"], ["salesforce"]),
  f("servicenow", "ServiceNow", ["ServiceNow"], ["servicenow", "SN"]),
  f("adobe", "Adobe", ["Adobe"], ["adobe"]),
  f("apache", "Apache Software Foundation", ["Apache", "Apache Software Foundation"], ["apache"]),
  f("docker", "Docker", ["Docker"], ["docker"]),
  f("kubernetes", "Kubernetes", ["Kubernetes"], ["kubernetes"]),
  f("gitlab", "GitLab", ["GitLab"], []),
  f("github", "GitHub", ["GitHub"], ["GitHub_P"]),
  f("jenkins", "Jenkins", ["Jenkins", "Jenkins project"], ["jenkins"]),
  f("aws", "AWS", ["AWS", "Amazon", "Amazon Web Services"], ["AMZN"]),
  f("google", "Google", ["Google", "Google Cloud", "Chrome", "Android"], ["Chrome", "google_android", "GoogleCloud", "Google_Devices", "Google", "ChromeOS"]),
  f("solarwinds", "SolarWinds", ["SolarWinds"], ["solarwinds"]),
  f("manageengine", "ManageEngine", ["ManageEngine", "Zohocorp", "Zoho Corporation"], ["Zohocorp", "ManageEngine"]),
  f("mozilla", "Mozilla", ["Mozilla"], ["mozilla"]),
  f("zoom", "Zoom", ["Zoom", "Zoom Communications", "Zoom Video Communications"], ["Zoom"]),
  f("slack", "Slack", ["Slack", "Slack Technologies"], []),
  f("python", "Python", ["Python", "Python Software Foundation", "CPython"], ["PSF"]),
  f("nodejs", "Node.js", ["Node.js", "nodejs"], ["nodejs", "openjs"]),
  f("php", "PHP", ["PHP", "PHP Group"], ["php"]),
  f("golang", "Go", ["Go", "Golang"], ["Go"]),
  f("rails", "Ruby on Rails", ["Rails", "Ruby on Rails"], []),
  f("ruby", "Ruby", ["Ruby"], []),
  f("openssl", "OpenSSL", ["OpenSSL"], ["openssl"]),
  f("glibc", "GNU C Library", ["glibc", "GNU C Library"], ["glibc"]),
  f("rust", "Rust", ["Rust", "The Rust Project"], ["rust"]),
  f("siemens", "Siemens", ["Siemens"], ["siemens"]),
  f("splunk", "Splunk", ["Splunk"], ["cisco", "splunk"]),
  f("linux", "Linux", ["Linux", "Linux kernel"], ["Linux"]), // Q8: the kernel CNA owns the linux key
];

/** CNAs that own no key and never give a fallback owner (D-02), plus researcher and bug-bounty CNAs. */
const BROAD = [
  "GitHub_M", "GitLab", "VulDB", "VulnCheck", "mitre",
  "hackerone", "Patchstack", "Wordfence", "@huntr_ai", "huntr.dev", "certcc", "CISA-ADP", "zdi", "Fluid Attacks", "JPCERT", "INCD", "talos",
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KEY = /^[a-z0-9]{1,32}$/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const own = (o: unknown, k: string): unknown => (isObj(o) && Object.hasOwn(o, k) ? o[k] : undefined);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const collapse = (s: string, max: number) => Array.from(s.replace(/\s+/g, " ").trim()).slice(0, max).join("");
const bump = <K>(m: Map<K, number>, k: K) => m.set(k, (m.get(k) ?? 0) + 1);
const top = <K>(m: Map<K, number>): K | undefined => [...m].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0]?.[0];

type Cna = { shortName: string; organizationName: string; types: string[] };
type Stats = { records: number; vendors: Map<string, number> };

async function loadCnas(path: string | undefined): Promise<{ list: Cna[]; fetched: string }> {
  let json: unknown;
  if (path) {
    json = JSON.parse(readFileSync(path, "utf8"));
  } else {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 30_000);
    try {
      const res = await fetchWithValidatedRedirect(CNAS_URL, { headers: { "User-Agent": USER_AGENT }, signal: ctl.signal });
      if (!res.ok) throw new Error(`CNAsList.json: HTTP ${res.status}`);
      json = JSON.parse(await readBodyWithCap(res, CNAS_MAX_BYTES, ctl.signal));
    } finally {
      clearTimeout(timer);
    }
  }
  if (!Array.isArray(json)) throw new Error("CNAsList.json is not an array");
  const list = json.flatMap((e): Cna[] => {
    const shortName = str(own(e, "shortName"));
    const types = own(own(e, "CNA"), "type");
    return shortName ? [{ shortName, organizationName: str(own(e, "organizationName")), types: Array.isArray(types) ? types.map(str) : [] }] : [];
  });
  return { list, fetched: path ? "local copy" : new Date().toISOString().slice(0, 10) };
}

function sampleDays(n: number): string[] {
  const today = Date.now() - (Date.now() % 86_400_000);
  return Array.from({ length: n }, (_, i) => new Date(today - (i + 1) * 86_400_000).toISOString().slice(0, 10).replaceAll("-", "")).reverse();
}

type Seen = {
  /** orgId to short-name casings seen on it */
  orgs: Map<string, Map<string, number>>;
  /** lower-cased short name to its per-record stats */
  stats: Map<string, Stats>;
  casing: Map<string, Map<string, number>>;
  days: string[];
};

async function sample(days: string[]): Promise<Seen> {
  const seen: Seen = { orgs: new Map(), stats: new Map(), casing: new Map(), days };
  const ids = new Set<string>();
  const decoder = new TextDecoder();
  for (const day of days) {
    const r = await readRelease(eodTag(day));
    if (r.status !== "ok") throw new Error(`release ${day}: ${r.status === "failed" ? r.kind : r.status}`);
    for (const [id, bytes] of r.files) {
      if (ids.has(id)) continue;
      ids.add(id);
      let rec: unknown;
      try {
        rec = JSON.parse(decoder.decode(bytes));
      } catch {
        continue;
      }
      const meta = own(rec, "cveMetadata");
      const orgId = str(own(meta, "assignerOrgId")).toLowerCase();
      const short = str(own(meta, "assignerShortName")).trim();
      if (!UUID.test(orgId) || !short) continue;
      const lower = short.toLowerCase();
      let o = seen.orgs.get(orgId);
      if (!o) seen.orgs.set(orgId, (o = new Map()));
      bump(o, lower);
      let c = seen.casing.get(lower);
      if (!c) seen.casing.set(lower, (c = new Map()));
      bump(c, short);
      let s = seen.stats.get(lower);
      if (!s) seen.stats.set(lower, (s = { records: 0, vendors: new Map() }));
      s.records++;
      const affected = own(own(own(rec, "containers"), "cna"), "affected");
      const vendors = new Set(Array.isArray(affected) ? affected.map((e) => normVendor(str(own(e, "vendor")).slice(0, 200))) : []);
      for (const v of vendors) if (v && !isNotStated(v)) bump(s.vendors, v);
    }
    console.error(`release ${day}: ${r.entries} entries, ${r.files.size} records`);
  }
  return seen;
}

type Table = { names: Seed[]; orgs: [string, string, string[]][]; broad: [string, string][]; keyOf: Map<string, string> };

function build(cnas: Cna[], seen: Seen): Table {
  const broad = new Set(BROAD.map((b) => b.toLowerCase()));
  const problems: string[] = [];
  const seeds: Seed[] = FOLLOWED.map((s) => ({ ...s, cnas: s.cnas.map((c) => c.toLowerCase()) }));
  const claimed = new Set(seeds.flatMap((s) => s.cnas));
  const keys = new Set(seeds.map((s) => s.key));
  for (const c of [...cnas].sort((a, b) => a.shortName.toLowerCase().localeCompare(b.shortName.toLowerCase()))) {
    const lower = c.shortName.toLowerCase();
    if (broad.has(lower) || claimed.has(lower) || !c.types.some((t) => t === "Vendor" || t === "Open Source")) continue;
    const key = lower.replace(/[^a-z0-9]/g, "").slice(0, 32);
    if (keys.has(key)) problems.push(`key "${key}" from CNA ${c.shortName} is already taken`);
    keys.add(key);
    seeds.push({ key, name: collapse(c.organizationName, 40) || c.shortName, aliases: [c.organizationName, c.shortName], cnas: [lower] });
    claimed.add(lower);
  }
  // A CNA's most common affected vendor is a heuristic alias: it never overrides an explicit alias, and two CNAs wanting the same one both lose it.
  const explicit = new Map(seeds.flatMap((s) => [...s.aliases, s.name].map((a) => [normVendor(a), s.key] as const)));
  const wanted = new Map<string, Seed[]>();
  for (const s of seeds.slice(FOLLOWED.length)) {
    const stats = seen.stats.get(s.cnas[0]);
    const common = stats ? top(stats.vendors) : undefined;
    if (!stats || common === undefined || (stats.vendors.get(common) ?? 0) * 2 < stats.records) continue;
    wanted.set(common, [...(wanted.get(common) ?? []), s]);
  }
  for (const [alias, claimants] of wanted) {
    const holder = explicit.get(alias);
    if (claimants.length === 1 && (holder === undefined || holder === claimants[0].key)) claimants[0].aliases.push(alias);
    else console.error(`derived alias "${alias}" dropped: wanted by ${claimants.map((c) => c.key).join(", ")}${holder ? `, explicit alias of ${holder}` : ""}`);
  }
  const keyOf = new Map<string, string>();
  const names = seeds.map((s) => {
    if (!KEY.test(s.key)) problems.push(`key "${s.key}" does not match ${KEY}`);
    const aliases = [...new Set([...s.aliases, s.name].map(normVendor).filter((a) => a !== "" && !isNotStated(a)))].sort();
    for (const a of aliases) {
      const prev = keyOf.get(a);
      if (prev !== undefined && prev !== s.key) problems.push(`alias "${a}" is claimed by both ${prev} and ${s.key}`);
      keyOf.set(a, s.key);
    }
    return { ...s, aliases };
  });
  if (new Set(seeds.map((s) => s.key)).size !== seeds.length) problems.push("duplicate keys in the seed");
  if (problems.length) throw new Error(`vendor table clash, nothing written:\n  ${problems.join("\n  ")}`);

  const orgs: [string, string, string[]][] = [];
  const brd: [string, string][] = [];
  for (const [orgId, counts] of [...seen.orgs].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const lower = top(counts)!;
    const display = top(seen.casing.get(lower) ?? new Map([[lower, 1]]))!;
    if (broad.has(lower)) brd.push([orgId, display]);
    else {
      const owners = names.filter((n) => n.cnas.includes(lower)).map((n) => n.key).sort();
      if (owners.length) orgs.push([orgId, display, owners]);
    }
  }
  names.sort((a, b) => (a.key < b.key ? -1 : 1));
  return { names, orgs, broad: brd, keyOf };
}

function report(cnas: Cna[], seen: Seen, t: Table): void {
  const listed = new Set(cnas.map((c) => c.shortName.toLowerCase()));
  const ownerCnas = new Set(t.orgs.flatMap(([, short]) => [short.toLowerCase()]));
  const noOrg = FOLLOWED.filter((s) => !s.cnas.some((c) => ownerCnas.has(c.toLowerCase())));
  console.log(`## Followed keys with no org id in the sampled records (${noOrg.length})`);
  for (const s of noOrg) console.log(`- ${s.key}${s.cnas.length ? ` (cnas ${s.cnas.join(", ")} not seen)` : " (alias only)"}`);
  const missing = [...seen.stats].filter(([lower]) => !listed.has(lower)).sort((a, b) => b[1].records - a[1].records);
  console.log(`\n## CNA short names seen in records but missing from CNAsList.json (${missing.length})`);
  for (const [lower, s] of missing) console.log(`- ${top(seen.casing.get(lower)!)} (${s.records} records)`);
  const sums = new Map<string, number>();
  for (const s of seen.stats.values()) for (const [v, n] of s.vendors) sums.set(v, (sums.get(v) ?? 0) + n);
  const unmapped = [...sums].filter(([v]) => !t.keyOf.has(v)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 40);
  console.log(`\n## 40 most frequent affected vendor strings that map to no key (records containing them)`);
  for (const [v, n] of unmapped) console.log(`- ${v}: ${n}`);
}

function emit(name: string, type: string, rows: unknown[], header: string): string {
  return `${header}\nexport const ${name}: ${type} = [\n${rows.map((r) => `  ${JSON.stringify(r)},`).join("\n")}\n];\n`;
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { days: { type: "string", default: "14" }, cnas: { type: "string" }, report: { type: "boolean", default: false } } });
  const n = Number(values.days);
  if (!Number.isInteger(n) || n < 1 || n > 60) throw new Error("--days must be an integer from 1 to 60");
  const { list, fetched } = await loadCnas(values.cnas);
  const seen = await sample(sampleDays(n));
  const t = build(list, seen);
  if (values.report) return report(list, seen, t);
  const header = `// Generated by scripts/build-vendor-table.ts; do not edit by hand.\n// Inputs: CNAsList.json (${fetched}) and the end-of-day releases ${seen.days[0]} to ${seen.days[seen.days.length - 1]} (${seen.days.length} days).`;
  const dir = (file: string) => fileURLToPath(new URL(`../src/lib/cve/${file}`, import.meta.url));
  writeFileSync(
    dir("vendorNames.data.ts"),
    emit("VENDOR_NAMES", "readonly (readonly [key: string, name: string, aliases: readonly string[]])[]", t.names.map((s) => [s.key, s.name, s.aliases]), header)
  );
  writeFileSync(
    dir("vendorOrgs.data.ts"),
    emit("VENDOR_ORGS", "readonly (readonly [orgId: string, shortName: string, ownerKeys: readonly string[]])[]", t.orgs, header) +
      emit("BROAD_CNA_ORGS", "readonly (readonly [orgId: string, shortName: string])[]", t.broad, "")
  );
  console.error(`wrote ${t.names.length} vendors, ${t.orgs.length} owner orgs, ${t.broad.length} broad orgs`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : "failed");
  process.exit(1);
});
