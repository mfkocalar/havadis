import type { SourceType } from "../types.ts";

/**
 * Every clustering constant and word list, in one config module (D-11).
 *
 * Plain .ts with relative imports only, so `node --test` loads it. Every value
 * below is LOW confidence until the golden set passes (D-05): the golden set
 * was committed first (DUP-07) and the thresholds are tuned to its labels in
 * plan 25-03, never the other way round. When in doubt a value is the stricter
 * one, because a wrong merge is worse than a missed merge.
 *
 * Word lists are written in the raw form a reader expects; `clusterRules.ts`
 * folds every entry with the same plural fold it applies to title tokens, once
 * at module load, so lists and titles always compare in one form.
 */

/** DUP-01: two articles are one story only when within this many hours. LOW confidence until the golden set passes. */
export const CLUSTER_WINDOW_HOURS = 48;

/** D-12: a cluster holds at most this many members, counted in distinct canonical URLs (D-13). LOW confidence until the golden set passes. */
export const MAX_CLUSTER_SIZE = 8;

/** D-14: an article naming more CVEs than this (subject plus mentioned) is a roundup and never matches. LOW confidence until the golden set passes. */
export const MAX_NAMED_CVES = 3;

/**
 * Shared content tokens a title-only match needs, together with one distinctive
 * token (D-11). Stays at the strict start value 2 (D-05). The plan 25-01 rare-name
 * rule change (MIN_SHARED_TOKENS 1) was tried in plan 25-02: it rescued none of
 * the 7 rows because matching is anchor-only (D-02), and the user reverted it on
 * 2026-12-06 (D-26). LOW confidence until the golden set passes.
 */
export const MIN_SHARED_TOKENS = 2;

/** Token-set Jaccard a title-only match must reach. LOW confidence until the golden set passes. */
export const JACCARD_MIN = 0.3;

/** A token is rare when at most this many units of the edition carry it (the cluster cap). LOW confidence until the golden set passes. */
export const TOKEN_DF_CEILING = 8;

/** Bounds a hostile title: only the first this many words are tokenized. LOW confidence until the golden set passes. */
export const MAX_TOKENS_PER_TITLE = 64;

/** CPU bound: a unit is compared with at most this many open clusters. LOW confidence until the golden set passes. */
export const MAX_CANDIDATES_PER_UNIT = 32;

/**
 * Lead order (D-01): advisory, CERT and government first, then research and
 * vendor, then news. Lower leads. `government` has no source today and sits
 * with advisory and CERT. LOW confidence until the golden set passes.
 */
export const TRUST_RANK: Record<SourceType, number> = {
  advisory: 0,
  cert: 0,
  government: 0,
  research: 1,
  vendor: 1,
  news: 2,
};

/** Function words and news verbs. Never content tokens. LOW confidence until the golden set passes. */
export const STOPWORDS: readonly string[] = (
  `a an and are as at be been but by for from has have how in into is it its of on or over says say said than that
   the their this to was were what when where which who why will with after about new via up out not no can could may
   might more most you your we our us all any one two three four five six seven eight nine ten just now off only too
   very also still use used using get gets got`
).split(/\s+/);

/**
 * Words that name a genre of story, not an event. Never content tokens. LOW confidence until the golden set passes.
 * Plan 25-03 (D-05, tighten only) added `post quantum cryptography cryptographic pqc`: the post-quantum posts of
 * real-2026-12-05 are separate stories that shared them (CrowdStrike + Zscaler J 0.44, NCSC-UK + Dark Reading J 0.30).
 */
export const GENERIC_TOKENS: readonly string[] = (
  `security critical vulnerability vulnerabilities flaw flaws bug bugs attack attacks attacker attackers hackers hacker
   hack hacked hacking data breach breaches cyber cyberattack cyberattacks patch patches patched update updates exploit
   exploited exploits exploiting malware threat threats users user million billion customers customer report reports
   warns warn warning stolen steal steals leak leaked leaks exposed expose exposes campaign campaigns targets targeting
   target targeted vulnerable fixes fix fixed risk risks software systems system service services access remote code
   execution zero day days weekly recap week company companies researchers research ransomware gang group claims claim
   claimed confirms confirmed alleged advisory advisories bulletin release
   cisa adds known catalog multiple product products affecting
   post quantum cryptography cryptographic pqc
   january february march june july august september october november december`
).split(/\s+/);

/**
 * Names too common to count as the distinctive token alone (D-11): big vendors,
 * platforms, countries and nationalities. They stay in the token list, so they
 * count toward overlap, but never make a title-only match distinctive.
 * LOW confidence until the golden set passes.
 */
export const BROAD_VENDORS: readonly string[] = (
  `microsoft google apple cisco amazon aws meta facebook windows android linux chrome ibm oracle adobe intel samsung
   github openai china chinese russia russian ukraine german european north korea iran israel`
).split(/\s+/);

/**
 * Product-level names that pass as the distinctive token even when many titles
 * carry them (D-11). Curated wins when a word sits in another list too.
 * LOW confidence until the golden set passes.
 */
export const CURATED_PRODUCTS: readonly string[] = (
  `netscaler citrix fortinet fortigate fortios fortiweb fortimanager fortisiem sonicwall sonicos ivanti pulse panos
   globalprotect openssh exchange sharepoint outlook azure entra mikrotik qnap synology veeam solarwinds confluence jira
   bitbucket atlassian wordpress joomla drupal php laravel openssl log4j spring struts moveit goanywhere cleo
   crowdstrike sentinelone barracuda vmware esxi vcenter broadcom juniper junos zyxel dlink netgear asus hikvision
   dahua`
).split(/\s+/);

const MONTHS = "(?:january|february|march|april|may|june|july|august|september|october|november|december)";

/**
 * Roundup-shaped titles (D-14, D-22, D-25), tested against the normalized,
 * decoration-stripped title (lowercase, punctuation already spaces). Each is
 * bounded, has no nested quantifier and no `g` or `y` flag, and is ES2017-safe.
 * The bare words "patch tuesday" are not a pattern, so a single-flaw story that
 * names Patch Tuesday stays matchable (D-25). LOW confidence until the golden
 * set passes.
 */
export const ROUNDUP_TITLE_PATTERNS: readonly RegExp[] = [
  // D-22: the one-CVE CISA KEV alert title form, anchored.
  /^cisa adds (?:one|two|three|four|five|six|seven|eight|nine|ten|\d{1,3}) known exploited vulnerabilit/,
  // D-25: a count of fixes or vulnerabilities.
  /\b\d{1,4} (?:new |security |critical |zero day )?(?:flaws|vulnerabilities|bugs|zero days)\b/,
  // D-25: a dated release, month then optional year then Patch Tuesday or security update.
  new RegExp(`\\b${MONTHS} (?:\\d{4} )?(?:patch tuesday|security updates?)\\b`),
  // D-25: the month-after form.
  new RegExp(`\\bpatch tuesday (?:for |of )?${MONTHS}\\b`),
  /\bin other news\b/,
  /\bweek in review\b/,
  /\bweekly recap\b/,
  /\bround ?up\b/,
  /\bstormcast\b/,
  /\bthreat intelligence report\b/,
  /\bsecurity update review\b/,
  /\bcyber brief\b/,
  /\bnewsletter\b/,
  /\bdigest\b/,
  /\bpodcast\b/,
];
