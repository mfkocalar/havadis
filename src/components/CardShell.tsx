"use client";

import type { ReactNode } from "react";
import { useReaderState } from "@/components/useReaderState";
import { isArticleVisible, isMarked } from "@/lib/readerState";
import type { Importance } from "@/lib/types";

/**
 * The reader-state wrapper around one server-rendered row: hidden when the
 * reader's filters exclude it; once read its headline drops to muted ink.
 * Flagged is shown by the filled flag button alone (ink-only states, D-16).
 *
 * Like `SectionVisibility`, it only toggles the `hidden` attribute, so every
 * card stays in the prerendered HTML. Props are the opaque ids and a closed
 * enum; the card itself arrives as server-rendered children (T-01-07).
 */
export function CardShell({
  ids,
  importance,
  children,
}: {
  ids: readonly string[];
  importance: Importance;
  children: ReactNode;
}) {
  const { prefs, read, flags } = useReaderState();
  const isRead = isMarked(read, ids);
  const isFlagged = isMarked(flags, ids);

  return (
    <div
      hidden={!isArticleVisible({ ids, importance }, prefs, read, flags)}
      data-read={isRead ? "" : undefined}
      data-flagged={isFlagged ? "" : undefined}
      className={isRead ? "[&_h3_a]:text-ink-muted" : undefined}
    >
      {children}
    </div>
  );
}
