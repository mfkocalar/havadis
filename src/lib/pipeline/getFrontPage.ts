import { fixtureEditionEnabled, fixtureVariant } from "../config/fixtureMode.ts";
import { SOURCES } from "../config/sources.ts";
import { type SignalDeps, loadSignals } from "../enrichment/signals.ts";
import { unavailableSnapshot, uniqueCves } from "../enrichment/enrich.ts";
import { orderCvesForLookup } from "../enrichment/lookupOrder.ts";
import { fixtureArticles } from "../fixture/edition.ts";
import { fixtureSourceViews } from "../fixture/health.ts";
import { fixtureCveStatus } from "../fixture/cves.ts";
import { fixtureHistory } from "../fixture/history.ts";
import { assessStory } from "../importance/assess.ts";
import { type Detected, bestClaim, bestIncident, detectClaim, detectIncident } from "../importance/claims.ts";
import { whyText } from "../importance/why.ts";
import { collectCves, type RevisionBatch } from "../cve/collect.ts";
import { collectorEnabled, readCollector } from "../ingest/collectorReader.ts";
import { runIngest } from "../ingest/runIngest.ts";
import { recordHistory } from "../history/record-history.ts";
import { NULL_STORE, type Store } from "../state/store.ts";
import type {
  Article,
  ClassifiedArticle,
  ComposedFrontPage,
  EnrichmentSnapshot,
  SectionedFrontPageResult,
  Story,
} from "../types.ts";
import { classify } from "./classify.ts";
import { clusterStories } from "./cluster.ts";
import { extractCves } from "./extractCves.ts";
import { groupBySection } from "./groupBySection.ts";
import { storyId } from "./storyId.ts";

/** The pre-signal pipeline output: classified articles, per-article claim/incident reads, clustered stories. */
export type ClusteredArticles = {
  classified: ClassifiedArticle[];
  detected: Map<string, Detected>;
  stories: Story[];
};

/**
 * Classify each article into its `Section`, extract its CVE IDs (UI-03, D-13),
 * read its claim and incident (IMP-03), then cluster the same story arriving
 * from more than one outlet into one `Story` (DUP-01, DUP-02). Pure; `now` goes
 * straight to `clusterStories`. Every cap hit logs one closed-value line, story
 * id and integers only (T-25-10). Split out so `buildEdition` can cluster once,
 * order the CVE lookups from the stories, then compose (ENR-15, ENR-18).
 */
export function clusterArticles(articles: Article[], now: number): ClusteredArticles {
  const classified = articles.map((article) => {
    const section = classify(article);
    const cves = extractCves(article);
    return {
      ...article,
      section,
      cves,
      importance: "normal" as const,
      importanceReason: null,
      id: storyId(article.url),
    };
  });
  // Claims and incidents are read per article before clustering, then carried to the story through memberIds (Pattern 5).
  const detected = new Map<string, Detected>(
    classified.map((a) => [
      a.id,
      { claim: detectClaim(a), incident: detectIncident(a), publishedAt: a.publishedAt, source: a.source },
    ])
  );
  const { stories, capHits } = clusterStories(classified, now);
  for (const { id, n } of capHits) console.warn(`cluster ${JSON.stringify({ cap: 1, id, n })}`);
  return { classified, detected, stories };
}

/**
 * Pure, synchronous seam composing the post-fetch pipeline stages:
 * `clusterArticles` (classify + extract CVEs + cluster), then assess each
 * story's band and "why it matters" sentence once from the signals (IMP-06,
 * D-03), then group into non-empty `SectionGroup`s, ranked within each section
 * by tier weight x recency decay (CLASSIFY-02) and ordered by
 * `SECTION_DISPLAY_ORDER` (D-12).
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
 * Stage order: clusterArticles -> assessStory per story -> groupBySection
 * (ranking within). `enrichment` is the signal snapshot the bands read; without
 * one every CVE reads unavailable, never known-absent (Pitfall 6). `prepared`
 * is an already-clustered input (`buildEdition` passes the one it ordered the
 * lookups from, so clustering runs once, ENR-18); by default it is computed
 * here. Uniqueness of the page key now rests on the story id (D-07), the hash
 * of the earliest member's canonical URL. Retained members replace the silent
 * drop of the old dedupe stage (DUP-03).
 */
export function composeFrontPage(
  articles: Article[],
  now: number,
  enrichment?: EnrichmentSnapshot,
  prepared: ClusteredArticles = clusterArticles(articles, now)
): ComposedFrontPage {
  const { classified, detected, stories: clustered } = prepared;
  const snapshot = enrichment ?? unavailableSnapshot(uniqueCves(classified));
  const stories = clustered.map((story) => {
    const members = story.memberIds.flatMap((id) => detected.get(id) ?? []);
    const { importance, why } = assessStory(
      {
        cves: story.cves,
        independentPublishers: story.independentPublishers,
        claim: bestClaim(members),
        incident: bestIncident(members),
      },
      snapshot.byCve,
      now
    );
    return { ...story, importance, why, importanceReason: why === null ? null : whyText(why) };
  });
  const sections = groupBySection(stories, now);
  return {
    status: "ok",
    articles: sections.flatMap((group) => group.articles),
    sections,
    generatedAt: new Date(now).toISOString(),
    enrichment: snapshot,
    changes: [],
    history: { status: "unavailable", baselineAt: null },
  };
}

/**
 * The edition producer path (IMP-06, D-03): classify and extract, cluster once,
 * order the subject CVEs by lookup priority (ENR-15, D-10), await the signals
 * directly, then assess and group. `loadSignals` takes the first
 * `SSVC_MAX_LOOKUPS` of that order, so the cap now spends its budget on claims
 * and corroborated stories instead of article order (ENR-16). Clustering runs
 * once and the same prepared stories feed `composeFrontPage` (ENR-18).
 * `loadSignals` is awaited here and never wrapped in a cache call: this runs
 * inside the edition callback, where a nested cache wrapper would be bypassed
 * (Phase 21 S1). Plan 26-09's CPU gate calls this same entry point. History
 * runs inside the edition callback too and never blocks publishing (D-16).
 */
export async function buildEdition(
  articles: Article[],
  now: number,
  store: Store,
  deps: SignalDeps = {},
  batch?: RevisionBatch
): Promise<ComposedFrontPage> {
  const prepared = clusterArticles(articles, now);
  const ids = orderCvesForLookup(
    prepared.stories.map((story) => ({
      cves: story.cves,
      claim: bestClaim(story.memberIds.flatMap((id) => prepared.detected.get(id) ?? [])),
      sourceType: story.sourceType,
      independentPublishers: story.independentPublishers,
      publishedAt: story.publishedAt,
    })),
    now
  );
  const enrichment = await loadSignals(ids, store, now, deps);
  const composed = composeFrontPage(articles, now, enrichment, prepared);
  const { changes, history } = await recordHistory(store, now, {
    stories: composed.articles,
    detected: prepared.detected,
    byCve: enrichment.byCve,
    batch,
  });
  return { ...composed, changes, history };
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
    return { ...(await buildEdition(fixtureVariant() === "empty" ? [] : fixtureArticles(now), now, NULL_STORE)), archive: [], sources: fixtureSourceViews(enabled, now), cves: fixtureCveStatus(now), ...fixtureHistory(now) };
  }
  try {
    // With no store (the KV-down path) every status is unknown (SRC-14).
    const ingestRun = collectorEnabled(process.env)
      ? readCollector(enabled, now)
      : runIngest(enabled, now, { store });
    // The CVE read runs beside the ingest and never throws, so it cannot fail the edition.
    let edition: Promise<ComposedFrontPage> | undefined;
    const beforeCommit = async (batch: RevisionBatch) => {
      const ingest = await ingestRun;
      edition = buildEdition(ingest.articles, now, store, {}, batch);
      return (await edition).history.status === "ok";
    };
    const [ingest, cves] = await Promise.all([ingestRun, collectCves(store, now, { beforeCommit })]);
    // Idle, preview and failed reads still compose news and its history.
    const built = await (edition ?? buildEdition(ingest.articles, now, store));
    return { ...built, archive: ingest.archive, sources: ingest.views, cves };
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
