"use client";

import { createContext, useContext, useState, type MouseEvent, type ReactNode } from "react";
import { useConsole, useSectionFilter } from "@/components/FrontPageFilter";
import { useReaderState } from "@/components/useReaderState";
import { CONTROL_FOCUS_CLASSES } from "@/lib/filterControlStyles";
import { isArticleVisible, isMarked } from "@/lib/readerState";
import { isSectionVisible } from "@/lib/sectionFilter";
import type { Importance, Section } from "@/lib/types";

/**
 * The reader-state wrapper around one server-rendered story: the table body
 * that holds its rows. Hidden when the reader's topic or article filters
 * exclude it; once read its headline drops to muted ink. Flagged is shown by
 * the filled flag button alone (ink-only states, D-16).
 *
 * It only toggles the `hidden` attribute, so every story stays in the
 * prerendered HTML. Props are the opaque ids and closed enums; the rows arrive
 * as server-rendered children (T-01-07).
 *
 * It also owns the story's open state: `RowToggle` and `DetailRow` share it
 * through a private context, so the detail row opens in place with no request
 * and the state is never persisted. A mouse click on the main row, outside
 * links, buttons and inputs and with no text selected, toggles it too.
 */
const OpenContext = createContext<{ open: boolean; toggle: () => void }>({ open: false, toggle: () => {} });

/** A click on the story's main row that is not on an interactive control and does not end a text selection. */
function isRowClick(event: MouseEvent<HTMLElement>): boolean {
  const target = event.target as Element;
  return (
    target.closest("tr[data-story-row]") !== null &&
    target.closest("a, button, input, label") === null &&
    (window.getSelection()?.toString() ?? "") === ""
  );
}

export function CardShell({
  ids, published,
  importance,
  section,
  children,
}: {
  published: number;
  ids: readonly string[];
  importance: Importance;
  section: Section;
  children: ReactNode;
}) {
  const { prefs, read, flags } = useReaderState();
  const { selected } = useSectionFilter();
  const { matches, cutoff } = useConsole();
  const [open, setOpen] = useState(false);
  const isRead = isMarked(read, ids);
  const isFlagged = isMarked(flags, ids);

  return (
    <tbody
      data-story={ids[0]}
      data-importance={importance}
      data-section={section}
      hidden={published < cutoff || !isArticleVisible({ ids, importance }, prefs, read, flags) || !isSectionVisible(selected, section) || (matches !== null && !matches.has(ids[0]))}
      data-read={isRead ? "" : undefined}
      data-flagged={isFlagged ? "" : undefined}
      className={isRead ? "[&_h2_a]:text-ink-muted" : undefined}
      onClick={(event) => {
        if (isRowClick(event)) setOpen((o) => !o);
      }}
    >
      <OpenContext.Provider value={{ open, toggle: () => setOpen((o) => !o) }}>{children}</OpenContext.Provider>
    </tbody>
  );
}

/** The Details button of the main row: names the story it opens through `titleId`, as Flag and Read do. */
export function RowToggle({ detailId, titleId }: { detailId: string; titleId: string }) {
  const { open, toggle } = useContext(OpenContext);
  return (
    <button
      type="button"
      data-row-toggle
      aria-expanded={open}
      aria-controls={detailId}
      aria-describedby={titleId}
      onClick={toggle}
      className={`-my-1 inline-flex size-8 items-center justify-center rounded-control text-ink-subtle hover:text-ink group-hover/row:text-ink ${CONTROL_FOCUS_CLASSES}`}
    >
      <span className="sr-only">Details</span>
      <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d={open ? "M2.5 4.5 6 8l3.5-3.5" : "M4.5 2.5 8 6 4.5 9.5"} />
      </svg>
    </button>
  );
}

/** The story's second row, hidden until opened; the id is what the toggle controls. */
export function DetailRow({ id, className, children }: { id: string; className?: string; children: ReactNode }) {
  const { open } = useContext(OpenContext);
  return (
    <tr data-story-detail id={id} hidden={!open} className={className}>
      {children}
    </tr>
  );
}
