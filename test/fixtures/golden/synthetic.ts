import { extractCves } from "../../../src/lib/pipeline/extractCves.ts";
import type { SourceTier, SourceType } from "../../../src/lib/types.ts";
import type { GoldenCase, GoldenRow, GoldenTruth } from "./golden.ts";

/**
 * Hand-built golden cases for every DUP-07 scenario and every decided
 * consequence (D-12, D-14, D-17, D-22, D-23, D-25). Test-only module (same
 * convention as makeArticle.ts). Built in code with explicit
 * `https://*.golden.test/...` URLs, fixed ISO times and a fixed `now` per case;
 * deliberately not makeArticle, whose shared counter would make URLs depend on
 * test order. Rows carry the same eight fields as the real cases; `cves` come
 * from the production `extractCves` on the title unless a case sets them
 * (standing in for CVE ids that a summary would carry).
 */

const SRC: Record<string, [SourceTier, SourceType]> = {
  "Bleeping Computer": ["Threat Intelligence", "news"],
  SecurityWeek: ["Enterprise Security", "news"],
  "The Record": ["Threat Intelligence", "news"],
  "Google Threat Intelligence": ["Threat Intelligence", "vendor"],
  "Google Project Zero": ["Security Research", "research"],
  "Help Net Security": ["Threat Intelligence", "news"],
  "Security Affairs": ["Threat Intelligence", "news"],
  "The Hacker News": ["Threat Intelligence", "news"],
  "Dark Reading": ["Enterprise Security", "news"],
  CyberScoop: ["Threat Intelligence", "news"],
  "Cybersecurity Dive": ["Enterprise Security", "news"],
  "DataBreaches.net": ["Threat Intelligence", "news"],
  "Krebs on Security": ["Security Research", "news"],
  "TechCrunch Security": ["Tech & General", "news"],
  "CISA Alerts": ["Government", "cert"],
  "CCCS Alerts and Advisories": ["Government", "cert"],
  "Fortinet Security Advisories": ["Enterprise Security", "advisory"],
  "Ivanti Security Advisories": ["Enterprise Security", "advisory"],
  "Cisco Security Advisories": ["Enterprise Security", "advisory"],
  "Cisco Talos": ["Threat Intelligence", "vendor"],
};

type Spec = { title: string; source: string; at: string; url: string; cves?: string[]; mentionedCves?: string[] };

function row(s: Spec): GoldenRow {
  const [sourceTier, sourceType] = SRC[s.source] ?? ["Tech & General", "news"];
  return {
    title: s.title,
    url: s.url,
    source: s.source,
    sourceTier,
    sourceType,
    publishedAt: s.at,
    cves: s.cves ?? extractCves({ title: s.title, summary: "" }),
    mentionedCves: s.mentionedCves ?? [],
  };
}

/** `base` plus `hours`, as an ISO string. */
function plus(base: string, hours: number): string {
  return new Date(Date.parse(base) + Math.round(hours * 3_600_000)).toISOString();
}

function group(rows: GoldenRow[], note: string, extra: { lead?: GoldenRow; independent?: number } = {}): GoldenTruth {
  const t: GoldenTruth = { urls: rows.map((r) => r.url), note };
  if (extra.lead) t.lead = extra.lead.url;
  if (extra.independent !== undefined) t.independent = extra.independent;
  return t;
}

function make(name: string, now: string, origin: string, rows: GoldenRow[], truth: GoldenTruth[]): GoldenCase {
  return { name, now, origin: `synthetic: ${origin}`, rows, truth };
}

// patch-tuesday (D-25, DUP-07 "two different Patch Tuesday stories")
function patchTuesday(): GoldenCase {
  const t0 = "2026-12-08T18:00:00.000Z";
  const msBc = row({ title: "Microsoft December 2026 Patch Tuesday fixes 57 flaws, 2 zero-days", source: "Bleeping Computer", at: plus(t0, 0.17), url: "https://bleepingcomputer.golden.test/microsoft-december-2026-patch-tuesday" });
  const msSw = row({ title: "Microsoft Patches 57 Vulnerabilities in December 2026 Patch Tuesday", source: "SecurityWeek", at: plus(t0, 1.5), url: "https://securityweek.golden.test/microsoft-patches-57-vulnerabilities" });
  const adBc = row({ title: "Adobe December 2026 security updates fix 41 vulnerabilities", source: "Bleeping Computer", at: plus(t0, 0.67), url: "https://bleepingcomputer.golden.test/adobe-december-2026-security-updates" });
  const adSw = row({ title: "Adobe Patches 41 Flaws in December 2026 Security Updates", source: "SecurityWeek", at: plus(t0, 1.83), url: "https://securityweek.golden.test/adobe-patches-41-flaws" });
  const clfsBc = row({ title: "Microsoft fixes exploited CLFS zero-day on Patch Tuesday", source: "Bleeping Computer", at: plus(t0, 0.33), url: "https://bleepingcomputer.golden.test/microsoft-fixes-exploited-clfs-zero-day", cves: ["CVE-2026-70001"] });
  const clfsSw = row({ title: "Windows CLFS zero-day exploited in attacks, patched on Patch Tuesday", source: "SecurityWeek", at: plus(t0, 1.0), url: "https://securityweek.golden.test/windows-clfs-zero-day-exploited", cves: ["CVE-2026-70001"] });
  return make(
    "patch-tuesday",
    "2026-12-09T06:00:00.000Z",
    "Patch Tuesday 2026-12-08: two roundup-shaped release stories (Microsoft, Adobe) that must never merge with each other, and a single-flaw story that must cluster (D-25)",
    [msBc, msSw, adBc, adSw, clfsBc, clfsSw],
    [
      group([msBc, msSw], "Microsoft December 2026 Patch Tuesday roundup: roundup-shaped titles (a dated release and a count of fixes) stay separate cards (D-25)"),
      group([adBc, adSw], "Adobe December 2026 Patch Tuesday roundup: roundup-shaped titles stay separate cards, and never merge with the Microsoft roundup (D-25)"),
      group([clfsBc, clfsSw], "CLFS zero-day: a single-flaw story that only names Patch Tuesday clusters through its one subject CVE (D-25)", { lead: clfsBc, independent: 2 }),
    ],
  );
}

// roundup-40-cve (DUP-07, SC5; D-04, D-13, D-14)
function roundup40(): GoldenCase {
  const t0 = "2026-12-07T08:00:00.000Z";
  const ids = Array.from({ length: 40 }, (_, i) => `CVE-2026-${40001 + i}`);
  const title = `December 2026 security roundup: ${ids.join(", ")}`;
  const roundup = row({ title, source: "Cisco Talos", at: t0, url: "https://talos.golden.test/december-2026-roundup" });
  const copy = row({ title, source: "Cisco Security Advisories", at: plus(t0, 0.5), url: "https://talos.golden.test/december-2026-roundup?utm_source=rss" });
  const singles = [
    ["Gadgetron firmware flaw lets attackers reset admin passwords", "Bleeping Computer"],
    ["Pellucid camera hub exposes live streams to the internet", "The Record"],
    ["Brantley printer driver bug opens a path to SYSTEM", "Dark Reading"],
    ["Ostrava Mail relay accepts forged senders", "CyberScoop"],
    ["Hollis thermostat app leaks home addresses", "Cybersecurity Dive"],
    ["Tarnwick license server crashes on crafted requests", "DataBreaches.net"],
  ].map(([t, source], i) =>
    row({ title: t, source, at: plus(t0, 2 + i), url: `https://single-${i + 1}.golden.test/story`, cves: [ids[i]] }),
  );
  const pairA = row({ title: "Initech VPN appliance bug under active attack", source: "Krebs on Security", at: plus(t0, 9), url: "https://krebs.golden.test/initech-vpn-attack", cves: [ids[19]] });
  const pairB = row({ title: "Hackers target Initech VPN gateway vulnerability", source: "TechCrunch Security", at: plus(t0, 11), url: "https://techcrunch.golden.test/initech-vpn-gateway", cves: [ids[19]] });
  return make(
    "roundup-40-cve",
    "2026-12-08T12:00:00.000Z",
    "a roundup naming 40 CVE ids in its title, its exact copy from a second feed, six single-CVE stories sharing one id each, and a pair that merges by CVE without the roundup bridging (D-04, D-13, D-14)",
    [roundup, copy, ...singles, pairA, pairB],
    [
      group([roundup, copy], "40-CVE roundup: the same canonical URL from two feeds is one story (D-13); it never joins any other story (D-14)"),
      group([pairA, pairB], "Initech VPN: two outlets on one CVE the roundup also names merge by CVE, with the roundup never bridging (D-04, D-14)", { lead: pairA, independent: 2 }),
    ],
  );
}

// generic-titles
function genericTitles(): GoldenCase {
  const t0 = "2026-12-04T09:00:00.000Z";
  const rows = [
    row({ title: "Critical Security Update", source: "Dark Reading", at: t0, url: "https://darkreading.golden.test/critical-security-update" }),
    row({ title: "Critical Security Update", source: "SecurityWeek", at: plus(t0, 1), url: "https://securityweek.golden.test/critical-security-update" }),
    row({ title: "Security advisory", source: "Fortinet Security Advisories", at: plus(t0, 2), url: "https://fortinet.golden.test/security-advisory" }),
    row({ title: "Security advisory", source: "Ivanti Security Advisories", at: plus(t0, 3), url: "https://ivanti.golden.test/security-advisory" }),
    row({ title: "Acme security advisory (AV26-101)", source: "CCCS Alerts and Advisories", at: plus(t0, 4), url: "https://cccs.golden.test/av26-101" }),
    row({ title: "Acme security advisory (AV26-102)", source: "CCCS Alerts and Advisories", at: plus(t0, 5), url: "https://cccs.golden.test/av26-102" }),
  ];
  return make("generic-titles", "2026-12-04T18:00:00.000Z", "identical generic titles from two outlets and two vendors, and a same-source advisory series: all separate", rows, []);
}

// abc-chain (DUP-01, D-02)
function abcChain(): GoldenCase {
  const t0 = "2026-12-04T08:00:00.000Z";
  const a = row({ title: "Zorbex Quillon appliance zero-day exploited", source: "Bleeping Computer", at: t0, url: "https://bleepingcomputer.golden.test/zorbex-quillon-appliance" });
  const b = row({ title: "Zorbex Quillon flaw at Mistwood Harbor", source: "The Record", at: plus(t0, 12), url: "https://therecord.golden.test/zorbex-quillon-mistwood" });
  const c = row({ title: "Mistwood Harbor outage", source: "SecurityWeek", at: plus(t0, 36), url: "https://securityweek.golden.test/mistwood-harbor-outage" });
  return make(
    "abc-chain",
    "2026-12-05T20:00:00.000Z",
    "A then B then C in time: A and B share zorbex and quillon, B and C share mistwood and harbor, A and C share nothing; C must not be pulled in through B (DUP-01, D-02)",
    [a, b, c],
    [group([a, b], "A-B-C chain: A and B share two distinctive tokens and are one story; C shares tokens only with B and stays alone (anchor-only matching, D-02)")],
  );
}

// late-copies (DUP-01)
function lateCopies(): GoldenCase {
  const t0 = "2026-12-01T00:00:00.000Z";
  const anchor = row({ title: "Vexlor VPN gateway under attack", source: "Bleeping Computer", at: t0, url: "https://bleepingcomputer.golden.test/vexlor-vpn-gateway" });
  const in47 = row({ title: "Vexlor VPN gateway under attack", source: "The Record", at: plus(t0, 47), url: "https://therecord.golden.test/vexlor-vpn-gateway" });
  const in49 = row({ title: "Vexlor VPN gateway under attack", source: "SecurityWeek", at: plus(t0, 49), url: "https://securityweek.golden.test/vexlor-vpn-gateway" });
  return make(
    "late-copies",
    plus(t0, 50),
    "an anchor at t0, a copy at t0+47 h that joins and a copy at t0+49 h outside the 48 h window (DUP-01)",
    [anchor, in47, in49],
    [group([anchor, in47, in49], "Late copies: the 47 h copy joins the anchor, the 49 h copy cannot (DUP-01 48 h window)")],
  );
}

// cap-8 (D-12)
function cap8(): GoldenCase {
  const t0 = "2026-12-06T10:00:00.000Z";
  const rows = Array.from({ length: 10 }, (_, i) =>
    row({
      title: "Nexora relay flaw exploited in the wild",
      source: `Cap Outlet ${i + 1}`,
      at: plus(t0, i / 60),
      url: `https://cap-outlet-${i + 1}.golden.test/nexora-relay-flaw`,
      cves: ["CVE-2026-48888"],
    }),
  );
  return make(
    "cap-8",
    "2026-12-06T18:00:00.000Z",
    "ten distinct URLs from ten outlets about one event, one minute apart, all with one subject CVE (D-12)",
    rows,
    [group(rows, "Cap 8: ten copies of one event; a story holds at most 8 members, so the two latest sit outside (D-12). The shared subject CVE is the match key because the title tokens stop being distinctive past 8 anchors (D-04)")],
  );
}

// independence (D-16, D-17, D-23, SRC-17)
function independence(): GoldenCase {
  const t0 = "2026-12-05T06:00:00.000Z";
  const e1 = [
    row({ title: "Brightwave exposes customer vault keys, attackers say", source: "Google Project Zero", at: t0, url: "https://projectzero.golden.test/brightwave-vault-keys" }),
    row({ title: "Help Net Security on the Brightwave vault key exposure", source: "Help Net Security", at: plus(t0, 1), url: "https://helpnet.golden.test/brightwave-vault" }),
    row({ title: "Brightwave incident: what we know so far", source: "Bleeping Computer", at: plus(t0, 2), url: "https://bleepingcomputer.golden.test/brightwave-incident" }),
    row({ title: "Security Affairs summary of the Brightwave incident", source: "Security Affairs", at: plus(t0, 3), url: "https://securityaffairs.golden.test/brightwave" }),
    row({ title: "Unlisted Outlet reports Brightwave key exposure", source: "Unlisted Outlet", at: plus(t0, 4), url: "https://unlisted.golden.test/brightwave" }),
    row({ title: "Brightwave: the key exposure explained", source: "Google Threat Intelligence", at: plus(t0, 5), url: "https://googlethreatintel.golden.test/brightwave-explained" }),
  ].map((r) => ({ ...r, cves: ["CVE-2026-60001"] }));
  const e2 = [
    row({ title: "Dunmore router botnet doubles in size", source: "The Hacker News", at: plus(t0, 7), url: "https://thehackernews.golden.test/dunmore-botnet", cves: ["CVE-2026-60002"] }),
    row({ title: "Security Affairs on the Dunmore router botnet", source: "Security Affairs", at: plus(t0, 9), url: "https://securityaffairs.golden.test/dunmore-botnet", cves: ["CVE-2026-60002"] }),
  ];
  return make(
    "independence",
    "2026-12-05T20:00:00.000Z",
    "rewriters and same-family feeds listed but not counted; an all-rewriter story (D-16, D-17, D-23)",
    [...e1, ...e2],
    [
      group(e1, "Independence: Google Project Zero and Google Threat Intelligence are one family (Recorded Future left the registry in Phase 32), Bleeping Computer and the unlisted outlet count, Help Net Security and Security Affairs are rewriters, so 3; the research copy leads over vendor and news (D-01) and no rewriter leads (D-23)", { lead: e1[0], independent: 3 }),
      group(e2, "All-rewriter story: The Hacker News and Security Affairs only, so the count is 0 and the earliest leads (D-17, D-23 exception)", { lead: e2[0], independent: 0 }),
    ],
  );
}

// decoration (DUP-06, D-03)
function decoration(): GoldenCase {
  const t0 = "2026-12-04T10:00:00.000Z";
  const base = "Wexton Dynamics confirms breach of customer billing portal";
  const rows = [
    row({ title: `[Updated] ${base}`, source: "Cybersecurity Dive", at: t0, url: "https://cybersecuritydive.golden.test/wexton-billing-portal" }),
    row({ title: `${base} - SecurityWeek`, source: "DataBreaches.net", at: plus(t0, 2), url: "https://databreaches.golden.test/wexton-billing-portal" }),
    row({ title: `${base} | Bleeping Computer`, source: "CyberScoop", at: plus(t0, 4), url: "https://cyberscoop.golden.test/wexton-billing-portal" }),
  ];
  return make(
    "decoration",
    "2026-12-04T20:00:00.000Z",
    "the same headline with a leading [Updated] tag and with trailing publisher names",
    rows,
    [group(rows, "Decoration: a leading [Updated] tag and trailing publisher suffixes are stripped before matching (DUP-06, D-03)", { lead: rows[0], independent: 3 })],
  );
}

// false-roundup (D-14 trade-off)
function falseRoundup(): GoldenCase {
  const t0 = "2026-12-04T07:00:00.000Z";
  const b = row({ title: "Larkspur VPN client flaw gives attackers SYSTEM", source: "SecurityWeek", at: t0, url: "https://securityweek.golden.test/larkspur-vpn-client", cves: ["CVE-2026-61001"] });
  const a = row({ title: "Larkspur VPN client bug: patch now", source: "Bleeping Computer", at: plus(t0, 3), url: "https://bleepingcomputer.golden.test/larkspur-vpn-client", cves: ["CVE-2026-61001"], mentionedCves: ["CVE-2026-61002", "CVE-2026-61003", "CVE-2026-61004"] });
  return make(
    "false-roundup",
    "2026-12-04T20:00:00.000Z",
    "a single-CVE story whose full text names three other CVEs, and a clean single-CVE story on the same flaw (D-14 trade-off)",
    [b, a],
    [group([b, a], "False roundup: one subject CVE plus three mentioned CVEs makes the later article a roundup (D-14), so it never clusters; accepted trade-off in the strict direction")],
  );
}

// kev-alert (D-22)
function kevAlert(): GoldenCase {
  const t0 = "2026-12-04T12:00:00.000Z";
  const kev = row({ title: "CISA Adds One Known Exploited Vulnerability to Catalog", source: "CISA Alerts", at: t0, url: "https://cisa.golden.test/kev-one-quenlox", cves: ["CVE-2026-62001"] });
  const n1 = row({ title: "Hackers exploit Quenlox backup server flaw in ransomware attacks", source: "Bleeping Computer", at: plus(t0, 3), url: "https://bleepingcomputer.golden.test/quenlox-backup-flaw", cves: ["CVE-2026-62001"] });
  const n2 = row({ title: "Quenlox Backup vulnerability added to CISA KEV", source: "SecurityWeek", at: plus(t0, 5), url: "https://securityweek.golden.test/quenlox-backup-kev", cves: ["CVE-2026-62001"] });
  return make(
    "kev-alert",
    "2026-12-05T06:00:00.000Z",
    "a one-CVE CISA KEV alert and two news stories on the same CVE (D-22)",
    [kev, n1, n2],
    [group([n1, n2], "KEV alert: the two news outlets on the Quenlox flaw are one story; the one-CVE CISA alert stays its own card (D-22)", { lead: n1, independent: 2 })],
  );
}

// cert-lead (DUP-03, D-01)
function certLead(): GoldenCase {
  const t0 = "2026-12-04T08:00:00.000Z";
  const n1 = row({ title: "Orlin file transfer flaw exploited by ransomware crew", source: "Bleeping Computer", at: t0, url: "https://bleepingcomputer.golden.test/orlin-file-transfer", cves: ["CVE-2026-63001"] });
  const n2 = row({ title: "Orlin MFT zero-day used for data theft", source: "The Record", at: plus(t0, 2), url: "https://therecord.golden.test/orlin-mft", cves: ["CVE-2026-63001"] });
  const cert = row({ title: "Orlin security advisory (AV26-2001)", source: "CCCS Alerts and Advisories", at: plus(t0, 9), url: "https://cccs.golden.test/av26-2001", cves: ["CVE-2026-63001"] });
  return make(
    "cert-lead",
    "2026-12-04T20:00:00.000Z",
    "a CERT advisory published after two news outlets on the same CVE (DUP-03, D-01)",
    [n1, n2, cert],
    [group([n1, n2, cert], "Cert lead: the CCCS advisory leads although it is the latest copy (D-01)", { lead: cert, independent: 3 })],
  );
}

export const SYNTHETIC_CASES: readonly GoldenCase[] = [
  patchTuesday(),
  roundup40(),
  genericTitles(),
  abcChain(),
  lateCopies(),
  cap8(),
  independence(),
  decoration(),
  falseRoundup(),
  kevAlert(),
  certLead(),
];
