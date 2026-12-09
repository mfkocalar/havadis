import type { Metadata } from "next";
import { getFrontPageData } from "@/lib/snapshot";
import { ArticleCard } from "@/components/ArticleCard";
import { FrontPageFilter, SectionCount, SectionVisibility } from "@/components/FrontPageFilter";
import { SectionExpander } from "@/components/SectionExpander";
import { SectionFilterBar } from "@/components/SectionFilterBar";
import { SectionMark } from "@/components/SectionMark";
import { TriageKeys } from "@/components/TriageKeys";
import { TriageToolbar, type TriageArticle } from "@/components/TriageToolbar";
import { cvssUnavailableCount, enrichmentNoticeLines } from "@/lib/enrichment/enrich";
import { signalContext } from "@/lib/signalTags";
import { planSectionCap } from "@/lib/planSectionCap";
import { articleCountLabel, type FilterPill } from "@/lib/sectionFilter";

export const metadata: Metadata = {
  title: { absolute: "Havadis: daily security news for practitioners" },
};

/**
 * One column of manifest rows at every width: each row keeps its fields in
 * fixed columns, so a section compares top to bottom (ArticleCard). Used
 * verbatim by both the primary list and the overflow list of a capped section
 * (04-02); a row hidden by a filter leaves no hole in a single column.
 */
const ROW_LIST_CLASSES = "flex flex-col";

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
 * a sticky strip (side rail from 1024px) of count-bearing section pills
 * (D-08, D-11), then one
 * urgency-ordered section per non-empty group (D-12/D-16), each with its
 * full article count beside the heading (D-14). Filtering (D-09) is purely
 * client-side: every section stays in the server-rendered HTML and the
 * `SectionVisibility` wrapper only toggles the `hidden` attribute. Sections
 * of 9 or more articles show their 6 highest-ranked rows, then the rest in a
 * server-rendered overflow list inside `SectionExpander` (D-05, D-06, D-07):
 * the overflow cards are in the initial HTML and only a `hidden` attribute
 * toggles them. Only section names, counts and the snapshot timestamp
 * cross into client components (T-01-07); the cards are server-rendered and
 * passed through as children. `TriageKeys` adds j / k / f / r keyboard triage
 * over those server-rendered rows and takes no props.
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
      <main className="mx-auto flex w-full max-w-[96rem] flex-1 flex-col gap-6 px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
        <h1 className="sr-only">Latest</h1>
        <p className="text-stone-600 dark:text-stone-400">
          No articles in the last 24 hours.
        </p>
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
      <div className="mx-auto w-full max-w-[96rem] flex-1 lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]">
        <SectionFilterBar
          pills={pills}
          generatedAt={result.generatedAt}
          storyCount={triageArticles.length}
          sourceCount={
            new Set(result.sections.flatMap((group) => group.articles.flatMap((a) => [a.source, ...a.members.map((m) => m.source)]))).size
          }
        />
        <main className="flex min-w-0 flex-col gap-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {/*
           * D-16 swaps the single visible "Latest" label for per-section
           * headings below. The document still keeps exactly one <h1> for
           * assistive technology (WCAG document-outline expectations) -- it is
           * visually hidden via `sr-only` rather than removed.
           */}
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

          <TriageToolbar articles={triageArticles} />
          <TriageKeys />

          <div className="flex flex-col gap-12">
            {result.sections.map((group, index) => {
              const total = group.articles.length;
              const { visibleCount, hiddenCount } = planSectionCap(total);
              const headingId = `section-heading-${index}`;
              return (
                <SectionVisibility
                  key={group.section}
                  section={group.section}
                  articles={metasBySection.get(group.section)!}
                >
                  <section
                    data-section={group.section}
                    data-count={total}
                    aria-labelledby={headingId}
                    className="flex flex-col"
                  >
                    <h2
                      id={headingId}
                      className="flex items-center gap-3 border-b-2 border-stone-950 pb-2.5 font-display text-2xl leading-none font-extrabold tracking-wide text-stone-950 uppercase sm:text-[1.75rem] dark:border-stone-600 dark:text-stone-50"
                    >
                      <SectionMark section={group.section} size="lg" />
                      {group.section}
                      <span
                        aria-hidden="true"
                        data-heading-count={total}
                        className="ml-auto font-mono text-sm font-medium tracking-normal normal-case text-stone-950 dark:text-stone-50"
                      >
                        <SectionCount total={total} articles={metasBySection.get(group.section)!} />
                      </span>
                      <span className="sr-only">{articleCountLabel(total)}</span>
                    </h2>
                    <div className="flex flex-col gap-4">
                      <div className={ROW_LIST_CLASSES}>
                        {group.articles.slice(0, visibleCount).map((article) => (
                          <ArticleCard key={article.id} article={article} byCve={enrichment.byCve} signals={signals} />
                        ))}
                      </div>
                      {hiddenCount > 0 && (
                        <SectionExpander section={group.section} total={total}>
                          <div className={ROW_LIST_CLASSES}>
                            {group.articles.slice(visibleCount).map((article) => (
                              <ArticleCard key={article.id} article={article} byCve={enrichment.byCve} signals={signals} />
                            ))}
                          </div>
                        </SectionExpander>
                      )}
                    </div>
                  </section>
                </SectionVisibility>
              );
            })}
          </div>
        </main>
      </div>
    </FrontPageFilter>
  );
}
