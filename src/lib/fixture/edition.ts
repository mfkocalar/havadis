import type { Article, SourceTier, SourceType } from "../types.ts";

/**
 * The fixture edition's marker story title. A fixture build renders it on `/`,
 * which is how CI and the zero-request proof tell a fixture page from a live one.
 */
export const FIXTURE_MARKER_TITLE = "Havadis fixture edition marker: deterministic CI front page";

/**
 * The adversarial MOB-03 cases, exported so tests reference them instead of
 * copying text. All are ASCII-only, so JS string length, bytes, code points and
 * graphemes agree. No title holds an ampersand, angle bracket, double quote or
 * apostrophe, so each one appears verbatim in the built HTML.
 */

/** Exactly 160 characters, with spaces. */
export const FIXTURE_LONG_TITLE =
  "Fixture Standards Board publishes a deliberately wordy and unreasonably long headline so that title wrapping and the three line clamp are exercised at any width";

/** Exactly 160 characters, no space at all. */
export const FIXTURE_UNBROKEN_TITLE =
  "FixtureUnbrokenHeadlineAbcdefghijAbcdefghijAbcdefghijAbcdefghijAbcdefghijAbcdefghijAbcdefghijAbcdefghijAbcdefghijAbcdefghijAbcdefghijAbcdefghijAbcdefghijAbcdefg";

/** Exactly 60 characters, no space. */
export const FIXTURE_TOKEN = "Tok0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTU";

/** A title that holds the 60-character unbroken token among ordinary words. */
export const FIXTURE_TOKEN_TITLE = `Fixture Desk indexes ${FIXTURE_TOKEN} in a fictional archive`;

/** A title naming 12 distinct CVE IDs, so the chip overflow count renders. */
export const FIXTURE_TWELVE_CVE_TITLE =
  "Fixture CERT bulletin lists CVE-2099-30001, CVE-2099-30002, CVE-2099-30003, CVE-2099-30004, CVE-2099-30005, CVE-2099-30006, CVE-2099-30007, CVE-2099-30008, CVE-2099-30009, CVE-2099-30010, CVE-2099-30011, CVE-2099-30012 in one fictional suite";

/** The title of the one story whose summary is the empty string. */
export const FIXTURE_EMPTY_SUMMARY_TITLE = "Fixture Executive Digest runs a short item with no summary at all";

/** Phase 26 (D-09): the 2026-11-10 critique case where attackers exploit a recently KEV-listed CVE. */
export const FIXTURE_KEV_CRITIQUE_TITLE = "Fixture CERT says attackers exploit CVE-2099-10101 in the Zorblax file gateway";

/** Phase 26 (D-09): the critique case whose only signal is CVSS 10.0, so it is High, never "Critical severity". */
export const FIXTURE_CVSS_CRITIQUE_TITLE = "Fixture Wire reports a CVSS 10.0 flaw, CVE-2099-10102, in the Quillmeet meeting tool";

/** Phase 26: the lead title of the every-part story (two sources, the same two subject CVEs, 2 independent publishers). */
export const FIXTURE_EVERY_PART_TITLE = "Fixture Ministry Bulletin confirms CVE-2099-10201 and CVE-2099-10202 flaws in the Brindle edge gateway";

/** Phase 26: the story whose CVSS source reads unavailable while EPSS raises it. */
export const FIXTURE_CVSS_UNAVAILABLE_TITLE = "Fixture Intel Brief tracks a flaw, CVE-2099-10301, in the Tarnwick chat server";

/**
 * D-43: the worst-case Normal row's lead title (ASCII, no exploitation, attack,
 * ransomware or incident wording, so it stays Normal). Its outlet name is longer
 * than every registry source name and its tier the widest, so the 120 and 140 px
 * row gates and the source-name cap are measured on it.
 */
export const FIXTURE_WORST_CASE_TITLE =
  "Fixture Vulnerability and Threat Research Desk documents CVE-2099-10401, a flaw in the Harrowgate deployment console used by fictional teams";

/** One fictional incident reported by five sources: five URLs, five titles that normalise differently, one story once clustered (DUP-01). */
export const FIXTURE_CLUSTER_TITLES: readonly string[] = [
  "Fixtureland Freight confirms breach of its dispatch portal",
  "Dispatch portal breach hits Fixtureland Freight customers",
  "Fixtureland Freight breach: what the dispatch portal exposure means",
  "Fixtureland Freight dispatch portal exposure traced to a stale login",
  "Fixtureland Freight dispatch portal breach: customers urged to reset passwords",
];

export const FIXTURE_CLUSTER_URLS: readonly string[] = [
  "https://wire.fixture.test/fixtureland-freight-breach",
  "https://digest.fixture.test/dispatch-portal-breach",
  "https://labs.fixture.test/fixtureland-freight-breach-analysis",
  "https://intel.fixture.test/fixtureland-freight-portal-login",
  "https://vendor.fixture.test/fixtureland-freight-reset-passwords",
];

type FixtureSource = { host: string; source: string; sourceTier: SourceTier; sourceType: SourceType };

const WIRE: FixtureSource = { host: "wire", source: "Fixture Wire", sourceTier: "Tech & General", sourceType: "news" };
const LABS: FixtureSource = { host: "labs", source: "Fixture Labs", sourceTier: "Security Research", sourceType: "research" };
const ADVISORY: FixtureSource = { host: "advisory", source: "Fixture Advisory Desk", sourceTier: "Enterprise Security", sourceType: "advisory" };
const CERT: FixtureSource = { host: "cert", source: "Fixture CERT", sourceTier: "Government", sourceType: "cert" };
const MINISTRY: FixtureSource = { host: "ministry", source: "Fixture Ministry Bulletin", sourceTier: "Government", sourceType: "government" };
const VENDOR: FixtureSource = { host: "vendor", source: "Fixture Vendor Blog", sourceTier: "Enterprise Security", sourceType: "vendor" };
const INTEL: FixtureSource = { host: "intel", source: "Fixture Intel Brief", sourceTier: "Threat Intelligence", sourceType: "research" };
const RESEARCH_DESK: FixtureSource = { host: "researchdesk", source: "Fixture Vulnerability and Threat Research Desk", sourceTier: "Enterprise Security", sourceType: "advisory" };
const DIGEST: FixtureSource = { host: "digest", source: "Fixture Executive Digest", sourceTier: "Executive News", sourceType: "news" };

/**
 * Fictional mentioned CVEs by story slug (ENR-09): ten for the twelve-CVE
 * story (shows 3 and "and 7 more"), one for the login-library story. They are
 * absent from every title and summary, so they can never become chips. The
 * worst-case Normal row has one more (CVE-2099-40012), so it holds both the
 * "other outlets" and the "mentioned CVEs" expander triggers (D-43).
 */
export const FIXTURE_MENTIONED_CVES: Record<string, string[]> = {
  "twelve-cves": Array.from({ length: 10 }, (_, i) => `CVE-2099-${String(40001 + i)}`),
  "login-library": ["CVE-2099-40011"],
  "worst-case-strip": ["CVE-2099-40012"],
};

/**
 * The committed, hand-written stories a fixture build renders instead of the
 * 51 live feeds (D-03). Never a live capture, and consumed only behind the
 * fixture switch (`src/lib/config/fixtureMode.ts`). Every name, host and CVE ID
 * is fictional (reserved `fixture.test` host, CVE IDs in 2099). Each
 * `publishedAt` is `now` minus a fixed number of minutes, so the same `now`
 * always gives the same edition.
 *
 * Composed, the edition fills all 7 sections: Vulnerabilities 15 and
 * Advisories 9 (both collapse behind an expander), Ransomware exactly 8 (the
 * no-collapse boundary), Breaches 1 (the 5-copy cluster), and the rest small. It
 * covers all 6 source tiers and 6 source types, and critical, high and normal
 * importance. The CVE stories use CVE-2099-10001 to 10005 (10001 and 10003 KEV,
 * 10002 SSVC active, 10004 SSVC poc, 10005 no EPSS row), 10101 (recent KEV),
 * 10102 (CVSS 10.0 only), 10201 and 10202 (one story from two sources, every
 * signal part on 10201, the claim part from the ministry member's summary), 10301 (CVSS unavailable) and
 * 10401 (EPSS 5% and CVSS 8.8, under the High cut: the worst-case Normal row, one story from two outlets), and the 12-CVE title
 * uses CVE-2099-30001 to 30012.
 */
export function fixtureArticles(now: number): Article[] {
  const story = (
    s: FixtureSource,
    slug: string,
    minutesAgo: number,
    title: string,
    summary: string,
    url: string = `https://${s.host}.fixture.test/${slug}`,
  ): Article => ({
    title,
    url,
    source: s.source,
    sourceTier: s.sourceTier,
    sourceType: s.sourceType,
    publishedAt: new Date(now - minutesAgo * 60_000).toISOString(),
    summary,
    mentionedCves: FIXTURE_MENTIONED_CVES[slug] ?? [],
  });

  return [
    // Industry/Policy (the default bucket): the marker and the adversarial lengths.
    story(WIRE, "marker", 10, FIXTURE_MARKER_TITLE, "A fixed story that marks this page as the committed fixture edition."),
    story(DIGEST, "long-title", 12, FIXTURE_LONG_TITLE, "A fictional standards item whose headline is exactly 160 characters."),
    story(WIRE, "unbroken-title", 14, FIXTURE_UNBROKEN_TITLE, "A fictional item whose headline has no space in it at all."),
    story(WIRE, "token-title", 16, FIXTURE_TOKEN_TITLE, "A fictional item whose headline holds a 60 character unbroken token."),
    story(DIGEST, "no-summary", 18, FIXTURE_EMPTY_SUMMARY_TITLE, ""),
    story(MINISTRY, "reporting-rule", 20, "Fixture Ministry Bulletin outlines a sample reporting rule for small operators", "A fictional ministry sets a fictional reporting date for fictional operators."),

    // Vulnerabilities (15 rows, collapses).
    story(LABS, "cve-2099-10001", 25, "Fixture Labs details CVE-2099-10001, a flaw used in ransomware intrusions", "A fictional write-up of a fictional vulnerability, written for the fixture edition."),
    story(ADVISORY, "cve-2099-10002", 40, "Fixture Advisory Desk tracks CVE-2099-10002 in a demo product", "A fictional advisory about a fictional product, written for the fixture edition."),
    story(CERT, "twelve-cves", 3, FIXTURE_TWELVE_CVE_TITLE, "A fictional bulletin that names twelve fictional identifiers in its headline."),
    story(INTEL, "cve-2099-10003-10004", 15, "Fixture Intel Brief links CVE-2099-10003 and CVE-2099-10004 to a fictional gateway", "A fictional brief on two fictional identifiers affecting one fictional gateway."),
    story(MINISTRY, "router-flaw", 8, "Fixture Ministry Bulletin says a fictional router flaw is actively exploited", "Tracked as CVE-2099-10005 in a fictional router line, with no fix date given."),
    // Phase 26 (D-09, UI-SPEC): the two 2026-11-10 critique cases, the every-part story (two sources, the same two CVEs) and the CVSS-unavailable story.
    story(CERT, "attackers-exploit", 18, FIXTURE_KEV_CRITIQUE_TITLE, "A fictional bulletin on a fictional flaw used against fictional gateways."),
    story(WIRE, "cvss-ten", 26, FIXTURE_CVSS_CRITIQUE_TITLE, "A fictional report on a fictional flaw with a fictional top score."),
    story(CERT, "gateway-two-cves", 2, "Fixture CERT details attacks on CVE-2099-10201 and CVE-2099-10202 in the Brindle edge gateway", "A fictional write-up of two fictional flaws in one fictional gateway."),
    story(MINISTRY, "gateway-two-cves-confirmed", 4, FIXTURE_EVERY_PART_TITLE, "A fictional vendor confirms two fictional flaws in its fictional gateway, one exploited in the wild."),
    story(INTEL, "cvss-unavailable", 38, FIXTURE_CVSS_UNAVAILABLE_TITLE, "A fictional brief on a fictional flaw in a fictional chat server."),
    // D-43: the worst-case Normal row. The advisory type outranks news, so RESEARCH_DESK leads; the wire copy shares CVE-2099-10401 and clusters with it.
    story(RESEARCH_DESK, "worst-case-strip", 150, FIXTURE_WORST_CASE_TITLE, "A fictional write-up of a fictional flaw with a middling score, written for the fixture edition."),
    story(WIRE, "worst-case-strip-wire", 146, "Fixture Wire covers CVE-2099-10401, a flaw in the Harrowgate deployment console", "A fictional report on a fictional flaw in a fictional console."),
    story(LABS, "login-library", 55, "Fixture Labs explains a fictional vulnerability in a sample login library", "A calm explainer on how a fictional library mishandles a fictional token."),
    story(VENDOR, "storage-vulnerability", 70, "Fixture Vendor Blog describes a vulnerability in a demo storage appliance", "A fictional vendor describes a fictional fix for a fictional appliance."),
    story(WIRE, "plugin-flaw", 85, "Fixture Wire covers a flaw in a sample content plugin", "A fictional report on a fictional plugin used by fictional sites."),
    story(LABS, "parser-flaw", 100, "Fixture Labs reports a parser flaw in an invented unzip tool", "A fictional parser reads a fictional archive in an unexpected way."),
    story(DIGEST, "firmware-vulnerability", 130, "Fixture Executive Digest summarises a vulnerability in sample camera firmware", "A fictional summary for fictional executives about fictional cameras."),

    // Advisories (9 rows, collapses).
    story(ADVISORY, "print-server", 22, "Fixture Advisory Desk publishes an advisory for a sample print server", "A fictional advisory with fictional steps for a fictional print server."),
    story(VENDOR, "hub-advisory", 35, "Fixture Vendor Blog posts an advisory rating a sample hub as critical severity", "A fictional vendor rates a fictional hub and lists fictional versions."),
    story(CERT, "camera-warning", 48, "Fixture CERT warns operators about misconfigured sample cameras", "A fictional notice about fictional cameras left on default settings."),
    story(MINISTRY, "grid-advisory", 62, "Fixture Ministry Bulletin issues an advisory for sample grid controllers", "A fictional ministry lists fictional controllers and fictional settings."),
    story(ADVISORY, "switch-advisory", 77, "Fixture Advisory Desk issues an advisory on a demo network switch", "A fictional advisory for a fictional switch in a fictional lab."),
    story(VENDOR, "backup-advisory", 92, "Fixture Vendor Blog shares an advisory for sample backup software", "A fictional vendor shares fictional guidance for fictional backups."),
    story(CERT, "mail-warning", 108, "Fixture CERT warns about a mail gateway option", "A fictional notice about a fictional gateway option."),
    story(ADVISORY, "dns-advisory", 125, "Fixture Advisory Desk publishes an advisory for an invented DNS appliance", "A fictional advisory with fictional guidance for a fictional appliance."),
    story(MINISTRY, "meter-warning", 140, "Fixture Ministry Bulletin warns utilities about sample meter settings", "A fictional ministry warns fictional utilities about fictional meters."),

    // Ransomware (exactly 8 rows, does not collapse).
    story(INTEL, "crew-hospitals", 30, "Fixture Intel Brief tracks a ransomware crew targeting sample hospitals", "A fictional crew and its fictional targets, written for the fixture edition."),
    story(LABS, "loader-malware", 45, "Fixture Labs dissects a fictional loader malware family", "A fictional loader and the fictional steps it takes on a fictional host."),
    story(WIRE, "ransomware-school", 60, "Fixture Wire reports ransomware at a fictional school district", "A fictional district restores fictional systems after a fictional event."),
    story(INTEL, "trojan-banking", 75, "Fixture Intel Brief profiles a fictional banking trojan", "A fictional trojan aimed at fictional banking customers."),
    story(LABS, "wiper-malware", 90, "Fixture Labs finds malware that wipes fictional backup volumes", "A fictional wiper and the fictional volumes it targets."),
    story(DIGEST, "ransomware-costs", 105, "Fixture Executive Digest weighs the cost of ransomware for sample firms", "A fictional digest compares fictional costs for fictional firms."),
    story(VENDOR, "ransom-negotiation", 120, "Fixture Vendor Blog explains a fictional ransom negotiation", "A fictional vendor walks through a fictional negotiation."),
    story(WIRE, "clipper-malware", 135, "Fixture Wire covers a fictional clipper malware sample", "A fictional sample that swaps fictional wallet addresses."),

    // Breaches (1 row): one fictional incident, five sources, five URLs, five titles, clustered into one story led by Fixture Labs.
    story(WIRE, "fixtureland-freight-breach", 5, FIXTURE_CLUSTER_TITLES[0], "A fictional freight firm reports a fictional incident at its fictional portal.", FIXTURE_CLUSTER_URLS[0]),
    story(DIGEST, "dispatch-portal-breach", 7, FIXTURE_CLUSTER_TITLES[1], "Fictional customers of a fictional freight firm are told what happened.", FIXTURE_CLUSTER_URLS[1]),
    story(LABS, "fixtureland-freight-breach-analysis", 9, FIXTURE_CLUSTER_TITLES[2], "A fictional analysis of what the fictional portal showed to fictional visitors.", FIXTURE_CLUSTER_URLS[2]),
    story(INTEL, "fixtureland-freight-portal-login", 8, FIXTURE_CLUSTER_TITLES[3], "A fictional brief on how a fictional login was left open on a fictional portal.", FIXTURE_CLUSTER_URLS[3]),
    story(VENDOR, "fixtureland-freight-reset-passwords", 6, FIXTURE_CLUSTER_TITLES[4], "A fictional vendor tells fictional customers to reset fictional passwords.", FIXTURE_CLUSTER_URLS[4]),

    // Threat Intelligence (2 rows).
    story(INTEL, "new-campaign", 28, "Fixture Intel Brief links a new campaign to a fictional threat actor", "A fictional actor and its fictional targets."),
    story(LABS, "state-group", 52, "Fixture Labs describes a fictional nation-state group", "A fictional group and its fictional history."),

    // Tools/Techniques (2 rows).
    story(LABS, "log-tool", 33, "Fixture Labs releases an open tool for sorting sample logs", "A fictional tool that sorts fictional log lines."),
    story(VENDOR, "detection-framework", 66, "Fixture Vendor Blog describes a detection framework for sample networks", "A fictional framework for fictional networks."),
  ];
}
