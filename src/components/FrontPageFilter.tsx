"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { readerActions, useReaderState } from "@/components/useReaderState";
import type { SortKey } from "@/lib/storyTable";
import type { Section } from "@/lib/types";

/**
 * Client-side front-page filtering (D-09, 04-RESEARCH.md Pattern 2).
 *
 * The filter state lives in the persisted reader store (`useReaderState`), so
 * the topic rail, importance, unread-only and flagged-only choices survive a
 * reload. This supersedes D-10's in-memory-only rule at the reader's request;
 * the route is still a shared static snapshot, because nothing is written to
 * the URL or a cookie and the server never sees the state.
 *
 * `FrontPageFilter` renders NO DOM of its own (Pitfall 1: the body is a
 * `flex flex-col` column and `main` relies on `flex-1`, so a wrapping element
 * would break the layout). It only provides the list of sections on today's
 * page (closed enum values, T-01-07) and the console state (`useConsole`): the
 * sort column, the search query and its match set. Only the query is per visit: it
 * is not persisted, not put in the URL and never sent anywhere (D-06, T-01-07).
 *
 * `CardShell` hides each story tbody for the same state. It never unmounts
 * (D-07 principle): all rows stay in the server HTML.
 */

const PresentSectionsContext = createContext<readonly Section[]>([]);

type ConsoleState = {
  range: number;
  setRange: (hours: number) => void;
  cutoff: number;
  sort: SortKey;
  setSort: (sort: SortKey) => void;
  /** The search box text; empty when the box is empty. */
  query: string;
  setQuery: (query: string) => void;
  /** Ids of the stories matching the search box; null while the box is empty. */
  matches: ReadonlySet<string> | null;
  setMatches: (matches: ReadonlySet<string> | null) => void;
};

const ConsoleContext = createContext<ConsoleState>({
  range: 0, setRange: () => {}, cutoff: 0,
  sort: "latest",
  setSort: () => {},
  query: "",
  setQuery: () => {},
  matches: null,
  setMatches: () => {},
});

export function useConsole(): ConsoleState {
  return useContext(ConsoleContext);
}

export function FrontPageFilter({
  sections, generatedAt, days = 0,
  children,
}: {
  sections: readonly Section[];
  generatedAt: string;
  days?: number;
  children: ReactNode;
}) {
  const { sort } = useReaderState();
  const [range, setRange] = useState(days * 24);
  const cutoff = range ? Date.parse(generatedAt) - range * 3600000 : 0;
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<ReadonlySet<string> | null>(null);
  const consoleState = useMemo(() => ({ sort, setSort: readerActions.setSort, range, setRange, cutoff, query, setQuery, matches, setMatches }), [sort, range, cutoff, query, matches]);
  return (
    <PresentSectionsContext.Provider value={sections}>
      <ConsoleContext.Provider value={consoleState}>{children}</ConsoleContext.Provider>
    </PresentSectionsContext.Provider>
  );
}

/**
 * The stored selection is intersected with the sections on today's page: a
 * saved pick of a section that is empty today must not hide everything else.
 * The topic rail is single-select (`select`), but a legacy multi-section
 * selection from the old pills still renders: each of its topics shows pressed
 * and the next rail press replaces it.
 */
export function useSectionFilter(): {
  selected: ReadonlySet<Section>;
  select: (section: Section | null) => void;
} {
  const { prefs } = useReaderState();
  const present = useContext(PresentSectionsContext);
  const selected = useMemo(
    () => new Set(prefs.sections.filter((s) => present.includes(s))),
    [prefs.sections, present],
  );
  const select = useCallback(
    (section: Section | null) => readerActions.setPrefs({ sections: section === null ? [] : [section] }),
    [],
  );
  return { selected, select };
}
