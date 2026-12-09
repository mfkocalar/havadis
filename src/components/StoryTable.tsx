"use client";

import { Fragment, type ReactNode } from "react";
import { useConsole } from "@/components/FrontPageFilter";
import { CONTROL_FOCUS_CLASSES } from "@/lib/filterControlStyles";
import { sortRows, type SortKey, type TableRow } from "@/lib/storyTable";

/**
 * The front page's one story table (UX-08, R3-6): a caption, eight column
 * headers and one server-rendered `<tbody>` per story, in the order of `rows`.
 * The bodies arrive as nodes keyed by story id, so the client island receives
 * only ids, importance enums and numeric scores, never feed text (T-01-07).
 *
 * The Importance, EPSS and CVSS headers sort the rows (`sortRows`, highest
 * first, unscored last). Sorting is client-only and not persisted; without
 * JavaScript the rows stay in importance order.
 */

const TH = "border-b border-rule px-2 py-2 text-left font-semibold text-ink-muted whitespace-nowrap";

/** A sortable column header: one button, a chevron on the active column, aria-sort on the active th only. */
function SortTh({ sortKey, className, children }: { sortKey: SortKey; className: string; children: string }) {
  const { sort, setSort } = useConsole();
  const active = sort === sortKey;
  return (
    <th scope="col" aria-sort={active ? "descending" : undefined} className={className}>
      <button
        type="button"
        data-sort={sortKey}
        onClick={() => setSort(sortKey)}
        className={`inline-flex min-h-6 items-center gap-1 rounded-control font-semibold hover:text-ink ${CONTROL_FOCUS_CLASSES}`}
      >
        {children}
        {active ? (
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M2.5 4.5 6 8l3.5-3.5" />
          </svg>
        ) : null}
      </button>
    </th>
  );
}

export function StoryTable({
  rows,
  bodies,
}: {
  rows: readonly TableRow[];
  bodies: Readonly<Record<string, ReactNode>>;
}) {
  const { sort } = useConsole();
  return (
    <div data-story-table className="rounded-control border border-rule bg-surface">
      <table className="w-full border-collapse text-meta">
        <caption className="sr-only">Stories</caption>
        <thead>
          <tr>
            <SortTh sortKey="importance" className={`${TH} max-md:hidden`}>
              Importance
            </SortTh>
            <th scope="col" className={TH}>
              Story
            </th>
            <th scope="col" className={`${TH} max-xl:hidden`}>
              Topic
            </th>
            <th scope="col" className={`${TH} max-md:hidden`}>
              KEV
            </th>
            <SortTh sortKey="epss" className={`${TH} max-md:hidden`}>
              EPSS
            </SortTh>
            <SortTh sortKey="cvss" className={`${TH} max-xl:hidden`}>
              CVSS
            </SortTh>
            <th scope="col" className={`${TH} max-xl:hidden`}>
              Age
            </th>
            <th scope="col" className={TH}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        {sortRows(rows, sort).map((row) => (
          <Fragment key={row.id}>{bodies[row.id]}</Fragment>
        ))}
      </table>
    </div>
  );
}
