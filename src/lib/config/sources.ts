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
  // VulnCheck (Phase 32 SRC-22, D-21 swap candidate 1): vendor type (vendor convention), Threat Intelligence tier. Replaces risky-business.
  // Local-egress probe through fetchFeed (2026-12-23): ok, final URL https://www.vulncheck.com/feed/blog/atom.xml (no redirect), 200, application/xml, 198,218 bytes, 225 items, 225 dated, newestAgeHours 43.3, medianGapDays 5, maxPerWindow 7. Vercel-egress probe (D-21 step 3): pending, an end-of-phase check on the phase preview.
  // Robots 2026-12-23: allowed (200 robots.txt, `User-agent: *` with an empty `Disallow:`). Terms 2026-12-23 (https://www.vulncheck.com/terms): a generic ban on crawling, scraping or spidering any part of the Site, with no aggregation or feed rule. The blog page advertises this Atom feed with rel="alternate", so only the feed is read, as syndication.
  // On topic (read by hand, 30 newest titles): roughly three in four are exploit and vulnerability research, the rest company or product news; no filter.
  // Cap: maxPerWindow 7, so maxItems 5 caps a busy day (D-13). Host: the www host, because vulncheck.com redirects to it and the fetcher rejects cross-host redirects.
  defineSource({
    id: "vulncheck",
    name: "VulnCheck",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "VulnCheck",
    homepage: "https://www.vulncheck.com/",
    protocol: "atom",
    region: "global",
    addedAt: "2026-12-23",
    verifiedAt: "2026-12-23",
    termsCheckedAt: "2026-12-23",
    family: "vulncheck",
    url: "https://www.vulncheck.com/feed/blog/atom.xml",
    maxItems: 5,
  }),
  // GreyNoise (Phase 32 SRC-22, D-21 swap candidate 2): vendor type (vendor convention), Threat Intelligence tier. Replaces citizen-lab.
  // Local-egress probe through fetchFeed (2026-12-23): ok, final URL https://www.greynoise.io/blog/rss.xml (no redirect), 200, application/rss+xml; charset=utf-8, 91,069 bytes, 100 items, 100 dated, newestAgeHours 67.3, medianGapDays 6, maxPerWindow 4. Vercel-egress probe (D-21 step 3): pending, an end-of-phase check on the phase preview.
  // Robots 2026-12-23: allowed (200 robots.txt, a sitemap line and no rule). Terms 2026-12-23 (https://www.greynoise.io/terms): a customer EULA for the platform; no scraping, aggregation or feed ban found. The blog page links this feed.
  // On topic (read by hand, 30 newest titles): roughly half are threat reports, the rest product and company news; no filter (a titleInclude can be added later if the product posts crowd the page).
  defineSource({
    id: "greynoise",
    name: "GreyNoise",
    tier: "Threat Intelligence",
    sourceType: "vendor",
    lang: "en",
    publisher: "GreyNoise Intelligence",
    homepage: "https://www.greynoise.io/",
    protocol: "rss",
    region: "global",
    addedAt: "2026-12-23",
    verifiedAt: "2026-12-23",
    termsCheckedAt: "2026-12-23",
    family: "greynoise",
    url: "https://www.greynoise.io/blog/rss.xml",
  }),
];

// Rejected URLs (vendor configured through another feed, not gaps):
//   - Mandiant blog RSS: a cross-host redirect to an HTML page; Google Threat Intelligence covers Mandiant (Plan 07.1-03).
//   - Proofpoint /us/rss.xml: press releases; the Threat Insight feed covers Proofpoint (Plan 07.1-03).
//   - Chrome Releases default posts feed: redirects to plain-http FeedBurner; the label feed covers Chrome (Task 3).
