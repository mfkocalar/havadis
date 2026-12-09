"use client";

import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import clsx from "clsx";
import { useSectionFilter } from "@/components/FrontPageFilter";
import { LastUpdated } from "@/components/LastUpdated";
import { readerActions, useReaderState } from "@/components/useReaderState";
import {
  DEFAULT_PREFS,
  countVisible,
  hasArticleFilters,
  isArticleVisible,
  isMarked,
  meetsImportance,
  type ArticleMeta,
  type ImportanceFilter,
} from "@/lib/readerState";
import {
  articleCountLabel,
  filterStatusMessage,
  isSectionVisible,
  type FilterPill,
} from "@/lib/sectionFilter";
import {
  CONTROL_FOCUS_CLASSES,
  MUTED_CONTROL_TEXT_CLASSES,
  NEUTRAL_CONTROL_CLASSES,
  PILL_BASE_CLASSES,
  PILL_PRESSED_CLASSES,
  PILL_UNPRESSED_CLASSES,
  PRESSED_COUNT_TEXT_CLASSES,
  ZERO_COUNT_CONTROL_CLASSES,
} from "@/lib/filterControlStyles";
import { TRIAGE_KEYS } from "@/lib/triageKeys";
import type { Section } from "@/lib/types";

/**
 * The one sticky control bar (D-25, D-26, D-27): section pills that scroll
 * sideways in their own group, the snapshot's "Updated" text and a View
 * disclosure at the end of a single row (56 px below 768 px, 48 px from it,
 * the 1 px bottom rule included).
 * It replaces the strip-or-rail filter bar and the toolbar that sat above the
 * stories.
 *
 * View holds the triage controls (minimum importance, Unread, Flagged, the
 * live summary with the bulk mark-as-read, Reset filters and the j / k / f / r
 * key list with its WCAG 2.2 SC 2.1.4 toggle). It is a disclosure, not a
 * dialog: aria-expanded and aria-controls, Esc closes and returns focus to the
 * button, a click outside closes, no focus trap, no animation. While any
 * triage filter is non-default the button is ink-filled and counts them, so a
 * filter inside the closed panel can never silently empty the list (D-03
 * spirit); `FilteredEmpty` explains an empty list at the top of main.
 *
 * Props are ids, closed enums, counts and the server-generated ISO timestamp:
 * feed text and enrichment objects never reach this client component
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

const BAR_CONTROL_CLASSES =
  "inline-flex h-10 shrink-0 items-center gap-2 rounded-control px-2 text-meta font-semibold whitespace-nowrap md:h-8";

const TEXT_BUTTON_CLASSES =
  "inline-flex min-h-6 items-center rounded-control font-semibold text-ink underline decoration-identity underline-offset-4 hover:decoration-ink disabled:cursor-default disabled:text-ink-subtle disabled:no-underline";

/** Popover controls hover to `raised`: the panel itself is `surface`. */
const POPOVER_UNPRESSED_CLASSES = "border border-edge text-ink hover:bg-raised";

function useShown(articles: readonly TriageArticle[]) {
  const { prefs, read, flags } = useReaderState();
  const { selected } = useSectionFilter();
  const shown = articles.filter(
    (a) => isSectionVisible(selected, a.section) && isArticleVisible(a, prefs, read, flags),
  );
  const flaggedCount = articles.filter((a) => isMarked(flags, a.ids)).length;
  return { prefs, read, selected, shown, flaggedCount };
}

/**
 * One copy of the minimum-importance selector. The bar and the View popover
 * each render one; CSS shows exactly one per width (D-25), and both read and
 * write the same reader store, so no state is duplicated.
 */
function ImportanceGroup({
  articles,
  withCounts,
  className,
}: {
  articles: readonly TriageArticle[];
  withCounts: boolean;
  className: string;
}) {
  const { prefs } = useReaderState();
  return (
    <div
      role="group"
      aria-label="Minimum importance"
      className={clsx("inline-flex shrink-0 self-start rounded-control border border-edge", className)}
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
            {withCounts ? (
              <span className="font-mono font-normal">
                {articles.filter((a) => meetsImportance(a.importance, value)).length}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** One copy of an Unread / Flagged toggle (bar copy or popover copy, see ImportanceGroup). */
function ToggleButton({
  label,
  pressed,
  count,
  inBar,
  className,
  onClick,
}: {
  label: string;
  pressed: boolean;
  count: number;
  inBar: boolean;
  className?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={clsx(
        BAR_CONTROL_CLASSES,
        !inBar && "md:h-10",
        CONTROL_FOCUS_CLASSES,
        pressed
          ? PILL_PRESSED_CLASSES
          : inBar
            ? [PILL_UNPRESSED_CLASSES, NEUTRAL_CONTROL_CLASSES]
            : POPOVER_UNPRESSED_CLASSES,
        className,
      )}
    >
      {label}
      <span className="font-mono font-normal">{count}</span>
    </button>
  );
}

export function ControlBar({
  pills,
  articles,
  generatedAt,
  storyCount,
  sourceCount,
}: {
  pills: readonly FilterPill[];
  articles: readonly TriageArticle[];
  generatedAt: string;
  storyCount: number;
  sourceCount: number;
}) {
  const { toggle } = useSectionFilter();
  const { prefs, read, flags } = useReaderState();
  const { selected, shown, flaggedCount } = useShown(articles);
  const filtering = hasArticleFilters(prefs);
  const barRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    // Focus leaving the bar closes the panel, so it never covers a focused row
    // (WCAG 2.4.11); Esc only returns focus to View when it was inside the bar.
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      const inside = barRef.current?.contains(document.activeElement);
      setOpen(false);
      if (inside) viewRef.current?.focus();
    }
    function onPointerDown(e: PointerEvent) {
      if (!barRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onFocusIn(e: FocusEvent) {
      if (!barRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, [open]);

  function handleToggle(section: FilterPill["section"]) {
    // Commit the visibility change synchronously so the first visible section
    // is already un-hidden when we measure and scroll (Pitfall 11).
    flushSync(() => toggle(section));

    // Only scroll when the bar is stuck (`top-2`, so 8 px, not 0; a `<= 0` test
    // would silently never fire, RESEARCH Pitfall 5). Relies on
    // `scroll-padding-top` in globals.css to land the section heading just
    // below the bar.
    const bar = barRef.current;
    if (bar && bar.getBoundingClientRect().top <= 8) {
      document
        .querySelector("div:not([hidden]) > section[data-section]")
        ?.scrollIntoView({ block: "start" });
    }
  }

  const shownUnread = shown.filter((a) => !isMarked(read, a.ids));
  const unreadCount = articles.filter((a) => !isMarked(read, a.ids)).length;
  const isDefault =
    prefs.minImportance === DEFAULT_PREFS.minImportance &&
    !prefs.unreadOnly &&
    !prefs.flaggedOnly &&
    selected.size === 0;
  // View counts only what the bar hides at the current width, so a filter the
  // reader cannot see can never silently empty the list (D-25). Below 768 px the
  // bar holds neither the importance selector nor the toggles; from 768 px it
  // holds the selector; from 1024 px it holds everything, so nothing counts.
  const phoneCount =
    (prefs.minImportance !== DEFAULT_PREFS.minImportance ? 1 : 0) +
    (prefs.unreadOnly ? 1 : 0) +
    (prefs.flaggedOnly ? 1 : 0);
  const tabletCount = (prefs.unreadOnly ? 1 : 0) + (prefs.flaggedOnly ? 1 : 0);

  return (
    <div
      ref={barRef}
      data-filter-bar=""
      className="sticky top-2 z-10 border-b border-rule bg-ground"
    >
      <div className="relative mx-auto flex h-[calc(3.5rem-1px)] w-full max-w-5xl items-center gap-2 px-4 sm:px-6 md:h-[calc(3rem-1px)]">
        {/*
         * `relative` makes this scroller the containing block of the pills'
         * `sr-only` (position: absolute) spans. Without it their containing
         * block is the sticky bar, outside this scroller's clip, so they sit
         * far to the right and widen the page (04-03 viewport finding).
         */}
        <div
          role="group"
          aria-label="Filter by section"
          className="relative flex min-w-0 flex-1 flex-nowrap items-center gap-2 overflow-x-auto [scrollbar-width:none]"
        >
          {pills.map(({ section, count: total, articles: sectionArticles }) => {
            const pressed = selected.has(section);
            const count = filtering ? countVisible(sectionArticles, prefs, read, flags) : total;
            return (
              <button
                key={section}
                type="button"
                aria-pressed={pressed}
                data-filter-pill={section}
                data-count={total}
                onClick={() => handleToggle(section)}
                className={clsx(
                  PILL_BASE_CLASSES,
                  CONTROL_FOCUS_CLASSES,
                  pressed
                    ? PILL_PRESSED_CLASSES
                    : [
                        PILL_UNPRESSED_CLASSES,
                        count === 0 ? ZERO_COUNT_CONTROL_CLASSES : NEUTRAL_CONTROL_CLASSES,
                      ],
                )}
              >
                <span>{section}</span>
                <span
                  aria-hidden="true"
                  className={clsx(
                    "font-mono text-meta font-normal tabular-nums",
                    pressed ? PRESSED_COUNT_TEXT_CLASSES : MUTED_CONTROL_TEXT_CLASSES,
                  )}
                >
                  {count}
                </span>
                <span className="sr-only">{articleCountLabel(count)}</span>
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-2 border-l border-rule pl-2">
          <ImportanceGroup articles={articles} withCounts={false} className="max-md:hidden" />
          <ToggleButton
            label="Unread"
            pressed={prefs.unreadOnly}
            count={unreadCount}
            inBar
            className="max-lg:hidden"
            onClick={() => readerActions.setPrefs({ unreadOnly: !prefs.unreadOnly })}
          />
          <ToggleButton
            label="Flagged"
            pressed={prefs.flaggedOnly}
            count={flaggedCount}
            inBar
            className="max-lg:hidden"
            onClick={() => readerActions.setPrefs({ flaggedOnly: !prefs.flaggedOnly })}
          />
          <span className="max-lg:hidden">
            <LastUpdated generatedAt={generatedAt} />
          </span>
          <button
            ref={viewRef}
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((o) => !o)}
            className={clsx(
              BAR_CONTROL_CLASSES,
              CONTROL_FOCUS_CLASSES,
              PILL_UNPRESSED_CLASSES,
              NEUTRAL_CONTROL_CLASSES,
              phoneCount > 0 && "max-md:border-transparent max-md:bg-ink max-md:text-ground",
              tabletCount > 0 && "md:max-lg:border-transparent md:max-lg:bg-ink md:max-lg:text-ground",
            )}
          >
            View
            {phoneCount > 0 ? (
              <span className="md:hidden">
                <span aria-hidden="true">· {phoneCount}</span>
                <span className="sr-only">, {phoneCount} filters on</span>
              </span>
            ) : null}
            {tabletCount > 0 ? (
              <span className="hidden md:inline lg:hidden">
                <span aria-hidden="true">· {tabletCount}</span>
                <span className="sr-only">, {tabletCount} filters on</span>
              </span>
            ) : null}
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              className={clsx("size-3 shrink-0", open && "rotate-180")}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M3 6l5 5 5-5" />
            </svg>
          </button>
        </div>

        {open ? (
          <div
            id={panelId}
            className="absolute top-full right-4 mt-2 sm:right-6 flex max-h-[calc(100dvh-8rem)] w-80 max-w-[calc(100vw-2rem)] flex-col gap-4 overflow-y-auto rounded-control border border-edge bg-surface p-4 text-meta text-ink"
          >
            <ImportanceGroup articles={articles} withCounts className="md:hidden" />

            <div className="flex flex-wrap items-center gap-2 lg:hidden">
              <ToggleButton
                label="Unread"
                pressed={prefs.unreadOnly}
                count={unreadCount}
                inBar={false}
                onClick={() => readerActions.setPrefs({ unreadOnly: !prefs.unreadOnly })}
              />
              <ToggleButton
                label="Flagged"
                pressed={prefs.flaggedOnly}
                count={flaggedCount}
                inBar={false}
                onClick={() => readerActions.setPrefs({ flaggedOnly: !prefs.flaggedOnly })}
              />
              <LastUpdated generatedAt={generatedAt} />
            </div>

            <div className="flex flex-col gap-2">
              <div role="status">
                <p>
                  Showing {shown.length} of {articles.length} stories
                  {shown.length > 0 ? ` · ${shownUnread.length} unread` : null}
                </p>
                <p className={MUTED_CONTROL_TEXT_CLASSES}>
                  {storyCount} stories from {sourceCount} sources
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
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
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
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
                aria-pressed={prefs.keyShortcuts}
                onClick={() => readerActions.setPrefs({ keyShortcuts: !prefs.keyShortcuts })}
                className={clsx(TEXT_BUTTON_CLASSES, CONTROL_FOCUS_CLASSES)}
              >
                {prefs.keyShortcuts ? "Turn shortcuts off" : "Turn shortcuts on"}
              </button>
            </div>
          </div>
        ) : null}

        <p role="status" className="sr-only">
          {filterStatusMessage(selected.size, pills.length)}
        </p>
      </div>
    </div>
  );
}

/** The filtered-to-nothing message, at the top of main and outside the View panel. */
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
