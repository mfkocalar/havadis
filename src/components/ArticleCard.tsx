import { Fragment, type ReactNode } from "react";
import clsx from "clsx";
import { ArticleActions } from "@/components/ArticleActions";
import { ArticleTime } from "@/components/ArticleTime";
import { CardShell } from "@/components/CardShell";
import { SourceTierBadge } from "@/components/SourceTierBadge";
import { SourceTypeLabel } from "@/components/SourceTypeLabel";
import { SignalTagView } from "@/components/CveChips";
import { planAlsoReported } from "@/lib/alsoReported";
import { CVE_LINK_CLASSES, IMPORTANCE_TAG_CLASSES } from "@/lib/cveChipStyles";
import { planSignalTags, signalCell, type SignalContext, type SignalTag } from "@/lib/signalTags";
import { nvdUrl, planMentionedCves } from "@/lib/cveChips";
import type { CveEnrichment, Story, StoryMember, WhyRun } from "@/lib/types";

/**
 * One story as a table body (UX-08, R3-6): a main row with eight cells (importance,
 * story, topic, KEV, EPSS, CVSS, age, actions) and, in plan 27 task 2, an in-place
 * detail row. The story cell holds the headline and a sub line (source, tier, the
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

/** One signal column cell: the tag, or a dash when there is no strongest CVE or nothing to say. */
function cell(tag: SignalTag | null): ReactNode {
  return tag === null || tag.kind === "none" ? dash : <SignalTagView tag={tag} />;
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
  const alsoReported = planAlsoReported(article.members, article.independentPublishers);
  const { strongest } = planSignalTags(article.cves, byCve, signals);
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
  // Below 768 px the KEV and EPSS columns are hidden, so the story cell repeats whichever says something.
  const phoneSignals = [kev, epss].filter((t): t is SignalTag => t !== null && t.kind !== "none");

  return (
    <CardShell ids={article.memberIds} importance={article.importance} section={article.section}>
      <tr
        data-story-row
        // The row, not the clamped headline link, carries the keyboard focus
        // indicator: line-clamp's overflow clip would cut the link's own outline.
        className={clsx(
          "group/row cursor-pointer border-t border-l-4 border-rule has-[h2_a:focus-visible]:bg-raised has-[h2_a:focus-visible]:outline-2 has-[h2_a:focus-visible]:-outline-offset-2 has-[h2_a:focus-visible]:outline-ink",
          EDGE_CLASSES[article.importance],
        )}
      >
        <td className="px-3 py-2 align-middle max-md:hidden">{importanceTag}</td>

        <td className="min-w-0 px-3 py-2 align-middle">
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
          {phoneSignals.length > 0 ? (
            <div className="mt-1 flex flex-wrap items-center gap-2 md:hidden">
              {phoneSignals.map((t) => (
                <SignalTagView key={t.signal} tag={t} />
              ))}
            </div>
          ) : null}
        </td>

        <td className="px-3 py-2 align-middle whitespace-nowrap text-ink-muted max-xl:hidden">{article.section}</td>
        <td className="px-3 py-2 align-middle max-md:hidden">{cell(kev)}</td>
        <td className="px-3 py-2 align-middle max-md:hidden">{cell(epss)}</td>
        <td className="px-3 py-2 align-middle max-xl:hidden">{cell(cvss)}</td>
        <td className="px-3 py-2 align-middle max-xl:hidden">
          <span className="font-mono whitespace-nowrap text-ink-muted">
            <ArticleTime iso={article.publishedAt} />
          </span>
        </td>
        <td className="px-3 py-2 align-middle">
          <div className="flex items-center justify-end">
            <ArticleActions ids={article.memberIds} titleId={titleId} />
          </div>
        </td>
      </tr>
    </CardShell>
  );
}
