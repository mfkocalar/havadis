import { PageIntro } from "@/components/PageIntro";
import type { Metadata } from "next";
import { COVERAGE_GAPS, REMOVED_SOURCES } from "@/lib/config/sourceLog";
import { SOURCES } from "@/lib/config/sources";
import { getSnapshot } from "@/lib/snapshot";
import {
  ALL_UNKNOWN_SENTENCE,
  STATUS_DEFINITION,
  STATUS_LABEL,
  STATUS_ORDER,
  buildSourcesView,
} from "@/lib/sources/sourcesView";
import type { SourceStatus } from "@/lib/types";

export const metadata: Metadata = {
  title: "Sources",
  description:
    "Every source Havadis reads, with its category, publisher and current feed status, plus removed sources and coverage gaps.",
};

const FOCUS = "rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";
const NAME_LINK = `inline-flex min-h-6 items-center break-words text-body font-semibold text-ink underline decoration-edge underline-offset-4 transition-colors hover:decoration-ink motion-reduce:transition-none ${FOCUS}`;
const SUMMARY = `cursor-pointer py-2 text-body font-semibold text-ink ${FOCUS}`;

const STATUS_TONE: Record<SourceStatus, string> = {
  healthy: "text-ink-muted font-normal",
  quiet: "text-ink-muted font-normal",
  "backing-off": "text-ink font-normal",
  degraded: "text-ink font-semibold",
  unknown: "text-ink-subtle font-normal",
};

function Glyph({ status }: { status: SourceStatus }) {
  return (
    <svg className="size-4 shrink-0" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      {status === "healthy" ? <circle cx="8" cy="8" r="5" fill="currentColor" /> : null}
      {status === "quiet" ? <circle cx="8" cy="8" r="4" fill="none" stroke="currentColor" strokeWidth="2" /> : null}
      {status === "backing-off" ? (
        <>
          <circle cx="8" cy="8" r="4" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="M8 4a4 4 0 0 0 0 8z" fill="currentColor" />
        </>
      ) : null}
      {status === "degraded" ? <rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor" /> : null}
      {status === "unknown" ? (
        <circle cx="8" cy="8" r="4" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="2.5 2.5" />
      ) : null}
    </svg>
  );
}

function StatusBadge({ status }: { status: SourceStatus }) {
  return (
    <span className={`inline-flex items-center gap-2 whitespace-nowrap text-meta ${STATUS_TONE[status]}`}>
      <Glyph status={status} />
      {STATUS_LABEL[status]}
    </span>
  );
}

function TimeCell({ cell }: { cell: { iso: string | null; text: string } }) {
  return cell.iso === null ? (
    <span className="whitespace-nowrap text-meta text-ink-muted">{cell.text}</span>
  ) : (
    <time dateTime={cell.iso} className="whitespace-nowrap font-mono text-meta text-ink">
      {cell.text}
    </time>
  );
}

const DT = "text-meta text-ink-subtle lg:sr-only";
const PAIR = "contents max-lg:flex max-lg:flex-wrap max-lg:gap-x-2";

/**
 * The public /sources page (SRC-15): every enabled registry source by category
 * with its health, plus the removed-source log and the coverage gaps. A server
 * component that calls `getSnapshot()` once, so it is prerendered static in the
 * same 1800-second window as `/`. It holds no decisions: `buildSourcesView`
 * decides every value and string. Every value is a JSX text node, and each href
 * comes from the typed registry homepage.
 */
export default async function SourcesPage() {
  const edition = await getSnapshot();
  const view = buildSourcesView({
    sources: SOURCES,
    views: edition.sources,
    removed: REMOVED_SOURCES,
    gaps: COVERAGE_GAPS,
    generatedAt: edition.generatedAt,
  });

  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
      <PageIntro title="Sources" updated={view.asOf ? `Status as of ${view.asOf}` : undefined}>
        {view.intro}
      </PageIntro>

      <div className="mt-6 rounded-2xl border border-rule p-5 sm:p-6">
        {view.allUnknown ? (
          <p className="mb-4 max-w-prose text-body font-semibold text-pretty text-ink">{ALL_UNKNOWN_SENTENCE}</p>
        ) : null}
        <h2 className="text-heading font-semibold text-balance text-ink">Status key</h2>
        <dl className="mt-4 flex flex-col gap-y-4 md:grid md:grid-cols-2 md:gap-x-6 lg:grid-cols-5">
          {STATUS_ORDER.map((status) => (
            <div key={status}>
              <dt className="flex items-center">
                <StatusBadge status={status} />
                <span data-status-count={status} className="ml-auto text-heading font-semibold text-ink">
                  {view.counts[status]}
                </span>
              </dt>
              <dd className="mt-1 max-w-prose text-meta text-ink-muted">{STATUS_DEFINITION[status]}</dd>
            </div>
          ))}
        </dl>
      </div>

      <nav aria-label="Source categories" className="mt-6 flex flex-wrap gap-2">
        {view.sections.map((section) => (
          <a key={section.slug} href={`#${section.slug}`} className={`inline-flex min-h-9 items-center rounded-control bg-surface px-3 text-meta font-medium hover:bg-raised ${FOCUS}`}>
            {section.tier}
          </a>
        ))}
      </nav>
      {view.sections.map((section) => (
        <section key={section.slug} aria-labelledby={section.slug} className="mt-9">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <h2 id={section.slug} className="text-heading font-semibold text-balance text-ink">
              {section.tier}
            </h2>
            <span className="text-meta text-ink-subtle">{section.countLabel}</span>
          </div>
          <ul className="mt-4 border-b border-rule">
            {section.rows.map((row) => (
              <li
                key={row.id}
                className="border-t border-rule py-4 lg:grid lg:grid-cols-[minmax(0,1fr)_8rem_10rem_10rem_10rem] lg:items-start lg:gap-x-4 lg:py-3"
              >
                <div>
                  <a href={row.href} target="_blank" rel="noopener noreferrer" className={NAME_LINK}>
                    {row.name}
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                  {row.publisher ? <p className="text-meta break-words text-ink-muted">{row.publisher}</p> : null}
                </div>
                <dl className="contents max-lg:mt-2 max-lg:flex max-lg:flex-col max-lg:gap-y-1">
                  <div className={PAIR}>
                    <dt className="sr-only">Status</dt>
                    <dd>
                      <StatusBadge status={row.status} />
                    </dd>
                  </div>
                  <div className={PAIR}>
                    <dt className={DT}>Last success</dt>
                    <dd>
                      <TimeCell cell={row.lastSuccess} />
                    </dd>
                  </div>
                  <div className={PAIR}>
                    <dt className={DT}>Last new item</dt>
                    <dd>
                      <TimeCell cell={row.lastNewItem} />
                    </dd>
                  </div>
                  <div className={row.filterOrCap === "None" ? `${PAIR} max-lg:hidden` : PAIR}>
                    <dt className={DT}>Filter or cap</dt>
                    <dd className="text-meta text-ink-muted">{row.filterOrCap}</dd>
                  </div>
                </dl>
                {row.detail ? <p className="col-span-full mt-2 text-meta break-words text-ink-muted">{row.detail}</p> : null}
              </li>
            ))}
          </ul>
        </section>
      ))}

      <section aria-labelledby="removed-and-gaps" className="mt-9">
        <h2 id="removed-and-gaps" className="sr-only">
          Removed sources and coverage gaps
        </h2>
        {view.removed.length > 0 ? (
          <details className="border-t border-rule last:border-b">
            <summary className={SUMMARY}>{`Removed sources (${view.removed.length})`}</summary>
            <div className="pb-4">
              <p className="mb-4 max-w-prose text-meta text-ink-muted">Sources Havadis stopped reading, and why.</p>
              <ul className="flex flex-col gap-y-4">
                {view.removed.map((entry) => (
                  <li key={`${entry.date}-${entry.name}`}>
                    <p className="flex flex-wrap items-baseline gap-x-4">
                      <span className="text-body font-semibold break-words text-ink">{entry.name}</span>
                      <span className="font-mono text-meta text-ink-subtle">{entry.date}</span>
                    </p>
                    <p className="max-w-prose text-meta break-words text-ink-muted">{entry.reason}</p>
                  </li>
                ))}
              </ul>
            </div>
          </details>
        ) : null}
        {view.gaps.length > 0 ? (
          <details className="border-t border-rule last:border-b">
            <summary className={SUMMARY}>{`Coverage gaps (${view.gaps.length})`}</summary>
            <div className="pb-4">
              <p className="mb-4 max-w-prose text-meta text-ink-muted">
                Vendors and CERTs Havadis cannot read yet, and why.
              </p>
              <ul className="flex flex-col gap-y-4">
                {view.gaps.map((entry) => (
                  <li key={entry.name}>
                    <p className="text-body font-semibold break-words text-ink">{entry.name}</p>
                    <p className="max-w-prose text-meta break-words text-ink-muted">{entry.reason}</p>
                  </li>
                ))}
              </ul>
            </div>
          </details>
        ) : null}
      </section>
    </main>
  );
}
