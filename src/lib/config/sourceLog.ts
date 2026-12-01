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
 * Removed in Phase 7.1 D-23, by user decision 2026-11-02. The evidence is the
 * decision plus the measurements in the comments, with no item audit.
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
];
