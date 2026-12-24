import { SOURCES } from "@/lib/config/sources";
import { NewsFeed } from "@/components/NewsFeed";
import { tableRows } from "@/lib/storyTable";
import type { Metadata } from "next";
import { getFrontPageData } from "@/lib/snapshot";
import { EmptyState } from "@/components/EmptyState";
import { VendorSummary } from "@/components/VendorSummary";
import { Briefing } from "@/components/Briefing";
import { cveIncomplete } from "@/lib/cve/notice";
import { vendorName } from "@/lib/cve/vendors";
import { whyText } from "@/lib/importance/why";
import { historyLine } from "@/lib/history/marks";
import { Channels } from "@/components/Channels";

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
 * mounts no filter provider, rail or bar, and none of any failure's internal
 * diagnostic detail is ever surfaced in the rendered output (threat T-01-10 /
 * T-03-04). The Data status section at the top of main and the CVE chips
 * come from the cached edition's enrichment; each notice line is a
 * fixed-vocabulary string about data availability only.
 *
 * Sections and within-section order arrive fully resolved from that
 * edition (classification, ranking, dedupe stay upstream pipeline
 * concerns, not this file's). Otherwise this page lays the front page out as
 * one console: the topic rail beside main, and in main the console header, the
 * count strip and the shared news feed. Latest is the default display order.
 *
 * The route MUST stay statically prerendered with the snapshot's 1800-second
 * revalidation window: no request-time APIs (cookies, headers, search
 * params) and no route segment config exports here, or in any client
 * component this page mounts.
 */
export default async function Home() {
  const { result, enrichment } = await getFrontPageData();

  const briefing = result.status === "ok" && (
    <Briefing
      at={result.generatedAt}
      historyLine={historyLine(result.history)}
      coverage={result.history}
      missingSources={[
        ...result.sources.filter(s => s.status !== "healthy" && s.status !== "quiet")
          .map(s => SOURCES.find(source => source.id === s.id)?.name ?? s.id),
        ...(!result.cves.lastReadAt || cveIncomplete(result.cves, result.generatedAt) ? ["CVE List"] : []),
        ...(enrichment.health.kev.status === "ok" ? [] : ["CISA KEV"]),
        ...(enrichment.health.ssvc.status === "ok" ? [] : ["SSVC"]),
      ]}
      items={result.articles.map(a => ({
        id: a.id, ids: a.memberIds, published: Date.parse(a.publishedAt), section: a.section, importance: a.importance,
        cves: a.cves, url: a.url, title: a.title, vendors: [],
      }))}
      links={Object.fromEntries(result.articles.map(a => [
        a.id,
        <a key={a.id} href={a.url} target="_blank" rel="noopener noreferrer" className="text-body font-semibold text-ink hover:underline">{a.title}</a>,
      ]))}
    />
  );
  if (result.status !== "ok" || result.sections.length === 0) {
    return (
      <main className="mx-auto w-full max-w-3xl flex-1 bg-ground px-4 pb-16 sm:px-6">
        <h1 className="sr-only">Latest</h1>
        <Channels current="/" />
        {result.status === "ok" && !!result.history.briefDays?.length && briefing}
        <EmptyState />
      </main>
    );
  }

  const rows = tableRows(result.articles, enrichment.byCve);
  const lead = result.articles.find((story) => story.id === rows[0]?.id)!;
  const leadReason = lead.why && whyText(lead.why.slice(0, 2));
  const editionDate = new Date(result.generatedAt).toLocaleDateString("en-GB", {
    weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
  });
  return (
    <NewsFeed result={result}>
        <div className="min-w-0 lg:col-span-2">
          <h1 className="sr-only">Security News</h1>
          <div className="flex flex-wrap items-center justify-between gap-x-4">
            <Channels current="/" />
            <time dateTime={result.generatedAt} className="hidden text-meta font-medium text-ink-muted md:block">{editionDate} UTC</time>
          </div>
          {briefing}
          <div className="grid gap-3 border-b border-rule pb-2 md:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)] md:gap-6 md:py-1">
            <article className="lead-story relative hidden min-w-0 flex-col justify-center overflow-hidden rounded-2xl bg-surface px-5 py-3 wrap-anywhere md:flex xl:min-h-40 xl:p-5">
              <p className="relative mb-3 text-meta text-ink-muted">
                <span className="font-semibold text-ink">{lead.importance === "normal" ? "Top story" : lead.importance === "high" ? "High priority" : "Critical"}</span>
                {" · "}{lead.source}
              </p>
              <h2 className="relative text-[1.65rem] leading-[1.16] font-semibold text-balance text-ink xl:max-w-[76%] xl:text-[2.1rem] xl:leading-[1.15]">
                <a href={lead.url} target="_blank" rel="noopener noreferrer" className="decoration-identity underline-offset-4 hover:underline">{lead.title}</a>
              </h2>
              {leadReason && <p className="relative mt-4 text-meta text-ink-muted xl:max-w-[76%]">{leadReason}</p>}
            </article>
            <VendorSummary
              counts={result.cves.counts24h.map(([id, count]) => ({ id, name: vendorName(id), count }))}
              vendorCount={result.cves.vendorCount}
              available={result.cves.state === "ok"}
              joint24h={result.cves.joint24h ?? undefined}
              incomplete={!result.cves.joint24h || !result.cves.lastReadAt || cveIncomplete(result.cves, result.generatedAt)}
            />
          </div>
        </div>
    </NewsFeed>
  );
}
