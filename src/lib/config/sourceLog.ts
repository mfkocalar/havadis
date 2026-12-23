/**
 * The removed-source log and the coverage-gap list (Phase 23 SRC-09).
 *
 * Both were comment blocks at the end of `sources.ts`. They are typed data now
 * so the /sources page can print them. The `reason` and `GAP_REASON_LABEL`
 * strings are the reader-facing wording (UI-SPEC): plain facts about the
 * feed, no judgement of the publisher, at most 110 code points. The comments
 * above each entry are internal evidence and are never read by any page.
 */

/** A source Havadis once ingested and deliberately dropped. */
export type RemovedSource = {
  id: string;
  name: string;
  /** `YYYY-MM-DD` the source was removed. */
  removedAt: string;
  /** Reader-facing reason, 110 code points or fewer. */
  reason: string;
};

/**
 * Removed in Phase 7.1 D-23, by user decision 2026-11-02 (the evidence is the
 * decision plus the measurements in the comments, with no item audit), and in
 * Phase 24 D-15, where the publisher's robots rules disallow the feed (the
 * evidence is the robots url, the matching rule and the probe date), and in
 * Phase 24 D-11, where a source still failed its look after its one fix, and in
 * Phase 32 D-09, where the set was cut to the 29 feeds the CVE-based product needs.
 */
export const REMOVED_SOURCES: readonly RemovedSource[] = [
  // An all-content technology feed with low security signal (the "brain worm" classifier fix in sections.ts is one symptom); its security-category feed is not added either.
  {
    id: "ars-technica",
    name: "Ars Technica",
    removedAt: "2026-11-02",
    reason: "General technology news with little security coverage.",
  },
  // A preliminary hand classification put about 1 in 15 items on-topic; the rest were listicles, awards, partnerships and essays.
  {
    id: "heimdal",
    name: "Heimdal Security",
    removedAt: "2026-11-02",
    reason: "Most posts were lists, awards and company news rather than security reporting.",
  },
  // Floods with about 10 or more rewrites per day, and served text/html to cloud egress in Phase 5 research.
  {
    id: "gbhackers",
    name: "GBHackers",
    removedAt: "2026-11-02",
    reason: "Published many rewrites of other outlets' stories every day.",
  },
  // A company marketing blog.
  {
    id: "upguard-breaches",
    name: "UpGuard Breaches",
    removedAt: "2026-11-02",
    reason: "Mostly company marketing rather than breach reporting.",
  },
  // A company marketing blog.
  {
    id: "bishop-fox",
    name: "Bishop Fox",
    removedAt: "2026-11-02",
    reason: "Mostly company marketing rather than security news.",
  },
  // Policy, not security news.
  {
    id: "eff",
    name: "EFF Updates",
    removedAt: "2026-11-02",
    reason: "Covers digital rights and policy more than security news.",
  },
  // Policy, not security news; it was the only government-type source, so that type is unused for now (UNUSED_SOURCE_TYPES in sources.test.ts).
  {
    id: "nist-cybersecurity",
    name: "NIST Cybersecurity Insights",
    removedAt: "2026-11-02",
    reason: "Covers policy more than security news.",
  },
  // robots.txt https://www.csoonline.com/robots.txt, * group: Disallow: /feed/ matches /feed/ (probe 2026-12-01, D-15).
  {
    id: "cso-online",
    name: "CSO Online",
    removedAt: "2026-12-01",
    reason: "The publisher's robots rules or terms do not allow reading its feed.",
  },
  // robots.txt https://grahamcluley.com/robots.txt, * group: Disallow: /feed/ matches /feed/ (probe 2026-12-01, D-15).
  {
    id: "graham-cluley",
    name: "Graham Cluley",
    removedAt: "2026-12-01",
    reason: "The publisher's robots rules or terms do not allow reading its feed.",
  },
  // robots.txt https://hackread.com/robots.txt, * group: Disallow: /*feed* matches /feed/ (probe 2026-12-01, D-15).
  {
    id: "hackread",
    name: "Hackread",
    removedAt: "2026-12-01",
    reason: "The publisher's robots rules or terms do not allow reading its feed.",
  },
  // robots.txt https://securelist.com/robots.txt, * group: Disallow: */feed matches /feed/ (probe 2026-12-01, D-15).
  {
    id: "securelist",
    name: "Securelist",
    removedAt: "2026-12-01",
    reason: "The publisher's robots rules or terms do not allow reading its feed.",
  },
  // robots.txt https://api.theregister.com/robots.txt, * group: Disallow: / matches /api/v1/article?orderBy=published&site_id=2&remapper=rss&query=tag:security (probe 2026-12-01, D-15).
  {
    id: "the-register-security",
    name: "The Register Security",
    removedAt: "2026-12-01",
    reason: "The publisher's robots rules or terms do not allow reading its feed.",
  },
  // Phase 24 D-11 (closing look 2026-12-03T21:10:04Z, plan 24-10): still Backing off ("Timed out. Next try Dec 3, 21:17 UTC.") after its one fix attempt (24-09, transient, no change); the 24 h wait was waived by the user, so the look came 27 min after wave B went live. Probe 2026-12-01 had read 1,319,237 bytes. Reversible by re-adding.
  {
    id: "anyrun",
    name: "ANY.RUN Malware Analysis",
    removedAt: "2026-12-03",
    reason: "The feed timed out when Havadis servers tried to read it.",
  },
  // Phase 32 SRC-22 (D-09, D-10): the cut from 80 to the 29 feeds the CVE-based product needs. Groups in D-10 order: advisory feeds, CERT overlap, regional CERTs, dropped news, recorded-future, other blogs; each in its former registry order.
  {
    id: "paloalto-psirt",
    name: "Palo Alto Security Advisories",
    removedAt: "2026-12-23",
    reason: "CVE records on Vendor Advisories now cover this vendor's advisories.",
  },
  {
    id: "cisco-psirt",
    name: "Cisco Security Advisories",
    removedAt: "2026-12-23",
    reason: "CVE records on Vendor Advisories now cover this vendor's advisories.",
  },
  {
    id: "fortinet-psirt",
    name: "Fortinet Security Advisories",
    removedAt: "2026-12-23",
    reason: "CVE records on Vendor Advisories now cover this vendor's advisories.",
  },
  {
    id: "ivanti-security",
    name: "Ivanti Security Advisories",
    removedAt: "2026-12-23",
    reason: "CVE records on Vendor Advisories now cover this vendor's advisories.",
  },
  {
    id: "chrome-releases",
    name: "Chrome Releases",
    removedAt: "2026-12-23",
    reason: "CVE records on Vendor Advisories now cover this vendor's advisories.",
  },
  {
    id: "aws-security-bulletins",
    name: "AWS Security Bulletins",
    removedAt: "2026-12-23",
    reason: "CVE records on Vendor Advisories now cover this vendor's advisories.",
  },
  {
    id: "zdi-advisories",
    name: "Zero Day Initiative Published Advisories",
    removedAt: "2026-12-23",
    reason: "CVE records on Vendor Advisories now cover this vendor's advisories.",
  },
  {
    id: "nodejs-security",
    name: "Node.js Security Releases",
    removedAt: "2026-12-23",
    reason: "CVE records on Vendor Advisories now cover this vendor's advisories.",
  },
  {
    id: "splunk-security",
    name: "Splunk Security Advisories",
    removedAt: "2026-12-23",
    reason: "CVE records on Vendor Advisories now cover this vendor's advisories.",
  },
  {
    id: "jenkins-advisories",
    name: "Jenkins Security Advisories",
    removedAt: "2026-12-23",
    reason: "CVE records on Vendor Advisories now cover this vendor's advisories.",
  },
  {
    id: "gitlab-patch-releases",
    name: "GitLab Patch Releases",
    removedAt: "2026-12-23",
    reason: "CVE records on Vendor Advisories now cover this vendor's advisories.",
  },
  {
    id: "siemens-productcert",
    name: "Siemens ProductCERT Advisories",
    removedAt: "2026-12-23",
    reason: "CVE records on Vendor Advisories now cover this vendor's advisories.",
  },
  {
    id: "cis-advisories",
    name: "CIS Advisories",
    removedAt: "2026-12-23",
    reason: "Overlaps the CVE records now on Vendor Advisories.",
  },
  {
    id: "cert-cc",
    name: "CERT/CC Vulnerability Notes",
    removedAt: "2026-12-23",
    reason: "Overlaps the CVE records now on Vendor Advisories.",
  },
  {
    id: "jpcert-en",
    name: "JPCERT/CC",
    removedAt: "2026-12-23",
    reason: "Regional advisories outside the core coverage.",
  },
  {
    id: "hkcert",
    name: "HKCERT Security Bulletins",
    removedAt: "2026-12-23",
    reason: "Regional advisories outside the core coverage.",
  },
  {
    id: "techcrunch-security",
    name: "TechCrunch Security",
    removedAt: "2026-12-23",
    reason: "Lower triage value, or duplicates the kept news feeds.",
  },
  {
    id: "databreaches",
    name: "DataBreaches.net",
    removedAt: "2026-12-23",
    reason: "Lower triage value, or duplicates the kept news feeds.",
  },
  {
    id: "computer-weekly",
    name: "Computer Weekly Security",
    removedAt: "2026-12-23",
    reason: "Lower triage value, or duplicates the kept news feeds.",
  },
  {
    id: "cybersecurity-dive",
    name: "Cybersecurity Dive",
    removedAt: "2026-12-23",
    reason: "Lower triage value, or duplicates the kept news feeds.",
  },
  {
    id: "industrial-cyber",
    name: "Industrial Cyber",
    removedAt: "2026-12-23",
    reason: "Lower triage value, or duplicates the kept news feeds.",
  },
  {
    id: "decipher",
    name: "Decipher",
    removedAt: "2026-12-23",
    reason: "Lower triage value, or duplicates the kept news feeds.",
  },
  {
    id: "recorded-future",
    name: "Recorded Future",
    removedAt: "2026-12-23",
    reason: "Same publisher family as The Record, which stays.",
  },
  {
    id: "crowdstrike",
    name: "CrowdStrike Blog",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "schneier",
    name: "Schneier on Security",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "reversinglabs",
    name: "ReversingLabs",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "proofpoint-threat-insight",
    name: "Proofpoint Threat Insight",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "sekoia",
    name: "Sekoia Blog",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "nviso-labs",
    name: "NVISO Labs",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "sophos-xops",
    name: "Sophos X-Ops",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "zscaler-threatlabz",
    name: "Zscaler ThreatLabz",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "portswigger-research",
    name: "PortSwigger Research",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "mozilla-security-blog",
    name: "Mozilla Security Blog",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "datadog-security-labs",
    name: "Datadog Security Labs",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "trail-of-bits",
    name: "Trail of Bits Blog",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "socket",
    name: "Socket Blog",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "troy-hunt",
    name: "Troy Hunt",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "bitdefender-labs",
    name: "Bitdefender Labs",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "hudson-rock",
    name: "Infostealers by Hudson Rock",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "binarly",
    name: "Binarly Research Blog",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "trustedsec",
    name: "TrustedSec Blog",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "quarkslab",
    name: "Quarkslab Blog",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "cloudflare-security",
    name: "Cloudflare Blog: Security",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "tenable-blog",
    name: "Tenable Blog",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "qualys",
    name: "Qualys Vulnerabilities and Threat Research",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "wiz",
    name: "Wiz Blog",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "malwarebytes",
    name: "Malwarebytes Blog",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "jfrog",
    name: "JFrog Security Research",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "push-security",
    name: "Push Security Blog",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "censys",
    name: "Censys Blog",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  {
    id: "intel-471",
    name: "Intel 471 Blog",
    removedAt: "2026-12-23",
    reason: "Product or marketing weight, or overlaps the kept research set.",
  },
  // Phase 32 D-21 swap: a candidate that passed its probe replaces one kept feed, in the order risky-business, citizen-lab, dfir-report.
  {
    id: "risky-business",
    name: "Risky Business News",
    removedAt: "2026-12-23",
    reason: "Replaced by VulnCheck in the Phase 32 source swap.",
  },
  {
    id: "citizen-lab",
    name: "Citizen Lab",
    removedAt: "2026-12-23",
    reason: "Replaced by GreyNoise in the Phase 32 source swap.",
  },
];

/** Why a feed is not configured; the page prints `GAP_REASON_LABEL[code]`. */
export type GapReason = "no-feed" | "format-only" | "volume" | "unreachable" | "non-english" | "mixed-feed" | "not-permitted" | "not-in-cve";

/** A source Havadis wants to cover and could not (Phase 7.1 SRC-06, SRC-07; D-08 to D-10, D-22): never scraped. Phase 32 also lists two kinds of vendor advisory that CVE records miss. */
export type CoverageGap = {
  id: string;
  name: string;
  reason: GapReason;
};

/**
 * Exhaustive `Record` keyed by `GapReason`: a new code without a label is a
 * compile error (same pattern as `SOURCE_TYPE_LABEL`).
 */
export const GAP_REASON_LABEL: Record<GapReason, string> = {
  "no-feed": "No first-party feed could be verified.",
  "format-only": "Only offered as JSON, CSAF or HTML, which Havadis does not read.",
  volume: "The feed is too large to read safely.",
  unreachable: "The feed could not be reached reliably from Havadis servers.",
  "non-english": "No English feed.",
  "mixed-feed": "Mixed feed with no way to keep only security items.",
  "not-permitted": "The publisher's robots rules or terms do not allow reading its feed.",
  "not-in-cve": "CVE records do not carry it: the CVE names no vendor, or another vendor.",
};

export const COVERAGE_GAPS: readonly CoverageGap[] = [
  // MSRC (api.msrc.microsoft.com update-guide RSS): volume. Per-CVE only, 3,014,250 bytes against the 2 MB cap, 1,411 items on Patch Tuesday 2026-10-13, no per-release feed (D-11; user decision in Plan 07.1-01).
  { id: "msrc", name: "Microsoft MSRC", reason: "volume" },
  // Citrix/NetScaler (support.citrix.com security-bulletin feed paths): no feed. Every path serves the same HTML app shell.
  { id: "citrix-netscaler", name: "Citrix NetScaler", reason: "no-feed" },
  // Broadcom/VMware (support.broadcom.com security-advisory RSS, 404): JSON/CSAF/HTML only. A JSON feed exists; JSON readers are a deferred idea.
  { id: "broadcom-vmware", name: "Broadcom VMware", reason: "format-only" },
  // Android Security Bulletin (source.android.com bulletin feed paths, 404): no feed. None found; the bulletin is HTML only.
  { id: "android-security-bulletin", name: "Android Security Bulletin", reason: "no-feed" },
  // hibp-breaches (Have I Been Pwned latest breaches, https://feeds.feedburner.com/HaveIBeenPwnedLatestBreaches): no feed. The FeedBurner feed answers 200 (19,924 bytes, 20 items) but haveibeenpwned.com does not link it; the site advertises its own /feed/breaches/ instead, so D-09 fails and no substitute is added (D-22)
  { id: "hibp-breaches", name: "Have I Been Pwned", reason: "no-feed" },
  // akamai (Akamai blog, http://feeds.feedburner.com/akamai/blog, https form tried): no feed. The FeedBurner feed answers 200 (599,379 bytes, 1,179 items) but akamai.com answers 403 to the crawler's User-Agent, so no first-party page linking that feed could be found and D-09 is not established (D-22)
  { id: "akamai", name: "Akamai", reason: "no-feed" },
  // Apple Security Releases (support.apple.com security-updates RSS): probe failure from Netlify. HTTP 429 (text/html) from Netlify egress on 2026-11-02, no first-party feed body seen; the laptop also got 429 on three attempts, so the feed's existence is unconfirmed (RESEARCH A3). The developer.apple.com releases feed is OS release notes, not security advisories, and is not used.
  { id: "apple-security", name: "Apple Security Releases", reason: "unreachable" },
  // ACSC (cyber.gov.au alerts and advisories RSS, three URLs): probe failure from Netlify. All three candidates (/about-us/view-all-content/alerts-and-advisories/rss, /rss/advisories, /rss/alerts) timed out at the 8 s per-source budget with no response from Netlify egress on 2026-11-02; the laptop connection also failed (RESEARCH A4). No dates were seen, so no AEST/AEDT parsing was added.
  { id: "acsc", name: "ACSC", reason: "unreachable" },
  // Phase 24 wave A gaps (SRC-16), probe and robots checks of 2026-12-01.
  // kaspersky-ics-cert (https://ics-cert.kaspersky.com/feed-advisories/): not permitted. robots.txt * group: Disallow: */feed matches /feed-advisories/ (D-04); the body also fails to parse ("Invalid character in entity name").
  { id: "kaspersky-ics-cert", name: "Kaspersky ICS CERT", reason: "not-permitted" },
  // elastic-security-announcements (https://discuss.elastic.co/c/announcements/security-announcements/31.rss): not permitted. robots.txt * group: Disallow: /c/*.rss matches the feed path (D-04).
  { id: "elastic-security-announcements", name: "Elastic Security Announcements", reason: "not-permitted" },
  // github-security-blog (https://github.blog/security/feed/): no feed. The feed redirects to blog.github.com, which the validated redirect refuses; D-02 needs the final hop on the publisher's own host, so a gap with no re-probe (D-19).
  { id: "github-security-blog", name: "GitHub Security Blog", reason: "no-feed" },
  // infosecurity-magazine (https://www.infosecurity-magazine.com/rss/news/): not permitted. The terms ban systematic retrieval of Content to compile a collection, database or directory (D-04); kept a gap by user decision 2026-12-01.
  { id: "infosecurity-magazine", name: "Infosecurity Magazine", reason: "not-permitted" },
  // malware-traffic-analysis (https://www.malware-traffic-analysis.net/blog-entries.rss): no feed. rss-parser rejects the body ("Unexpected close tag"), so no dated item can be read (D-02).
  { id: "malware-traffic-analysis", name: "Malware-Traffic-Analysis.net", reason: "no-feed" },
  // Phase 24 wave B gaps (SRC-16), probe and robots checks of 2026-12-01.
  // group-ib (https://www.group-ib.com/feed/blogfeed/): not permitted. robots.txt * group: Disallow: */feed matches /feed/blogfeed/ (D-04).
  { id: "group-ib", name: "Group-IB", reason: "not-permitted" },
  // silent-push (https://www.silentpush.com/feed/): not permitted. The terms say "You must not employ scraping or similar techniques to aggregate, repurpose, republish or otherwise make use of any content" (D-04).
  { id: "silent-push", name: "Silent Push", reason: "not-permitted" },
  // wordfence (https://www.wordfence.com/blog/feed/): volume. The Vercel probe body was 4,140,909 bytes, over the 3,670,016-byte (3.5 MiB) D-14 ceiling, so the 4 MiB cap leaves no headroom (D-06, D-14).
  { id: "wordfence", name: "Wordfence", reason: "volume" },
  // elastic-security-labs (https://www.elastic.co/security-labs/rss/feed.xml): volume. 8.4 MB, re-downloaded uncached on every crawl (D-05 cut; not probed).
  { id: "elastic-security-labs", name: "Elastic Security Labs", reason: "volume" },
  // wired-security (https://www.wired.com/feed/category/security/latest/rss): mixed feed. Metered paywall, mixed with consumer and politics stories (D-05 cut; not probed).
  { id: "wired-security", name: "WIRED Security", reason: "mixed-feed" },
  // rapid7-blog (https://www.rapid7.com/rss.xml): mixed feed. rapid7-emergent-threats already carries its security posts through a tag feed (D-05 cut; not probed).
  { id: "rapid7-blog", name: "Rapid7 Blog", reason: "mixed-feed" },
  // Phase 32 D-21 swap candidate 3 (shadowserver, https://www.shadowserver.org/): no feed. Probes of 2026-12-23: /feed/, /rss.xml, /news/feed/, /news-insights/feed/, /blog/rss.xml and /what-we-do/network-reporting/feed/ all answer 404 (text/html), and the home page links no feed (RESEARCH A8). Its swap partner dfir-report stays enabled.
  { id: "shadowserver", name: "Shadowserver", reason: "no-feed" },
  // Phase 32 accepted gaps, from the 14-day comparison of the 12 advisory feeds with cvelistV5 (2026-12-09 to 2026-12-23; not production evidence; maintainer decision 2026-12-23, plan 32-09). Both follow from retiring the per-vendor feeds.
  // A: the GitLab Critical Patch Release of 2026-12-15. Its only CVE, CVE-2026-151084 (ExifTool), was assigned by CPANSec and names no vendor, so the row sits under Unmapped.
  { id: "gitlab-unnamed-cve-patches", name: "GitLab patches whose only CVE names no vendor", reason: "not-in-cve" },
  // B: vendor impact notices for third-party CVEs: 14 of the 15 first-party advisories in the window with no CVE under the publisher's key (Palo Alto 4, Cisco 3, AWS 2, Siemens 4, Fortinet 1). The CVE shows under its owner; the statement that this vendor is affected is lost.
  { id: "vendor-impact-notices", name: "Vendor notices about third-party CVEs", reason: "not-in-cve" },
];
