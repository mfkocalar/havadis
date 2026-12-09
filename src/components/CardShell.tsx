"use client";

import type { ReactNode } from "react";
import { useSectionFilter } from "@/components/FrontPageFilter";
import { useReaderState } from "@/components/useReaderState";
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
 */
export function CardShell({
  ids,
  importance,
  section,
  children,
}: {
  ids: readonly string[];
  importance: Importance;
  section: Section;
  children: ReactNode;
}) {
  const { prefs, read, flags } = useReaderState();
  const { selected } = useSectionFilter();
  const isRead = isMarked(read, ids);
  const isFlagged = isMarked(flags, ids);

  return (
    <tbody
      data-story={ids[0]}
      data-importance={importance}
      data-section={section}
      hidden={!isArticleVisible({ ids, importance }, prefs, read, flags) || !isSectionVisible(selected, section)}
      data-read={isRead ? "" : undefined}
      data-flagged={isFlagged ? "" : undefined}
      className={isRead ? "[&_h2_a]:text-ink-muted" : undefined}
    >
      {children}
    </tbody>
  );
}
