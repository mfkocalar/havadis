import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_POLL_TIER, SOURCES } from "./sources.ts";
import { COVERAGE_GAPS, GAP_REASON_LABEL, REMOVED_SOURCES } from "./sourceLog.ts";
import { SOURCE_TYPES } from "./sourceTypes.ts";
import { TIER_WEIGHT } from "./ranking.ts";
import { makeSource } from "../../../test/fixtures/makeArticle.ts";
import type { FeedProtocol, LicencePolicy, PollTier, SourceTier, SourceType } from "../types.ts";

/**
 * Hermetic config-integrity tests for SOURCES (no network, no fixture
 * server — this reads only the static data module).
 *
 * What this underwrites: `fetchWithValidatedRedirect`'s exact-host-equality
 * check can only be relied on to exclude private and loopback redirect
 * targets while every configured origin is itself a public HTTPS hostname.
 * That premise is the basis for accepting T-02-05 (DNS rebinding to a
 * same-named host after the exact-host check passes) rather than
 * implementing resolved-IP validation — see 02-01-PLAN.md's <threat_model>
 * "T-01-05 Re-evaluation". This test exists to stop that premise rotting
 * silently when a future source is added with a private, loopback, or
 * IP-literal URL.
 */

const ALL_TIERS: SourceTier[] = [
  "Government",
  "Security Research",
  "Enterprise Security",
  "Threat Intelligence",
  "Tech & General",
  "Executive News",
];

test("SOURCES has exactly 69 entries (51 - 5 D-15 removals + 22 wave A + 1 wave B tracer)", () => {
  assert.equal(SOURCES.length, 69);
});

test("every id is unique and matches /^[a-z0-9-]+$/", () => {
  const ids = SOURCES.map((s) => s.id);
  for (const id of ids) {
    assert.match(id, /^[a-z0-9-]+$/, `source id "${id}" must be a lowercase slug`);
  }
  assert.equal(new Set(ids).size, ids.length, "all source ids must be unique");
});

test("every url is unique", () => {
  const urls = SOURCES.map((s) => s.url);
  assert.equal(new Set(urls).size, urls.length, "all source urls must be unique");
});

test("every name is a non-empty trimmed string", () => {
  for (const source of SOURCES) {
    assert.equal(typeof source.name, "string", `${source.id}: name must be a string`);
    assert.ok(source.name.length > 0, `${source.id}: name must not be empty`);
    assert.equal(
      source.name.trim(),
      source.name,
      `${source.id}: name must not have leading/trailing whitespace`
    );
  }
});

test("every tier is a valid SourceTier, and all six tiers are represented", () => {
  for (const source of SOURCES) {
    assert.ok(
      (ALL_TIERS as string[]).includes(source.tier),
      `${source.id}: tier "${source.tier}" is not one of the six SourceTier literals`
    );
  }
  for (const tier of ALL_TIERS) {
    assert.ok(
      SOURCES.some((s) => s.tier === tier),
      `no configured source carries tier "${tier}" — its badge hue would be unreachable`
    );
  }
});

// Phase 7.1 D-23 removed nist-cybersecurity, the only government-type source;
// the type stays because Phase 5 D-01 defines it and Phase 8's primary-source
// rule names it. Delete the entry when a government-type source is configured again.
const UNUSED_SOURCE_TYPES: readonly SourceType[] = ["government"];

test("every sourceType is a SOURCE_TYPES member, and every SOURCE_TYPES value outside UNUSED_SOURCE_TYPES is used", () => {
  for (const source of SOURCES) {
    assert.ok(
      (SOURCE_TYPES as readonly string[]).includes(source.sourceType),
      `${source.id}: sourceType "${source.sourceType}" is not a known SourceType`
    );
  }
  for (const type of SOURCE_TYPES) {
    if (UNUSED_SOURCE_TYPES.includes(type)) continue;
    assert.ok(
      SOURCES.some((s) => s.sourceType === type),
      `no configured source carries sourceType "${type}"`
    );
  }
  for (const type of UNUSED_SOURCE_TYPES) {
    assert.ok(
      !SOURCES.some((s) => s.sourceType === type),
      `a source now carries sourceType "${type}": delete it from UNUSED_SOURCE_TYPES`
    );
  }
});

// Phase 7.1 D-23: seven sources removed by user decision 2026-11-02, with the
// URLs they had at HEAD, plus the Ars Technica security-category feed that is
// deliberately not added. The ids come from the removed-source log rows dated
// 2026-11-02, so later removals (Phase 24 D-15) do not disturb this pin.
const D23_REMOVED_IDS: readonly string[] = REMOVED_SOURCES.filter((r) => r.removedAt === "2026-11-02").map((r) => r.id);
const D23_FORBIDDEN_URLS: readonly string[] = [
  "https://feeds.arstechnica.com/arstechnica/index",
  "https://heimdalsecurity.com/blog/feed/",
  "https://gbhackers.com/feed/",
  "https://www.upguard.com/breaches/rss.xml",
  "https://bishopfox.com/feeds/blog.rss",
  "https://www.eff.org/rss/updates.xml",
  "https://www.nist.gov/blogs/cybersecurity-insights/rss.xml",
  "https://arstechnica.com/security/feed/",
];

test("the removed-source log still lists the seven D-23 ids", () => {
  assert.deepEqual(
    [...D23_REMOVED_IDS].sort(),
    ["ars-technica", "bishop-fox", "eff", "gbhackers", "heimdal", "nist-cybersecurity", "upguard-breaches"]
  );
});

test("D-23 removals stay removed and the Ars security feed is not added (Phase 7.1 D-23)", () => {
  for (const source of SOURCES) {
    assert.ok(!D23_REMOVED_IDS.includes(source.id), `${source.id} was removed by D-23 and must not return`);
    assert.ok(!D23_FORBIDDEN_URLS.includes(source.url), `${source.id}: url ${source.url} is a D-23 removed or forbidden feed`);
  }
});

// D-03 verbatim: the type each source must carry.
const EXPECTED_SOURCE_TYPE: Record<string, SourceType> = {
  krebs: "news",
  cisa: "cert",
  "recorded-future": "vendor",
  "microsoft-security": "vendor",
  "sans-isc": "research",
  "dark-reading": "news",
  crowdstrike: "vendor",
  "bleeping-computer": "news",
  "hacker-news": "news",
  "help-net-security": "news",
  "techcrunch-security": "news",
  databreaches: "news",
  "cis-advisories": "cert",
  "cert-cc": "cert",
  schneier: "research",
  reversinglabs: "vendor",
  "computer-weekly": "news",
  "cert-eu": "cert",
  "ncsc-uk": "cert",
  // Phase 7.1 additions (SRC-06, SRC-07)
  "paloalto-psirt": "advisory",
  "cisco-psirt": "advisory",
  "fortinet-psirt": "advisory",
  "ivanti-security": "advisory",
  "chrome-releases": "advisory",
  cccs: "cert",
  "jpcert-en": "cert",
  unit42: "vendor",
  talos: "vendor",
  "google-threat-intel": "vendor",
  "eset-research": "vendor",
  sentinellabs: "vendor",
  "check-point-research": "vendor",
  "proofpoint-threat-insight": "vendor",
  "dfir-report": "research",
  "citizen-lab": "research",
  huntress: "vendor",
  sekoia: "vendor",
  "nviso-labs": "vendor",
  // Phase 7.1 D-22 trusted additions (SRC-08)
  "the-record": "news",
  securityweek: "news",
  "project-zero": "research",
  "sophos-xops": "vendor",
  "zscaler-threatlabz": "vendor",
  volexity: "vendor",
  "watchtowr-labs": "vendor",
  "portswigger-research": "vendor",
  // Phase 24 wave A (SRC-16)
  "aws-security-bulletins": "advisory",
  "hkcert": "cert",
  "zdi-advisories": "advisory",
  "nodejs-security": "advisory",
  "splunk-security": "advisory",
  "jenkins-advisories": "advisory",
  "mozilla-security-blog": "vendor",
  "datadog-security-labs": "vendor",
  "trail-of-bits": "research",
  "socket": "vendor",
  "troy-hunt": "research",
  "risky-business": "news",
  "cyberscoop": "news",
  "cybersecurity-dive": "news",
  "industrial-cyber": "news",
  "decipher": "news",
  "bitdefender-labs": "vendor",
  "hudson-rock": "vendor",
  "binarly": "vendor",
  "rapid7-emergent-threats": "vendor",
  "trustedsec": "vendor",
  "quarkslab": "vendor",
  // Phase 24 wave B (SRC-16)
  "cloudflare-security": "vendor",
};

// Feeds whose live probe showed a batch-day flood and so carry maxItems (D-13).
// Plans 07.1-03 and 07.1-06 extend this list as flood feeds are configured.
const FLOOD_FEEDS: string[] = [
  "paloalto-psirt", "cisco-psirt", "fortinet-psirt", "cccs", "sekoia",
  // Phase 24 wave A (SRC-16)
  "aws-security-bulletins", "hkcert", "zdi-advisories", "splunk-security", "cyberscoop", "industrial-cyber",
];

test("D-03 mapping: every source carries exactly the type the table assigns it", () => {
  assert.deepEqual(
    SOURCES.map((s) => s.id).sort(),
    Object.keys(EXPECTED_SOURCE_TYPE).sort(),
    "SOURCES ids must equal the D-03 table's ids"
  );
  for (const source of SOURCES) {
    assert.equal(
      source.sourceType,
      EXPECTED_SOURCE_TYPE[source.id],
      `${source.id}: sourceType drifted from the D-03 table`
    );
  }
});

// A vendor's blog and its advisories are two distinct sources from one publisher
// organisation, so they share a family (Phase 7.1 D-04, D-06; roadmap SC2).
// Tuples are [first id, second id, family slug]; later plans append tuples.
const FAMILY_PAIRS: readonly (readonly [string, string, string])[] = [
  ["unit42", "paloalto-psirt", "palo-alto"],
  ["talos", "cisco-psirt", "cisco"],
  ["google-threat-intel", "chrome-releases", "google"],
  ["recorded-future", "the-record", "recorded-future"],
  ["google-threat-intel", "project-zero", "google"],
];

test("sources from one publisher organisation share one family (Phase 7.1 D-04, D-06)", () => {
  for (const [firstId, secondId, family] of FAMILY_PAIRS) {
    const first = SOURCES.find((s) => s.id === firstId);
    const second = SOURCES.find((s) => s.id === secondId);
    assert.ok(first, `${firstId} must be configured`);
    assert.ok(second, `${secondId} must be configured`);
    assert.equal(first.family, family, `${firstId}: family must be ${family}`);
    assert.equal(second.family, family, `${secondId}: family must be ${family}`);
    assert.notEqual(first.id, second.id);
    assert.notEqual(first.name, second.name, `${firstId} and ${secondId} must keep distinct names`);
    assert.notEqual(first.url, second.url, `${firstId} and ${secondId} must keep distinct urls`);
  }
});

test("every lang is \"en\" (D-11)", () => {
  for (const source of SOURCES) {
    assert.equal(source.lang, "en", `${source.id}: only English sources are active`);
  }
});

test("every family is a lowercase slug (D-04)", () => {
  for (const source of SOURCES) {
    assert.match(source.family, /^[a-z0-9-]+$/, `${source.id}: family "${source.family}" must be a lowercase slug`);
  }
});

test("source names are unique (Phase 9 joins on Article.source)", () => {
  const names = SOURCES.map((s) => s.name);
  assert.equal(new Set(names).size, names.length, "all source names must be unique");
});

test("cert-eu and ncsc-uk are configured as cert sources (D-08)", () => {
  for (const id of ["cert-eu", "ncsc-uk"]) {
    const source = SOURCES.find((s) => s.id === id);
    assert.ok(source, `${id} must be configured`);
    assert.equal(source.sourceType, "cert");
  }
});

test("every url parses as https:", () => {
  for (const source of SOURCES) {
    const parsed = new URL(source.url);
    assert.equal(
      parsed.protocol,
      "https:",
      `${source.id}: url must use https:, got "${parsed.protocol}"`
    );
  }
});

test("no url hostname is an IP literal, loopback/local name, or non-registrable", () => {
  const isIPv4Literal = (hostname: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname);
  const isIPv6Literal = (hostname: string) => hostname.startsWith("[");
  const isLoopbackOrLocalName = (hostname: string) =>
    hostname === "localhost" ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".localdomain");
  const isNonRegistrable = (hostname: string) => !hostname.includes(".");

  for (const source of SOURCES) {
    const { hostname } = new URL(source.url);
    assert.equal(
      isIPv4Literal(hostname),
      false,
      `${source.id}: hostname "${hostname}" must not be an IPv4 literal`
    );
    assert.equal(
      isIPv6Literal(hostname),
      false,
      `${source.id}: hostname "${hostname}" must not be a bracketed IPv6 literal`
    );
    assert.equal(
      isLoopbackOrLocalName(hostname),
      false,
      `${source.id}: hostname "${hostname}" must not be localhost or a .local/.internal/.localdomain suffix`
    );
    assert.equal(
      isNonRegistrable(hostname),
      false,
      `${source.id}: hostname "${hostname}" must contain at least one dot`
    );
  }
});

test("maxItems is set on exactly the flood feeds, each an integer from 1 to 5 (Phase 7.1 D-13)", () => {
  assert.deepEqual(
    SOURCES.filter((s) => s.maxItems !== undefined)
      .map((s) => s.id)
      .sort(),
    [...FLOOD_FEEDS].sort(),
    "maxItems must be set on exactly the flood feeds, and nowhere else"
  );
  for (const source of SOURCES) {
    if (source.maxItems === undefined) continue;
    assert.ok(
      Number.isInteger(source.maxItems) && source.maxItems >= 1 && source.maxItems <= 5,
      `${source.id}: maxItems must be an integer from 1 to 5`
    );
  }
});

test("any maxBodyBytes set on a source is above the 2MB default and at most 10MB", () => {
  for (const source of SOURCES) {
    if (source.maxBodyBytes === undefined) continue;
    assert.ok(
      Number.isInteger(source.maxBodyBytes) &&
        source.maxBodyBytes > 2 * 1024 * 1024 &&
        source.maxBodyBytes <= 10 * 1024 * 1024,
      `${source.id}: maxBodyBytes must be an integer in (2MB, 10MB]`
    );
  }
});

test("any maxItems set on a source is a positive integer", () => {
  for (const source of SOURCES) {
    if (source.maxItems === undefined) continue;
    assert.ok(
      Number.isInteger(source.maxItems) && source.maxItems > 0,
      `${source.id}: maxItems must be a positive integer`
    );
  }
});

// Phase 7.1 D-14: on-topic (keep) and marketing (drop) titles each configured
// titleInclude must separate, copied verbatim from the in-sample evaluation of
// 2026-11-02. Delete a row with the titleInclude it covers.
const TITLE_INCLUDE_CASES: Record<string, { keep: string[]; drop: string[] }> = {
  huntress: {
    keep: [
      "Managed for Malice: How Attackers Turn MDM into Remote Access",
      "Camera Management Software Compromise Leads to Malware Deployment",
      "AI, Scripts, Operator: Inside the ConnectWise Attack",
    ],
    drop: [
      "Reports of SIEM's Death Have Been Greatly Exaggerated",
      "Meet the Huntress Neighborhood Watch Program",
      "Introducing ITDR Lookback: Find Out Who Was in Your Microsoft 365 Tenant Before You Were",
    ],
  },
  sekoia: {
    keep: [
      "PHP2Shell Was Exploited Before the Patch",
      "Sekoia Honeypot Captures an Attack on GenAI Infrastructure",
      "Gotta Breach 'Em All! The Journey Of ShinyHunters",
    ],
    drop: [
      "The Future Of The SOC Is Deployment Freedom",
      "Self-Hosted SOC Platforms Can Keep Pace With Modern Threats",
      "ISOC, AI Agents, And The New Shape Of Security Operations",
    ],
  },
  "eset-research": {
    keep: [
      "Amatera: How the prolific infostealer works and spreads",
      "ESET APT Activity Report Q2 2026–Q3 2026",
      "PHP2Shell: What to know about two critical PHP flaws",
    ],
    drop: [
      "This month in security with Tony Anscombe – October 2026 edition",
      "Lessons from Cybersecurity Black Week",
      "Is the ad a scam? How to tell before you click",
    ],
  },
  // Phase 24 wave A (SRC-16), probe sample of 2026-12-01
  socket: {
    keep: [
      "Risky Biz Podcast: Eliminating Vulnerabilities Without Upgrading Dependencies",
      "13 Malicious NuGet Packages Target .NET Developers With Fake Job Assessments",
      "Optimizely Supply Chain Attack Distributes Malware Across Global Brands",
    ],
    drop: [
      "Introducing Function-Level Reachability for Rust",
      "Introducing Socket Calm: A Syntax Highlighting Theme for VS Code, Vim, and Neovim",
      "Socket Firewall Protection for VS Code and Open VSX Extensions Is Now Generally Available",
    ],
  },
  "troy-hunt": {
    keep: [
      "Weekly Update 532: The HIBP CLI, MZK9-GH0, AI Breach Disclosure Analysis",
      "Here's Why Data Breach Disclosure is so Hard: Lessons from Hundreds of Emails with Hacked Companies",
      "Weekly Update 525: AI Data Breach Hyperbole",
    ],
    drop: [
      "Weekly Update 524: Live From Copenhagen",
      "Weekly Update 523: Live From a Norwegian Fjord",
      "Finally, Payment by Bank Transfer Comes to Have I Been Pwned",
    ],
  },
  "industrial-cyber": {
    keep: [
      "Peninsula Energy cyber incident disrupts Wyoming uranium operations as Osaki Electric prepares staged production restart",
      "ARTEX AI framework automates cyberattacks from reconnaissance to privileged access, Microsoft warns",
      "Booba ransomware spreads from US water treatment plant to local government network, exposing IT/OT network security gap",
    ],
    drop: [
      "ThreatLocker secures FedRAMP Moderate certification for zero trust platform targeting federal agencies",
      "Waterfall, Cloudcomputing and MSF join forces to protect European industrial and critical infrastructure",
      "Marlink names Greg Hyttenrauch CEO, with Erik Ceuppens becoming Chairman of the Board",
    ],
  },
  binarly: {
    keep: [
      "Pre-Auth RCE in Zyxel GS1900 Exploited in the Wild as a Zero-Day",
      "Hidden beneFITs: Bypassing Signature Verification in U-Boot SPL",
      "Binarly Risk Score: A New Approach to Vulnerability Prioritization",
    ],
    drop: [
      "Binarly Transparency Platform v2.8 Features Advanced Image Diffing",
      "Binarly Transparency Platform: A Next-Generation Approach to Reachability Analysis",
      "Cryptographic Algorithms Identification in Java Bytecode",
    ],
  },
  trustedsec: {
    keep: [
      "FastX in a Box: Using Docker to Find Where a Pre-Auth RCE Lived (and How It Died)",
      "Hacking the My Arcade Contra Pocket Player - Part II",
    ],
    drop: [
      "CUI and Export Controls",
      "Trimarc, 18 Months Later at TrustedSec",
      "Accuracy Through Volume of Fire",
    ],
  },
  // Phase 24 wave B (SRC-16), titles copied verbatim from the Vercel sample of 2026-12-01
  "cloudflare-security": {
    keep: [
      "How Cloudflare WAF protects against ruby2shell (CVE-2026-132825)",
      "nginx2root: Five new nginx vulnerabilities, and how Cloudflare protects origins from the worst of them",
      "8 eMudhra certificates are compromised. Here's what you need to know",
    ],
    drop: [
      "The post-quantum future of web privacy",
      "Quad9’s withdrawal from France: A canary in the coal mine",
      "Localizing compliance at scale: Achieving South Korea’s ISMS certification",
    ],
  },
};

test("every titleInclude is anchored, stateless and linear (Phase 7.1 D-14)", () => {
  const hostile = "a ".repeat(50_000) + "x";
  assert.equal(hostile.length, 100_001);
  for (const source of SOURCES) {
    if (source.titleInclude === undefined) continue;
    const re = source.titleInclude;
    assert.ok(re instanceof RegExp, `${source.id}: titleInclude must be a RegExp`);
    assert.ok(re.source.startsWith("^"), `${source.id}: titleInclude must start with ^`);
    assert.equal(re.global, false, `${source.id}: titleInclude must not carry the g flag`);
    assert.equal(re.sticky, false, `${source.id}: titleInclude must not carry the y flag`);
    const t0 = performance.now();
    re.test(hostile);
    const ms = performance.now() - t0;
    assert.ok(ms < 500, `${source.id}: titleInclude took ${ms} ms on a 100,001-character title`);
  }
});

test("every titleInclude keeps its on-topic sample titles and drops its marketing sample titles (Phase 7.1 D-14)", () => {
  assert.deepEqual(
    SOURCES.filter((s) => s.titleInclude !== undefined).map((s) => s.id).sort(),
    Object.keys(TITLE_INCLUDE_CASES).sort(),
    "the ids that set titleInclude must equal the TITLE_INCLUDE_CASES keys"
  );
  for (const [id, cases] of Object.entries(TITLE_INCLUDE_CASES)) {
    const re = SOURCES.find((s) => s.id === id)?.titleInclude;
    assert.ok(re, `${id}: titleInclude must be configured`);
    for (const title of cases.keep) assert.ok(re.test(title), `${id}: must keep "${title}"`);
    for (const title of cases.drop) assert.ok(!re.test(title), `${id}: must drop "${title}"`);
  }
});

// Phase 24 D-07: titleExclude cases, copied verbatim from the probe sample of 2026-12-01. Delete a row with the titleExclude it covers.
const TITLE_EXCLUDE_CASES: Record<string, { keep: string[]; drop: string[] }> = {
  "risky-business": {
    keep: [
      "Risky Bulletin: Hackers breach CIA OSINT system",
      "Between Two Nerds: Learning to love China's hackers",
      "Srsly Risky Biz: America needs homegrown open-weight models",
    ],
    drop: [
      "Sponsored: Using ARTEX to pentest your own infrastructure",
      "Sponsored: ENT on AI agents, the new type of insiders",
      "Sponsored: The evolution of ASD's Essential Eight",
    ],
  },
};

test("every titleExclude is anchored, stateless and linear (Phase 24 D-07)", () => {
  const hostile = "a ".repeat(50_000) + "x";
  assert.equal(hostile.length, 100_001);
  for (const source of SOURCES) {
    if (source.titleExclude === undefined) continue;
    const re = source.titleExclude;
    assert.ok(re instanceof RegExp, `${source.id}: titleExclude must be a RegExp`);
    assert.ok(re.source.startsWith("^"), `${source.id}: titleExclude must start with ^`);
    assert.equal(re.global, false, `${source.id}: titleExclude must not carry the g flag`);
    assert.equal(re.sticky, false, `${source.id}: titleExclude must not carry the y flag`);
    const t0 = performance.now();
    re.test(hostile);
    const ms = performance.now() - t0;
    assert.ok(ms < 500, `${source.id}: titleExclude took ${ms} ms on a 100,001-character title`);
  }
});

test("every titleExclude drops its sample titles and keeps its other sample titles (Phase 24 D-07)", () => {
  assert.deepEqual(
    SOURCES.filter((s) => s.titleExclude !== undefined).map((s) => s.id).sort(),
    Object.keys(TITLE_EXCLUDE_CASES).sort(),
    "the ids that set titleExclude must equal the TITLE_EXCLUDE_CASES keys"
  );
  for (const [id, cases] of Object.entries(TITLE_EXCLUDE_CASES)) {
    const re = SOURCES.find((s) => s.id === id)?.titleExclude;
    assert.ok(re, `${id}: titleExclude must be configured`);
    for (const title of cases.keep) assert.ok(!re.test(title), `${id}: must keep "${title}"`);
    for (const title of cases.drop) assert.ok(re.test(title), `${id}: must drop "${title}"`);
  }
});

// Phase 23 SRC-09: the full registry model.

const POLL_TIERS: readonly PollTier[] = ["P0", "P1", "P2", "P3"];
const PROTOCOLS: readonly FeedProtocol[] = ["rss", "atom", "rdf"];
const LICENCE_POLICIES: readonly LicencePolicy[] = ["snippet-and-link"];
const PRIORITY_RULE: Record<SourceType, number> = {
  advisory: 1,
  cert: 1,
  government: 1,
  research: 2,
  vendor: 2,
  news: 3,
};
const STRING_FIELDS = [
  "publisher",
  "homepage",
  "protocol",
  "region",
  "pollTier",
  "pollTierReason",
  "licencePolicy",
  "verifiedAt",
  "addedAt",
] as const;

/** True for a real `YYYY-MM-DD` calendar date: 2026-02-30 rolls over and fails. */
function isCalendarDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const parsed = new Date(`${text}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text;
}

test("every SRC-09 string field is present and non-empty after trim", () => {
  for (const source of SOURCES) {
    for (const field of STRING_FIELDS) {
      const value = source[field];
      assert.equal(typeof value, "string", `${source.id}: ${field} must be a string`);
      assert.ok(value.trim().length > 0, `${source.id}: ${field} must not be empty or whitespace`);
    }
  }
});

test("every homepage is a clean https URL with a registrable host (T-23-01)", () => {
  for (const source of SOURCES) {
    const parsed = new URL(source.homepage);
    assert.equal(parsed.protocol, "https:", `${source.id}: homepage must use https:`);
    assert.equal(parsed.username, "", `${source.id}: homepage must carry no username`);
    assert.equal(parsed.password, "", `${source.id}: homepage must carry no password`);
    assert.equal(parsed.search, "", `${source.id}: homepage must carry no query`);
    assert.equal(parsed.hash, "", `${source.id}: homepage must carry no fragment`);
    assert.ok(parsed.hostname.includes("."), `${source.id}: homepage host must contain a dot`);
    assert.ok(!/^\d{1,3}(\.\d{1,3}){3}$/.test(parsed.hostname), `${source.id}: homepage host must not be an IPv4 literal`);
    assert.ok(!parsed.hostname.startsWith("["), `${source.id}: homepage host must not be an IPv6 literal`);
    assert.notEqual(source.homepage, source.url, `${source.id}: homepage must not be the feed URL`);
  }
});

test("protocol, pollTier and licencePolicy are union members", () => {
  for (const source of SOURCES) {
    assert.ok(PROTOCOLS.includes(source.protocol), `${source.id}: protocol "${source.protocol}"`);
    assert.ok(POLL_TIERS.includes(source.pollTier), `${source.id}: pollTier "${source.pollTier}"`);
    assert.ok(LICENCE_POLICIES.includes(source.licencePolicy), `${source.id}: licencePolicy "${source.licencePolicy}"`);
  }
});

test("region is global, eu or a two-letter lowercase code", () => {
  for (const source of SOURCES) {
    assert.match(source.region, /^(global|eu|[a-z]{2})$/, `${source.id}: region "${source.region}"`);
  }
});

test("priority is 1 to 3 and follows the source-type rule", () => {
  for (const source of SOURCES) {
    assert.ok([1, 2, 3].includes(source.priority), `${source.id}: priority ${source.priority}`);
    assert.equal(source.priority, PRIORITY_RULE[source.sourceType], `${source.id}: priority drifted from the type rule`);
  }
});

test("trustWeight equals the tier weight, and every source is enabled and redistributable", () => {
  for (const source of SOURCES) {
    assert.equal(source.trustWeight, TIER_WEIGHT[source.tier], `${source.id}: trustWeight`);
    assert.equal(source.enabled, true, `${source.id}: enabled`);
    assert.equal(source.redistribution, true, `${source.id}: redistribution`);
  }
});

test("verifiedAt and addedAt are real calendar dates and addedAt is not after verifiedAt", () => {
  assert.equal(isCalendarDate("2026-02-30"), false, "the date check must reject a rollover date");
  for (const source of SOURCES) {
    assert.ok(isCalendarDate(source.verifiedAt), `${source.id}: verifiedAt "${source.verifiedAt}"`);
    assert.ok(isCalendarDate(source.addedAt), `${source.id}: addedAt "${source.addedAt}"`);
    assert.ok(source.addedAt <= source.verifiedAt, `${source.id}: addedAt is after verifiedAt`);
  }
});

// Phase 24 D-09, D-16: outlets whose items mostly re-report others' disclosures.
const EXPECTED_RELATIONS: Record<string, "rewriter"> = {
  "hacker-news": "rewriter",
  "help-net-security": "rewriter",
  "risky-business": "rewriter",
};

test("exactly the D-16 sources carry relation rewriter", () => {
  assert.deepEqual(
    SOURCES.filter((s) => s.relation !== undefined).map((s) => s.id).sort(),
    Object.keys(EXPECTED_RELATIONS).sort()
  );
  for (const [id, relation] of Object.entries(EXPECTED_RELATIONS)) {
    assert.equal(SOURCES.find((s) => s.id === id)?.relation, relation, id);
  }
});

// Phase 24 D-04: a source added from 2026-12-01 on needs a real robots and terms review date.
const TERMS_FROM = "2026-12-01";
const needsTerms = (s: { addedAt: string }): boolean => s.addedAt >= TERMS_FROM;
const termsOk = (s: { termsCheckedAt?: string }): boolean =>
  typeof s.termsCheckedAt === "string" && isCalendarDate(s.termsCheckedAt) && s.termsCheckedAt >= TERMS_FROM;
/** The invariant: a source that needs a terms review has a valid one. */
const termsInvariantHolds = (s: { addedAt: string; termsCheckedAt?: string }): boolean => !needsTerms(s) || termsOk(s);

test("every source added from 2026-12-01 carries a real termsCheckedAt on or after that date (D-04)", () => {
  assert.equal(termsInvariantHolds(makeSource({ addedAt: "2026-12-01" })), false, "a missing termsCheckedAt must fail");
  assert.equal(termsInvariantHolds(makeSource({ addedAt: "2026-12-01", termsCheckedAt: "2026-02-30" })), false, "a rollover date must fail");
  assert.equal(termsInvariantHolds(makeSource({ addedAt: "2026-12-01", termsCheckedAt: "2026-11-30" })), false, "a date before the rule must fail");
  assert.equal(termsInvariantHolds(makeSource({ addedAt: "2026-12-01", termsCheckedAt: "2026-12-01" })), true);
  assert.equal(termsInvariantHolds(makeSource({ addedAt: "2026-11-30" })), true, "an older source is exempt");
  for (const source of SOURCES) {
    assert.ok(termsInvariantHolds(source), `${source.id}: addedAt ${source.addedAt} needs a termsCheckedAt of ${TERMS_FROM} or later`);
    if (source.termsCheckedAt !== undefined) {
      assert.ok(isCalendarDate(source.termsCheckedAt), `${source.id}: termsCheckedAt "${source.termsCheckedAt}"`);
    }
  }
});

test("the removed-source log has 12 entries and the gap list 13, with ids unique across both and SOURCES", () => {
  assert.equal(REMOVED_SOURCES.length, 12);
  assert.equal(COVERAGE_GAPS.length, 13);
  const ids = [...SOURCES.map((s) => s.id), ...REMOVED_SOURCES.map((r) => r.id), ...COVERAGE_GAPS.map((g) => g.id)];
  assert.equal(new Set(ids).size, ids.length, "a log id equals a live source id or another log id");
  for (const removed of REMOVED_SOURCES) {
    assert.ok(isCalendarDate(removed.removedAt), `${removed.id}: removedAt "${removed.removedAt}"`);
  }
});

test("every removed reason and gap label is non-empty and at most 110 code points", () => {
  const texts: [string, string][] = [
    ...REMOVED_SOURCES.map((r): [string, string] => [`${r.id} reason`, r.reason]),
    ...COVERAGE_GAPS.map((g): [string, string] => [`${g.id} name`, g.name]),
    ...Object.entries(GAP_REASON_LABEL).map(([code, label]): [string, string] => [`gap label ${code}`, label]),
  ];
  for (const [what, text] of texts) {
    assert.ok(text.trim().length > 0, `${what} must not be empty`);
    assert.ok(Array.from(text).length <= 110, `${what} is over 110 code points`);
  }
  for (const removed of REMOVED_SOURCES) assert.ok(removed.name.trim().length > 0, `${removed.id}: name`);
});

test("GAP_REASON_LABEL has exactly the seven reason codes, and every gap uses one", () => {
  assert.deepEqual(
    Object.keys(GAP_REASON_LABEL).sort(),
    ["format-only", "mixed-feed", "no-feed", "non-english", "not-permitted", "unreachable", "volume"]
  );
  for (const gap of COVERAGE_GAPS) {
    assert.ok(gap.reason in GAP_REASON_LABEL, `${gap.id}: reason "${gap.reason}" has no label`);
  }
});

// Phase 24 wave A (SRC-16): the 27 candidates of the plan 24-04 ledger. Each is
// added, a gap or removed, each exactly once (D-03, D-17, D-19).
const WAVE_A_IDS: readonly string[] = [
  "aws-security-bulletins",
  "hkcert",
  "zdi-advisories",
  "nodejs-security",
  "splunk-security",
  "kaspersky-ics-cert",
  "elastic-security-announcements",
  "jenkins-advisories",
  "github-security-blog",
  "mozilla-security-blog",
  "datadog-security-labs",
  "trail-of-bits",
  "socket",
  "troy-hunt",
  "risky-business",
  "cyberscoop",
  "cybersecurity-dive",
  "infosecurity-magazine",
  "industrial-cyber",
  "decipher",
  "bitdefender-labs",
  "hudson-rock",
  "binarly",
  "malware-traffic-analysis",
  "rapid7-emergent-threats",
  "trustedsec",
  "quarkslab",
];

// Phase 24 D-15: existing sources whose robots rules might disallow their feed.
const D15_IDS: readonly string[] = ["cso-online", "graham-cluley", "hackread", "securelist", "the-register-security"];

test("every wave A candidate is added, a gap or a removal, exactly once (D-17)", () => {
  assert.equal(WAVE_A_IDS.length, 27);
  assert.equal(new Set(WAVE_A_IDS).size, WAVE_A_IDS.length, "WAVE_A_IDS has a duplicate");
  for (const id of WAVE_A_IDS) {
    const lists =
      Number(SOURCES.some((s) => s.id === id)) +
      Number(REMOVED_SOURCES.some((r) => r.id === id)) +
      Number(COVERAGE_GAPS.some((g) => g.id === id));
    assert.equal(lists, 1, `${id}: must be in exactly one of SOURCES, REMOVED_SOURCES, COVERAGE_GAPS`);
  }
});

test("each D-15 source is kept, or removed with the not-permitted reason (D-15)", () => {
  for (const id of D15_IDS) {
    const kept = SOURCES.some((s) => s.id === id);
    const removed = REMOVED_SOURCES.find((r) => r.id === id);
    assert.ok(kept !== (removed !== undefined), `${id}: must be in SOURCES or REMOVED_SOURCES, not both and not neither`);
    if (removed) assert.equal(removed.reason, GAP_REASON_LABEL["not-permitted"], `${id}: removal reason`);
  }
});

// Phase 23 D-11: poll tier is the default for the source type, or a measured demotion.

/** Rank of a tier: P0 is 0 (fastest), P3 is 3 (slowest). */
const tierRank = (tier: PollTier): number => POLL_TIERS.indexOf(tier);

// Demotions from the 2026-11-30 feed probe (median days between the newest posting dates),
// one tier at a gap of 7 days or more and two at 28 or more, never below P3.
// Probe evidence is gitignored; this table pins the outcome against silent drift.
const EXPECTED_DEMOTIONS: Record<string, { to: PollTier; gapDays: number }> = {
  "fortinet-psirt": { to: "P1", gapDays: 7.5 },
  "ivanti-security": { to: "P2", gapDays: 28 },
  "jpcert-en": { to: "P2", gapDays: 28 },
  sentinellabs: { to: "P3", gapDays: 8 },
  "proofpoint-threat-insight": { to: "P3", gapDays: 13 },
  "dfir-report": { to: "P3", gapDays: 49 },
  "nviso-labs": { to: "P3", gapDays: 43.5 },
  "project-zero": { to: "P3", gapDays: 17 },
  volexity: { to: "P3", gapDays: 22 },
  "watchtowr-labs": { to: "P3", gapDays: 7 },
  "portswigger-research": { to: "P3", gapDays: 13 },
  // Phase 24 wave A (SRC-16), probe 2026-12-01
  "nodejs-security": { to: "P2", gapDays: 47 },
  "splunk-security": { to: "P1", gapDays: 7 },
  "jenkins-advisories": { to: "P2", gapDays: 28 },
  "mozilla-security-blog": { to: "P3", gapDays: 61.5 },
  "bitdefender-labs": { to: "P3", gapDays: 7.5 },
  "binarly": { to: "P3", gapDays: 16.5 },
};
const DEMOTED_REASON = /^Demoted from (P[0-3]): median gap about (\d+(?:\.\d+)?) days \(probe (\d{4}-\d{2}-\d{2})\)$/;

test("a source on its type's default tier has a reason starting \"Default for\"", () => {
  for (const source of SOURCES) {
    if (source.pollTier !== DEFAULT_POLL_TIER[source.sourceType]) continue;
    assert.ok(source.pollTierReason.startsWith("Default for"), `${source.id}: reason "${source.pollTierReason}"`);
  }
});

test("a demoted source is strictly slower than its default and its reason names the measured gap and probe date", () => {
  for (const source of SOURCES) {
    const def = DEFAULT_POLL_TIER[source.sourceType];
    if (source.pollTier === def) continue;
    assert.ok(tierRank(source.pollTier) > tierRank(def), `${source.id}: ${source.pollTier} is not slower than ${def}`);
    const match = DEMOTED_REASON.exec(source.pollTierReason);
    assert.ok(match, `${source.id}: reason "${source.pollTierReason}" must read "Demoted from P<n>: median gap about <days> days (probe <date>)"`);
    assert.equal(match[1], def, `${source.id}: reason names the wrong default tier`);
    assert.ok(isCalendarDate(match[3]), `${source.id}: probe date "${match[3]}"`);
    const gap = Number(match[2]);
    const steps = gap >= 28 ? 2 : 1;
    assert.ok(gap >= 7, `${source.id}: a gap under 7 days never demotes`);
    assert.equal(
      source.pollTier,
      POLL_TIERS[Math.min(3, tierRank(def) + steps)],
      `${source.id}: tier does not follow the demotion rule for a ${gap} day gap`
    );
  }
});

test("no source is ever promoted above its type's default tier", () => {
  for (const source of SOURCES) {
    assert.ok(
      tierRank(source.pollTier) >= tierRank(DEFAULT_POLL_TIER[source.sourceType]),
      `${source.id}: ${source.pollTier} is faster than the ${source.sourceType} default`
    );
  }
});

test("every pollTierReason is at most 120 code points", () => {
  for (const source of SOURCES) {
    assert.ok(Array.from(source.pollTierReason).length <= 120, `${source.id}: pollTierReason is over 120 code points`);
  }
});

test("the demoted sources are exactly the probe-measured ones, each at its expected tier and gap", () => {
  const demoted = SOURCES.filter((s) => s.pollTier !== DEFAULT_POLL_TIER[s.sourceType]);
  assert.deepEqual(demoted.map((s) => s.id).sort(), Object.keys(EXPECTED_DEMOTIONS).sort());
  for (const source of demoted) {
    const expected = EXPECTED_DEMOTIONS[source.id];
    assert.equal(source.pollTier, expected.to, `${source.id}: pollTier`);
    assert.equal(Number(DEMOTED_REASON.exec(source.pollTierReason)?.[2]), expected.gapDays, `${source.id}: gap in reason`);
  }
});
