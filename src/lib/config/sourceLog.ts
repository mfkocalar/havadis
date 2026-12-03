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
 * Phase 24 D-11, where a source still failed its look after its one fix.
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
];

/** Why a feed is not configured; the page prints `GAP_REASON_LABEL[code]`. */
export type GapReason = "no-feed" | "format-only" | "volume" | "unreachable" | "non-english" | "mixed-feed" | "not-permitted";

/** A source Havadis wants to cover and could not (Phase 7.1 SRC-06, SRC-07; D-08 to D-10, D-22): never scraped. */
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
];
