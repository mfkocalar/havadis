import {
  BROAD_VENDORS,
  CLUSTER_WINDOW_HOURS,
  CURATED_PRODUCTS,
  GENERIC_TOKENS,
  JACCARD_MIN,
  MAX_NAMED_CVES,
  MAX_TOKENS_PER_TITLE,
  MIN_SHARED_TOKENS,
  ROUNDUP_TITLE_PATTERNS,
  STOPWORDS,
  TOKEN_DF_CEILING,
} from "../config/clusterLexicon.ts";
import { SOURCES } from "../config/sources.ts";
import type { ClassifiedArticle } from "../types.ts";
import { normalizeTitleForDedupe } from "./normalizeTitleForDedupe.ts";

/**
 * Pure pairwise rules for deciding whether two articles are one story (DUP-01,
 * DUP-02). No clock (time comes only from the caller's `now`), no I/O, no
 * dependency: the similarity is a hand-written token-set Jaccard (D-06).
 */

/** What `matches` needs to know about one article. */
export type MatchSide = {
  source: string;
  time: number;
  cves: readonly string[];
  tokens: readonly string[];
  roundup: boolean;
};

export type MatchResult = { kind: "cve" | "title"; score: number };

/** Drop one trailing plural `s` from a token of at least 5 characters, never from `ss`. Applied to titles and to every list entry. */
export function fold(token: string): string {
  return token.length >= 5 && token.endsWith("s") && !token.endsWith("ss") ? token.slice(0, -1) : token;
}

// Folded sets, kept disjoint: curated wins, then stopwords, generic, broad (Pitfall 4).
const CURATED_SET = new Set(CURATED_PRODUCTS.map(fold));
const STOP_SET = new Set(STOPWORDS.map(fold).filter((t) => !CURATED_SET.has(t)));
const GENERIC_SET = new Set(GENERIC_TOKENS.map(fold).filter((t) => !CURATED_SET.has(t) && !STOP_SET.has(t)));
const BROAD_SET = new Set(
  BROAD_VENDORS.map(fold).filter((t) => !CURATED_SET.has(t) && !STOP_SET.has(t) && !GENERIC_SET.has(t)),
);

// Registry names and publishers, normalized: the only trailing segments stripTitleDecor may cut (DUP-06).
const PUBLISHER_KEYS = new Set(SOURCES.flatMap((s) => [s.name, s.publisher]).map((s) => normalizeTitleForDedupe(s)));

const TRAILING_SEPARATORS = [" - ", " \u2013 ", " \u2014 ", " | ", " : "];

/**
 * Strip publisher decoration before title matching (DUP-06, D-03): one leading
 * bracket tag, one leading label such as "Updated:", and one trailing segment
 * after the last separator, only when that segment is a registry source name or
 * publisher. Anchored and bounded; a real headline containing " - " is not cut.
 */
export function stripTitleDecor(title: string): string {
  let t = title.replace(/^\s*\[[^\]]{1,24}\]\s*/, "");
  t = t.replace(/^\s*(?:updated?|breaking|exclusive|correction)\s*:\s*/i, "");
  let cut = -1;
  let cutLen = 0;
  for (const sep of TRAILING_SEPARATORS) {
    const i = t.lastIndexOf(sep);
    if (i > cut) {
      cut = i;
      cutLen = sep.length;
    }
  }
  if (cut >= 0 && PUBLISHER_KEYS.has(normalizeTitleForDedupe(t.slice(cut + cutLen)))) t = t.slice(0, cut);
  t = t.trim();
  return t === "" ? title : t;
}

/** Content tokens of a title: normalized, stop and generic words dropped, plurals folded, first-seen order, at most MAX_TOKENS_PER_TITLE words read. */
export function titleTokens(title: string): string[] {
  const out: string[] = [];
  for (const w of normalizeTitleForDedupe(stripTitleDecor(title)).split(" ").slice(0, MAX_TOKENS_PER_TITLE)) {
    if (w.length < 3 || /^\d+$/.test(w) || w === "cve") continue;
    if (/^[a-z]{1,4}\d+$/.test(w) || /^\d+(?:st|nd|rd|th)$/.test(w)) continue;
    const f = fold(w);
    if (STOP_SET.has(f) || GENERIC_SET.has(f)) continue;
    if (!out.includes(f)) out.push(f);
  }
  return out;
}

/** Token-set Jaccard; 0 when both sets are empty. */
export function jaccard(a: readonly string[], b: readonly string[]): number {
  const union = new Set([...a, ...b]).size;
  if (union === 0) return 0;
  const inB = new Set(b);
  return a.filter((t) => inB.has(t)).length / union;
}

/** True for a roundup: a roundup-shaped title, or more than MAX_NAMED_CVES CVEs named in all (D-14, D-22, D-25). */
export function isRoundup(article: Pick<ClassifiedArticle, "title" | "cves" | "mentionedCves">): boolean {
  const t = normalizeTitleForDedupe(stripTitleDecor(article.title));
  return (
    ROUNDUP_TITLE_PATTERNS.some((p) => p.test(t)) ||
    article.cves.length + article.mentionedCves.length > MAX_NAMED_CVES
  );
}

/** The side of an article `matches` needs; `time` is clamped to `now`, infinity when the date does not parse. */
export function toMatchSide(
  article: Pick<ClassifiedArticle, "title" | "source" | "publishedAt" | "cves" | "mentionedCves">,
  now: number,
): MatchSide {
  const t = Date.parse(article.publishedAt);
  return {
    source: article.source,
    time: Number.isNaN(t) ? Number.POSITIVE_INFINITY : Math.min(t, now),
    cves: article.cves,
    tokens: titleTokens(article.title),
    roundup: isRoundup(article),
  };
}

/** A shared token is distinctive when curated, or when it is not a broad vendor and the edition carries it in at most TOKEN_DF_CEILING units (D-11). */
export function isDistinctive(token: string, df: ReadonlyMap<string, number>): boolean {
  return CURATED_SET.has(token) || (!BROAD_SET.has(token) && (df.get(token) ?? 0) <= TOKEN_DF_CEILING);
}

/**
 * Whether `unit` belongs to the story `anchor` founds. Null when the sources
 * are the same, either time is not finite, the unit is not within the window
 * after the anchor, or either side is a roundup. Otherwise "cve" when the
 * subject CVEs intersect, else "title" when the shared tokens reach
 * MIN_SHARED_TOKENS, one of them is distinctive and the Jaccard reaches
 * JACCARD_MIN. `score` is the Jaccard in both kinds.
 */
export function matches(unit: MatchSide, anchor: MatchSide, df: ReadonlyMap<string, number>): MatchResult | null {
  if (unit.source === anchor.source) return null;
  if (!Number.isFinite(unit.time) || !Number.isFinite(anchor.time)) return null;
  const dt = unit.time - anchor.time;
  if (dt < 0 || dt > CLUSTER_WINDOW_HOURS * 3_600_000) return null;
  if (unit.roundup || anchor.roundup) return null;
  const score = jaccard(unit.tokens, anchor.tokens);
  if (unit.cves.some((c) => anchor.cves.includes(c))) return { kind: "cve", score };
  const shared = unit.tokens.filter((t) => anchor.tokens.includes(t));
  if (shared.length < MIN_SHARED_TOKENS) return null;
  if (!shared.some((t) => isDistinctive(t, df))) return null;
  if (score < JACCARD_MIN) return null;
  return { kind: "title", score };
}
