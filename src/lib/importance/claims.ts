import { SOURCES } from "../config/sources.ts";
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

const EXPLOITATION = /\b(?:actively exploited|exploited in the wild|exploited in attacks)\b/;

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

export function detectClaim(article: Pick<Article, "title" | "summary" | "source" | "sourceType">): Claim | null {
  const text = `${article.title} ${article.summary}`.toLowerCase();
  if (!EXPLOITATION.test(text)) return null;
  return { speaker: speakerOf(article.source), authority: AUTHORITY_TYPES.has(article.sourceType) };
}

// Incident wording arrives with the full rule set in the next task.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function detectIncident(_article: Pick<Article, "title" | "summary">): IncidentKind | null {
  return null;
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
