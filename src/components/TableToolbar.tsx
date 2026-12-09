"use client";

import clsx from "clsx";
import { useSectionFilter } from "@/components/FrontPageFilter";
import { LastUpdated } from "@/components/LastUpdated";
import { readerActions, useReaderState } from "@/components/useReaderState";
import {
  DEFAULT_PREFS,
  isArticleVisible,
  isMarked,
  type ArticleMeta,
  type ImportanceFilter,
} from "@/lib/readerState";
import { isSectionVisible } from "@/lib/sectionFilter";
import { CONTROL_FOCUS_CLASSES } from "@/lib/filterControlStyles";
import { TRIAGE_KEYS } from "@/lib/triageKeys";
import type { Section } from "@/lib/types";

/**
 * The plain controls around the story table (R3-3, R3-5, R3-7, R3-8): the
 * console header above it (Updated time and source count), the table bar (the
 * importance selector, the live summary, bulk mark-as-read and Reset filters)
 * and the keys line below it (the j / k / f / r list and the WCAG 2.2 SC 2.1.4
 * shortcut toggle). Nothing here is sticky and nothing is a popover. They
 * replace the old sticky control bar; the topic rail holds the section,
 * Unread and Flagged controls.
 *
 * Props are ids, closed enums, counts and the server-generated ISO timestamp:
 * feed text and enrichment objects never reach these client components
 * (T-01-07).
 */

export type TriageArticle = ArticleMeta & { section: Section };

/**
 * `marker` is the importance hue square before the word (D-09 amended): coral
 * filled for Critical, blue outlined for High+, so the shapes differ as well as
 * the hues. The words stay in every state, so colour is never the only cue.
 */
const LEVELS: { value: ImportanceFilter; label: string; marker?: "critical" | "high" }[] = [
  { value: "all", label: "All" },
  { value: "high", label: "High+", marker: "high" },
  { value: "critical", label: "Critical", marker: "critical" },
];

const TEXT_BUTTON_CLASSES =
  "inline-flex min-h-6 items-center rounded-control font-semibold text-ink underline decoration-identity underline-offset-4 hover:decoration-ink disabled:cursor-default disabled:text-ink-subtle disabled:no-underline";

const ROW_CLASSES = "flex flex-wrap items-center gap-x-4 gap-y-2";

function useShown(articles: readonly TriageArticle[]) {
  const { prefs, read, flags } = useReaderState();
  const { selected } = useSectionFilter();
  const shown = articles.filter(
    (a) => isSectionVisible(selected, a.section) && isArticleVisible(a, prefs, read, flags),
  );
  const flaggedCount = articles.filter((a) => isMarked(flags, a.ids)).length;
  return { prefs, read, selected, shown, flaggedCount };
}

function ImportanceGroup() {
  const { prefs } = useReaderState();
  return (
    <div
      role="group"
      aria-label="Minimum importance"
      className="inline-flex shrink-0 self-start rounded-control border border-edge"
    >
      {LEVELS.map(({ value, label, marker }) => {
        const pressed = prefs.minImportance === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={pressed}
            onClick={() => readerActions.setPrefs({ minImportance: value })}
            className={clsx(
              "inline-flex h-10 items-center gap-2 px-3 text-meta font-semibold whitespace-nowrap md:h-8",
              CONTROL_FOCUS_CLASSES,
              "first:rounded-s-[inherit] last:rounded-e-[inherit]",
              pressed ? "bg-ink text-ground" : "text-ink hover:bg-raised",
            )}
          >
            {marker ? (
              <span
                aria-hidden="true"
                data-importance-marker={marker}
                className={clsx(
                  "size-2",
                  marker === "high" ? "border-2 border-high" : "border border-transparent bg-crit",
                  pressed && "outline outline-1 outline-ground",
                )}
              />
            ) : null}
            {label}
          </button>
        );
      })}
    </div>
  );
}

/** The row above the table: the snapshot's Updated text and the source count at the trailing edge. */
export function ConsoleHeader({ generatedAt, sourceCount }: { generatedAt: string; sourceCount: number }) {
  return (
    <div data-console-header="" className={ROW_CLASSES}>
      <p className="ml-auto text-meta text-ink-subtle">
        <LastUpdated generatedAt={generatedAt} />
        <span data-source-count="">{` · ${sourceCount} sources`}</span>
      </p>
    </div>
  );
}

export function TableBar({ articles }: { articles: readonly TriageArticle[] }) {
  const { prefs, read, selected, shown } = useShown(articles);
  const shownUnread = shown.filter((a) => !isMarked(read, a.ids));
  const isDefault =
    prefs.minImportance === DEFAULT_PREFS.minImportance &&
    !prefs.unreadOnly &&
    !prefs.flaggedOnly &&
    selected.size === 0;

  return (
    <div data-table-bar="" className={ROW_CLASSES}>
      <ImportanceGroup />
      <div role="status" className="text-meta text-ink-muted">
        Showing {shown.length} of {articles.length} stories
        {shown.length > 0 ? ` · ${shownUnread.length} unread` : null}
      </div>
      <button
        type="button"
        disabled={shownUnread.length === 0}
        onClick={() => readerActions.markRead(shownUnread.map((a) => a.id))}
        className={clsx(TEXT_BUTTON_CLASSES, CONTROL_FOCUS_CLASSES)}
      >
        Mark {shownUnread.length > 0 ? `${shownUnread.length} ` : ""}shown as read
      </button>
      {!isDefault ? (
        <button
          type="button"
          onClick={readerActions.resetFilters}
          className={clsx(TEXT_BUTTON_CLASSES, CONTROL_FOCUS_CLASSES)}
        >
          Reset filters
        </button>
      ) : null}
    </div>
  );
}

/** Below the table. The toggle's label already names its state, so it carries no pressed state (review fix WR-06). */
export function KeysLine() {
  const { prefs } = useReaderState();
  return (
    <div data-keys-line="" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink">
      <span className="font-semibold">Keys</span>
      <ul
        aria-label="Keyboard shortcuts"
        className={clsx("flex flex-wrap items-center gap-x-3 gap-y-1", !prefs.keyShortcuts && "line-through")}
      >
        {TRIAGE_KEYS.map(({ key, label }) => (
          <li key={key} className="flex items-center gap-1">
            <kbd className="rounded-control border border-edge px-1 font-mono">{key}</kbd>
            {label}
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => readerActions.setPrefs({ keyShortcuts: !prefs.keyShortcuts })}
        className={clsx(TEXT_BUTTON_CLASSES, CONTROL_FOCUS_CLASSES)}
      >
        {prefs.keyShortcuts ? "Turn shortcuts off" : "Turn shortcuts on"}
      </button>
    </div>
  );
}

/** The filtered-to-nothing message, above the table. */
export function FilteredEmpty({ articles }: { articles: readonly TriageArticle[] }) {
  const { prefs, shown, flaggedCount } = useShown(articles);
  if (shown.length > 0) return null;
  return (
    <p className="-mx-4 border-y border-rule bg-surface px-4 py-4 text-body text-ink sm:mx-0 sm:rounded-control sm:border-x">
      {prefs.flaggedOnly && flaggedCount === 0
        ? "Nothing flagged yet. Use the flag on any story to keep it here."
        : "No stories match these filters."}
    </p>
  );
}
