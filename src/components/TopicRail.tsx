"use client";

import { useId, type ReactNode } from "react";
import { flushSync } from "react-dom";
import clsx from "clsx";
import { useSectionFilter } from "@/components/FrontPageFilter";
import type { TriageArticle } from "@/components/TableToolbar";
import { readerActions, useReaderState } from "@/components/useReaderState";
import { countVisible, hasArticleFilters, isMarked } from "@/lib/readerState";
import { articleCountLabel, filterStatusMessage, type FilterPill } from "@/lib/sectionFilter";
import { CONTROL_FOCUS_CLASSES } from "@/lib/filterControlStyles";
import type { Section } from "@/lib/types";

/**
 * The topic rail (R3-2, sketch 001-A): All stories, the seven sections in
 * display order and a Reading list group (Flagged, Unread), each with a count.
 * From 1024 px it is a vertical list pinned beside the story table; below it
 * is one row with its own horizontal scroll, whose scrollbar shows on a mouse or
 * trackpad and stays hidden on touch (WR-01). It replaces the section pills.
 *
 * A press writes the reader store's section selection (`select`), which
 * `CardShell` already turns into the `hidden` attribute on each story's tbody:
 * rows are hidden, never unmounted, and nothing is fetched. A section with no
 * story today is disabled with count 0.
 *
 * Props are ids, closed enums and counts only (T-01-07). Without JavaScript
 * the buttons are inert and every story row stays listed.
 */

const ICON_PATHS: Record<Section, ReactNode> = {
  Vulnerabilities: (
    <>
      <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z" />
      <path d="M12 8v5M12 16h.01" />
    </>
  ),
  Advisories: (
    <>
      <path d="M6 8a6 6 0 1112 0c0 7 3 8 3 8H3s3-1 3-8" />
      <path d="M10 20a2 2 0 004 0" />
    </>
  ),
  Ransomware: (
    <>
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 018 0v4" />
    </>
  ),
  Breaches: (
    <>
      <ellipse cx="12" cy="5" rx="8" ry="3" />
      <path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 11v6c0 1.7 3.6 3 8 3" />
      <path d="M17 15l4 4M21 15l-4 4" />
    </>
  ),
  "Threat Intelligence": (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" />
    </>
  ),
  "Tools/Techniques": <path d="M14 6l4 4M4 20l7-7M13 4l7 7-3 3-7-7z" />,
  "Industry/Policy": <path d="M3 21h18M5 21V10M19 21V10M9 21v-6h6v6M2 10l10-6 10 6" />,
};

const ALL_ICON = (
  <>
    <rect x="3" y="3" width="7" height="7" />
    <rect x="14" y="3" width="7" height="7" />
    <rect x="3" y="14" width="7" height="7" />
    <rect x="14" y="14" width="7" height="7" />
  </>
);

// The flag glyph of the story's Flag button (ArticleActions), at its 20 px viewBox.
const FLAG_ICON = <path d="M4.5 17.5V3.5m0 0h9.25l-2 3.5 2 3.5H4.5" />;
const UNREAD_ICON = <circle cx="12" cy="12" r="8" />;

const BUTTON_CLASSES =
  "flex min-h-10 shrink-0 items-center gap-2 rounded-control border-l-2 px-2 text-left text-meta whitespace-nowrap md:min-h-8";
const LABEL_CLASSES = "px-2 text-meta font-semibold text-ink-subtle max-lg:sr-only";
const GROUP_CLASSES = "flex shrink-0 items-center gap-1 lg:flex-col lg:items-stretch";

function RailButton({
  label,
  count,
  icon,
  viewBox = "0 0 24 24",
  pressed,
  disabled,
  onClick,
  hook,
}: {
  label: string;
  count: number;
  icon: ReactNode;
  viewBox?: string;
  pressed: boolean;
  disabled?: boolean;
  onClick: () => void;
  hook: Record<string, string | number>;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      {...hook}
      className={clsx(
        BUTTON_CLASSES,
        CONTROL_FOCUS_CLASSES,
        disabled
          ? "border-transparent text-ink-subtle"
          : pressed
            ? "border-l-identity bg-raised font-semibold text-ink"
            : "border-transparent text-ink-muted hover:bg-raised hover:text-ink",
      )}
    >
      <svg
        aria-hidden="true"
        viewBox={viewBox}
        className="size-4 shrink-0"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {icon}
      </svg>
      {label}
      <span aria-hidden="true" className="ml-auto pl-2 font-mono text-ink-subtle">
        {count}
      </span>
      <span className="sr-only">{articleCountLabel(count)}</span>
    </button>
  );
}

export function TopicRail({
  pills,
  articles,
}: {
  pills: readonly FilterPill[];
  articles: readonly TriageArticle[];
}) {
  const { prefs, read, flags } = useReaderState();
  const { selected, select } = useSectionFilter();
  const topicsId = useId();
  const readingId = useId();
  const filtering = hasArticleFilters(prefs);

  const counts = pills.map((p) =>
    filtering ? countVisible(p.articles, prefs, read, flags) : p.count,
  );
  const allCount = counts.reduce((sum, n) => sum + n, 0);
  const flaggedCount = articles.filter((a) => isMarked(flags, a.ids)).length;
  const unreadCount = articles.filter((a) => !isMarked(read, a.ids)).length;

  function pick(section: Section | null) {
    // Commit the visibility change synchronously so the table has its new
    // height when we measure and scroll (Pitfall 11).
    flushSync(() => select(section));
    // The rail may be far above the table on a phone; bring the table back
    // into view when its top has scrolled away (relies on scroll-padding-top).
    const table = document.querySelector("[data-story-table]");
    if (table && table.getBoundingClientRect().top < 0) table.scrollIntoView({ block: "start" });
  }

  return (
    <nav
      data-topic-rail=""
      aria-label="Topics"
      className="relative flex min-w-0 items-stretch gap-1 overflow-x-auto rounded-control border border-rule bg-surface p-2 pointer-coarse:[scrollbar-width:none] lg:sticky lg:top-2 lg:max-h-[calc(100dvh-1rem)] lg:flex-col lg:self-start lg:overflow-y-auto lg:[scrollbar-width:none]"
    >
      <div role="group" aria-labelledby={topicsId} className={GROUP_CLASSES}>
        <p id={topicsId} className={LABEL_CLASSES}>
          Topics
        </p>
        <RailButton
          label="All stories"
          count={allCount}
          icon={ALL_ICON}
          pressed={selected.size === 0}
          onClick={() => pick(null)}
          hook={{ "data-topic": "all" }}
        />
        {pills.map((pill, i) => (
          <RailButton
            key={pill.section}
            label={pill.section}
            count={counts[i]}
            icon={ICON_PATHS[pill.section]}
            pressed={selected.has(pill.section)}
            disabled={pill.count === 0}
            onClick={() => pick(pill.section)}
            hook={{ "data-topic": pill.section, "data-count": pill.count }}
          />
        ))}
      </div>

      <div aria-hidden="true" className="w-px shrink-0 self-stretch bg-rule lg:my-2 lg:h-px lg:w-auto" />

      <div role="group" aria-labelledby={readingId} className={GROUP_CLASSES}>
        <p id={readingId} className={LABEL_CLASSES}>
          Reading list
        </p>
        <RailButton
          label="Flagged"
          count={flaggedCount}
          icon={FLAG_ICON}
          viewBox="0 0 20 20"
          pressed={prefs.flaggedOnly}
          onClick={() => readerActions.setPrefs({ flaggedOnly: !prefs.flaggedOnly })}
          hook={{ "data-reading": "flagged" }}
        />
        <RailButton
          label="Unread"
          count={unreadCount}
          icon={UNREAD_ICON}
          pressed={prefs.unreadOnly}
          onClick={() => readerActions.setPrefs({ unreadOnly: !prefs.unreadOnly })}
          hook={{ "data-reading": "unread" }}
        />
      </div>

      <p role="status" className="sr-only">
        {filterStatusMessage(selected.size, pills.filter((p) => p.count > 0).length)}
      </p>
    </nav>
  );
}
