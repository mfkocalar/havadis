import type { PollTier, SourceConfig, SourceType } from "../types.ts";
import { TIER_WEIGHT } from "./ranking.ts";

/**
 * Default poll tier per source type (Phase 23 D-11): the sources that publish
 * out-of-band alerts are polled fastest, vendor and research blogs slowest. A
 * measured slow posting gap can demote an entry below this default, never
 * above it; the entry then sets `pollTier` and `pollTierReason` itself.
 */
export const DEFAULT_POLL_TIER: Record<SourceType, PollTier> = {
  cert: "P0",
  advisory: "P0",
  government: "P0",
  news: "P1",
  vendor: "P2",
  research: "P2",
};

/** Editorial priority by source type (internal only, D-02): 1 is highest. */
const PRIORITY_BY_TYPE: Record<SourceType, 1 | 2 | 3> = {
  cert: 1,
  advisory: 1,
  government: 1,
  research: 2,
  vendor: 2,
  news: 3,
};

type DefaultedKey =
  | "enabled"
  | "priority"
  | "trustWeight"
  | "licencePolicy"
  | "redistribution"
  | "pollTier"
  | "pollTierReason";

/** A registry entry as authored: the defaulted SRC-09 fields are optional. */
export type SourceInput = Omit<SourceConfig, DefaultedKey> & Partial<Pick<SourceConfig, DefaultedKey>>;

/**
 * Builds a complete `SourceConfig`: fills enabled, licence policy,
 * redistribution, trust weight, priority and poll tier from the entry's tier
 * and source type, only where the entry does not set them. The return type is
 * the full `SourceConfig`, so `tsc` rejects an entry missing a required field.
 */
export function defineSource(input: SourceInput): SourceConfig {
  return {
    enabled: true,
    licencePolicy: "snippet-and-link",
    redistribution: true,
    trustWeight: TIER_WEIGHT[input.tier],
    priority: PRIORITY_BY_TYPE[input.sourceType],
    pollTier: DEFAULT_POLL_TIER[input.sourceType],
    pollTierReason: `Default for ${input.sourceType} sources (D-11)`,
    ...input,
  };
}

/**
 * The complete list of ingestion sources (PROJECT.md's table of 13,
 * 14 live-verified additions, and the two English EU CERT feeds from Phase 5;
 * the Phase 7.1 vendor advisories, threat-research labs, English national
 * CERTs and D-22 trusted additions sit at the end of the array; the D-23
 * removals and the coverage gaps are data in `sourceLog.ts`).
 * Phase 1 wired the first entry (Krebs on Security, per CONTEXT.md D-01);
 * Plan 02-01 added the second (CISA Alerts) to prove the multi-source
 * fan-out end to end; Plan 02-02 appended the remaining eleven, completing
 * all six SourceTier values.
 *
 * Every entry carries a required `sourceType`, `lang` and `family`
 * (Phase 5 D-01, D-04, D-11): the type is one of news, research, vendor, cert,
 * government or advisory; `lang` is "en" because only English sources are active; and
 * `family` is a lowercase publisher-organisation slug for Phase 9's
 * corroboration count.
 *
 * Three entries below intentionally use a URL that diverges from
 * PROJECT.md's literal table — see each entry's own comment for why. All
 * other entries use PROJECT.md's URL verbatim.
 *
 * Several sources here legitimately contribute zero articles at any given
 * moment because their newest item is currently outside the lookback window
 * for their source type (RESEARCH.md Pitfall 4) — different publishers post
 * at genuinely different cadences. A quiet source and a broken source look
 * identical by design (CONTEXT.md D-05); do not treat a source with zero
 * contributed articles as evidence of a fetch bug without checking its feed
 * directly.
 */
export const SOURCES: SourceConfig[] = [
  defineSource({
    id: "krebs",
    name: "Krebs on Security",
    tier: "Security Research",
    sourceType: "news",
    lang: "en",
    publisher: "Krebs on Security",
    homepage: "https://krebsonsecurity.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-09-18",
    verifiedAt: "2026-09-27",
    family: "krebs",
    url: "https://krebsonsecurity.com/feed/",
    // Krebs's bare /feed path serves genuinely valid RSS under
    // `text/html; charset=UTF-8` (confirmed live 2026-09-27, and the exact
    // case `fetchSource.ts`'s `allowContentType` opt-in was built for —
    // see its comment). This entry never set the flag, so Krebs has been
    // silently dropped by the content-type gate since Phase 2; this fixes it.
    allowContentType: "html",
  }),
  // CISA's PROJECT.md URL returns 200 (no redirect) at 427,927 bytes, well
  // under the 2MB body cap — wired in as-is. CISA's <pubDate> uses a
  // 2-digit RFC822 year (e.g. "Fri, 18 Sep 26 12:00:00 +0000"); this was
  // live-verified this session to parse correctly to a valid isoDate via
  // the installed rss-parser@3.13.0 for all 30 items, so the known unknown
  // flagged in 01-CONTEXT.md is closed with a no-op — no date-handling
  // code is added for this (RESEARCH.md Pitfall 3).
  defineSource({
    id: "cisa",
    name: "CISA Alerts",
    tier: "Government",
    sourceType: "cert",
    lang: "en",
    publisher: "Cybersecurity and Infrastructure Security Agency (CISA)",
    homepage: "https://www.cisa.gov/",
    protocol: "rss",
    region: "us",
    addedAt: "2026-09-22",
    verifiedAt: "2026-10-24",
    family: "cisa",
    url: "https://www.cisa.gov/cybersecurity-advisories/all.xml",
    // Live probe 2026-10-24: 5,696,987 bytes (up to 7,597,640 seen in a
    // build) for 30 items, ~185KB each because every item now carries the
    // full advisory text; 22 items inside the 72h window. Over the shared
    // 2MB cap it errored on every crawl and contributed nothing. The smaller
    // CISA feeds do not replace it (alerts.xml: 2 items in 72h). Above 2MB
    // Next cannot cache the body, so it is downloaded on every crawl
    // (~0.25s from a residential link).
    maxBodyBytes: 10 * 1024 * 1024,
  }),
  // PROJECT.md's trailing-slash form (`.../feed/`) 301-redirects to this
  // no-trailing-slash URL. Configured post-redirect for the same reason the
  // Krebs comment above gives: Next's Data Cache only stores 200 responses,
  // so the pre-redirect URL would re-incur an uncached redirect hop on every
  // revalidation cycle forever (RESEARCH.md Pitfall 2).
  defineSource({
    id: "recorded-future",
    name: "Recorded Future",
    tier: "Security Research",
    sourceType: "vendor",
    lang: "en",
    publisher: "Recorded Future",
    homepage: "https://www.recordedfuture.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-09-22",
    verifiedAt: "2026-09-22",
    family: "recorded-future",
    url: "https://www.recordedfuture.com/feed",
  }),
  defineSource({
    id: "microsoft-security",
    name: "Microsoft Security Blog",
    tier: "Security Research",
    sourceType: "vendor",
    lang: "en",
    publisher: "Microsoft",
    homepage: "https://www.microsoft.com/en-us/security/blog/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-09-22",
    verifiedAt: "2026-09-22",
    family: "microsoft",
    url: "https://www.microsoft.com/en-us/security/blog/feed/",
  }),
  // PROJECT.md lists SANS ISC's daily-podcast archive feed
  // (`dailypodcast.xml`), which RESEARCH.md Pitfall 1 measured live at
  // 5,721,795 bytes — roughly 2.7x over fetchSource.ts's MAX_BODY_BYTES.
  // Wired as-is it would resolve to the error variant on every revalidation
  // cycle forever, contributing zero articles and looking identical to a
  // dead source (CONTEXT.md D-05). This rolling feed was verified at
  // 47,453 bytes, text/xml, with valid isoDate items. Do not raise
  // MAX_BODY_BYTES to accommodate the archive feed instead: that value
  // tracks Vercel's documented Data Cache per-entry item limit, so raising
  // it would move the failure from a clean per-source error to an
  // uncacheable fetch.
  defineSource({
    id: "sans-isc",
    name: "SANS ISC",
    tier: "Enterprise Security",
    sourceType: "research",
    lang: "en",
    publisher: "SANS Internet Storm Center",
    homepage: "https://isc.sans.edu/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-09-22",
    verifiedAt: "2026-09-22",
    family: "sans",
    url: "https://isc.sans.edu/rssfeed_full.xml",
  }),
  defineSource({
    id: "dark-reading",
    name: "Dark Reading",
    tier: "Enterprise Security",
    sourceType: "news",
    lang: "en",
    publisher: "Dark Reading",
    homepage: "https://www.darkreading.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-09-22",
    verifiedAt: "2026-09-22",
    family: "dark-reading",
    url: "https://www.darkreading.com/rss.xml",
  }),
  // PROJECT.md's URL redirects twice (trailing slash dropped, then a
  // locale prefix added) before reaching 200. Configured at the final hop,
  // for the same pre-redirect-URL reason as Krebs and Recorded Future above.
  defineSource({
    id: "crowdstrike",
    name: "CrowdStrike Blog",
    tier: "Enterprise Security",
    sourceType: "vendor",
    lang: "en",
    publisher: "CrowdStrike",
    homepage: "https://www.crowdstrike.com/en-us/blog/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-09-22",
    verifiedAt: "2026-09-22",
    family: "crowdstrike",
    url: "https://www.crowdstrike.com/en-us/blog/feed",
  }),
  defineSource({
    id: "bleeping-computer",
    name: "Bleeping Computer",
    tier: "Threat Intelligence",
    sourceType: "news",
    lang: "en",
    publisher: "Bleeping Computer",
    homepage: "https://www.bleepingcomputer.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-09-22",
    verifiedAt: "2026-09-22",
    family: "bleeping-computer",
    url: "https://www.bleepingcomputer.com/feed/",
  }),
  defineSource({
    id: "hacker-news",
    name: "The Hacker News",
    tier: "Threat Intelligence",
    sourceType: "news",
    lang: "en",
    publisher: "The Hacker News",
    homepage: "https://thehackernews.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-09-22",
    verifiedAt: "2026-09-22",
    family: "hacker-news",
    url: "https://feeds.feedburner.com/TheHackersNews",
    relation: "rewriter", // D-16: a high share of items re-report vendor disclosures and other outlets' stories (borderline mark, D-16)
  }),
  defineSource({
    id: "help-net-security",
    name: "Help Net Security",
    tier: "Threat Intelligence",
    sourceType: "news",
    lang: "en",
    publisher: "Help Net Security",
    homepage: "https://www.helpnetsecurity.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-09-22",
    verifiedAt: "2026-09-22",
    family: "help-net-security",
    url: "https://www.helpnetsecurity.com/feed/",
    relation: "rewriter", // D-16: most items are summaries of vendor reports, releases and other outlets' news
  }),
  defineSource({
    id: "techcrunch-security",
    name: "TechCrunch Security",
    tier: "Tech & General",
    sourceType: "news",
    lang: "en",
    publisher: "TechCrunch",
    homepage: "https://techcrunch.com/category/security/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-09-22",
    verifiedAt: "2026-09-22",
    family: "techcrunch",
    url: "https://techcrunch.com/category/security/feed/",
  }),
  // Sources 14-27 were added 2026-10-02 after a live probe of a candidate
  // list (HavadisBot UA, 8s budget, 2MB cap): each returned 200 with valid
  // XML and published within the prior 24h. URLs are configured at the
  // final redirect hop (Pitfall 2 above); Schneier's legacy `atom.xml`
  // redirects to `/feed/atom/`, and Graham Cluley, Hackread and
  // databreaches.net drop their `www.` prefix.
  defineSource({
    id: "databreaches",
    name: "DataBreaches.net",
    tier: "Threat Intelligence",
    sourceType: "news",
    lang: "en",
    family: "databreaches",
    url: "https://databreaches.net/feed/",
    publisher: "DataBreaches.net",
    homepage: "https://databreaches.net/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-10-02",
    verifiedAt: "2026-10-02",
  }),
  defineSource({
    id: "cis-advisories",
    name: "CIS Advisories",
    tier: "Government",
    sourceType: "cert",
    lang: "en",
    family: "cis",
    url: "https://www.cisecurity.org/feed/advisories",
    publisher: "Center for Internet Security (CIS)",
    homepage: "https://www.cisecurity.org/",
    protocol: "rss",
    region: "us",
    addedAt: "2026-10-02",
    verifiedAt: "2026-10-02",
  }),
  defineSource({
    id: "cert-cc",
    name: "CERT/CC Vulnerability Notes",
    tier: "Government",
    sourceType: "cert",
    lang: "en",
    family: "cert-cc",
    url: "https://www.kb.cert.org/vulfeed/",
    publisher: "CERT Coordination Center (CERT/CC)",
    homepage: "https://kb.cert.org/vuls/",
    protocol: "atom",
    region: "us",
    addedAt: "2026-10-02",
    verifiedAt: "2026-10-02",
  }),
  defineSource({
    id: "schneier",
    name: "Schneier on Security",
    tier: "Security Research",
    sourceType: "research",
    lang: "en",
    family: "schneier",
    url: "https://www.schneier.com/feed/atom/",
    publisher: "Bruce Schneier",
    homepage: "https://www.schneier.com/",
    protocol: "atom",
    region: "global",
    addedAt: "2026-10-02",
    verifiedAt: "2026-10-02",
  }),
  defineSource({
    id: "reversinglabs",
    name: "ReversingLabs",
    tier: "Security Research",
    sourceType: "vendor",
    lang: "en",
    family: "reversinglabs",
    url: "https://www.reversinglabs.com/blog/rss.xml",
    publisher: "ReversingLabs",
    homepage: "https://www.reversinglabs.com/blog",
    protocol: "rss",
    region: "global",
    addedAt: "2026-10-02",
    verifiedAt: "2026-10-02",
  }),
  defineSource({
    id: "computer-weekly",
    name: "Computer Weekly Security",
    tier: "Executive News",
    sourceType: "news",
    lang: "en",
    family: "computer-weekly",
    url: "https://www.computerweekly.com/rss/IT-security.xml",
    publisher: "Computer Weekly",
    homepage: "https://www.computerweekly.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-10-02",
    verifiedAt: "2026-10-02",
  }),
  // CERT-EU Security Advisories, probed 2026-10-04 from a laptop: 200,
  // text/xml; charset=utf-8, 9,372 bytes, 10 items. The <pubDate> values use
  // CEST/CET zone abbreviations, so rss-parser yields no isoDate for any item
  // (fixed by Plan 05-04's date fallback); links carry leading and trailing
  // newlines; ttl 1440; roughly one advisory every 5 to 17 days. The CERT-EU
  // Threat Intelligence (monthly Cyber Brief) feed is deliberately not
  // configured (D-09). Local-egress probe through fetchSource (2026-10-04): ok,
  // rawItems 10, datedItems 10, normalizedItems 10, newestAgeHours 165.8,
  // inWindow 0. Vercel-preview egress probe: 2026-10-04: httpStatus 200,
  // text/xml; charset=utf-8, 9,372 bytes, rawItems 10, datedItems 10,
  // newestAgeHours 165.8, inWindow 0. Front-page presence depends on an advisory
  // newer than 72h.
  defineSource({
    id: "cert-eu",
    name: "CERT-EU Security Advisories",
    tier: "Government",
    sourceType: "cert",
    lang: "en",
    publisher: "CERT-EU",
    homepage: "https://cert.europa.eu/publications/security-advisories/",
    protocol: "rss",
    region: "eu",
    addedAt: "2026-10-04",
    verifiedAt: "2026-10-04",
    family: "cert-eu",
    url: "https://www.cert.europa.eu/publications/security-advisories-rss",
  }),
  // NCSC-UK, probed 2026-10-04 from a laptop: 200, application/rss+xml;
  // charset=utf-8, 11,631 bytes, 20 items, all with isoDate, fixed 12:00 UTC
  // timestamps, roughly one item a week. Local-egress probe through fetchSource
  // (2026-10-04): ok, rawItems 20, datedItems 20, normalizedItems 20,
  // newestAgeHours 147.5, inWindow 0. Vercel-preview egress probe: 2026-10-04:
  // httpStatus 200, application/rss+xml; charset=utf-8, 11,631 bytes, rawItems
  // 20, datedItems 20, newestAgeHours 147.5, inWindow 0. Front-page presence
  // depends on an advisory newer than 72h.
  defineSource({
    id: "ncsc-uk",
    name: "NCSC-UK",
    tier: "Government",
    sourceType: "cert",
    lang: "en",
    publisher: "National Cyber Security Centre (NCSC-UK)",
    homepage: "https://www.ncsc.gov.uk/",
    protocol: "rss",
    region: "gb",
    addedAt: "2026-10-04",
    verifiedAt: "2026-10-04",
    family: "ncsc-uk",
    url: "https://www.ncsc.gov.uk/api/1/services/v1/all-rss-feed.xml",
  }),
  // Palo Alto Security Advisories (Phase 7.1 SRC-06), probed 2026-10-31 from a
  // laptop: 200, application/xml, 8,373 bytes, 25 items, newestAgeHours 18.9,
  // inWindow 2. maxItems 5 (D-13): the feed posts in batches, 8 advisories on
  // 2026-10-14 (one identical timestamp) plus 5 on 2026-10-15, so 14 fall in
  // the busiest 72 hours; the cap keeps the newest 5.
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, application/xml; charset=utf-8, 8,381 bytes, rawItems 25, datedItems 25, normalizedItems 25, newestAgeHours 55.9, inWindow 1, maxPerWindow 14.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, application/xml; charset=utf-8, 8,381 bytes, rawItems 25, datedItems 25, normalizedItems 25, newestAgeHours 56.8, inWindow 1, maxPerWindow 14.
  defineSource({
    id: "paloalto-psirt",
    name: "Palo Alto Security Advisories",
    tier: "Enterprise Security",
    sourceType: "advisory",
    lang: "en",
    publisher: "Palo Alto Networks",
    homepage: "https://security.paloaltonetworks.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    family: "palo-alto",
    url: "https://security.paloaltonetworks.com/rss.xml",
    maxItems: 5,
  }),
  // Cisco Security Advisories (Phase 7.1 SRC-06), probed 2026-10-31 from a
  // laptop: 200, application/xml, 148,629 bytes, 50 items, newestAgeHours 25.3,
  // inWindow 4. maxItems 5 (D-13): 12 advisories on 2026-10-07, 14 in the
  // busiest 72 hours; the cap keeps the newest 5. Family cisco (D-04); Talos
  // joins it in Plan 07.1-03.
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, application/xml;charset=utf-8, 148,629 bytes, rawItems 50, datedItems 50, normalizedItems 50, newestAgeHours 62.3, inWindow 3, maxPerWindow 14.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, application/xml;charset=utf-8, 148,629 bytes, rawItems 50, datedItems 50, normalizedItems 50, newestAgeHours 62.2, inWindow 3, maxPerWindow 14.
  defineSource({
    id: "cisco-psirt",
    name: "Cisco Security Advisories",
    tier: "Enterprise Security",
    sourceType: "advisory",
    lang: "en",
    publisher: "Cisco",
    homepage: "https://sec.cloudapps.cisco.com/security/center/publicationListing.x",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    family: "cisco",
    url: "https://sec.cloudapps.cisco.com/security/center/psirtrss20/CiscoSecurityAdvisory.xml",
    maxItems: 5,
  }),
  // Fortinet PSIRT (Phase 7.1 SRC-06). The www.fortiguard.com/rss/ir.xml form
  // redirects across hosts to Fortinet's own filestore.fortinet.com, so the final
  // hop is configured (D-09, D-18). Probed 2026-10-31 from a laptop: 200,
  // text/xml, 47,487 bytes, 50 items, newestAgeHours 135.2, inWindow 0.
  // maxItems 5 (D-13): 10 advisories on 2026-10-13 with an identical 07:00
  // timestamp, 11 in the busiest 72 hours.
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, text/xml, 47,487 bytes, rawItems 50, datedItems 50, normalizedItems 50, newestAgeHours 172.2, inWindow 0, maxPerWindow 11.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, text/xml, 47,487 bytes, rawItems 50, datedItems 50, normalizedItems 50, newestAgeHours 173, inWindow 0, maxPerWindow 11.
  defineSource({
    id: "fortinet-psirt",
    name: "Fortinet Security Advisories",
    tier: "Enterprise Security",
    sourceType: "advisory",
    lang: "en",
    publisher: "Fortinet",
    homepage: "https://fortiguard.fortinet.com/psirt",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    pollTier: "P1",
    pollTierReason: "Demoted from P0: median gap about 7.5 days (probe 2026-11-30)",
    family: "fortinet",
    url: "https://filestore.fortinet.com/fortiguard/rss/ir.xml",
    maxItems: 5,
  }),
  // Ivanti security advisories (Phase 7.1 SRC-06), probed 2026-10-31 from a
  // laptop: 200, text/xml, 65,596 bytes, 19 items, newestAgeHours 439.6,
  // inWindow 0. The feed is Ivanti's security-advisory blog topic; each item is
  // the monthly security-update announcement, one per release (D-11). Marked
  // advisory by user confirmation (A-UI-2). No cap: one item per month.
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, text/xml; charset=utf-8, 65,596 bytes, rawItems 19, datedItems 19, normalizedItems 19, newestAgeHours 476.7, inWindow 0, maxPerWindow 1.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, text/xml; charset=utf-8, 65,596 bytes, rawItems 19, datedItems 19, normalizedItems 19, newestAgeHours 477.5, inWindow 0, maxPerWindow 1.
  defineSource({
    id: "ivanti-security",
    name: "Ivanti Security Advisories",
    tier: "Enterprise Security",
    sourceType: "advisory",
    lang: "en",
    publisher: "Ivanti",
    homepage: "https://www.ivanti.com/blog/topics/security-advisory",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    pollTier: "P2",
    pollTierReason: "Demoted from P0: median gap about 28 days (probe 2026-11-30)",
    family: "ivanti",
    url: "https://www.ivanti.com/blog/topics/security-advisory/rss",
  }),
  // Chrome Releases (Phase 7.1 SRC-06). This Blogger label-intersection feed
  // returns only "Stable Channel Update for Desktop" posts (D-14 first
  // preference: no title pattern needed). The default posts feed redirects to
  // plain-http FeedBurner, which the validated redirect rejects, and
  // max-results=5 keeps the body near 0.6 MB at about 120 KB per item. Probed
  // 2026-10-31 from a laptop: 200, application/atom+xml, 5 items, newestAgeHours
  // 48.8, inWindow 1.
  // D-14 (D-26 deviation): body-based test, 19 of 20 sampled posts list security fixes (2026-11-02); titles carry no security keyword, so the card's section comes from the summary (a Phase 9 note, recorded in 07.1-PROBES.md)
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, application/atom+xml; charset=UTF-8, 657,648 bytes, rawItems 5, datedItems 5, normalizedItems 5, newestAgeHours 85.8, inWindow 0, maxPerWindow 2.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, application/atom+xml; charset=UTF-8, 657,648 bytes, rawItems 5, datedItems 5, normalizedItems 5, newestAgeHours 86.6, inWindow 0, maxPerWindow 2.
  defineSource({
    id: "chrome-releases",
    name: "Chrome Releases",
    tier: "Enterprise Security",
    sourceType: "advisory",
    lang: "en",
    publisher: "Google",
    homepage: "https://chromereleases.googleblog.com/",
    protocol: "atom",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    family: "google",
    url: "https://chromereleases.googleblog.com/feeds/posts/default/-/Stable%20updates/Desktop%20Update?max-results=5",
  }),
  // CCCS Alerts and Advisories (Phase 7.1 SRC-07). The rss/v1 URL redirects on
  // the same host to this Atom URL, so the final hop is configured. Probed
  // 2026-10-31 from a laptop: 200, application/xml, 153,469 bytes, 50 items,
  // newestAgeHours 24.6, inWindow 9. maxItems 5 (D-13): roundup notices issued
  // per vendor, 14 on 2026-10-28 and 27 in the busiest 72 hours.
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, application/xml, 153,469 bytes, rawItems 50, datedItems 50, normalizedItems 50, newestAgeHours 61.6, inWindow 5, maxPerWindow 27.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, application/xml, 153,469 bytes, rawItems 50, datedItems 50, normalizedItems 50, newestAgeHours 62.5, inWindow 5, maxPerWindow 27.
  defineSource({
    id: "cccs",
    name: "CCCS Alerts and Advisories",
    tier: "Government",
    sourceType: "cert",
    lang: "en",
    publisher: "Canadian Centre for Cyber Security (CCCS)",
    homepage: "https://www.cyber.gc.ca/",
    protocol: "atom",
    region: "ca",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    family: "cccs",
    url: "https://www.cyber.gc.ca/api/cccs/atom/v1/get?feed=alerts_advisories&lang=en",
    maxItems: 5,
  }),
  // JPCERT/CC English (Phase 7.1 SRC-07), probed 2026-10-31 from a laptop: 200,
  // application/rdf+xml, 3,205 bytes, 6 items, newestAgeHours 427.8, inWindow 0.
  // RSS 1.0 (RDF), which the content-type gate accepts because the type
  // contains xml. No cap: a handful of items a month.
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, application/rdf+xml, 3,205 bytes, rawItems 6, datedItems 6, normalizedItems 6, newestAgeHours 464.8, inWindow 0, maxPerWindow 2.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, application/rdf+xml, 3,205 bytes, rawItems 6, datedItems 6, normalizedItems 6, newestAgeHours 465.6, inWindow 0, maxPerWindow 2.
  defineSource({
    id: "jpcert-en",
    name: "JPCERT/CC",
    tier: "Government",
    sourceType: "cert",
    lang: "en",
    publisher: "JPCERT/CC",
    homepage: "https://www.jpcert.or.jp/english/",
    protocol: "rdf",
    region: "jp",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    pollTier: "P2",
    pollTierReason: "Demoted from P0: median gap about 28 days (probe 2026-11-30)",
    family: "jpcert",
    url: "https://www.jpcert.or.jp/english/rss/jpcert-en.rdf",
  }),
  // Unit 42 (Phase 7.1 SRC-07), Palo Alto Networks' threat-research lab, so
  // vendor type (D-06) and family palo-alto, shared with paloalto-psirt (D-04).
  // Probed 2026-10-31 from a laptop: 200, 24,210 bytes, 15 items,
  // newestAgeHours 52.2, inWindow 1.
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, application/rss+xml; charset=UTF-8, 24,210 bytes, rawItems 15, datedItems 15, normalizedItems 15, newestAgeHours 89.3, inWindow 0, maxPerWindow 4.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, application/rss+xml; charset=UTF-8, 24,210 bytes, rawItems 15, datedItems 15, normalizedItems 15, newestAgeHours 90, inWindow 0, maxPerWindow 4.
  defineSource({
    id: "unit42",
    name: "Unit 42",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Palo Alto Networks",
    homepage: "https://unit42.paloaltonetworks.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    family: "palo-alto",
    url: "https://unit42.paloaltonetworks.com/feed/",
  }),
  // Cisco Talos (Phase 7.1 SRC-07), Cisco's threat-research lab, so vendor type (D-06) and family cisco, shared with cisco-psirt (D-04).
  // Probed 2026-10-31 from a laptop: 200, 1,025,702 bytes, 15 items, newestAgeHours 10.2, inWindow 4.
  // About 1.0 MB for 15 items of inline content, about 51% headroom under the 2 MB cap; watch its growth (T-07.1-11).
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, application/rss+xml; charset=utf-8, 1,025,702 bytes, rawItems 15, datedItems 15, normalizedItems 15, newestAgeHours 47.3, inWindow 1, maxPerWindow 5.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, application/rss+xml; charset=utf-8, 1,025,702 bytes, rawItems 15, datedItems 15, normalizedItems 15, newestAgeHours 48, inWindow 1, maxPerWindow 5.
  defineSource({
    id: "talos",
    name: "Cisco Talos",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Cisco Talos",
    homepage: "https://blog.talosintelligence.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    family: "cisco",
    url: "https://blog.talosintelligence.com/rss/",
  }),
  // Google Threat Intelligence (Phase 7.1 SRC-07), the successor of Mandiant's blog, so family google (D-06). Mandiant's old RSS URL redirects across hosts to an HTML page, so it is
  // not used (D-09). Probed 2026-10-31 from a laptop: 200, application/xml, 1,451,457 bytes, 20 items, newestAgeHours 392, inWindow 0.
  // 1.45 MB, so about 31% headroom under the 2 MB cap; watch its growth (T-07.1-11).
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, application/xml; charset=utf-8, 1,495,864 bytes, rawItems 20, datedItems 20, normalizedItems 20, newestAgeHours 69.3, inWindow 1, maxPerWindow 2.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, application/xml; charset=utf-8, 1,495,864 bytes, rawItems 20, datedItems 20, normalizedItems 20, newestAgeHours 70, inWindow 1, maxPerWindow 2.
  defineSource({
    id: "google-threat-intel",
    name: "Google Threat Intelligence",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Google Cloud",
    homepage: "https://cloud.google.com/blog/topics/threat-intelligence/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    family: "google",
    url: "https://cloudblog.withgoogle.com/topics/threat-intelligence/rss/",
  }),
  // ESET WeLiveSecurity (Phase 7.1 SRC-07). The feed is the whole blog, including its monthly digest. Probed 2026-10-31 from a laptop: 200, 70,087 bytes,
  // 100 items, newestAgeHours 31.1, inWindow 2.
  // Laptop probe through the probe harness 2026-11-02 (after the title include): httpStatus 200, text/xml; charset=UTF-8, 70,087 bytes, rawItems 100, datedItems 100, normalizedItems 100, newestAgeHours 99.5, inWindow 0, maxPerWindow 3 (counts only titles the pattern keeps).
  // D-14: mixed feed, on-topic 6 of 20 titles (2026-11-02); no category feed on welivesecurity.com (category and rss-configurator paths 404 or return the unfiltered feed); title include, in-sample precision 0.64, recall 0.64 (40 titles, 2026-11-02)
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, text/xml; charset=UTF-8, 70,087 bytes, rawItems 100, datedItems 100, normalizedItems 100, newestAgeHours 100, inWindow 0, maxPerWindow 3.
  defineSource({
    id: "eset-research",
    name: "ESET WeLiveSecurity",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "ESET",
    homepage: "https://www.welivesecurity.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    family: "eset",
    url: "https://www.welivesecurity.com/en/rss/feed/",
    titleInclude:
      /^.*?\b(?:attack(?:s|er|ers)?|campaigns?|malware|exploit(?:s|ed|ing)?|compromis(?:e|es|ed)|phishing|ransomware|webshells?|backdoors?|botnets?|threat actors?|vulnerabilit(?:y|ies)|zero-days?|breach(?:es)?|CVE-\d{4}-\d+|infostealers?|trojan(?:s|ised|ized)?|intrusions?|APT\d*|flaws?|hack(?:s|ed)?)\b/i,
  }),
  // SentinelLabs (Phase 7.1 SRC-07), SentinelOne's research lab. Probed 2026-10-31 from a laptop: 200, 192,261 bytes, 10 items, newestAgeHours 81.2, inWindow 0.
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, application/rss+xml; charset=utf-8, 192,261 bytes, rawItems 10, datedItems 10, normalizedItems 10, newestAgeHours 118.3, inWindow 0, maxPerWindow 2.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, application/rss+xml; charset=utf-8, 192,261 bytes, rawItems 10, datedItems 10, normalizedItems 10, newestAgeHours 119, inWindow 0, maxPerWindow 2.
  defineSource({
    id: "sentinellabs",
    name: "SentinelLabs",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "SentinelOne",
    homepage: "https://www.sentinelone.com/labs/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    pollTier: "P3",
    pollTierReason: "Demoted from P2: median gap about 8 days (probe 2026-11-30)",
    family: "sentinelone",
    url: "https://www.sentinelone.com/labs/feed/",
  }),
  // Check Point Research (Phase 7.1 SRC-07). Also publishes AI-policy posts and a weekly report (D-14 line below). Probed 2026-10-31 from a laptop: 200,
  // 330,334 bytes, 15 items, newestAgeHours 56.0, inWindow 1.
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, application/rss+xml; charset=UTF-8, 330,334 bytes, rawItems 15, datedItems 15, normalizedItems 15, newestAgeHours 93.2, inWindow 0, maxPerWindow 3.
  // D-14: not a mixed feed, on-topic 14 of 15 titles (2026-11-02)
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, application/rss+xml; charset=UTF-8, 330,334 bytes, rawItems 15, datedItems 15, normalizedItems 15, newestAgeHours 93.9, inWindow 0, maxPerWindow 3.
  defineSource({
    id: "check-point-research",
    name: "Check Point Research",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Check Point Software Technologies",
    homepage: "https://research.checkpoint.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    family: "check-point",
    url: "https://research.checkpoint.com/feed/",
  }),
  // Proofpoint Threat Insight (Phase 7.1 SRC-07). The Threat Insight feed, not /us/rss.xml, which carries press releases. Probed 2026-10-31 from a laptop:
  // 200, 188,634 bytes, 10 items, newestAgeHours 409.8, inWindow 0.
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, application/rss+xml; charset=utf-8, 188,634 bytes, rawItems 10, datedItems 10, normalizedItems 10, newestAgeHours 446.9, inWindow 0, maxPerWindow 2.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, application/rss+xml; charset=utf-8, 188,634 bytes, rawItems 10, datedItems 10, normalizedItems 10, newestAgeHours 447.6, inWindow 0, maxPerWindow 2.
  defineSource({
    id: "proofpoint-threat-insight",
    name: "Proofpoint Threat Insight",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Proofpoint",
    homepage: "https://www.proofpoint.com/us/blog",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    pollTier: "P3",
    pollTierReason: "Demoted from P2: median gap about 13 days (probe 2026-11-30)",
    family: "proofpoint",
    url: "https://www.proofpoint.com/us/threat-insight-blog.xml",
  }),
  // The DFIR Report (Phase 7.1 SRC-07), an independent publisher with nothing to sell, so research type (D-06). About one report every 6 to 8 weeks; with the
  // research type's 24-hour window it rarely shows, which D-06 accepts (Pitfall 5). Probed 2026-10-31 from a laptop: 200, 13,933 bytes, 10 items,
  // newestAgeHours 1639.7, inWindow 0.
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, application/rss+xml; charset=UTF-8, 13,933 bytes, rawItems 10, datedItems 10, normalizedItems 10, newestAgeHours 1676.8, inWindow 0, maxPerWindow 1.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, application/rss+xml; charset=UTF-8, 13,933 bytes, rawItems 10, datedItems 10, normalizedItems 10, newestAgeHours 1677.6, inWindow 0, maxPerWindow 1.
  defineSource({
    id: "dfir-report",
    name: "The DFIR Report",
    tier: "Security Research",
    sourceType: "research",
    lang: "en",
    publisher: "The DFIR Report",
    homepage: "https://thedfirreport.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    pollTier: "P3",
    pollTierReason: "Demoted from P2: median gap about 49 days (probe 2026-11-30)",
    family: "dfir-report",
    url: "https://thedfirreport.com/feed/",
  }),
  // Citizen Lab (Phase 7.1 SRC-07), an independent research group, so research type (D-06). Probed 2026-10-31 from a laptop: 200, 26,203 bytes, 10 items,
  // newestAgeHours 79.7, inWindow 0.
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, application/rss+xml; charset=UTF-8, 26,203 bytes, rawItems 10, datedItems 10, normalizedItems 10, newestAgeHours 116.9, inWindow 0, maxPerWindow 2.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, application/rss+xml; charset=UTF-8, 26,203 bytes, rawItems 10, datedItems 10, normalizedItems 10, newestAgeHours 117.6, inWindow 0, maxPerWindow 2.
  defineSource({
    id: "citizen-lab",
    name: "Citizen Lab",
    tier: "Security Research",
    sourceType: "research",
    lang: "en",
    publisher: "The Citizen Lab",
    homepage: "https://citizenlab.ca/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    family: "citizen-lab",
    url: "https://citizenlab.ca/feed/",
  }),
  // Huntress Blog (Phase 7.1 SRC-07), Huntress's threat-research and product blog, so vendor type (D-06).
  // D-14: no security-only feed; title include evaluated 2026-11-02 on 40 titles, in-sample precision 0.74, recall 0.88.
  // Items carry no category element, so no label feed exists; the pattern keeps research posts and drops product, compliance and trend posts.
  // Probed 2026-11-02 from a laptop: 200, application/xml, 639,464 bytes (about 70% headroom under the 2 MB cap), 746 items of which 745 are dated (some epoch-1970).
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, application/xml, 639,464 bytes, rawItems 746, datedItems 746, normalizedItems 746, newestAgeHours 115.5, inWindow 0, maxPerWindow 5 (counts only titles the pattern keeps).
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, application/xml, 639,464 bytes, rawItems 746, datedItems 746, normalizedItems 746, newestAgeHours 116, inWindow 0, maxPerWindow 5.
  defineSource({
    id: "huntress",
    name: "Huntress Blog",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Huntress",
    homepage: "https://www.huntress.com/blog",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    family: "huntress",
    url: "https://www.huntress.com/blog/rss.xml",
    titleInclude:
      /^.*?\b(?:attack(?:s|er|ers)?|campaigns?|malware|exploit(?:s|ed|ing)?|compromis(?:e|es|ed)|phishing|ransomware|webshells?|backdoors?|botnets?|threat actors?|vulnerabilit(?:y|ies)|zero-days?|breach(?:es)?|CVE-\d{4}-\d+)\b/i,
  }),
  // Sekoia Blog (Phase 7.1 SRC-08, D-22), the blog of the Sekoia SOC platform vendor, so vendor type (D-06). A mixed feed: the blog mixes research with product posts.
  // D-14: no security-only feed; title include evaluated 2026-11-02 on 40 titles, in-sample precision 0.87, recall 0.81. Items carry no category element; the /category pages on sekoia.com have no feed and ?category= returns the unfiltered feed.
  // CONTEXT laptop rate: about 5 posts in 30 days. Plan 07.1-03 eligibility: final URL https://www.sekoia.com/blog/rss.xml, 200, 100 items, own domain (D-09), xml content type.
  // Sekoia publishes in batches (72 of the 100 feed items carry the date 2026-06-11), so maxItems 5 caps a batch day (D-13).
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, application/rss+xml; charset=utf-8, 83,001 bytes, rawItems 100, datedItems 100, normalizedItems 100, newestAgeHours 145.3, inWindow 0, maxPerWindow 27 (counts only titles the pattern keeps).
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, application/rss+xml; charset=utf-8, 83,001 bytes, rawItems 100, datedItems 100, normalizedItems 100, newestAgeHours 145.8, inWindow 0, maxPerWindow 27.
  defineSource({
    id: "sekoia",
    name: "Sekoia Blog",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Sekoia.io",
    homepage: "https://www.sekoia.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    family: "sekoia",
    url: "https://www.sekoia.com/blog/rss.xml",
    maxItems: 5,
    titleInclude:
      /^.*?\b(?:attack(?:s|er|ers)?|campaigns?|malware|exploit(?:s|ed|ing)?|compromis(?:e|es|ed)|phishing|ransomware|webshells?|backdoors?|botnets?|threat actors?|vulnerabilit(?:y|ies)|zero-days?|breach(?:es)?|CVE-\d{4}-\d+|infostealers?|trojan(?:s|ised|ized)?|intrusions?|APT\d*)\b/i,
  }),
  // NVISO Labs (Phase 7.1 SRC-08, D-22), the research blog of the NVISO consultancy, so vendor type (D-06). A mixed feed (4 of 10 titles on-topic in Plan 07.1-03).
  // D-14: security-only label feed, on-topic 5 of 5 titles (2026-11-02): the Incident Response category feed on blog.nviso.eu (WordPress, own host), chosen over the Cyber Threats category feed (7 of 10 on-topic, misses the PHP2Shell post).
  // The label feed carries NVISO's German translations next to the English posts (the Digispark forensic post appears as both), and no English-only feed or ?lang filter exists; a label feed takes no title pattern, so the German twin shows (D-14).
  // CONTEXT laptop rate: about 2 posts in 30 days. Plan 07.1-03 eligibility: main feed https://blog.nviso.eu/feed/, 200, 692,677 bytes, own domain (D-09), xml content type.
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, application/rss+xml; charset=UTF-8, 26,137 bytes, rawItems 5, datedItems 5, normalizedItems 5, newestAgeHours 236.8, inWindow 0, maxPerWindow 1.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, application/rss+xml; charset=UTF-8, 26,138 bytes, rawItems 5, datedItems 5, normalizedItems 5, newestAgeHours 237.3, inWindow 0, maxPerWindow 1.
  defineSource({
    id: "nviso-labs",
    name: "NVISO Labs",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "NVISO",
    homepage: "https://blog.nviso.eu/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    pollTier: "P3",
    pollTierReason: "Demoted from P2: median gap about 43.5 days (probe 2026-11-30)",
    family: "nviso",
    url: "https://blog.nviso.eu/category/incident-response/feed/",
  }),
  // The Record (Phase 7.1 SRC-08, D-22), the news site of Recorded Future, so news type with the dedicated-newsroom tier of Bleeping Computer and The Hacker News (Threat Intelligence).
  // D-22 trusted addition (user decision 2026-11-02). CONTEXT laptop rate: about 2 per day.
  // Plan 07.1-03 eligibility: final URL https://therecord.media/feed, 200, text/xml, 5,498 bytes, 5 dated items, own domain (D-09).
  // family recorded-future: The Record is published by Recorded Future and family is the publisher-organisation slug, so it counts with the Recorded Future blog as one publisher, not two for corroboration (D-04, the D-06 parent-company rule by analogy).
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, text/xml, 5,498 bytes, rawItems 5, datedItems 5, normalizedItems 5, newestAgeHours 11.6, inWindow 1, maxPerWindow 4.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, text/xml, 5,498 bytes, rawItems 5, datedItems 5, normalizedItems 5, newestAgeHours 12, inWindow 1, maxPerWindow 4.
  defineSource({
    id: "the-record",
    name: "The Record",
    tier: "Threat Intelligence",
    sourceType: "news",
    lang: "en",
    publisher: "The Record by Recorded Future",
    homepage: "https://therecord.media/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    family: "recorded-future",
    url: "https://therecord.media/feed",
  }),
  // SecurityWeek (Phase 7.1 SRC-08, D-22), an enterprise security trade outlet, so news type with the Enterprise Security tier of Dark Reading, its closest comparable.
  // D-22 trusted addition (user decision 2026-11-02). CONTEXT laptop rate: about 3 to 4 per day.
  // Plan 07.1-03 eligibility: final URL https://www.securityweek.com/feed/, 200, application/rss+xml, 12,297 bytes, 10 dated items, own domain (D-09).
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, application/rss+xml; charset=UTF-8, 12,252 bytes, rawItems 10, datedItems 10, normalizedItems 10, newestAgeHours 0.1, inWindow 5, maxPerWindow 5.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, application/rss+xml; charset=UTF-8, 12,252 bytes, rawItems 10, datedItems 10, normalizedItems 10, newestAgeHours 0.6, inWindow 5, maxPerWindow 5.
  defineSource({
    id: "securityweek",
    name: "SecurityWeek",
    tier: "Enterprise Security",
    sourceType: "news",
    lang: "en",
    publisher: "SecurityWeek",
    homepage: "https://www.securityweek.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    family: "securityweek",
    url: "https://www.securityweek.com/feed/",
  }),
  // Google Project Zero (Phase 7.1 SRC-08, D-22), Google's vulnerability research team with nothing to sell, so research type (D-06), grouped with the independent researchers (Security Research).
  // D-22 trusted addition (user decision 2026-11-02). CONTEXT laptop rate: about 2 per month; with the research type's 24-hour window it shows rarely, which D-06 accepts (Pitfall 5).
  // family google (D-22): the same publisher organisation as Google Threat Intelligence and Chrome Releases, so the three do not count as independent corroboration (D-04).
  // Plan 07.1-03 eligibility: final URL https://projectzero.google/feed.xml, 200, text/xml, 901,883 bytes (CONTEXT said about 880 KB; about 56% of the 2 MiB cap, so no maxBodyBytes), 10 dated items, own domain (D-09).
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, text/xml, 901,883 bytes, rawItems 10, datedItems 10, normalizedItems 10, newestAgeHours 148.6, inWindow 0, maxPerWindow 1.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, text/xml, 901,883 bytes, rawItems 10, datedItems 10, normalizedItems 10, newestAgeHours 149, inWindow 0, maxPerWindow 1.
  defineSource({
    id: "project-zero",
    name: "Google Project Zero",
    tier: "Security Research",
    sourceType: "research",
    lang: "en",
    publisher: "Google",
    homepage: "https://projectzero.google/",
    protocol: "atom",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    pollTier: "P3",
    pollTierReason: "Demoted from P2: median gap about 17 days (probe 2026-11-30)",
    family: "google",
    url: "https://projectzero.google/feed.xml",
  }),
  // Sophos X-Ops (Phase 7.1 SRC-08, D-22), the threat-research category feed of the Sophos X-Ops team, so vendor type (D-06).
  // D-22 trusted addition (user decision 2026-11-02). CONTEXT laptop rate: about 2 per week.
  // Plan 07.1-03 eligibility: final URL https://www.sophos.com/en-us/category/threat-research/feed, 200, application/rss+xml, 8,823 bytes, 15 dated items, own domain (D-09).
  // D-14: not a mixed feed, on-topic 13 of 15 titles (2026-11-02)
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, application/rss+xml; charset=utf-8, 8,823 bytes, rawItems 15, datedItems 15, normalizedItems 15, newestAgeHours 83.6, inWindow 0, maxPerWindow 4.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, application/rss+xml; charset=utf-8, 8,823 bytes, rawItems 15, datedItems 15, normalizedItems 15, newestAgeHours 84, inWindow 0, maxPerWindow 4.
  defineSource({
    id: "sophos-xops",
    name: "Sophos X-Ops",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Sophos",
    homepage: "https://www.sophos.com/en-us/blog/category/threat-research",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    family: "sophos",
    url: "https://www.sophos.com/en-us/category/threat-research/feed",
  }),
  // Zscaler ThreatLabz (Phase 7.1 SRC-08, D-22), the security-research blog feed of the Zscaler ThreatLabz team, so vendor type (D-06).
  // D-22 trusted addition (user decision 2026-11-02). CONTEXT laptop rate: about 2 per week.
  // Plan 07.1-03 eligibility: final URL https://www.zscaler.com/blogs/feeds/security-research, 200, text/xml, 846,880 bytes (about 40% of the 2 MiB cap, so no maxBodyBytes), 50 dated items, own domain (D-09).
  // D-14: not a mixed feed, on-topic 19 of 20 titles (2026-11-02)
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, text/xml, 846,880 bytes, rawItems 50, datedItems 50, normalizedItems 50, newestAgeHours 115.5, inWindow 0, maxPerWindow 3.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, text/xml, 846,880 bytes, rawItems 50, datedItems 50, normalizedItems 50, newestAgeHours 115.9, inWindow 0, maxPerWindow 3.
  defineSource({
    id: "zscaler-threatlabz",
    name: "Zscaler ThreatLabz",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Zscaler",
    homepage: "https://www.zscaler.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    family: "zscaler",
    url: "https://www.zscaler.com/blogs/feeds/security-research",
  }),
  // Volexity (Phase 7.1 SRC-08, D-22), the blog of the Volexity threat-intelligence firm, so vendor type (D-06).
  // D-22 trusted addition (user decision 2026-11-02). CONTEXT laptop rate: about 2 per month.
  // Plan 07.1-03 eligibility: final URL https://www.volexity.com/feed/, 200, application/rss+xml, 410,876 bytes, 10 dated items, own domain (D-09).
  // D-14: not a mixed feed, on-topic 9 of 10 titles (2026-11-02)
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, application/rss+xml; charset=UTF-8, 410,876 bytes, rawItems 10, datedItems 10, normalizedItems 10, newestAgeHours 401.2, inWindow 0, maxPerWindow 1.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, application/rss+xml; charset=UTF-8, 410,876 bytes, rawItems 10, datedItems 10, normalizedItems 10, newestAgeHours 401.6, inWindow 0, maxPerWindow 1.
  defineSource({
    id: "volexity",
    name: "Volexity",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Volexity",
    homepage: "https://www.volexity.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    pollTier: "P3",
    pollTierReason: "Demoted from P2: median gap about 22 days (probe 2026-11-30)",
    family: "volexity",
    url: "https://www.volexity.com/feed/",
  }),
  // watchTowr Labs (Phase 7.1 SRC-08, D-22), the research blog of watchTowr, so vendor type (D-06).
  // D-22 trusted addition (user decision 2026-11-02). CONTEXT laptop rate: about 2 per month.
  // Plan 07.1-03 eligibility: final URL https://labs.watchtowr.com/rss/, 200, application/rss+xml, 516,052 bytes, 15 dated items, own domain (D-09).
  // D-14: not a mixed feed, on-topic 15 of 15 titles (2026-11-02)
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, application/rss+xml; charset=utf-8, 516,052 bytes, rawItems 15, datedItems 15, normalizedItems 15, newestAgeHours 570.1, inWindow 0, maxPerWindow 3.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, application/rss+xml; charset=utf-8, 516,052 bytes, rawItems 15, datedItems 15, normalizedItems 15, newestAgeHours 570.5, inWindow 0, maxPerWindow 3.
  defineSource({
    id: "watchtowr-labs",
    name: "watchTowr Labs",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "watchTowr",
    homepage: "https://labs.watchtowr.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    pollTier: "P3",
    pollTierReason: "Demoted from P2: median gap about 7 days (probe 2026-11-30)",
    family: "watchtowr",
    url: "https://labs.watchtowr.com/rss/",
  }),
  // PortSwigger Research (Phase 7.1 SRC-08, D-22), the research feed of the PortSwigger Burp Suite vendor, so vendor type (D-06).
  // D-22 trusted addition (user decision 2026-11-02). CONTEXT laptop rate: about 3 per month.
  // Plan 07.1-03 eligibility: final URL https://portswigger.net/research/rss, 200, text/xml, 28,535 bytes, 40 dated items, own domain (D-09).
  // D-14: not a mixed feed, on-topic 14 of 20 titles (2026-11-02)
  // Laptop probe through the probe harness 2026-11-02: httpStatus 200, text/xml; charset=utf-8, 28,535 bytes, rawItems 40, datedItems 40, normalizedItems 40, newestAgeHours 141.1, inWindow 0, maxPerWindow 3.
  // Netlify-egress probe 2026-11-02 (Netlify deploy, Next server function): httpStatus 200, text/xml; charset=utf-8, 28,535 bytes, rawItems 40, datedItems 40, normalizedItems 40, newestAgeHours 141.6, inWindow 0, maxPerWindow 3.
  defineSource({
    id: "portswigger-research",
    name: "PortSwigger Research",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "PortSwigger",
    homepage: "https://portswigger.net/research",
    protocol: "rss",
    region: "global",
    addedAt: "2026-11-02",
    verifiedAt: "2026-11-02",
    pollTier: "P3",
    pollTierReason: "Demoted from P2: median gap about 13 days (probe 2026-11-30)",
    family: "portswigger",
    url: "https://portswigger.net/research/rss",
  }),
  // ---- Phase 24 wave A (SRC-16): Vercel-egress-verified additions ----
  // AWS Security Bulletins (Phase 24 SRC-16 wave A): advisory type (advisory convention), Enterprise Security tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://aws.amazon.com/security/security-bulletins/rss/feed/, 200, application/rss+xml;charset=utf-8, 45,996 bytes, 32 items, 32 dated, newestAgeHours 23.6, medianGapDays 0, maxPerWindow 10.
  // Robots 2026-12-01: allowed, no rule for the feed path (200 robots.txt). Terms 2026-12-01: personal-use licence; generic ban on "data mining, robots, or similar data gathering" tools; no aggregation, syndication or feed ban.
  // Cap: maxPerWindow 10, so maxItems 5 caps a busy day (D-13).
  defineSource({
    id: "aws-security-bulletins",
    name: "AWS Security Bulletins",
    tier: "Enterprise Security",
    sourceType: "advisory",
    lang: "en",
    publisher: "Amazon Web Services",
    homepage: "https://aws.amazon.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "aws",
    url: "https://aws.amazon.com/security/security-bulletins/rss/feed/",
    maxItems: 5,
  }),
  // HKCERT Security Bulletins (Phase 24 SRC-16 wave A): cert type (cert convention), Government tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://www.hkcert.org/getrss/security-bulletin, 200, application/rss+xml;charset=utf-8;, 52,101 bytes, 20 items, 20 dated, newestAgeHours 16.8, medianGapDays 1, maxPerWindow 8.
  // Robots 2026-12-01: allowed, Allow: /. Terms 2026-12-01: HKCERT-created work under Creative Commons 3.0; no aggregation ban.
  // Cap: maxPerWindow 8, so maxItems 5 caps a busy day (D-13).
  defineSource({
    id: "hkcert",
    name: "HKCERT Security Bulletins",
    tier: "Government",
    sourceType: "cert",
    lang: "en",
    publisher: "Hong Kong Computer Emergency Response Team Coordination Centre",
    homepage: "https://www.hkcert.org/",
    protocol: "rss",
    region: "hk",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "hkcert",
    url: "https://www.hkcert.org/getrss/security-bulletin",
    maxItems: 5,
  }),
  // Zero Day Initiative Published Advisories (Phase 24 SRC-16 wave A): advisory type (advisory convention), Enterprise Security tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://www.zerodayinitiative.com/rss/published/, 200, application/xml, 146,014 bytes, 200 items, 200 dated, newestAgeHours 181.8, medianGapDays 5, maxPerWindow 120.
  // Robots 2026-12-01: allowed, no rule for the feed path (200 robots.txt). Terms 2026-12-01: Trend Micro legal hub (ZDI site has no own terms); no aggregation ban found.
  // family trend-micro (D-08): the Zero Day Initiative is run by Trend Micro, so the parent organisation's slug.
  // Cap: maxPerWindow 120, so maxItems 5 caps a busy day (D-13).
  defineSource({
    id: "zdi-advisories",
    name: "Zero Day Initiative Published Advisories",
    tier: "Enterprise Security",
    sourceType: "advisory",
    lang: "en",
    publisher: "Trend Micro Zero Day Initiative",
    homepage: "https://www.zerodayinitiative.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "trend-micro",
    url: "https://www.zerodayinitiative.com/rss/published/",
    maxItems: 5,
  }),
  // Node.js Security Releases (Phase 24 SRC-16 wave A): advisory type (advisory convention), Enterprise Security tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://nodejs.org/en/feed/vulnerability.xml, 200, application/xml, 29,277 bytes, 78 items, 78 dated, newestAgeHours 499.8, medianGapDays 47, maxPerWindow 2.
  // Robots 2026-12-01: allowed, no rule for the feed path (200 robots.txt). Terms 2026-12-01: OpenJS Foundation terms of use (PDF); no aggregation ban found.
  defineSource({
    id: "nodejs-security",
    name: "Node.js Security Releases",
    tier: "Enterprise Security",
    sourceType: "advisory",
    lang: "en",
    publisher: "Node.js",
    homepage: "https://nodejs.org/en",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    pollTier: "P2",
    pollTierReason: "Demoted from P0: median gap about 47 days (probe 2026-12-01)",
    family: "nodejs",
    url: "https://nodejs.org/en/feed/vulnerability.xml",
  }),
  // Splunk Security Advisories (Phase 24 SRC-16 wave A): advisory type (advisory convention), Enterprise Security tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://advisory.splunk.com/feed.xml, 200, application/xml, 17,710 bytes, 30 items, 30 dated, newestAgeHours 283.8, medianGapDays 7, maxPerWindow 12.
  // Robots 2026-12-01: 404 robots.txt, no restriction. Terms 2026-12-01: generic: no robots/spiders to scrape, no "database by systematically downloading" Site content; no aggregation or feed ban.
  // family splunk (D-08): the Splunk PSIRT covers only Splunk products, not Cisco's, so not the cisco family.
  // Cap: maxPerWindow 12, so maxItems 5 caps a busy day (D-13).
  defineSource({
    id: "splunk-security",
    name: "Splunk Security Advisories",
    tier: "Enterprise Security",
    sourceType: "advisory",
    lang: "en",
    publisher: "Splunk",
    homepage: "https://advisory.splunk.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    pollTier: "P1",
    pollTierReason: "Demoted from P0: median gap about 7 days (probe 2026-12-01)",
    family: "splunk",
    url: "https://advisory.splunk.com/feed.xml",
    maxItems: 5,
  }),
  // Jenkins Security Advisories (Phase 24 SRC-16 wave A): advisory type (advisory convention), Enterprise Security tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://www.jenkins.io/security/advisories/rss.xml, 200, text/xml, 133,443 bytes, 105 items, 105 dated, newestAgeHours 151.8, medianGapDays 28, maxPerWindow 2.
  // Robots 2026-12-01: 404 robots.txt, no restriction. Terms 2026-12-01: no terms page found; silence passes (D-04) (jenkins.io footer has no terms link).
  defineSource({
    id: "jenkins-advisories",
    name: "Jenkins Security Advisories",
    tier: "Enterprise Security",
    sourceType: "advisory",
    lang: "en",
    publisher: "Jenkins",
    homepage: "https://www.jenkins.io/security/advisories/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    pollTier: "P2",
    pollTierReason: "Demoted from P0: median gap about 28 days (probe 2026-12-01)",
    family: "jenkins",
    url: "https://www.jenkins.io/security/advisories/rss.xml",
  }),
  // Mozilla Security Blog (Phase 24 SRC-16 wave A): vendor type (vendor convention), Threat Intelligence tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://blog.mozilla.org/security/feed/, 200, application/rss+xml; charset=UTF-8, 116,067 bytes, 10 items, 10 dated, newestAgeHours 505.2, medianGapDays 61.5, maxPerWindow 1.
  // Robots 2026-12-01: allowed, no rule for the feed path (200 robots.txt). Terms 2026-12-01: terms cover Mozilla feeds; no aggregation, syndication or robots ban found.
  defineSource({
    id: "mozilla-security-blog",
    name: "Mozilla Security Blog",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Mozilla",
    homepage: "https://blog.mozilla.org/security/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    pollTier: "P3",
    pollTierReason: "Demoted from P2: median gap about 61.5 days (probe 2026-12-01)",
    family: "mozilla",
    url: "https://blog.mozilla.org/security/feed/",
  }),
  // Datadog Security Labs (Phase 24 SRC-16 wave A): vendor type (vendor convention), Threat Intelligence tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://securitylabs.datadoghq.com/rss/feed.xml, 200, text/xml, 14,568 bytes, 30 items, 30 dated, newestAgeHours 19.8, medianGapDays 4, maxPerWindow 4.
  // Robots 2026-12-01: allowed, Allow: /. Terms 2026-12-01: no aggregation ban found.
  defineSource({
    id: "datadog-security-labs",
    name: "Datadog Security Labs",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Datadog",
    homepage: "https://securitylabs.datadoghq.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "datadog",
    url: "https://securitylabs.datadoghq.com/rss/feed.xml",
  }),
  // Trail of Bits Blog (Phase 24 SRC-16 wave A): research type (research convention), Security Research tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://blog.trailofbits.com/index.xml, 200, application/xml, 962,701 bytes, 20 items, 20 dated, newestAgeHours 1.3, medianGapDays 6, maxPerWindow 1.
  // Robots 2026-12-01: allowed, Allow: /. Terms 2026-12-01: no terms page found; silence passes (D-04).
  defineSource({
    id: "trail-of-bits",
    name: "Trail of Bits Blog",
    tier: "Security Research",
    sourceType: "research",
    lang: "en",
    publisher: "Trail of Bits",
    homepage: "https://blog.trailofbits.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "trail-of-bits",
    url: "https://blog.trailofbits.com/index.xml",
  }),
  // Socket Blog (Phase 24 SRC-16 wave A): vendor type (vendor convention), Threat Intelligence tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://socket.dev/api/blog/feed.atom, 200, application/atom+xml, 246,651 bytes, 10 items, 10 dated, newestAgeHours 2.6, medianGapDays 1, maxPerWindow 4.
  // Robots 2026-12-01: allowed, no rule for the feed path (200 robots.txt). Terms 2026-12-01: no terms page found; silence passes (D-04) (socket.dev /legal and /terms answer 403 to HavadisBot).
  // D-07: titleInclude, on-topic 5 of 10, kept 4, dropped 6 (probe sample, 2026-12-01); precision 0.75, recall 0.6.
  defineSource({
    id: "socket",
    name: "Socket Blog",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Socket",
    homepage: "https://socket.dev/",
    protocol: "atom",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "socket",
    url: "https://socket.dev/api/blog/feed.atom",
    titleInclude:
      /^.*?\b(?:attack(?:s|ed|er|ers)?|cyberattacks?|campaigns?|malware|malicious|exploit(?:s|ed|ing|ation)?|compromis(?:e|es|ed)|phish(?:es|ed|ing)?|ransomware|webshells?|backdoors?|botnets?|threat actors?|threat groups?|vulnerabilit(?:y|ies)|vulnerable|zero-days?|0-days?|breach(?:es|ed)?|CVE-\d{4}-\d+|infostealers?|stealers?|trojans?|intrusions?|APT\d*|flaws?|hack(?:s|ed|ers|ing)?|RCE|hijack(?:s|ed|ing)?|leak(?:s|ed)?|bypass(?:es|ed|ing)?|bootkits?|rootkits?|DDoS|spyware|incidents?|patch tuesday|supply[- ]chain)\b/i,
  }),
  // Troy Hunt (Phase 24 SRC-16 wave A): research type (research convention), Security Research tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://www.troyhunt.com/rss/, 200, application/rss+xml; charset=utf-8, 81,275 bytes, 15 items, 15 dated, newestAgeHours 39.5, medianGapDays 6, maxPerWindow 2.
  // Robots 2026-12-01: allowed, no rule for the feed path (200 robots.txt). Terms 2026-12-01: no terms page found; silence passes (D-04).
  // D-07: titleInclude, on-topic 6 of 15, kept 4, dropped 11 (probe sample, 2026-12-01); precision 1, recall 0.67.
  defineSource({
    id: "troy-hunt",
    name: "Troy Hunt",
    tier: "Security Research",
    sourceType: "research",
    lang: "en",
    publisher: "Troy Hunt",
    homepage: "https://www.troyhunt.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "troy-hunt",
    url: "https://www.troyhunt.com/rss/",
    titleInclude:
      /^.*?\b(?:attack(?:s|ed|er|ers)?|cyberattacks?|campaigns?|malware|malicious|exploit(?:s|ed|ing|ation)?|compromis(?:e|es|ed)|phish(?:es|ed|ing)?|ransomware|webshells?|backdoors?|botnets?|threat actors?|threat groups?|vulnerabilit(?:y|ies)|vulnerable|zero-days?|0-days?|breach(?:es|ed)?|CVE-\d{4}-\d+|infostealers?|stealers?|trojans?|intrusions?|APT\d*|flaws?|hack(?:s|ed|ers|ing)?|RCE|hijack(?:s|ed|ing)?|leak(?:s|ed)?|bypass(?:es|ed|ing)?|bootkits?|rootkits?|DDoS|spyware|incidents?|patch tuesday|supply[- ]chain)\b/i,
  }),
  // Risky Business News (Phase 24 SRC-16 wave A): news type (news roundup, closest to hacker-news and the-record), Threat Intelligence tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://risky.biz/feeds/risky-business-news/, 200, application/xml, 183,670 bytes, 100 items, 100 dated, newestAgeHours 23.5, medianGapDays 1, maxPerWindow 3.
  // Robots 2026-12-01: 404 robots.txt, no restriction. Terms 2026-12-01: no terms page found; silence passes (D-04).
  // D-07: titleExclude, sample 50 titles, dropped 7 Sponsored, kept 43.
  defineSource({
    id: "risky-business",
    name: "Risky Business News",
    tier: "Threat Intelligence",
    sourceType: "news",
    lang: "en",
    publisher: "Risky Business Media",
    homepage: "https://risky.biz/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "risky-business",
    url: "https://risky.biz/feeds/risky-business-news/",
    titleExclude: /^Sponsored:/,
    relation: "rewriter", // D-16: news roundup; most sample items re-report others' disclosures (Risky Bulletin)
  }),
  // CyberScoop (Phase 24 SRC-16 wave A): news type (policy and government cyber news, closest to the-record), Threat Intelligence tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://cyberscoop.com/feed/, 200, application/rss+xml; charset=UTF-8, 58,280 bytes, 10 items, 10 dated, newestAgeHours 2.8, medianGapDays 0, maxPerWindow 6.
  // Robots 2026-12-01: allowed, no rule for the feed path (200 robots.txt). Terms 2026-12-01: no terms page found; silence passes (D-04).
  // Cap: maxPerWindow 6, so maxItems 5 caps a busy day (D-13).
  defineSource({
    id: "cyberscoop",
    name: "CyberScoop",
    tier: "Threat Intelligence",
    sourceType: "news",
    lang: "en",
    publisher: "Scoop News Group",
    homepage: "https://cyberscoop.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "cyberscoop",
    url: "https://cyberscoop.com/feed/",
    maxItems: 5,
  }),
  // Cybersecurity Dive (Phase 24 SRC-16 wave A): news type (enterprise trade outlet, closest to securityweek and dark-reading), Enterprise Security tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://www.cybersecuritydive.com/feeds/news/, 200, application/rss+xml; charset=utf-8, 8,347 bytes, 10 items, 10 dated, newestAgeHours 3.9, medianGapDays 0.5, maxPerWindow 5.
  // Robots 2026-12-01: allowed, no rule for the feed path (200 robots.txt). Terms 2026-12-01: generic: no "data mining, robots or similar data gathering"; no aggregation or feed ban.
  defineSource({
    id: "cybersecurity-dive",
    name: "Cybersecurity Dive",
    tier: "Enterprise Security",
    sourceType: "news",
    lang: "en",
    publisher: "Industry Dive",
    homepage: "https://www.cybersecuritydive.com/news/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "cybersecurity-dive",
    url: "https://www.cybersecuritydive.com/feeds/news/",
  }),
  // Industrial Cyber (Phase 24 SRC-16 wave A): news type (ICS/OT trade outlet, closest to securityweek), Enterprise Security tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://industrialcyber.co/feed/, 200, application/rss+xml; charset=UTF-8, 168,477 bytes, 9 items, 9 dated, newestAgeHours 11.4, medianGapDays 0, maxPerWindow 8.
  // Robots 2026-12-01: allowed, no rule for the feed path (200 robots.txt). Terms 2026-12-01: no terms page found; silence passes (D-04) (/terms-of-use/ and /terms-and-conditions/ answer 403 to HavadisBot).
  // Cap: maxPerWindow 8, so maxItems 5 caps a busy day (D-13).
  // D-07: titleInclude, on-topic 6 of 9, kept 5, dropped 4 (probe sample, 2026-12-01); precision 1, recall 0.83.
  defineSource({
    id: "industrial-cyber",
    name: "Industrial Cyber",
    tier: "Enterprise Security",
    sourceType: "news",
    lang: "en",
    publisher: "Industrial Cyber",
    homepage: "https://industrialcyber.co/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "industrial-cyber",
    url: "https://industrialcyber.co/feed/",
    maxItems: 5,
    titleInclude:
      /^.*?\b(?:attack(?:s|ed|er|ers)?|cyberattacks?|campaigns?|malware|malicious|exploit(?:s|ed|ing|ation)?|compromis(?:e|es|ed)|phish(?:es|ed|ing)?|ransomware|webshells?|backdoors?|botnets?|threat actors?|threat groups?|vulnerabilit(?:y|ies)|vulnerable|zero-days?|0-days?|breach(?:es|ed)?|CVE-\d{4}-\d+|infostealers?|stealers?|trojans?|intrusions?|APT\d*|flaws?|hack(?:s|ed|ers|ing)?|RCE|hijack(?:s|ed|ing)?|leak(?:s|ed)?|bypass(?:es|ed|ing)?|bootkits?|rootkits?|DDoS|spyware|incidents?|patch tuesday|supply[- ]chain)\b/i,
  }),
  // Decipher (Phase 24 SRC-16 wave A): news type (independent editorial outlet, closest to dark-reading), Enterprise Security tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://decipher.sc/rss.xml, 200, application/xml, 26,018 bytes, 50 items, 50 dated, newestAgeHours 149.5, medianGapDays 1.5, maxPerWindow 3.
  // Robots 2026-12-01: allowed, Allow: /. Terms 2026-12-01: no terms page found; silence passes (D-04) (decipher.sc footer links privacy and sponsorship only).
  defineSource({
    id: "decipher",
    name: "Decipher",
    tier: "Enterprise Security",
    sourceType: "news",
    lang: "en",
    publisher: "Decipher",
    homepage: "https://decipher.sc/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "decipher",
    url: "https://decipher.sc/rss.xml",
  }),
  // Bitdefender Labs (Phase 24 SRC-16 wave A): vendor type (vendor convention), Threat Intelligence tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://www.bitdefender.com/nuxt/api/en-us/rss/labs/, 200, text/xml; charset=utf-8, 19,896 bytes, 15 items, 15 dated, newestAgeHours 130.9, medianGapDays 7.5, maxPerWindow 2.
  // Robots 2026-12-01: allowed, no rule for the feed path (200 robots.txt). Terms 2026-12-01: page renders client-side; no readable terms text; silence passes (D-04).
  defineSource({
    id: "bitdefender-labs",
    name: "Bitdefender Labs",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Bitdefender",
    homepage: "https://www.bitdefender.com/en-us/blog/labs/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    pollTier: "P3",
    pollTierReason: "Demoted from P2: median gap about 7.5 days (probe 2026-12-01)",
    family: "bitdefender",
    url: "https://www.bitdefender.com/nuxt/api/en-us/rss/labs/",
  }),
  // Infostealers by Hudson Rock (Phase 24 SRC-16 wave A): vendor type (vendor convention), Threat Intelligence tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://www.infostealers.com/feed/, 200, application/rss+xml; charset=UTF-8, 778,114 bytes, 10 items, 10 dated, newestAgeHours 43.8, medianGapDays 1.5, maxPerWindow 4.
  // Robots 2026-12-01: allowed, no rule for the feed path (200 robots.txt). Terms 2026-12-01: page renders client-side; no readable terms text; silence passes (D-04).
  defineSource({
    id: "hudson-rock",
    name: "Infostealers by Hudson Rock",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Hudson Rock",
    homepage: "https://www.infostealers.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "hudson-rock",
    url: "https://www.infostealers.com/feed/",
  }),
  // Binarly Research Blog (Phase 24 SRC-16 wave A): vendor type (vendor convention), Threat Intelligence tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://www.binarly.io/blog/rss.xml, 200, application/rss+xml; charset=utf-8, 71,414 bytes, 87 items, 87 dated, newestAgeHours 686.4, medianGapDays 16.5, maxPerWindow 2.
  // Robots 2026-12-01: allowed, Allow: /. Terms 2026-12-01: page renders client-side; no readable terms text; silence passes (D-04).
  // D-07: titleInclude, on-topic 36 of 50, kept 32, dropped 18 (probe sample, 2026-12-01); precision 0.75, recall 0.67.
  defineSource({
    id: "binarly",
    name: "Binarly Research Blog",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Binarly",
    homepage: "https://www.binarly.io/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    pollTier: "P3",
    pollTierReason: "Demoted from P2: median gap about 16.5 days (probe 2026-12-01)",
    family: "binarly",
    url: "https://www.binarly.io/blog/rss.xml",
    titleInclude:
      /^.*?\b(?:attack(?:s|ed|er|ers)?|cyberattacks?|campaigns?|malware|malicious|exploit(?:s|ed|ing|ation)?|compromis(?:e|es|ed)|phish(?:es|ed|ing)?|ransomware|webshells?|backdoors?|botnets?|threat actors?|threat groups?|vulnerabilit(?:y|ies)|vulnerable|zero-days?|0-days?|breach(?:es|ed)?|CVE-\d{4}-\d+|infostealers?|stealers?|trojans?|intrusions?|APT\d*|flaws?|hack(?:s|ed|ers|ing)?|RCE|hijack(?:s|ed|ing)?|leak(?:s|ed)?|bypass(?:es|ed|ing)?|bootkits?|rootkits?|DDoS|spyware|incidents?|patch tuesday|supply[- ]chain)\b/i,
  }),
  // Rapid7 Emergent Threat Response (Phase 24 SRC-16 wave A): vendor type (vendor convention), Threat Intelligence tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://www.rapid7.com/blog/tag/emergent-threat-response/rss, 200, application/xml, 371,335 bytes, 20 items, 20 dated, newestAgeHours 151.5, medianGapDays 3, maxPerWindow 3.
  // Robots 2026-12-01: allowed, no rule for the feed path (200 robots.txt). Terms 2026-12-01: no aggregation ban found.
  // D-07 step 1: tag feed, 20 of 20 on topic, no filter.
  defineSource({
    id: "rapid7-emergent-threats",
    name: "Rapid7 Emergent Threat Response",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Rapid7",
    homepage: "https://www.rapid7.com/blog/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "rapid7",
    url: "https://www.rapid7.com/blog/tag/emergent-threat-response/rss",
  }),
  // TrustedSec Blog (Phase 24 SRC-16 wave A): vendor type (vendor convention), Threat Intelligence tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://trustedsec.com/feed.rss, 200, application/rss+xml; charset=UTF-8, 7,171 bytes, 10 items, 10 dated, newestAgeHours 14.8, medianGapDays 5, maxPerWindow 2.
  // Robots 2026-12-01: allowed, no rule for the feed path (200 robots.txt). Terms 2026-12-01: no aggregation ban found.
  // D-07: titleInclude, on-topic 5 of 10, kept 2, dropped 8 (probe sample, 2026-12-01); precision 1, recall 0.4.
  defineSource({
    id: "trustedsec",
    name: "TrustedSec Blog",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "TrustedSec",
    homepage: "https://trustedsec.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "trustedsec",
    url: "https://trustedsec.com/feed.rss",
    titleInclude:
      /^.*?\b(?:attack(?:s|ed|er|ers)?|cyberattacks?|campaigns?|malware|malicious|exploit(?:s|ed|ing|ation)?|compromis(?:e|es|ed)|phish(?:es|ed|ing)?|ransomware|webshells?|backdoors?|botnets?|threat actors?|threat groups?|vulnerabilit(?:y|ies)|vulnerable|zero-days?|0-days?|breach(?:es|ed)?|CVE-\d{4}-\d+|infostealers?|stealers?|trojans?|intrusions?|APT\d*|flaws?|hack(?:s|ed|ers|ing)?|RCE|hijack(?:s|ed|ing)?|leak(?:s|ed)?|bypass(?:es|ed|ing)?|bootkits?|rootkits?|DDoS|spyware|incidents?|patch tuesday|supply[- ]chain)\b/i,
  }),
  // Quarkslab Blog (Phase 24 SRC-16 wave A): vendor type (vendor convention), Threat Intelligence tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://blog.quarkslab.com/feeds/all.atom.xml, 200, text/xml, 993,711 bytes, 15 items, 15 dated, newestAgeHours 20.8, medianGapDays 6, maxPerWindow 2.
  // Robots 2026-12-01: 404 robots.txt, no restriction. Terms 2026-12-01: legal notice; no aggregation ban found.
  defineSource({
    id: "quarkslab",
    name: "Quarkslab Blog",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Quarkslab",
    homepage: "https://blog.quarkslab.com/",
    protocol: "atom",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "quarkslab",
    url: "https://blog.quarkslab.com/feeds/all.atom.xml",
  }),
  // ---- Phase 24 wave B (SRC-16): Vercel-egress-verified additions with filters, caps or size limits ----
  // Cloudflare Blog: Security (Phase 24 SRC-16 wave B): vendor type (vendor convention), Threat Intelligence tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://blog.cloudflare.com/tag/security/rss/, 200, application/rss+xml; charset=utf-8, 346,753 bytes, 20 items, 20 dated, newestAgeHours 263.4, medianGapDays 1, maxPerWindow 5.
  // Robots 2026-12-01: allowed, Allow: /. Terms 2026-12-01: bans automated access only for AI training; no aggregation or feed ban (https://www.cloudflare.com/website-terms/).
  // D-07 step 1: tag feed https://blog.cloudflare.com/tag/security/rss/ (FEATURES.md url is already the tag feed).
  // D-07: mixed feed, on-topic 11 of 20 titles (Vercel sample 2026-12-01); title include kept 11, dropped 9; precision 0.91, recall 0.91.
  defineSource({
    id: "cloudflare-security",
    name: "Cloudflare Blog: Security",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Cloudflare",
    homepage: "https://blog.cloudflare.com/tag/security/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "cloudflare",
    url: "https://blog.cloudflare.com/tag/security/rss/",
    titleInclude:
      /^.*?\b(?:attack(?:s|ed|er|ers)?|cyberattacks?|campaigns?|malware|malicious|exploit(?:s|ed|ing|ation)?|compromis(?:e|es|ed)|phish(?:es|ed|ing)?|ransomware|webshells?|backdoors?|botnets?|threat actors?|threat groups?|vulnerabilit(?:y|ies)|vulnerable|zero-days?|0-days?|breach(?:es|ed)?|CVE-\d{4}-\d+|infostealers?|stealers?|trojans?|intrusions?|APT\d*|flaws?|hack(?:s|ed|ers|ing)?|RCE|hijack(?:s|ed|ing)?|leak(?:s|ed)?|bypass(?:es|ed|ing)?|bootkits?|rootkits?|DDoS|spyware|incidents?|patch tuesday|supply[- ]chain)\b/i,
  }),
  // Tenable Blog (Phase 24 SRC-16 wave B): vendor type (vendor convention), Threat Intelligence tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://www.tenable.com/blog/feed, 200, application/rss+xml; charset=utf-8, 236,284 bytes, 10 items, 10 dated, newestAgeHours 5.8, medianGapDays 0.5, maxPerWindow 6.
  // Robots 2026-12-01: allowed, no rule for the feed path (200 robots.txt). Terms 2026-12-01: generic: no "data mining, robots, or similar data gathering" tools; no aggregation or feed ban (https://www.tenable.com/legal).
  // D-07 step 1: no tag feed found (www.tenable.com/blog and /research checked; the blog feed link is feeds.feedburner.com, third-party).
  // D-07: mixed feed, on-topic 5 of 10 titles (Vercel sample 2026-12-01); title include kept 6, dropped 4; precision 0.83, recall 1.
  defineSource({
    id: "tenable-blog",
    name: "Tenable Blog",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Tenable",
    homepage: "https://www.tenable.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "tenable",
    url: "https://www.tenable.com/blog/feed",
    maxItems: 5,
    titleInclude:
      /^.*?\b(?:attack(?:s|ed|er|ers)?|cyberattacks?|campaigns?|malware|malicious|exploit(?:s|ed|ing|ation)?|compromis(?:e|es|ed)|phish(?:es|ed|ing)?|ransomware|webshells?|backdoors?|botnets?|threat actors?|threat groups?|vulnerabilit(?:y|ies)|vulnerable|zero-days?|0-days?|breach(?:es|ed)?|CVE-\d{4}-\d+|infostealers?|stealers?|trojans?|intrusions?|APT\d*|flaws?|hack(?:s|ed|ers|ing)?|RCE|hijack(?:s|ed|ing)?|leak(?:s|ed)?|bypass(?:es|ed|ing)?|bootkits?|rootkits?|DDoS|spyware|incidents?|patch tuesday|supply[- ]chain)\b/i,
  }),
  // Qualys Vulnerabilities and Threat Research (Phase 24 SRC-16 wave B): vendor type (vendor convention), Threat Intelligence tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://blog.qualys.com/vulnerabilities-threat-research/feed, 200, application/rss+xml; charset=UTF-8, 367,683 bytes, 10 items, 10 dated, newestAgeHours 286.9, medianGapDays 2, maxPerWindow 4.
  // Robots 2026-12-01: allowed, Allow: /. Terms 2026-12-01: no terms page found; silence passes (D-04) (footer links the privacy policy only).
  // D-07 step 1: tag feed https://blog.qualys.com/vulnerabilities-threat-research/feed (found on blog.qualys.com/category/vulnerabilities-threat-research); 10 of 10 on topic, no filter.
  defineSource({
    id: "qualys",
    name: "Qualys Vulnerabilities and Threat Research",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Qualys",
    homepage: "https://blog.qualys.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "qualys",
    url: "https://blog.qualys.com/vulnerabilities-threat-research/feed",
  }),
  // Wiz Blog (Phase 24 SRC-16 wave B): vendor type (vendor convention), Threat Intelligence tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://www.wiz.io/feed/rss.xml, 200, application/xml; charset=utf-8, 755,062 bytes, 737 items, 737 dated, newestAgeHours 6.8, medianGapDays 1, maxPerWindow 8.
  // Robots 2026-12-01: allowed, Allow: /. Terms 2026-12-01: page renders client-side; no readable terms text; silence passes (D-04) (https://legal.wiz.io/legal#terms-of-use).
  // D-07 step 1: no tag feed found (www.wiz.io/blog, /blog/tag/research and /blog/tag/security checked).
  // D-07: mixed feed, on-topic 20 of 50 titles (Vercel sample 2026-12-01); title include kept 16, dropped 34; precision 0.88, recall 0.7.
  defineSource({
    id: "wiz",
    name: "Wiz Blog",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Wiz",
    homepage: "https://www.wiz.io/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "wiz",
    url: "https://www.wiz.io/feed/rss.xml",
    maxItems: 5,
    titleInclude:
      /^.*?\b(?:attack(?:s|ed|er|ers)?|cyberattacks?|campaigns?|malware|malicious|exploit(?:s|ed|ing|ation)?|compromis(?:e|es|ed)|phish(?:es|ed|ing)?|ransomware|webshells?|backdoors?|botnets?|threat actors?|threat groups?|vulnerabilit(?:y|ies)|vulnerable|zero-days?|0-days?|breach(?:es|ed)?|CVE-\d{4}-\d+|infostealers?|stealers?|trojans?|intrusions?|APT\d*|flaws?|hack(?:s|ed|ers|ing)?|RCE|hijack(?:s|ed|ing)?|leak(?:s|ed)?|bypass(?:es|ed|ing)?|bootkits?|rootkits?|DDoS|spyware|incidents?|patch tuesday|supply[- ]chain)\b/i,
  }),
  // Malwarebytes Blog (Phase 24 SRC-16 wave B): vendor type (vendor convention), Threat Intelligence tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://www.malwarebytes.com/blog/feed/index.xml, 200, text/xml; charset=UTF-8, 203,016 bytes, 20 items, 20 dated, newestAgeHours 2.7, medianGapDays 0, maxPerWindow 9.
  // Robots 2026-12-01: allowed, no rule for the feed path (200 robots.txt). Terms 2026-12-01: generic: no spiders, robots or crawlers to access or download Content; no aggregation or feed ban (https://www.malwarebytes.com/tos/).
  // D-07 step 1: no tag feed found (www.malwarebytes.com/blog and /blog/category/threat-intel checked).
  // D-07: mixed feed, on-topic 10 of 20 titles (Vercel sample 2026-12-01); title include kept 8, dropped 12; precision 1, recall 0.8.
  defineSource({
    id: "malwarebytes",
    name: "Malwarebytes Blog",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Malwarebytes",
    homepage: "https://www.malwarebytes.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "malwarebytes",
    url: "https://www.malwarebytes.com/blog/feed/index.xml",
    maxItems: 5,
    titleInclude:
      /^.*?\b(?:attack(?:s|ed|er|ers)?|cyberattacks?|campaigns?|malware|malicious|exploit(?:s|ed|ing|ation)?|compromis(?:e|es|ed)|phish(?:es|ed|ing)?|ransomware|webshells?|backdoors?|botnets?|threat actors?|threat groups?|vulnerabilit(?:y|ies)|vulnerable|zero-days?|0-days?|breach(?:es|ed)?|CVE-\d{4}-\d+|infostealers?|stealers?|trojans?|intrusions?|APT\d*|flaws?|hack(?:s|ed|ers|ing)?|RCE|hijack(?:s|ed|ing)?|leak(?:s|ed)?|bypass(?:es|ed|ing)?|bootkits?|rootkits?|DDoS|spyware|incidents?|patch tuesday|supply[- ]chain)\b/i,
  }),
  // ANY.RUN Malware Analysis (Phase 24 SRC-16 wave B): vendor type (vendor convention), Threat Intelligence tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://any.run/cybersecurity-blog/category/malware-analysis/feed/, 200, application/rss+xml; charset=UTF-8, 1,319,237 bytes, 10 items, 10 dated, newestAgeHours 511.1, medianGapDays 14, maxPerWindow 1.
  // Robots 2026-12-01: allowed, Allow: /. Terms 2026-12-01: generic: no automatic collection "through crawler bots"; no aggregation or feed ban (https://any.run/terms.pdf).
  // D-07 step 1: tag feed https://any.run/cybersecurity-blog/category/malware-analysis/feed/ (found on any.run/cybersecurity-blog/category/malware-analysis/); 10 of 10 on topic, no filter.
  defineSource({
    id: "anyrun",
    name: "ANY.RUN Malware Analysis",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "ANY.RUN",
    homepage: "https://any.run/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    pollTier: "P3",
    pollTierReason: "Demoted from P2: median gap about 14 days (probe 2026-12-01)",
    family: "anyrun",
    url: "https://any.run/cybersecurity-blog/category/malware-analysis/feed/",
  }),
  // JFrog Security Research (Phase 24 SRC-16 wave B): vendor type (vendor convention), Threat Intelligence tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://research.jfrog.com/rss.xml, 200, application/xml, 109,081 bytes, 9 items, 9 dated, newestAgeHours 19.8, medianGapDays 6.5, maxPerWindow 3.
  // Robots 2026-12-01: allowed, Allow: /. Terms 2026-12-01: generic: no automated system (robots, spiders) to access the Site; no aggregation or feed ban (https://jfrog.com/terms-of-use/).
  // D-07 step 1: tag feed https://research.jfrog.com/rss.xml (JFrog Security Research, found on research.jfrog.com, linked from jfrog.com/blog/); 8 of 9 on topic, no filter.
  defineSource({
    id: "jfrog",
    name: "JFrog Security Research",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "JFrog",
    homepage: "https://research.jfrog.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "jfrog",
    url: "https://research.jfrog.com/rss.xml",
  }),
  // Push Security Blog (Phase 24 SRC-16 wave B): vendor type (vendor convention), Threat Intelligence tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://pushsecurity.com/rss.xml, 200, text/xml, 898,629 bytes, 50 items, 50 dated, newestAgeHours 19.8, medianGapDays 6, maxPerWindow 6.
  // Robots 2026-12-01: allowed, Allow: /. Terms 2026-12-01: service terms for the product; no aggregation ban found (https://pushsecurity.com/legal/terms).
  // D-07 step 1 not looked up (not in the FEATURES.md mixed-feed set); the probe sample is under 80% on topic.
  // D-07: mixed feed, on-topic 12 of 50 titles (Vercel sample 2026-12-01); title include kept 12, dropped 38; precision 0.67, recall 0.67.
  defineSource({
    id: "push-security",
    name: "Push Security Blog",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Push Security",
    homepage: "https://pushsecurity.com/blog",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "push-security",
    url: "https://pushsecurity.com/rss.xml",
    maxItems: 5,
    titleInclude:
      /^.*?\b(?:attack(?:s|ed|er|ers)?|cyberattacks?|campaigns?|malware|malicious|exploit(?:s|ed|ing|ation)?|compromis(?:e|es|ed)|phish(?:es|ed|ing)?|ransomware|webshells?|backdoors?|botnets?|threat actors?|threat groups?|vulnerabilit(?:y|ies)|vulnerable|zero-days?|0-days?|breach(?:es|ed)?|CVE-\d{4}-\d+|infostealers?|stealers?|trojans?|intrusions?|APT\d*|flaws?|hack(?:s|ed|ers|ing)?|RCE|hijack(?:s|ed|ing)?|leak(?:s|ed)?|bypass(?:es|ed|ing)?|bootkits?|rootkits?|DDoS|spyware|incidents?|patch tuesday|supply[- ]chain)\b/i,
  }),
  // Censys Blog (Phase 24 SRC-16 wave B): vendor type (vendor convention), Threat Intelligence tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://censys.com/feed/, 200, application/rss+xml; charset=UTF-8, 149,105 bytes, 10 items, 10 dated, newestAgeHours 291.2, medianGapDays 1, maxPerWindow 3.
  // Robots 2026-12-01: allowed, no rule for the feed path (200 robots.txt). Terms 2026-12-01: platform service terms (no crawling the Service); no website aggregation or feed ban (https://censys.com/terms-and-conditions/).
  // D-07 step 1: no tag feed found (censys.com/resources/blog/ and /censys-arc/security-research/ checked).
  // D-07: mixed feed, on-topic 6 of 10 titles (Vercel sample 2026-12-01); title include kept 7, dropped 3; precision 0.71, recall 0.83.
  defineSource({
    id: "censys",
    name: "Censys Blog",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Censys",
    homepage: "https://censys.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "censys",
    url: "https://censys.com/feed/",
    titleInclude:
      /^.*?\b(?:attack(?:s|ed|er|ers)?|cyberattacks?|campaigns?|malware|malicious|exploit(?:s|ed|ing|ation)?|compromis(?:e|es|ed)|phish(?:es|ed|ing)?|ransomware|webshells?|backdoors?|botnets?|threat actors?|threat groups?|vulnerabilit(?:y|ies)|vulnerable|zero-days?|0-days?|breach(?:es|ed)?|CVE-\d{4}-\d+|infostealers?|stealers?|trojans?|intrusions?|APT\d*|flaws?|hack(?:s|ed|ers|ing)?|RCE|hijack(?:s|ed|ing)?|leak(?:s|ed)?|bypass(?:es|ed|ing)?|bootkits?|rootkits?|DDoS|spyware|incidents?|patch tuesday|supply[- ]chain)\b/i,
  }),
  // Intel 471 Blog (Phase 24 SRC-16 wave B): vendor type (vendor convention), Threat Intelligence tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://www.intel471.com/blog/feed, 200, application/rss+xml; charset=utf-8, 31,704 bytes, 50 items, 50 dated, newestAgeHours 313.5, medianGapDays 7, maxPerWindow 4.
  // Robots 2026-12-01: allowed, Allow: /. Terms 2026-12-01: no aggregation ban found (https://www.intel471.com/legal/terms-of-service).
  // D-07 step 1: no tag feed found (www.intel471.com/blog checked).
  // D-07: mixed feed, on-topic 31 of 50 titles (Vercel sample 2026-12-01); title include kept 18, dropped 32; precision 0.94, recall 0.55.
  defineSource({
    id: "intel-471",
    name: "Intel 471 Blog",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "Intel 471",
    homepage: "https://www.intel471.com/blog",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    pollTier: "P3",
    pollTierReason: "Demoted from P2: median gap about 7 days (probe 2026-12-01)",
    family: "intel-471",
    url: "https://www.intel471.com/blog/feed",
    titleInclude:
      /^.*?\b(?:attack(?:s|ed|er|ers)?|cyberattacks?|campaigns?|malware|malicious|exploit(?:s|ed|ing|ation)?|compromis(?:e|es|ed)|phish(?:es|ed|ing)?|ransomware|webshells?|backdoors?|botnets?|threat actors?|threat groups?|vulnerabilit(?:y|ies)|vulnerable|zero-days?|0-days?|breach(?:es|ed)?|CVE-\d{4}-\d+|infostealers?|stealers?|trojans?|intrusions?|APT\d*|flaws?|hack(?:s|ed|ers|ing)?|RCE|hijack(?:s|ed|ing)?|leak(?:s|ed)?|bypass(?:es|ed|ing)?|bootkits?|rootkits?|DDoS|spyware|incidents?|patch tuesday|supply[- ]chain)\b/i,
  }),
  // Security Affairs (Phase 24 SRC-16 wave B): news type (rewrite-heavy news, closest to hacker-news and help-net-security), Threat Intelligence tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://securityaffairs.com/feed, 200, application/rss+xml; charset=UTF-8, 106,917 bytes, 10 items, 10 dated, newestAgeHours 4.4, medianGapDays 0, maxPerWindow 6.
  // Robots 2026-12-01: allowed, no rule for the feed path (200 robots.txt). Terms 2026-12-01: no terms page found; silence passes (D-04).
  // D-07: not a mixed feed, on-topic 9 of 10 titles (Vercel sample 2026-12-01), no filter.
  // Cap: maxPerWindow 6, so maxItems 5 caps a busy day (D-13).
  defineSource({
    id: "security-affairs",
    name: "Security Affairs",
    tier: "Threat Intelligence",
    sourceType: "news",
    lang: "en",
    publisher: "Security Affairs",
    homepage: "https://securityaffairs.com/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    family: "security-affairs",
    url: "https://securityaffairs.com/feed",
    maxItems: 5,
    relation: "rewriter", // D-16: items mostly re-report CISA, vendor and other-outlet disclosures
  }),
  // GitLab Patch Releases (Phase 24 SRC-16 wave B): advisory type (advisory convention), Enterprise Security tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://docs.gitlab.com/releases/patch-releases.xml, 200, application/xml, 1,847,340 bytes, 115 items, 115 dated, newestAgeHours 163.8, medianGapDays 8, maxPerWindow 3.
  // Robots 2026-12-01: allowed, no rule for the feed path (200 robots.txt). Terms 2026-12-01: generic: no automated retrieval/scraping "unless otherwise permitted" by content licence; no aggregation or feed ban (https://handbook.gitlab.com/handbook/legal/policies/website-terms-of-use/).
  // D-07: not a mixed feed, on-topic 50 of 50 titles (Vercel sample 2026-12-01), no filter.
  // Size: probed body 1,847,340 bytes (about 1.8 MB) for 115 items. maxBodyBytes 3 MiB is headroom for growth over the 2 MiB default (research Pitfall 7). Above 2 MiB Next cannot cache the body, so it would be downloaded on every crawl (Pitfall 8), hence P2 rather than the advisory default P0.
  defineSource({
    id: "gitlab-patch-releases",
    name: "GitLab Patch Releases",
    tier: "Enterprise Security",
    sourceType: "advisory",
    lang: "en",
    publisher: "GitLab",
    homepage: "https://docs.gitlab.com/releases/",
    protocol: "atom",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    pollTier: "P2",
    pollTierReason: "Demoted from P0: body about 1.8 MB (probe 2026-12-01)",
    family: "gitlab",
    url: "https://docs.gitlab.com/releases/patch-releases.xml",
    maxBodyBytes: 3 * 1024 * 1024,
  }),
  // Siemens ProductCERT Advisories (Phase 24 SRC-16 wave B): advisory type (advisory convention), Enterprise Security tier.
  // Vercel-egress probe 2026-12-01 (preview, fetchWithValidatedRedirect): final URL https://cert-portal.siemens.com/productcert/rss/advisories.atom, 200, binary/octet-stream, 2,215,595 bytes, 2529 items, 2529 dated, newestAgeHours 19.8, medianGapDays 1, maxPerWindow 78.
  // Robots 2026-12-01: allowed, no rule for the feed path (200 robots.txt). Terms 2026-12-01: generic: no text or data mining of Siemens Digital Services; no aggregation or feed ban (https://www.siemens.com/en-us/terms-of-use/).
  // D-07: not a mixed feed, on-topic 50 of 50 titles (Vercel sample 2026-12-01), no filter.
  // Content type: Vercel egress received binary/octet-stream, so allowContentType "octet-stream" (the header check only widens; the parse still rejects a non-feed). 2,215,595 bytes (about 2.1 MB) for 2529 items, so maxBodyBytes 4 MiB (D-06 ceiling), uncached and re-downloaded on every crawl (Pitfall 8), polled at P2.
  // Cap: maxPerWindow 78, so maxItems 5 caps a busy day (D-13).
  defineSource({
    id: "siemens-productcert",
    name: "Siemens ProductCERT Advisories",
    tier: "Enterprise Security",
    sourceType: "advisory",
    lang: "en",
    publisher: "Siemens",
    homepage: "https://cert-portal.siemens.com/",
    protocol: "atom",
    region: "global",
    addedAt: "2026-12-01",
    verifiedAt: "2026-12-01",
    termsCheckedAt: "2026-12-01",
    pollTier: "P2",
    pollTierReason: "Demoted from P0: body about 2.1 MB (probe 2026-12-01)",
    family: "siemens",
    url: "https://cert-portal.siemens.com/productcert/rss/advisories.atom",
    maxItems: 5,
    maxBodyBytes: 4 * 1024 * 1024,
    allowContentType: "octet-stream",
  }),
];

// Rejected URLs (vendor configured through another feed, not gaps):
//   - Mandiant blog RSS: a cross-host redirect to an HTML page; Google Threat Intelligence covers Mandiant (Plan 07.1-03).
//   - Proofpoint /us/rss.xml: press releases; the Threat Insight feed covers Proofpoint (Plan 07.1-03).
//   - Chrome Releases default posts feed: redirects to plain-http FeedBurner; the label feed covers Chrome (Task 3).
