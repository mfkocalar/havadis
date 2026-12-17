import { lookbackSentence } from "@/lib/lookback";
import { PageIntro } from "@/components/PageIntro";
import type { Metadata } from "next";
import { siteUrl } from "@/lib/config/site";
import { FEED_VARIANTS, feedPath } from "@/lib/feeds/buildFeed";

export const metadata: Metadata = {
  title: "Feeds",
  description: "RSS and JSON Feed endpoints for connecting services and agents to Havadis.",
};

const CODE_CLASSES =
  "rounded-control bg-surface px-1.5 py-0.5 font-mono text-[0.85em] text-ink";

const H2_CLASSES = "border-b border-rule pb-2 text-heading font-semibold text-ink";

const MUTED = "text-body text-ink";

const FIELDS: [string, string][] = [
  ["section", "One of the seven front-page sections, e.g. Vulnerabilities."],
  ["importance", "critical, high or normal."],
  ["importance_reason", "One sentence on why the story is labelled, built from the signals in a fixed order, e.g. \"In CISA KEV since 2 Dec · EPSS 0.42 (97th percentile)\"; null when normal."],
  ["cves", "CVE IDs found in the title and summary."],
  ["source / source_tier", "Publisher name and its source category."],
  ["source_type", "news, research, vendor, cert, government or advisory."],
];

// Deploy date of the guid switch (D-19); permanent per D-20.
const NOTICE_DATE = "2026-12-06";
const NOTICE =
  "feed item ids changed. Each item's guid is now a short story id (isPermaLink=\"false\") instead of the article URL, so one story keeps one identity when several outlets report it. This one-time switch re-posts every item already in your reader once, including Slack RSS app subscriptions. Afterwards an individual item can re-post once more in two cases: when the story's earliest copy leaves the lookback window, or when a copy with an earlier publication time joins the story later and becomes its earliest copy.";

// Set to the deploy date when the change ships (Phase 25 D-19 precedent, commit c226e42).
const REASON_NOTICE_DATE = "2026-12-07";
const REASON_NOTICE =
  "importance_reason now carries a full sentence built from exploitation signals, for example \"In CISA KEV since 2 Dec · EPSS 0.42 (97th percentile)\", instead of a short label such as \"Actively exploited\". If a filter or a Slack workflow matches the old values, update it. Stories are now also ordered by importance inside each section.";

/**
 * Human-readable index of the outbound feeds (the `_havadis.about` link in
 * every JSON Feed points here). Static: it lists config, not live data.
 */
export default function FeedsPage() {
  const origin = siteUrl();
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-8 px-4 py-6 sm:px-6 sm:py-8">
      <PageIntro title="Feeds">
        <p>Subscribe in a reader with RSS 2.0 or use JSON Feed 1.1 in an integration. No API key is required.</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <a href="/feed.xml" className="inline-flex min-h-10 items-center rounded-control bg-ink px-4 text-meta font-semibold text-ground">All stories · RSS</a>
          <a href="/feed.json" className="inline-flex min-h-10 items-center rounded-control border border-edge px-4 text-meta font-semibold text-ink hover:bg-raised">All stories · JSON</a>
        </div>
      </PageIntro>

      <section aria-labelledby="endpoints" className="flex flex-col gap-4">
        <h2 id="endpoints" className={H2_CLASSES}>Endpoints</h2>
        <p className="max-w-prose text-body text-ink-muted">
          {lookbackSentence()} Section feeds put higher priority stories first. The other feeds show the newest stories first.
          Feeds support cross-origin requests and refresh every 15 minutes.
        </p>
        <div className="overflow-x-auto rounded-xl border border-rule">
          <table className="w-full table-fixed text-left text-meta wrap-anywhere">
            <thead className="bg-surface text-meta font-semibold text-ink">
              <tr>
                <th scope="col" className="px-2 py-3 sm:px-4 font-semibold">Feed</th>
                <th scope="col" className="px-2 py-3 sm:px-4 font-semibold">RSS</th>
                <th scope="col" className="px-2 py-3 sm:px-4 font-semibold">JSON</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule">
              {FEED_VARIANTS.map((variant) => (
                <tr key={variant.slug}>
                  <th scope="row" className="px-2 py-3 sm:px-4 font-semibold">{variant.title}</th>
                  {(["xml", "json"] as const).map((format) => (
                    <td key={format} className="px-2 py-3 sm:px-4">
                      <a
                        href={feedPath(variant, format)}
                        className="inline-flex min-h-9 min-w-10 max-w-full items-center rounded-control font-mono text-[0.85em] text-ink underline decoration-identity underline-offset-4 hover:decoration-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                      >
                        <span className="hidden sm:inline">{feedPath(variant, format)}</span>
                        <span className="sm:hidden"><span className="sr-only">{variant.title} </span>{format === "xml" ? "RSS" : "JSON"}</span>
                      </a>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="fields" className="flex flex-col gap-4">
        <h2 id="fields" className={H2_CLASSES}>Triage fields</h2>
        <p className={MUTED}>
          Each JSON item carries a <code className={CODE_CLASSES}>_havadis</code> object. RSS items
          carry the same values as <code className={CODE_CLASSES}>havadis:</code> namespaced elements
          and <code className={CODE_CLASSES}>&lt;category&gt;</code> tags.
        </p>
        <dl className="grid gap-x-6 gap-y-2 text-meta sm:grid-cols-[max-content_1fr]">
          {FIELDS.map(([name, text]) => (
            <div key={name} className="contents">
              <dt><code className={CODE_CLASSES}>{name}</code></dt>
              <dd className={MUTED}>{text}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="example" className="flex flex-col gap-4">
        <h2 id="example" className={H2_CLASSES}>Example</h2>
        <pre className="overflow-x-auto rounded-control bg-surface p-4 text-meta leading-relaxed text-ink">
          <code>{`curl -s ${origin}/feed/critical.json \\
  | jq '.items[] | {title, url, why: ._havadis.importance_reason, cves: ._havadis.cves}'`}</code>
        </pre>
        <p className={`text-meta ${MUTED}`}>
          Poll no more often than every 15 minutes; the content does not change faster than that.
        </p>
      </section>

      <section aria-labelledby="changes" className="flex max-w-prose flex-col gap-4">
        <h2 id="changes" className={H2_CLASSES}>Changes</h2>
        <p className={MUTED}>
          <time dateTime={NOTICE_DATE}>{NOTICE_DATE}</time>: {NOTICE}
        </p>
        <p className={MUTED}>
          <time dateTime={REASON_NOTICE_DATE}>{REASON_NOTICE_DATE}</time>: {REASON_NOTICE}
        </p>
      </section>
    </main>
  );
}
