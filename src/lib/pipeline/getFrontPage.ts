import { createHash } from "node:crypto";
import { fixtureEditionEnabled } from "../config/fixtureMode.ts";
import { SOURCES } from "../config/sources.ts";
import { fixtureArticles } from "../fixture/edition.ts";
import { fixtureSourceViews } from "../fixture/health.ts";
import { unknownSourceView } from "../ingest/health.ts";
import type { Article, ComposedFrontPage, SectionedFrontPageResult } from "../types.ts";
import { classify } from "./classify.ts";
import { dedupe } from "./dedupe.ts";
import { extractCves } from "./extractCves.ts";
import { fanOut } from "./fanOut.ts";
import { fetchSource } from "./fetchSource.ts";
import { groupBySection } from "./groupBySection.ts";
import { withSourceWindow } from "./applySourceWindow.ts";
import { scoreImportance } from "./importance.ts";

/**
 * A short, stable key for a story's client-side read/flag state. Hashing keeps
 * the feed-supplied URL itself out of client component props (T-01-07) and
 * out of the reader's localStorage. Dedupe already guarantees one card per
 * URL, so the key is unique on the page.
 */
function articleId(url: string): string {
  return createHash("sha256").update(url).digest("base64url").slice(0, 12);
}

/**
 * Pure, synchronous seam composing the post-fetch pipeline stages:
 * dedupe the same story arriving from more than one source down to its
 * earliest copy (NORM-02, D-01/D-02/D-03), then classify each surviving
 * article into its `Section` and extract its CVE IDs (UI-03, D-13), then
 * group into non-empty `SectionGroup`s, ranked within each section by tier
 * weight x recency decay (CLASSIFY-02) and ordered by
 * `SECTION_DISPLAY_ORDER` (D-12). `sections` is the runtime authority; the
 * flat `articles` field is always derived from it
 * (`sections.flatMap((g) => g.articles)`), never computed independently
 * (RESEARCH.md Open Question 1). `now` is threaded straight through to
 * `groupBySection`/`rankWithinSection` — nothing in this composition reads
 * the clock itself (D-09). The same `now` also stamps the result's
 * `generatedAt` ISO timestamp (Phase 4 D-13), so the page's "Updated" text
 * measures the snapshot the reader is looking at. Exists as its own export so later plans (and
 * this plan's own tests) can prove the composed pipeline hermetically,
 * without touching the network.
 *
 * Stage order: dedupe -> classify + extractCves + scoreImportance -> groupBySection (ranking
 * within). Dedupe runs first so classification, CVE extraction and ranking
 * only ever see one card per story — this is also what makes `page.tsx`'s
 * `key={article.url}` safe to rely on for uniqueness (dedupe guarantees no
 * two surviving articles share a `url`).
 */
export function composeFrontPage(
  articles: Article[],
  now: number
): ComposedFrontPage {
  const deduped = dedupe(articles);
  const classified = deduped.map((article) => {
    const section = classify(article);
    const cves = extractCves(article);
    const { importance, reason } = scoreImportance(article, section, cves);
    return {
      ...article,
      section,
      cves,
      importance,
      importanceReason: reason,
      id: articleId(article.url),
    };
  });
  const sections = groupBySection(classified, now);
  return {
    status: "ok",
    articles: sections.flatMap((group) => group.articles),
    sections,
    generatedAt: new Date(now).toISOString(),
  };
}

/**
 * The single orchestrator: fans `SOURCES` out concurrently via `fanOut`
 * (a `Promise.allSettled` fan-out over the never-throwing `fetchSource`),
 * applies each source's type-based lookback window (`LOOKBACK_HOURS`) per
 * source through `withSourceWindow`, then composes the classify/rank/group
 * stages via `composeFrontPage`, and returns the discriminated result.
 * Never throws. `now` defaults to `Date.now()`, sampled once per render
 * (D-09) — never read again inside the composed pipeline.
 *
 * A per-source failure is swallowed inside `fanOut` rather than
 * propagated here — a failure yields zero articles for that source and
 * the page renders CONTEXT.md D-03's quiet empty-state message, the same
 * treatment as a genuinely empty lookback window.
 *
 * Cut point (Phase 22, D-01): behind the fixture switch it composes the
 * committed fixture stories and makes no feed request. It sits outside the
 * try, so a disallowed switch throws out of here instead of becoming an error
 * result.
 */
export async function getFrontPage(now: number = Date.now()): Promise<SectionedFrontPageResult> {
  // Every status is unknown until Plan 23-05 adds a health store (SRC-14).
  const enabled = SOURCES.filter((s) => s.enabled);
  const sources = enabled.map((s) => unknownSourceView(s.id));
  if (fixtureEditionEnabled()) {
    return { ...composeFrontPage(fixtureArticles(now), now), sources: fixtureSourceViews(enabled, now) };
  }
  try {
    return { ...composeFrontPage(await fanOut(SOURCES, withSourceWindow(fetchSource, now)), now), sources };
  } catch (err) {
    // WR-03: page.tsx discards `reason` and renders the same quiet empty
    // state as a genuinely empty lookback window (D-03), so this log line is the
    // only operator-visible trail a total pipeline failure leaves behind.
    console.error("getFrontPage failed:", err);
    return {
      status: "error",
      reason: err instanceof Error ? err.message : "unknown getFrontPage error",
    };
  }
}
