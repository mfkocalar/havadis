import { fixtureEditionEnabled } from "../config/fixtureMode.ts";
import { SOURCES } from "../config/sources.ts";
import { fixtureArticles } from "../fixture/edition.ts";
import { fixtureSourceViews } from "../fixture/health.ts";
import { runIngest } from "../ingest/runIngest.ts";
import { NULL_STORE, type Store } from "../state/store.ts";
import type { Article, ComposedFrontPage, SectionedFrontPageResult } from "../types.ts";
import { classify } from "./classify.ts";
import { clusterStories } from "./cluster.ts";
import { extractCves } from "./extractCves.ts";
import { groupBySection } from "./groupBySection.ts";
import { scoreImportance } from "./importance.ts";
import { storyId } from "./storyId.ts";

/**
 * Pure, synchronous seam composing the post-fetch pipeline stages:
 * classify each article into its `Section`, extract its CVE IDs (UI-03,
 * D-13) and score its importance, then cluster the same story arriving from
 * more than one outlet into one `Story` (DUP-01, DUP-02), then group into
 * non-empty `SectionGroup`s, ranked within each section by tier weight x
 * recency decay (CLASSIFY-02) and ordered by `SECTION_DISPLAY_ORDER` (D-12).
 * `sections` is the runtime authority; the flat `articles` field is always
 * derived from it (`sections.flatMap((g) => g.articles)`), never computed
 * independently (RESEARCH.md Open Question 1). `now` is threaded straight
 * through to `clusterStories` and `groupBySection`/`rankWithinSection` —
 * nothing in this composition reads the clock itself (D-09). The same `now`
 * also stamps the result's `generatedAt` ISO timestamp (Phase 4 D-13), so the
 * page's "Updated" text measures the snapshot the reader is looking at.
 * Exists as its own export so later plans (and this plan's own tests) can
 * prove the composed pipeline hermetically, without touching the network.
 *
 * Stage order: classify + extractCves + scoreImportance -> clusterStories ->
 * groupBySection (ranking within). Uniqueness of the page key now rests on the
 * story id (D-07), the hash of the earliest member's canonical URL. Retained
 * members replace the silent drop of the old dedupe stage (DUP-03). Every cap
 * hit logs one closed-value line, story id and integers only (T-25-10).
 */
export function composeFrontPage(
  articles: Article[],
  now: number
): ComposedFrontPage {
  const classified = articles.map((article) => {
    const section = classify(article);
    const cves = extractCves(article);
    const { importance, reason } = scoreImportance(article, section, cves);
    return {
      ...article,
      section,
      cves,
      importance,
      importanceReason: reason,
      id: storyId(article.url),
    };
  });
  const { stories, capHits } = clusterStories(classified, now);
  for (const { id, n } of capHits) console.warn(`cluster ${JSON.stringify({ cap: 1, id, n })}`);
  const sections = groupBySection(stories, now);
  return {
    status: "ok",
    articles: sections.flatMap((group) => group.articles),
    sections,
    generatedAt: new Date(now).toISOString(),
  };
}

/**
 * The single orchestrator: runs every enabled source through `runIngest`
 * (one structured fetch outcome per source, each source's type-based lookback
 * window (`LOOKBACK_HOURS`) applied per source), then composes the
 * classify/rank/group stages via `composeFrontPage`, and returns the
 * discriminated result.
 * Never throws. `now` defaults to `Date.now()`, sampled once per render
 * (D-09) — never read again inside the composed pipeline.
 *
 * A per-source failure is recorded by `runIngest` as an error outcome rather
 * than propagated here — a failure yields zero articles for that source and
 * the page renders CONTEXT.md D-03's quiet empty-state message, the same
 * treatment as a genuinely empty lookback window.
 *
 * Cut point (Phase 22, D-01): behind the fixture switch it composes the
 * committed fixture stories and makes no feed request. It sits outside the
 * try, so a disallowed switch throws out of here instead of becoming an error
 * result.
 */
export async function getFrontPage(
  now: number = Date.now(),
  store: Store = NULL_STORE
): Promise<SectionedFrontPageResult> {
  const enabled = SOURCES.filter((s) => s.enabled);
  if (fixtureEditionEnabled()) {
    return { ...composeFrontPage(fixtureArticles(now), now), sources: fixtureSourceViews(enabled, now) };
  }
  try {
    // With no store (the KV-down path) every status is unknown (SRC-14).
    const ingest = await runIngest(enabled, now, { store });
    return { ...composeFrontPage(ingest.articles, now), sources: ingest.views };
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
