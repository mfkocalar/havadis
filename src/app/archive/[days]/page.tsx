import { Channels } from "@/components/Channels";
import { NewsFeed } from "@/components/NewsFeed";
import { getSnapshot } from "@/lib/snapshot";
import { composeFrontPage } from "@/lib/pipeline/getFrontPage";
import { groupBySection } from "@/lib/pipeline/groupBySection";
import { filterLookback } from "@/lib/pipeline/filterLookback";

export const metadata = { title: "News archive", robots: { index: false } };
export const dynamicParams = false;
export function generateStaticParams() {
  return [{ days: "3d" }, { days: "7d" }];
}

export default async function Archive({ params }: { params: Promise<{ days: string }> }) {
  const days = (await params).days === "3d" ? 3 : 7;
  const edition = await getSnapshot();
  const now = Date.parse(edition.generatedAt);
  const known = new Set(edition.articles.flatMap(a => a.memberIds));
  const older = composeFrontPage(filterLookback(edition.archive ?? [], days * 24, now), now, edition.enrichment);
  const sections = groupBySection([
    ...edition.articles,
    ...older.articles.filter(a => !a.memberIds.some(id => known.has(id))),
  ], now);
  const result = { ...edition, sections, articles: sections.flatMap(s => s.articles) };
  return (
    <NewsFeed days={days} result={result}>
      <div className="lg:col-span-2">
        <Channels current="/" />
        <h1 className="mt-4 text-heading font-semibold">Last {days} days</h1>
        <p className="text-meta text-ink-muted">Coverage depends on each feed’s history. Older stories use available scores from the current edition.</p>
      </div>
    </NewsFeed>
  );
}
