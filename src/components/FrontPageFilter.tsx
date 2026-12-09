"use client";

import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { readerActions, useReaderState } from "@/components/useReaderState";
import { toggleSection } from "@/lib/sectionFilter";
import type { Section } from "@/lib/types";

/**
 * Client-side front-page filtering (D-09, 04-RESEARCH.md Pattern 2).
 *
 * The filter state lives in the persisted reader store (`useReaderState`), so
 * section pills, importance, unread-only and flagged-only choices survive a
 * reload. This supersedes D-10's in-memory-only rule at the reader's request;
 * the route is still a shared static snapshot, because nothing is written to
 * the URL or a cookie and the server never sees the state.
 *
 * `FrontPageFilter` renders NO DOM of its own (Pitfall 1: the body is a
 * `flex flex-col` column and `main` relies on `flex-1`, so a wrapping element
 * would break the layout). It only provides the list of sections on today's
 * page (closed enum values, T-01-07).
 *
 * `CardShell` hides each story tbody for the same state. It never unmounts
 * (D-07 principle): all rows stay in the server HTML.
 */

const PresentSectionsContext = createContext<readonly Section[]>([]);

export function FrontPageFilter({
  sections,
  children,
}: {
  sections: readonly Section[];
  children: ReactNode;
}) {
  return (
    <PresentSectionsContext.Provider value={sections}>{children}</PresentSectionsContext.Provider>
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
  toggle: (section: Section) => void;
  select: (section: Section | null) => void;
} {
  const { prefs } = useReaderState();
  const present = useContext(PresentSectionsContext);
  const selected = useMemo(
    () => new Set(prefs.sections.filter((s) => present.includes(s))),
    [prefs.sections, present],
  );
  const toggle = useCallback(
    (section: Section) => readerActions.setPrefs({ sections: [...toggleSection(selected, section)] }),
    [selected],
  );
  const select = useCallback(
    (section: Section | null) => readerActions.setPrefs({ sections: section === null ? [] : [section] }),
    [],
  );
  return { selected, toggle, select };
}
