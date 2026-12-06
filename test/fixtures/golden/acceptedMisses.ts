import type { AcceptedMiss } from "./golden.ts";

/**
 * Accepted misses (DUP-07, D-05): a labelled true pair the strict rules do
 * not merge, accepted by name. An entry only ever permits `url` to sit
 * outside the predicted story that holds most of its truth group; nothing
 * here permits a merge across truth groups, so a wrong merge always fails the
 * set. Frozen with the truth files after the plan 25-01 label approval: a
 * later entry needs the user's approval of that exact entry (T-25-01).
 */
export const ACCEPTED_MISSES: readonly AcceptedMiss[] = [
  // real-2026-11-09: measured misses of the v1.1 phase 8 capture
  {
    case: "real-2026-11-09",
    url: "https://www.helpnetsecurity.com/2026/11/09/artex-goes-from-pentesting-tool-to-attacker-staple-in-three-months/",
    reason: "measured: the Microsoft post is the earlier copy; the Help Net Security copy shares one token (artex) and sits 60 h later, outside the 48 h window (DUP-01, D-05)",
  },
  {
    case: "real-2026-11-09",
    url: "https://unit42.paloaltonetworks.com/europes-refrigeration-systems-attacks/",
    reason: "measured: the Unit 42 report is 57 h before The Hacker News copy and 65 h before Help Net Security, outside the 48 h window (DUP-01)",
  },
  {
    case: "real-2026-11-09",
    url: "https://www.theregister.com/cyber-crime/2026/11/09/japanese-homeware-giant-pulls-online-store-after-cloud-breach-puts-77m-records-at-risk/5308377",
    reason: "measured: '7.7M' versus '7.7 Million' share too few title tokens (D-05)",
  },
  {
    case: "real-2026-11-09",
    url: "https://hackread.com/hackers-steal-e100m-credit-mutuel-arkea-supplier-platform/",
    reason: "measured: one shared token and different figures ($133 million versus about 100 million euro) (D-05)",
  },
  // synthetic cases: decided consequences
  {
    case: "patch-tuesday",
    url: "https://securityweek.golden.test/microsoft-patches-57-vulnerabilities",
    reason: "D-25: roundup-shaped title (dated release or count of fixes), real roundup coverage stays separate",
  },
  {
    case: "patch-tuesday",
    url: "https://securityweek.golden.test/adobe-patches-41-flaws",
    reason: "D-25: roundup-shaped title (dated release or count of fixes), real roundup coverage stays separate",
  },
  {
    case: "late-copies",
    url: "https://securityweek.golden.test/vexlor-vpn-gateway",
    reason: "DUP-01 48 h window",
  },
  {
    case: "cap-8",
    url: "https://cap-outlet-9.golden.test/nexora-relay-flaw",
    reason: "D-12 cap 8",
  },
  {
    case: "cap-8",
    url: "https://cap-outlet-10.golden.test/nexora-relay-flaw",
    reason: "D-12 cap 8",
  },
  {
    case: "false-roundup",
    url: "https://bleepingcomputer.golden.test/larkspur-vpn-client",
    reason: "subject plus mentioned CVEs above 3 makes A a roundup (D-14), accepted trade-off",
  },
  // real-2026-12-05
  {
    case: "real-2026-12-05",
    url: "https://securityaffairs.com/204630/hacking/zimbra-flaws-let-attackers-hijack-mailboxes-and-bypass-password-resets.html",
    reason: "measured Jaccard 0.25 below the strict start value (D-05)",
  },
  {
    case: "real-2026-11-09",
    url: "https://thehackernews.com/2026/11/us-agencies-warn-refrigeration.html",
    reason: "D-26: accepted by the user on 2026-12-06; window against Unit 42 and jaccard<0.30 against Help Net Security, Jaccard 0.09",
  },
  {
    case: "real-2026-11-09",
    url: "https://www.helpnetsecurity.com/2026/11/09/copeland-xweb-refrigeration-controllers-spam-botnet/",
    reason: "D-26: accepted by the user on 2026-12-06; window against Unit 42 and jaccard<0.30 against The Hacker News, Jaccard 0.08",
  },
  {
    case: "real-2026-12-05",
    url: "https://www.helpnetsecurity.com/2026/12/04/microsoft-entra-id-device-code-phishing/",
    reason: "D-26: accepted by the user on 2026-12-06; jaccard<0.30, Jaccard 0.27",
  },
  {
    case: "real-2026-12-05",
    url: "https://www.securityweek.com/uk-advances-targeted-ransomware-payment-ban/",
    reason: "D-26: accepted by the user on 2026-12-06; shared<2 against The Hacker News and jaccard<0.30 against Industrial Cyber, Jaccard 0.14 and 0.18",
  },
  {
    case: "real-2026-12-05",
    url: "https://industrialcyber.co/ransomware/uk-plans-ransomware-payment-ban-across-public-sector-critical-infrastructure-mandatory-incident-reporting/",
    reason: "D-26: accepted by the user on 2026-12-06; jaccard<0.30, Jaccard 0.15 and 0.18",
  },
  {
    case: "real-2026-12-05",
    url: "https://www.helpnetsecurity.com/2026/12/04/google-chrome-ca-trust-changes/",
    reason: "D-26: accepted by the user on 2026-12-06; shared<2 (only chrome, no distinctive token), Jaccard 0.07",
  },
  {
    case: "real-2026-12-05",
    url: "https://www.bleepingcomputer.com/news/security/acronis-warns-of-new-backup-plugin-flaw-exploited-in-attacks/",
    reason: "D-26: accepted by the user on 2026-12-06; shared<2 against the CCCS advisory (only acroni), Jaccard 0.33",
  },
  {
    case: "real-2026-12-05",
    url: "https://www.securityweek.com/another-acronis-backup-plugin-zero-day-exploited-in-attacks/",
    reason: "D-26: accepted by the user on 2026-12-06; shared<2 against the CCCS advisory (only acroni), Jaccard 0.25",
  },
  {
    case: "real-2026-12-05",
    url: "https://www.helpnetsecurity.com/2026/12/04/doordash-data-breach-ai-tools/",
    reason: "D-26: accepted by the user on 2026-12-06; shared<2 against Cybersecurity Dive (only doordash), Jaccard 0.14",
  },
  {
    case: "real-2026-12-05",
    url: "https://www.securityweek.com/doordash-user-information-compromised-in-ai-assisted-attack/",
    reason: "D-26: accepted by the user on 2026-12-06; shared<2 against Cybersecurity Dive (only doordash), Jaccard 0.13",
  },
  {
    case: "real-2026-12-05",
    url: "https://databreaches.net/2026/12/04/doordash-says-customer-data-exposed-by-ai-enabled-cyberattack/",
    reason: "D-26: accepted by the user on 2026-12-06; shared<2 against Cybersecurity Dive (only doordash), Jaccard 0.17",
  },
  {
    case: "real-2026-12-05",
    url: "https://cyberscoop.com/openemr-vulnerabilities-exploited-vulncheck-cisa-kev/",
    reason: "D-26: accepted by the user on 2026-12-06; shared<2 against Bleeping Computer (only openemr), Jaccard 0.09",
  },
  {
    case: "real-2026-12-05",
    url: "https://databreaches.net/2026/12/04/attackers-exploit-openemr-vulnerabilities-that-cisa-kev-doesnt-even-mention/",
    reason: "D-26: accepted by the user on 2026-12-06; shared<2 against Bleeping Computer (only openemr), Jaccard 0.13",
  },
];
