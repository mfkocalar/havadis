import type { Metadata } from "next";
import { getFrontPageData } from "@/lib/snapshot";
import { ArticleCard } from "@/components/ArticleCard";
import { EmptyState } from "@/components/EmptyState";
import { ControlBar, FilteredEmpty, type TriageArticle } from "@/components/ControlBar";
import { FrontPageFilter } from "@/components/FrontPageFilter";
import { TopicRail } from "@/components/TopicRail";
import { StoryTable } from "@/components/StoryTable";
import { TriageKeys } from "@/components/TriageKeys";
import { cvssUnavailableCount, enrichmentNoticeLines } from "@/lib/enrichment/enrich";
import { SECTION_DISPLAY_ORDER } from "@/lib/config/sections";
import { signalContext } from "@/lib/signalTags";
import { tableRows } from "@/lib/storyTable";
import type { FilterPill } from "@/lib/sectionFilter";

export const metadata: Metadata = {
  title: { absolute: "Havadis: daily security news for practitioners" },
};

/**
 * The public front page. Awaits `getFrontPageData()` once (the shared cached
 * edition from `src/lib/snapshot.ts`, which carries its own signal snapshot as
 * `enrichment`; enrichment never removes an article). The error variant no longer
 * reaches this page: `getSnapshot` throws when no edition exists, so ISR keeps
 * serving the last good HTML and a cold build during a total feed outage fails
 * (failure policy, `snapshot.ts` header item 7; Phase 6 WR-03). The empty-state
 * branch below stays as a typed guard for an edition with no sections: it
 * mounts no filter provider and no bar, and none of any failure's internal
 * diagnostic detail is ever surfaced in the rendered output (threat T-01-10 /
 * T-03-04). The Data status section at the top of main and the CVE chips
 * come from the cached edition's enrichment; each notice line is a
 * fixed-vocabulary string about data availability only.
 *
 * Sections and within-section order arrive fully resolved from that
 * edition (classification, ranking, dedupe stay upstream pipeline
 * concerns, not this file's). Otherwise this page lays the front page out:
 * the existing control bar, then one story table with one tbody per story in
 * importance order (Critical, High, Normal; ties keep the edition's order,
 * `tableRows`). Filtering (D-09) is purely client-side: every story stays in
 * the server-rendered HTML and `CardShell` only toggles the `hidden` attribute
 * on a story's tbody. Only story ids, sections, importance enums and numeric
 * scores cross into client components (T-01-07); the rows are server-rendered
 * and passed through as a record of nodes. `TriageKeys` adds j / k / f / r
 * keyboard triage over those rows and takes no props.
 *
 * The route MUST stay statically prerendered with the snapshot's 900-second
 * revalidation window: no request-time APIs (cookies, headers, search
 * params) and no route segment config exports here, or in any client
 * component this page mounts.
 */
export default async function Home() {
  const { result, enrichment } = await getFrontPageData();

  if (result.status !== "ok" || result.sections.length === 0) {
    return (
      <main className="mx-auto w-full max-w-3xl flex-1 bg-ground px-4 pb-16 sm:px-6">
        <h1 className="sr-only">Latest</h1>
        <EmptyState />
      </main>
    );
  }

  // One count per section, reused for the pill, the heading and the markup
  // hooks (Pitfall 9).
  // Client components get only these opaque ids and closed enums, never feed
  // text (T-01-07).
  const metasBySection = new Map(
    result.sections.map((group) => [
      group.section,
      group.articles.map((a) => ({ id: a.id, ids: a.memberIds, importance: a.importance })),
    ]),
  );
  const pills: FilterPill[] = result.sections.map((group) => ({
    section: group.section,
    count: group.articles.length,
    articles: metasBySection.get(group.section)!,
  }));
  // The rail lists all seven sections; one absent today is a disabled topic with count 0.
  const railPills: FilterPill[] = SECTION_DISPLAY_ORDER.map((section) => {
    const group = metasBySection.get(section) ?? [];
    return { section, count: group.length, articles: group };
  });
  const triageArticles: TriageArticle[] = result.sections.flatMap((group) =>
    metasBySection.get(group.section)!.map((meta) => ({ ...meta, section: group.section })),
  );

  const signals = signalContext(enrichment.health, result.generatedAt);

  // Data status lines (D-20): empty when every source is healthy and every
  // subject CVE's CVSS was read.
  const noticeLines = enrichmentNoticeLines(
    enrichment.health,
    cvssUnavailableCount(
      result.sections.flatMap((s) => s.articles),
      enrichment.byCve,
    ),
  );

  return (
    <FrontPageFilter sections={result.sections.map((group) => group.section)}>
      <ControlBar
        pills={pills}
        articles={triageArticles}
        generatedAt={result.generatedAt}
        storyCount={triageArticles.length}
        sourceCount={
          new Set(result.sections.flatMap((group) => group.articles.flatMap((a) => [a.source, ...a.members.map((m) => m.source)]))).size
        }
      />
      <div
        data-console=""
        className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 bg-ground px-4 pt-4 pb-16 sm:px-6 lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:items-start lg:gap-6"
      >
        <TopicRail pills={railPills} articles={triageArticles} />
        <main className="flex min-w-0 flex-col gap-4">
          {/* The document keeps exactly one <h1> for assistive technology, visually hidden via `sr-only`. */}
          <h1 className="sr-only">Latest</h1>

          {noticeLines.length > 0 && (
            <section
              aria-label="Data status"
              className="-mx-4 border-y border-rule bg-surface px-4 py-2 text-meta text-ink sm:mx-0 sm:rounded-control sm:border-x"
            >
              <ul>
                {noticeLines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </section>
          )}

          <FilteredEmpty articles={triageArticles} />
          <TriageKeys />

          <StoryTable
            rows={tableRows(result.articles, enrichment.byCve)}
            bodies={Object.fromEntries(
              result.articles.map((article) => [
                article.id,
                <ArticleCard key={article.id} article={article} byCve={enrichment.byCve} signals={signals} />,
              ]),
            )}
          />
        </main>
      </div>
    </FrontPageFilter>
  );
}
