import { ArticleCard } from "@/components/ArticleCard";
import { CountStrip } from "@/components/CountStrip";
import { ConsoleHeader, FilteredEmpty, KeysLine, TableBar, type TriageArticle } from "@/components/TableToolbar";
import { FrontPageFilter } from "@/components/FrontPageFilter";
import { TopicRail } from "@/components/TopicRail";
import { StoryTable } from "@/components/StoryTable";
import { TriageKeys } from "@/components/TriageKeys";
import { cvssUnavailableCount, enrichmentNoticeLines, uniqueCves } from "@/lib/enrichment/enrich";
import { SECTION_DISPLAY_ORDER } from "@/lib/config/sections";
import { NO_MARKS, changeMarks } from "@/lib/history/marks";
import { signalContext } from "@/lib/signalTags";
import { countStrip, tableRows } from "@/lib/storyTable";
import type { FilterPill } from "@/lib/sectionFilter";
import type { ReactNode } from "react";
import type { ComposedFrontPage } from "@/lib/types";

export function NewsFeed({ result, days = 0, children }: { result: ComposedFrontPage; days?: number; children: ReactNode }) {
  const { enrichment } = result;
  // One count per section, reused for the rail and the markup hooks (Pitfall 9).
  // Client components get only these opaque ids and closed enums, never feed
  // text (T-01-07).
  const metasBySection = new Map(
    result.sections.map((group) => [
      group.section,
      group.articles.map((a) => ({ id: a.id, ids: a.memberIds, importance: a.importance, published: Date.parse(a.publishedAt) })),
    ]),
  );
  // The rail lists all seven sections; one absent today is a disabled topic with count 0.
  const railPills: FilterPill[] = SECTION_DISPLAY_ORDER.map((section) => {
    const group = metasBySection.get(section) ?? [];
    return { section, count: group.length, articles: group };
  });
  const triageArticles: TriageArticle[] = result.sections.flatMap((group) =>
    metasBySection.get(group.section)!.map((meta) => ({ ...meta, section: group.section })),
  );

  const published = new Map(triageArticles.map(a => [a.id, a.published]));
  const rows = tableRows(result.articles, enrichment.byCve).map(row => ({ ...row, published: published.get(row.id)! }));
  const signals = signalContext(enrichment.health, result.generatedAt);

  // Data status lines (D-20): empty when every source is healthy and every
  // subject CVE's CVSS was read.
  const noticeLines = enrichmentNoticeLines(
    enrichment.health,
    cvssUnavailableCount(
      result.sections.flatMap((s) => s.articles),
      enrichment.byCve,
    ),
    uniqueCves(result.articles).length,
  );

  const notices = (
    <ul className="space-y-1">
      {noticeLines.map(line => <li key={line}>{line}</li>)}
    </ul>
  );

  return (
    <FrontPageFilter days={days} generatedAt={result.generatedAt} sections={result.sections.map((group) => group.section)}>
      <div
        data-console=""
        className="mx-auto flex w-full max-w-[90rem] flex-1 flex-col gap-1 bg-ground px-4 pt-2 pb-16 md:gap-4 md:pt-2 sm:px-6 lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:items-start lg:gap-x-6 lg:gap-y-2"
      >
        {children}
        <TopicRail pills={railPills} articles={triageArticles} />
        <main id="stories" className="flex min-w-0 flex-col gap-1 md:gap-2">
          {noticeLines.length > 0 && (
            <section
              aria-label="Data status"
              className="rounded-control bg-surface px-3 py-2 text-meta text-ink-muted"
            >
              {noticeLines.length === 1 ? notices : (
                <details>
                  <summary className="min-h-6 cursor-pointer font-semibold leading-6 text-ink">
                    Some security data is missing or stale
                  </summary>
                  {notices}
                </details>
              )}
            </section>
          )}

          <ConsoleHeader
            generatedAt={result.generatedAt}
            sourceCount={
              new Set(result.sections.flatMap((group) => group.articles.flatMap((a) => [a.source, ...a.members.map((m) => m.source)]))).size
            }
          />
          <CountStrip counts={countStrip(result.articles, enrichment.byCve, enrichment.health, result.generatedAt)} />
          <TableBar articles={triageArticles} />
          <FilteredEmpty articles={triageArticles} />

          <StoryTable
            rows={rows}
            bodies={Object.fromEntries(
              result.articles.map((article) => [
                article.id,
                <ArticleCard
                  key={article.id}
                  article={article}
                  byCve={enrichment.byCve}
                  signals={signals}
                  marks={days === 0 ? changeMarks(result.history, result.changes, article, result.generatedAt) : NO_MARKS}
                />,
              ]),
            )}
          />

          <KeysLine />
          <TriageKeys />
        </main>
      </div>
    </FrontPageFilter>
  );
}
