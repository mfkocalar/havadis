"use client";

import clsx from "clsx";
import { useRouter, usePathname } from "next/navigation";
import { useRef } from "react";
import { useConsole, useSectionFilter } from "@/components/FrontPageFilter";
import { LastUpdated } from "@/components/LastUpdated";
import { readerActions, useReaderState } from "@/components/useReaderState";
import {
  DEFAULT_PREFS,
  isArticleVisible,
  isMarked,
  MAX_SAVED_SEARCHES,
  MAX_SAVED_SEARCH_LENGTH,
  searchKey,
  type ArticleMeta,
  type ImportanceFilter,
} from "@/lib/readerState";
import { isSectionVisible } from "@/lib/sectionFilter";
import { CONTROL_FOCUS_CLASSES } from "@/lib/filterControlStyles";
import type { SortKey } from "@/lib/storyTable";
import { TRIAGE_KEYS } from "@/lib/triageKeys";
import type { Section } from "@/lib/types";

/**
 * The plain controls around the story table (R3-3, R3-5, R3-7, R3-8): the
 * console header above it (the search box, the Updated time and source count), the table bar (the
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

export type TriageArticle = ArticleMeta & { section: Section; published: number };

/**
 * `marker` is the importance hue square before the word (D-09 amended): coral
 * filled for Critical, blue outlined for High, so the shapes differ as well as
 * the hues. The words stay in every state, so colour is never the only cue.
 */
const LEVELS: { value: ImportanceFilter; label: string; marker?: "critical" | "high" }[] = [
  { value: "all", label: "All" },
  { value: "high-only", label: "High", marker: "high" },
  { value: "critical", label: "Critical", marker: "critical" },
];

const TEXT_BUTTON_CLASSES =
  "inline-flex min-h-6 items-center rounded-control font-semibold text-ink underline decoration-identity underline-offset-4 hover:decoration-ink disabled:cursor-default disabled:text-ink-subtle disabled:no-underline";

const ROW_CLASSES = "flex flex-wrap items-center gap-x-4 gap-y-2";

function useShown(articles: readonly TriageArticle[]) {
  const { prefs, read, flags } = useReaderState();
  const { selected } = useSectionFilter();
  const { matches, cutoff } = useConsole();
  const shown = articles.filter(
    (a) =>
      a.published >= cutoff && isSectionVisible(selected, a.section) &&
      isArticleVisible(a, prefs, read, flags) &&
      (matches === null || matches.has(a.id)),
  );
  const flaggedCount = articles.filter((a) => isMarked(flags, a.ids)).length;
  return { prefs, read, selected, shown, flaggedCount };
}

const SORT_KEYS: { value: SortKey; label: string }[] = [
  { value: "latest", label: "Latest" },
  { value: "importance", label: "Priority" },
  { value: "epss", label: "EPSS" },
  { value: "cvss", label: "CVSS" },
];

const SEGMENT_GROUP_CLASSES = "inline-flex shrink-0 self-start rounded-control bg-surface p-1";

/** The segmented-button classes shared by the importance selector and the Sort by group. */
function segmentClasses(pressed: boolean) {
  return clsx(
    "inline-flex h-8 items-center gap-2 px-3 text-meta font-semibold whitespace-nowrap",
    CONTROL_FOCUS_CLASSES,
    "rounded-md",
    pressed ? "bg-raised font-semibold text-ink outline outline-1 -outline-offset-1 outline-edge" : "text-ink-muted hover:text-ink",
  );
}

function ImportanceGroup() {
  const { prefs } = useReaderState();
  return (
    <div role="group" aria-label="Importance filter" className={SEGMENT_GROUP_CLASSES}>
      {LEVELS.map(({ value, label, marker }) => {
        const pressed = prefs.minImportance === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={pressed}
            onClick={() => readerActions.setPrefs({ minImportance: value })}
            className={clsx(segmentClasses(pressed), "max-sm:gap-1 max-sm:px-2")}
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

/**
 * Sets the search match set from the query: the ids of the story bodies whose
 * main-row text (every cell but actions), subject-CVE line, or an alternate
 * publisher name contains it, case-insensitive; empty clears it. Check the
 * outlet links individually so detail labels and counts do not match queries.
 * The sweep only reads text the server already rendered (T-01-07).
 */
function sweep(query: string, setMatches: (matches: ReadonlySet<string> | null) => void) {
  const q = searchKey(query);
  if (q === "") return setMatches(null);
  const ids = new Set<string>();
  for (const body of document.querySelectorAll<HTMLElement>("main tbody[data-story]")) {
    const cells = [...(body.querySelector("tr[data-story-row]")?.children ?? [])].slice(0, -1);
    const text = [...cells.map((c) => c.textContent), body.querySelector("p[data-cve-line]")?.textContent].join(" ");
    if (
      text.toLowerCase().includes(q) ||
      [...body.querySelectorAll("[data-also-reported] a")].some((outlet) => searchKey(outlet.textContent ?? "").includes(q))
    ) ids.add(body.dataset.story as string);
  }
  setMatches(ids);
}

/** Search, optional browser-local saved searches, and the snapshot timestamp. */
export function ConsoleHeader({ generatedAt, sourceCount }: { generatedAt: string; sourceCount: number }) {
  const { prefs, savedSearches } = useReaderState();
  const { query, setQuery, setMatches } = useConsole();
  const inputRef = useRef<HTMLInputElement>(null);
  const key = searchKey(query);
  const isSaved = savedSearches.some((term) => searchKey(term) === key);
  const saveIssue = isSaved ? "Saved"
    : savedSearches.length >= MAX_SAVED_SEARCHES ? "Saved searches full"
    : query.trim().length > MAX_SAVED_SEARCH_LENGTH ? "Search too long to save"
    : null;
  const applySearch = (term: string) => {
    setQuery(term);
    sweep(term, setMatches);
  };
  return (
    <div data-console-header="" className={ROW_CLASSES}>
      <label className="flex h-11 min-w-0 max-w-lg flex-1 basis-64 items-center gap-2 rounded-control border border-rule bg-surface px-3 has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-ink">
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="shrink-0 text-ink-subtle">
          <circle cx="7" cy="7" r="4.5" />
          <path d="m10.5 10.5 3 3" />
        </svg>
        <input
          ref={inputRef}
          type="search"
          data-search-input=""
          aria-label="Search stories"
          placeholder="Search titles, CVEs, sources"
          autoComplete="off"
          value={query}
          onChange={(event) => applySearch(event.currentTarget.value)}
          className="min-w-0 flex-1 bg-transparent text-body text-ink outline-none placeholder:text-ink-subtle"
        />
        {prefs.keyShortcuts ? (
          <kbd aria-hidden="true" data-search-hint="" className="rounded border border-rule bg-ground px-2 font-mono text-meta text-ink-subtle">
            /
          </kbd>
        ) : null}
      </label>
      {key ? (
        <button
          type="button"
          aria-disabled={saveIssue !== null}
          onClick={() => {
            if (saveIssue === null) readerActions.saveSearch(query);
          }}
          className={clsx(TEXT_BUTTON_CLASSES, CONTROL_FOCUS_CLASSES, "text-meta aria-disabled:cursor-default aria-disabled:text-ink-subtle aria-disabled:no-underline")}
        >
          {saveIssue ?? "Save search"}
        </button>
      ) : null}
      <p className="ml-auto text-meta text-ink-muted">
        <LastUpdated generatedAt={generatedAt} />
        <span data-source-count="">{` · ${sourceCount} sources`}</span>
      </p>
      {savedSearches.length > 0 ? (
        <ul aria-label="Saved searches" className="flex min-w-0 basis-full flex-wrap gap-2">
          {savedSearches.map((term) => {
            const active = searchKey(term) === key;
            return (
              <li key={term} className="flex min-w-0 max-w-full items-stretch rounded-control border border-edge bg-surface text-meta">
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => applySearch(active ? "" : term)}
                  className={clsx(
                    "min-h-8 min-w-0 rounded-s-control px-2 text-start font-semibold [overflow-wrap:anywhere]",
                    CONTROL_FOCUS_CLASSES,
                    active ? "bg-ink text-ground" : "text-ink hover:bg-raised",
                  )}
                >
                  {term}
                </button>
                <button
                  type="button"
                  aria-label={`Remove saved search: ${term}`}
                  onClick={() => {
                    readerActions.removeSearch(term);
                    inputRef.current?.focus();
                  }}
                  className={clsx("grid min-h-8 w-8 shrink-0 place-items-center rounded-e-control border-s border-edge text-ink-subtle hover:bg-raised hover:text-ink", CONTROL_FOCUS_CLASSES)}
                >
                  <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="m4 4 8 8m0-8-8 8" />
                  </svg>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

export function TableBar({ articles }: { articles: readonly TriageArticle[] }) {
  const { prefs, read, selected, shown } = useShown(articles);
  const { sort, setSort, range, setRange, matches, setQuery, setMatches } = useConsole();
  const { tableView } = useReaderState();
  const router = useRouter();
  const path = usePathname();
  const shownUnread = shown.filter((a) => !isMarked(read, a.ids));
  const isDefault =
    prefs.minImportance === DEFAULT_PREFS.minImportance &&
    !prefs.unreadOnly &&
    !prefs.flaggedOnly &&
    selected.size === 0 &&
    range === (path.startsWith("/archive/") ? parseInt(path.slice("/archive/".length), 10) * 24 : 0) && matches === null;

  return (
    <div data-table-bar="" className={ROW_CLASSES}>
      <ImportanceGroup />
      <div role="group" aria-label="Sort by" data-sort-group="" className={clsx(SEGMENT_GROUP_CLASSES, "max-sm:[&>button]:px-2")}>
        {SORT_KEYS.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            aria-pressed={sort === value}
            onClick={() => setSort(value)}
            className={segmentClasses(sort === value)}
          >
            {label}
          </button>
        ))}
      </div>
      <label className="inline-flex min-h-10 items-center gap-2 text-meta text-ink-muted">
        Time range
        <select className={clsx("min-h-10 rounded-control bg-surface px-2 font-semibold text-ink", CONTROL_FOCUS_CLASSES)} value={range}
          onChange={event => {
            const hours = Number(event.target.value);
            if (hours > 24 && path !== `/archive/${hours / 24}d`) router.push(`/archive/${hours / 24}d`);
            else if (!hours && path.startsWith("/archive/")) router.push("/#stories");
            else setRange(hours);
          }}>
          <option value={0}>Current edition</option>
          {[1, 6, 12, 24, 72, 168].map(hours => (
            <option key={hours} value={hours}>{hours > 24 ? `${hours / 24}d` : `${hours}h`}</option>
          ))}
        </select>
      </label>
      <div role="group" aria-label="Story layout" className={clsx(SEGMENT_GROUP_CLASSES, "ml-auto sm:ml-0")}>
        {["News", "Table"].map((label) => {
          const active = tableView === (label === "Table");
          return (
            <button type="button" key={label} aria-pressed={active}
              onClick={() => readerActions.setTableView(label === "Table")}
              className={clsx(segmentClasses(active), "max-sm:px-2")}>
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" className="max-lg:hidden">
                {label === "Table" ? (
                  <><rect x="1.5" y="2" width="13" height="12" rx="2" /><path d="M2 6h12M6 6v8M2 10h12" /></>
                ) : <path strokeLinecap="round" d="M2 3h12M2 6h8M2 10h12M2 13h8" />}
              </svg>
              {label}
            </button>
          );
        })}
      </div>
      <div role="status" className="text-meta text-ink-muted sm:ml-auto">
        <span className="max-sm:sr-only">Showing {shown.length} of {articles.length} stories</span>
        {shown.length > 0 ? <><span className="max-sm:sr-only"> · </span>{shownUnread.length} unread</> : null}
      </div>
      <button
        type="button"
        disabled={shownUnread.length === 0}
        onClick={() => readerActions.markRead(shownUnread.map((a) => a.id))}
        className={clsx(TEXT_BUTTON_CLASSES, CONTROL_FOCUS_CLASSES, "text-meta max-sm:ml-auto")}
      >
        Mark {shownUnread.length > 0 ? `${shownUnread.length} ` : ""}shown as read
      </button>
      {!isDefault ? (
        <button
          type="button"
          onClick={() => {
            readerActions.resetFilters();
            if (path.startsWith("/archive/")) router.push("/#stories");
            else setRange(0);
            setQuery("");
            setMatches(null);
          }}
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
            <kbd className="rounded border border-rule bg-ground px-2 font-mono">{key}</kbd>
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
  const { matches } = useConsole();
  if (shown.length > 0) return null;
  return (
    <p data-filtered-empty="" className="-mx-4 border-y border-rule bg-surface px-4 py-4 text-body text-ink sm:mx-0 sm:rounded-control sm:border-x">
      {prefs.flaggedOnly && flaggedCount === 0
        ? "Nothing flagged yet. Use the flag on any story to keep it here."
        : matches !== null && matches.size === 0
          ? "No stories match this search."
          : "No stories match these filters."}
    </p>
  );
}
