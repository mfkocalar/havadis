import { Fragment } from "react";
import clsx from "clsx";
import { ArticleActions } from "@/components/ArticleActions";
import { ArticleTime } from "@/components/ArticleTime";
import { CardShell } from "@/components/CardShell";
import { SourceTierBadge } from "@/components/SourceTierBadge";
import { SourceTypeLabel } from "@/components/SourceTypeLabel";
import { CveSignalRun } from "@/components/CveChips";
import { RowExpanders } from "@/components/RowExpanders";
import { planAlsoReported } from "@/lib/alsoReported";
import { IMPORTANCE_TAG_CLASSES } from "@/lib/cveChipStyles";
import { planSignalTags, type SignalContext } from "@/lib/signalTags";
import { nvdUrl, planMentionedCves } from "@/lib/cveChips";
import type { CveEnrichment, Story, StoryMember, WhyRun } from "@/lib/types";

/**
 * The complete UI-02 article as a two-line row (UX-08, D-12): the headline, then
 * one meta strip carrying, in order and only when they apply, the importance tag
 * (Critical or High), source, tier, source type, time and the strongest subject
 * CVE with its signal tags (ENR-14, D-22). Critical and High rows add the
 * why-it-matters sentence as a third line (D-01); Normal rows render no sentence
 * and no summary (the summary stays in the data for the feeds). The other subject
 * CVEs, "Also reported by" and "Also mentions" sit behind the two in-place row
 * expanders, "+n publishers" and "+k CVEs", in the server HTML (D-02, D-13, D-39).
 *
 * Every field is an ordinary JSX text node: no raw-HTML injection prop is used
 * anywhere in this file, because feed fields are untrusted input (T-01-07). CVE
 * hrefs come from `planSignalTags` and `nvdUrl` only (T-03-11). This stays a
 * Server Component; `ArticleTime` is its only client island and receives only the
 * normalised ISO string, an absolute UTC time in the prerendered HTML that
 * switches to a live relative age on the client.
 *
 * The headline is clamped to two lines on the link, not the h3, so the link box
 * stays at least 24 px tall (D-07, D-42). The bound is presentational: the full
 * string stays in the DOM and the accessibility tree. This supersedes the older
 * three-line clamp of D-08; read D-42 before changing it.
 */

/** A member outlet's name as a link to that outlet's own article (D-15, 22-UI-SPEC links). */
const OUTLET_LINK =
  "inline-flex min-h-6 items-center text-ink-muted underline decoration-identity underline-offset-4 transition-colors duration-150 hover:decoration-ink motion-reduce:transition-none rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";

function OutletLink({ member }: { member: StoryMember }) {
  return (
    <a href={member.url} target="_blank" rel="noopener noreferrer" className={OUTLET_LINK}>
      {member.source}
    </a>
  );
}

/**
 * One run of the "why it matters" sentence as plain JSX text (D-22, D-23). A
 * `cve` run is a link only when `nvdUrl` re-validates the id; otherwise, like
 * any other value token, it is mono text. The href never comes from a string
 * built here.
 */
function WhyRunView({ run }: { run: WhyRun }) {
  const href = run.cve === undefined ? null : nvdUrl(run.cve);
  if (href !== null) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={clsx(OUTLET_LINK, "font-mono")}>
        {run.text}
      </a>
    );
  }
  return run.mono === true || run.cve !== undefined ? <span className="font-mono">{run.text}</span> : <>{run.text}</>;
}

export function ArticleCard({
  article,
  byCve,
  signals,
}: {
  article: Story;
  byCve?: Readonly<Record<string, CveEnrichment>>;
  signals: SignalContext;
}) {
  const titleId = `title-${article.id}`;
  const level = article.importance === "normal" ? null : article.importance;
  const mentioned = planMentionedCves(article.mentionedCves, article.cves);
  const alsoReported = planAlsoReported(article.members, article.independentPublishers);
  const cvePlan = planSignalTags(article.cves, byCve, signals);
  const mentionedCount = mentioned === null ? 0 : mentioned.shown.length + mentioned.more;
  const cveCount = cvePlan.others.length + cvePlan.overflow + mentionedCount;
  const hasExpander = alsoReported !== null || cveCount > 0;
  const dot = (
    <span aria-hidden="true" className="text-ink-subtle">
      ·
    </span>
  );

  return (
    <CardShell ids={article.memberIds} importance={article.importance}>
      <article
        data-importance={article.importance}
        // The row, not the clamped headline link, carries the keyboard focus
        // indicator: line-clamp's overflow clip would cut the link's own outline.
        className="group/row -mx-4 grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 border-t border-rule px-4 py-2 [grid-template-areas:'head_act'_'meta_meta'_'why_why'_'panel_panel'] has-[h3_a:focus-visible]:bg-raised has-[h3_a:focus-visible]:outline-2 has-[h3_a:focus-visible]:-outline-offset-2 has-[h3_a:focus-visible]:outline-ink"
      >
        {/*
         * h3, not h2: page.tsx's per-section headings are the page's h2 level
         * (D-16), so the title sits one level down for a valid outline (WCAG 1.3.1).
         * The two-line clamp sits on the link so its box is at least 24 px tall;
         * no `block`, because line-clamp already sets display: -webkit-box.
         */}
        <h3 id={titleId} className="min-w-0 text-body font-semibold text-ink break-words text-pretty [grid-area:head]">
          <a
            href={article.url}
            target="_blank"
            rel="noopener noreferrer"
            className="w-fit max-w-full line-clamp-2 decoration-ink underline-offset-4 outline-none hover:underline focus-visible:underline"
          >
            {article.title}
          </a>
        </h3>

        <div className="self-start [grid-area:act]">
          <ArticleActions ids={article.memberIds} titleId={titleId} />
        </div>

        {/*
         * The meta strip wraps and is never clamped (D-43). The source name is the
         * registry's own configuration text, never feed text (T-03-11): below 768 px
         * it is capped with an ellipsis, its full name kept in the title and in an
         * sr-only twin. The tier has no breakpoint class: it shows at every width (D-14).
         */}
        <RowExpanders
          titleId={titleId}
          // D-43: below 768 px a row with an expander moves its type and time into the panels.
          details={
            hasExpander ? (
              <>
                <SourceTypeLabel type={article.sourceType} />
                {dot}
                <span className="font-mono">
                  <ArticleTime iso={article.publishedAt} />
                </span>
              </>
            ) : null
          }
          strip={
            <>
              {level !== null ? (
                <span data-importance-tag={level} className={IMPORTANCE_TAG_CLASSES[level]}>
                  {level === "critical" ? "Critical" : "High"}
                </span>
              ) : null}
              <span title={article.source} aria-hidden="true" className="max-md:max-w-40 max-md:truncate">
                {article.source}
              </span>
              <span className="sr-only">{article.source}</span>
              {dot}
              <SourceTierBadge tier={article.sourceTier} />
              <span className={clsx("contents", hasExpander && "max-md:hidden")}>
                {dot}
                <SourceTypeLabel type={article.sourceType} />
              </span>
              <span className={clsx("contents", hasExpander && "max-md:hidden")}>
                {dot}
                <span className="font-mono">
                  <ArticleTime iso={article.publishedAt} />
                </span>
              </span>
              {cvePlan.strongest !== null ? (
                <>
                  {dot}
                  <CveSignalRun cve={cvePlan.strongest} />
                </>
              ) : null}
            </>
          }
          publishers={
            alsoReported === null
              ? null
              : {
                  count: alsoReported.shown.length + alsoReported.more.length,
                  panel: (
                    // DUP-04: every other outlet as a link in display order; the count is the independent publishers (SRC-17).
                    <p data-also-reported className="break-words">
                      Also reported by{" "}
                      {[...alsoReported.shown, ...alsoReported.more].map((m, i) => (
                        <span key={m.source}>
                          {i > 0 ? ", " : null}
                          <OutletLink member={m} />
                        </span>
                      ))}
                      {alsoReported.count !== null ? (
                        <>
                          {" · "}
                          <span className="font-mono">{alsoReported.count}</span> independent publishers
                        </>
                      ) : null}
                    </p>
                  ),
                }
          }
          cves={
            cveCount === 0
              ? null
              : {
                  count: cveCount,
                  panel: (
                    <>
                      {/* D-22, D-39: every other subject CVE with its own tags; folded ones are counted, never listed. */}
                      {cvePlan.others.length > 0 ? (
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-0">
                          <span>Other CVEs in this story:</span>
                          {cvePlan.others.map((cve) => (
                            <Fragment key={cve.id}>
                              <CveSignalRun cve={cve} />
                            </Fragment>
                          ))}
                          {cvePlan.overflow > 0 ? <span className="text-ink-subtle">{`and ${cvePlan.overflow} more`}</span> : null}
                        </p>
                      ) : null}

                      {/* ENR-09: plain text only, no link, chip or enrichment; absent when nothing valid is left. */}
                      {mentioned !== null ? (
                        <p data-mentioned-cves className="break-words">
                          Also mentions{" "}
                          {mentioned.shown.map((id, i) => (
                            <span key={id}>
                              {i > 0 ? ", " : null}
                              <span className="font-mono whitespace-nowrap">{id}</span>
                            </span>
                          ))}
                          {mentioned.more > 0 ? ` and ${mentioned.more} more` : null}
                        </p>
                      ) : null}
                    </>
                  ),
                }
          }
        />

        {/*
         * D-23: the sentence only for Critical and High, one ink-muted Meta line
         * with no clamp (a clamp could hide an "unavailable" tail).
         */}
        {level !== null && article.why !== null ? (
          <div className="[grid-area:why]">
            <p data-why-it-matters className="mt-1 max-w-prose text-meta text-ink-muted break-words">
              {article.why.map((part, i) => (
                <Fragment key={i}>
                  {i > 0 ? " · " : null}
                  {part.map((run, j) => (
                    <WhyRunView key={j} run={run} />
                  ))}
                </Fragment>
              ))}
            </p>
          </div>
        ) : null}

      </article>
    </CardShell>
  );
}
