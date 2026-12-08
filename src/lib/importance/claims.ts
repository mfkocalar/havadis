import { ROUNDUP_TITLE_PATTERNS } from "../config/clusterLexicon.ts";
import { SOURCES } from "../config/sources.ts";
import { normalizeTitleForDedupe } from "../pipeline/normalizeTitleForDedupe.ts";
import { stripTitleDecor } from "../pipeline/clusterRules.ts";
import type { Article, Claim, IncidentKind, SourceType } from "../types.ts";

/**
 * Text rules that can still raise a story (IMP-03, D-12 to D-16): an
 * exploitation claim made in an article's own title or summary, and a CVE-less
 * incident. Pure and clock-free. Patterns are word-bounded with bounded
 * quantifiers only, over text already capped upstream (title plus a
 * 400-code-point summary), so none can backtrack badly (T-26-19).
 */

// Registry lookup by unique source name, built like cluster.ts's BY_NAME.
const BY_NAME = new Map(SOURCES.map((s) => [s.name, s]));

/** Source types whose own claim is an authority claim (D-12); news and research claims are news claims (D-13). */
const AUTHORITY_TYPES: ReadonlySet<SourceType> = new Set<SourceType>(["vendor", "advisory", "cert", "government"]);

// A7: claim phrase families (D-15, D-16). Bare zero-day wording is not here: it needs a tie (ZERO_TIED below).
const CLAIM =
  /\b(?:actively exploited|exploited in the wild|exploited in attacks|exploited as an? zero-day|in[- ]the[- ]wild exploitation|under active exploitation)\b/g;
// G-26-4, user decision 2026-12-08 (ties only): zero-day wording is a claim only when, in the same clause and
// within 60 characters, it sits with exploited/exploiting, "under attack", "in the wild" or a CVE id, or when the
// item's own CVE list is non-empty (ZERO_WORD). "Attacks against" and the object after "in" are not ties; the
// program name Zero Day Initiative is not zero-day wording (readable() removes it).
const ZERO = "(?:zero[- ]|0-?)days?";
const TIE = "(?:exploited|exploiting|under attack|in the wild|cve-\\d{4}-\\d{4,7})";
const ZERO_TIED: readonly RegExp[] = [
  new RegExp(`\\b${ZERO}\\b[^.;?!]{0,60}\\b${TIE}\\b`, "g"),
  new RegExp(`\\b${TIE}\\b[^.;?!]{0,60}\\b${ZERO}\\b`, "g"),
];
const ZERO_WORD = new RegExp(`\\b${ZERO}\\b`, "g");
// G-26-5, user-approved 2026-12-08: "no" before at most one word and then patch, fix, update or workaround is a
// statement about the remedy, not a negation of the claim. It runs over the whole text before any rule, because
// the 20-character after-window cuts off phrases such as "no vendor-issued fix". NEGATOR itself is unchanged.
const NO_REMEDY = /\bno[ -](?:[\w'-]+ )?(?:patch(?:es)?|fix(?:es)?|updates?|workarounds?)\b/g;
// User-approved rule change (26-08, IMP-03, D-27): a news or research source also claims exploitation when
// exploited/exploiting is a verb about a flaw, or when a hacker, attacker or threat actor exploits something.
// Bare "exploit"/"exploits" is a noun too ("exploit code"), so it only counts after an attacker subject, and that
// needs a direct object that is not a gap ("attackers are exploiting - and how to close it" claims nothing).
const FLAW = "(?:flaws?|bugs?|vulnerabilit(?:y|ies)|cve-\\d{4}-\\d{4,7})";
const NEWS_EXPLOIT: readonly RegExp[] = [
  new RegExp(`\\b${FLAW}\\b (?:(?:is|are|was|were|being|been|now|also|still|again) )*exploited\\b`, "g"),
  new RegExp(`\\bexploit(?:ed|ing) (?:[\\w.+/'-]+ ){0,3}${FLAW}\\b`, "g"),
  /\b(?:hackers?|attackers?|threat actors?) (?:[\w'-]+ ){0,4}exploit(?:ed|ing)? (?!(?:[\w-]+ ){0,2}gaps?\b)[a-z0-9]/g,
];
// Not claims: the KEV catalog name, and a honeypot or hack-back doing the exploiting.
const KEV_NAME = /known exploited/g;
const HACK_BACK = /\bhoneypots?\b|\bhack(?:ing)?[- ]back\b/;
// D-15: an emergency directive from a CERT or government source is an authority claim.
const DIRECTIVE = /\bemergency directive\b/g;
const DIRECTIVE_TYPES: ReadonlySet<SourceType> = new Set<SourceType>(["cert", "government"]);

// A8: narrow incident wording, not the Breaches section keyword list. "ransomware" alone is policy talk
// ("ransomware payment ban"), so it needs an attack, actor or victim word beside it.
const INCIDENTS: readonly [IncidentKind, RegExp][] = [
  ["ransomware", /\b(?:ransomware (?:attacks?|gangs?|groups?|incidents?|operators?|hits?|strikes?)|by ransomware)\b/g],
  ["breach", /\b(?:data breach|breached|data leak)\b/g],
  ["supply-chain", /\bsupply[- ]chain (?:attack|compromise)s?\b/g],
];

// A7: a match is cancelled by a negator or hedge within this many characters before or after it, in the same clause.
const WINDOW_BEFORE = 40;
const WINDOW_AFTER = 20;
const NEGATOR = /\b(?:no|not|never|without|nor|denies|denied|denying)\b|n['\u2019]t\b/;
const HEDGE =
  /\b(?:could|can|may|might|would|possible|possibly|potential|potentially|if|whether|allegedly|suspected|unconfirmed|needs?|must|able|tr(?:y|ies|ying)|attempts?)\b/;
const CLAUSE_END = /[.;?!]/;

/**
 * The speaker printed in the sentence (A9, T-26-20): the registry publisher of
 * the source that made the claim, never text from the feed. A trailing
 * parenthesised acronym prints as the acronym (`... (CISA)` is `CISA`); a
 * source outside the registry falls back to its name.
 */
function speakerOf(source: string): string {
  const publisher = BY_NAME.get(source)?.publisher;
  if (publisher === undefined) return source;
  return /\(([A-Za-z0-9-]{2,12})\)\s*$/.exec(publisher)?.[1] ?? publisher;
}

/**
 * The text the rules read, or null when none applies: empty text, a question
 * title, or a roundup title (D-16). Hyphen variants fold to ASCII, a leading ZDI
 * "(0Day)" tag (disclosed without a patch, not exploited) and the program name
 * "Zero Day Initiative" are removed, and title and summary are one clause apart.
 */
function readable(article: Pick<Article, "title" | "summary">): string | null {
  const title = article.title.trim();
  if (title.endsWith("?")) return null;
  if (ROUNDUP_TITLE_PATTERNS.some((p) => p.test(normalizeTitleForDedupe(stripTitleDecor(title))))) return null;
  const fold = (t: string) => t.replace(/[\u2010\u2011]/g, "-").replace(/\s+/g, " ").toLowerCase();
  const text = `${fold(title).replace(/^(zdi-\d{2}-\d{1,6}:\s*)?\(0-?day\)\s*/, "$1")} . ${fold(article.summary)}`
    .replace(/zero-day initiative/g, " ")
    .replace(/zero day initiative/g, " ");
  return text.replace(/[.\s]+/g, " ").trim() === "" ? null : text;
}

/** True when `pattern` matches `text` somewhere that no negator or hedge in its own clause window cancels. */
function live(text: string, pattern: RegExp): boolean {
  for (const m of text.matchAll(pattern)) {
    const before = text.slice(Math.max(0, m.index - WINDOW_BEFORE), m.index);
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + WINDOW_AFTER);
    const stop = after.search(CLAUSE_END);
    // The match itself is searched too: "hackers could exploit ..." holds its hedge between subject and verb.
    const near = [
      m[0],
      before.slice(Math.max(before.search(/[.;?!][^.;?!]*$/) + 1, 0)),
      after.slice(0, stop === -1 ? undefined : stop),
    ];
    if (!near.some((side) => NEGATOR.test(side) || HEDGE.test(side))) return true;
  }
  return false;
}

export function detectClaim(
  article: Pick<Article, "title" | "summary" | "source" | "sourceType"> & { cves?: readonly string[] }
): Claim | null {
  const readableText = readable(article);
  if (readableText === null) return null;
  const text = readableText.replace(NO_REMEDY, "xx");
  const speaker = () => speakerOf(article.source);
  const zeroDay = ZERO_TIED.some((p) => live(text, p)) || ((article.cves?.length ?? 0) > 0 && live(text, ZERO_WORD));
  if (live(text, CLAIM) || zeroDay) return { speaker: speaker(), authority: AUTHORITY_TYPES.has(article.sourceType) };
  if (!AUTHORITY_TYPES.has(article.sourceType) && !HACK_BACK.test(text)) {
    const claimText = text.replace(KEV_NAME, " ");
    if (NEWS_EXPLOIT.some((p) => live(claimText, p))) return { speaker: speaker(), authority: false };
  }
  if (DIRECTIVE_TYPES.has(article.sourceType) && live(text, DIRECTIVE)) return { speaker: speaker(), authority: true };
  return null;
}

export function detectIncident(article: Pick<Article, "title" | "summary">): IncidentKind | null {
  const text = readable(article);
  if (text === null) return null;
  return INCIDENTS.find(([, pattern]) => live(text, pattern))?.[0] ?? null;
}

/** One article's detected text signals, carried to its story through memberIds (Pattern 5). */
export type Detected = { claim: Claim | null; incident: IncidentKind | null; publishedAt: string; source: string };

const timeOf = (iso: string): number => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t;
};

/** Authority before news, then earliest publishedAt, then source name; no tie ends on input position. */
function compare(a: Detected, b: Detected): number {
  const authority = Number(b.claim?.authority === true) - Number(a.claim?.authority === true);
  if (authority !== 0) return authority;
  const time = timeOf(a.publishedAt) - timeOf(b.publishedAt);
  if (time !== 0 && !Number.isNaN(time)) return time;
  return a.source < b.source ? -1 : a.source > b.source ? 1 : 0;
}

/** The story's claim: the best of its members' claims in the order above, or null. */
export function bestClaim(candidates: readonly Detected[]): Claim | null {
  return [...candidates].filter((c) => c.claim !== null).sort(compare)[0]?.claim ?? null;
}

/** The story's incident: the first member incident in the same order, or null. */
export function bestIncident(candidates: readonly Detected[]): IncidentKind | null {
  return [...candidates].filter((c) => c.incident !== null).sort(compare)[0]?.incident ?? null;
}
