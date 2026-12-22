import { Fragment, type ReactNode } from "react";
import clsx from "clsx";
import { ArticleActions } from "@/components/ArticleActions";
import { ArticleTime } from "@/components/ArticleTime";
import { CardShell, DetailRow, RowToggle } from "@/components/CardShell";
import { SourceTierBadge } from "@/components/SourceTierBadge";
import { SourceTypeLabel } from "@/components/SourceTypeLabel";
import { CveSignalRun, SignalTagView } from "@/components/CveChips";
import { planAlsoReported } from "@/lib/alsoReported";
import { CVE_LINK_CLASSES, IMPORTANCE_TAG_CLASSES, SEVERITY_TAG_CLASSES } from "@/lib/cveChipStyles";
import { NO_MARKS, type RowMarks } from "@/lib/history/marks";
import { epssPercent, planSignalTags, signalCell, type SignalContext, type SignalTag } from "@/lib/signalTags";
import { nvdUrl, planMentionedCves } from "@/lib/cveChips";
import type { CveEnrichment, Story, StoryMember, WhyRun } from "@/lib/types";

/**
 * One story as a table body (UX-08, R3-6): a main row with eight cells (importance,
 * story, topic, KEV, EPSS, CVSS, age, actions) and an in-place detail row (the why
 * sentence, summary, every visible subject CVE with its tags, also-mentions, also-reported
 * and the source line). The story cell holds the headline and a sub line (source, tier, the
 * strongest subject CVE and "+n sources"); below 768 px it also carries the
 * importance tag and the KEV and EPSS signals, because those columns are hidden.
 * The KEV, EPSS and CVSS columns show the strongest subject CVE's signal through
 * `signalCell`, so an unavailable or missing KEV or EPSS state reads as the dashed
 * "?" token and the dash stands only for a genuine nothing (D-03, D-20, D-21).
 *
 * Every field is an ordinary JSX text node: no raw-HTML injection prop is used
 * anywhere in this file, because feed fields are untrusted input (T-01-07). CVE
 * hrefs come from `planSignalTags` and `nvdUrl` only (T-03-11). This stays a
 * Server Component; `ArticleTime` is its only client island and receives only the
 * normalised ISO string, an absolute UTC time in the prerendered HTML that
 * switches to a live relative age on the client.
 *
 * The headline is clamped to two lines on the link, not the h2, so the link box
 * stays at least 24 px tall (D-07). The bound is presentational: the full
 * string stays in the DOM and the accessibility tree.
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

const EDGE_CLASSES = {
  critical: "border-l-crit",
  high: "border-l-high",
  normal: "border-l-transparent",
} as const;

const dash = (
  <span aria-hidden="true" className="text-ink-subtle">
    —
  </span>
);

const dot = (
  <span aria-hidden="true" className="text-ink-subtle">
    ·
  </span>
);

/**
 * One signal column cell: the tag, or a dash when there is no strongest CVE or nothing to say.
 * A scored EPSS tag gets a bar whose width class is the floored percent (aria-hidden; the text carries the value).
 */
function cell(tag: SignalTag | null, epssScore: number | null = null): ReactNode {
  if (tag === null || tag.kind === "none") return dash;
  if (tag.signal !== "epss" || tag.kind !== "probability" || epssScore === null) return <SignalTagView tag={tag} />;
  const percent = Math.min(100, Math.max(0, epssPercent(epssScore)));
  return (
    <span className="inline-flex flex-col-reverse items-start gap-1">
      <span aria-hidden="true" data-epss-bar className="inline-block h-2 w-14 shrink-0 rounded-control border border-edge align-middle">
        <span className={clsx("block h-full", tag.strong ? "bg-ink" : "bg-ink-muted", `w-[${percent}%]`)} />
      </span>
      <SignalTagView tag={tag} />
    </span>
  );
}

export function ArticleCard({
  article,
  byCve,
  signals,
  marks = NO_MARKS,
}: {
  article: Story;
  byCve?: Readonly<Record<string, CveEnrichment>>;
  signals: SignalContext;
  marks?: RowMarks;
}) {
  const titleId = `title-${article.id}`;
  const detailId = `detail-${article.id}`;
  const level = article.importance === "normal" ? null : article.importance;
  const alsoReported = planAlsoReported(article.members, article.independentPublishers);
  const mentioned = planMentionedCves(article.mentionedCves, article.cves);
  const { strongest, others, overflow } = planSignalTags(article.cves, byCve, signals);
  const entry = strongest !== null && byCve !== undefined && Object.hasOwn(byCve, strongest.id) ? byCve[strongest.id] : null;
  const importanceTag =
    level !== null ? (
      <span data-importance-tag={level} className={IMPORTANCE_TAG_CLASSES[level]}>
        {level === "critical" ? "Critical" : "High"}
      </span>
    ) : null;
  const kev = strongest === null ? null : signalCell("kev", entry, signals);
  const epss = strongest === null ? null : signalCell("epss", entry, signals);
  const cvss = strongest === null ? null : signalCell("cvss", entry, signals);
  const epssScore = entry?.epss.state === "scored" ? entry.epss.score : null;
  // News and narrow tables show KEV and EPSS inline when their columns are hidden.
  const inlineSignals = [kev, epss].filter((t): t is SignalTag => t !== null && t.kind !== "none");

  return (
    <CardShell published={Date.parse(article.publishedAt)} ids={article.memberIds} importance={article.importance} section={article.section}>
      <tr
        data-story-row
        // The row, not the clamped headline link, carries the keyboard focus
        // indicator: line-clamp's overflow clip would cut the link's own outline.
        className={clsx(
          "group/row cursor-pointer border-t border-l-4 border-rule has-[h2_a:focus-visible]:bg-raised has-[h2_a:focus-visible]:outline-2 has-[h2_a:focus-visible]:-outline-offset-2 has-[h2_a:focus-visible]:outline-ink",
          EDGE_CLASSES[article.importance],
        )}
      >
        <td className="px-2 py-2 align-middle max-md:hidden">{importanceTag}</td>

        <td className="min-w-0 px-2 py-2 align-middle">
          {/*
           * h2: the page has no per-section headings any more, so the row headline sits
           * directly under the sr-only h1 (WCAG 1.3.1). The two-line clamp sits on the
           * link so its box is at least 24 px tall; no `block`, because line-clamp
           * already sets display: -webkit-box.
           */}
          <h2 id={titleId} className="min-w-0 text-body font-semibold text-ink break-words text-pretty">
            <a
              href={article.url}
              target="_blank"
              rel="noopener noreferrer"
              className="w-fit max-w-full line-clamp-2 decoration-ink underline-offset-4 outline-none [overflow-wrap:anywhere] hover:underline focus-visible:underline"
            >
              {article.title}
            </a>
          </h2>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-meta text-ink-muted">
            {importanceTag !== null ? <span className="contents md:hidden">{importanceTag}</span> : null}
            <span>{article.source}</span>
            <span className="hidden md:inline xl:hidden"><ArticleTime iso={article.publishedAt} /></span>
            {dot}
            <SourceTierBadge tier={article.sourceTier} />
            {strongest !== null ? (
              <>
                {dot}
                <a href={strongest.href} target="_blank" rel="noopener noreferrer" className={CVE_LINK_CLASSES}>
                  {strongest.id}
                </a>
              </>
            ) : null}
            {alsoReported !== null ? (
              <>
                {dot}
                <span>{`+${alsoReported.shown.length + alsoReported.more.length} sources`}</span>
              </>
            ) : null}
          </p>
          {/* Home page only (D-05). Speaker text is a React text child and nothing else (T-31-13). Visible at every breakpoint. */}
          {marks.marks.length > 0 ? (
            <div data-change-marks="" className="mt-1 flex flex-wrap items-center gap-2 [&_[data-change-mark]]:h-auto [&_[data-change-mark]]:min-h-5 [&_[data-change-mark]]:whitespace-normal">
              {marks.marks.map((m) => (
                <span key={m.key} data-change-mark={m.kind} title={m.title} className={SEVERITY_TAG_CLASSES}>
                  {m.text}
                  <span className="sr-only">{`. ${m.title}`}</span>
                </span>
              ))}
              {marks.more > 0 ? (
                <span className="text-meta text-ink-muted">
                  {`+${marks.more} more`}
                  <span className="sr-only">{`: ${marks.rest.map((m) => `${m.text}. ${m.title}`).join("; ")}`}</span>
                </span>
              ) : null}
            </div>
          ) : null}
          {/* The tags may wrap here: a dated "Exploited · KEV" tag is 184 px wide, more than the cell has at 320 px (WCAG 1.4.10). */}
          {inlineSignals.length > 0 ? (
            <div data-inline-signals="" className="mt-1 flex flex-wrap items-center gap-2 [&_[data-signal-tag]]:h-auto [&_[data-signal-tag]]:min-h-5 [&_[data-signal-tag]]:whitespace-normal md:in-[[data-view=table]]:hidden">
              {inlineSignals.map((t) => (
                <Fragment key={t.signal}>{cell(t, epssScore)}</Fragment>
              ))}
            </div>
          ) : null}
        </td>

        <td className="px-2 py-2 align-middle text-ink-muted max-xl:hidden">{article.section}</td>
        <td className="px-2 py-2 align-middle max-md:hidden">{cell(kev)}</td>
        <td className="px-2 py-2 align-middle max-md:hidden">{cell(epss, epssScore)}</td>
        <td className="px-2 py-2 align-middle max-xl:hidden">{cell(cvss)}</td>
        <td className="px-2 py-2 align-middle max-xl:hidden">
          <span className="font-mono whitespace-nowrap text-ink-muted">
            <ArticleTime iso={article.publishedAt} />
          </span>
        </td>
        <td className="px-2 py-2 align-middle">
          <div className="flex items-center justify-end">
            <RowToggle detailId={detailId} titleId={titleId} />
            <ArticleActions ids={article.memberIds} titleId={titleId} />
          </div>
        </td>
      </tr>

      <DetailRow id={detailId} className={clsx("border-l-4", EDGE_CLASSES[article.importance])}>
        <td colSpan={8} className="px-3 pt-1 pb-3">
          <div className="flex max-w-prose flex-col gap-2 text-meta text-ink-muted [overflow-wrap:anywhere]">
            {/*
             * D-23: the sentence only for Critical and High, one ink-muted Meta line
             * with no clamp (a clamp could hide an "unavailable" tail).
             */}
            {level !== null && article.why !== null ? (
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
            ) : null}

            {article.summary.trim() !== "" ? (
              <p data-summary className="text-ink">
                {article.summary}
              </p>
            ) : null}

            {/* D-22, D-39: the strongest and every other visible subject CVE with its own tags; folded ones are counted, never listed. */}
            {strongest !== null ? (
              <p data-cve-line className="flex flex-wrap items-center gap-x-2 gap-y-0">
                <span>CVEs in this story:</span>
                {[strongest, ...others].map((cve) => (
                  <Fragment key={cve.id}>
                    <CveSignalRun cve={cve} />
                  </Fragment>
                ))}
                {overflow > 0 ? <span className="text-ink-subtle">{`and ${overflow} more`}</span> : null}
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

            {alsoReported !== null ? (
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
            ) : null}

            <p data-source-line className="flex flex-wrap items-center gap-x-2">
              <span>{article.source}</span>
            <span className="hidden md:inline xl:hidden"><ArticleTime iso={article.publishedAt} /></span>
              {dot}
              <SourceTierBadge tier={article.sourceTier} />
              {dot}
              <SourceTypeLabel type={article.sourceType} />
              {dot}
              <span className="font-mono">
                <ArticleTime iso={article.publishedAt} />
              </span>
              {dot}
              <a data-source-link href={article.url} target="_blank" rel="noopener noreferrer" className={OUTLET_LINK}>
                Open article
              </a>
            </p>
          </div>
        </td>
      </DetailRow>
    </CardShell>
  );
}
