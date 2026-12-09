"use client";

import { Fragment, type ReactNode } from "react";
import type { TableRow } from "@/lib/storyTable";

/**
 * The front page's one story table (UX-08, R3-6): a caption, eight column
 * headers and one server-rendered `<tbody>` per story, in the order of `rows`.
 * The bodies arrive as nodes keyed by story id, so the client island receives
 * only ids, importance enums and numeric scores, never feed text (T-01-07).
 * Sorting arrives in plan 27-20.
 */

const TH = "border-b border-rule px-3 py-2 text-left font-semibold text-ink-muted whitespace-nowrap";

export function StoryTable({
  rows,
  bodies,
}: {
  rows: readonly TableRow[];
  bodies: Readonly<Record<string, ReactNode>>;
}) {
  return (
    <div data-story-table className="rounded-control border border-rule bg-surface">
      <table className="w-full border-collapse text-meta">
        <caption className="sr-only">Stories</caption>
        <thead>
          <tr>
            <th scope="col" aria-sort="descending" className={`${TH} max-md:hidden`}>
              Importance
            </th>
            <th scope="col" className={TH}>
              Story
            </th>
            <th scope="col" className={`${TH} max-xl:hidden`}>
              Topic
            </th>
            <th scope="col" className={`${TH} max-md:hidden`}>
              KEV
            </th>
            <th scope="col" className={`${TH} max-md:hidden`}>
              EPSS
            </th>
            <th scope="col" className={`${TH} max-xl:hidden`}>
              CVSS
            </th>
            <th scope="col" className={`${TH} max-xl:hidden`}>
              Age
            </th>
            <th scope="col" className={TH}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        {rows.map((row) => (
          <Fragment key={row.id}>{bodies[row.id]}</Fragment>
        ))}
      </table>
    </div>
  );
}
