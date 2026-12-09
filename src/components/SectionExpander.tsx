"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import clsx from "clsx";
import { CONTROL_FOCUS_CLASSES } from "@/lib/filterControlStyles";
import { useReaderState } from "@/components/useReaderState";
import { hasArticleFilters } from "@/lib/readerState";
import type { Section } from "@/lib/types";

/**
 * A section's overflow region plus its "Show all N" / "Show fewer" button
 * (D-05, D-06, D-07).
 *
 * The overflow cards are server-rendered by the page and arrive as
 * `children`, so every card is in the initial HTML. Collapsed cards are
 * toggled only by the plain `hidden` attribute: never conditionally rendered,
 * never fetched later.
 *
 * Browser find-in-page therefore does not search collapsed cards until the
 * section is expanded. That is an accepted v1 limitation (04-RESEARCH.md Open
 * Question 1); React 19.2 cannot emit the find-in-page hidden value anyway.
 *
 * The region stays mounted when its section is filtered out (the parent
 * `SectionVisibility` only hides it), so `open` survives pill toggles, and
 * filtering down to one section never auto-expands it.
 *
 * The button follows the region in DOM and tab order on purpose (Pitfall 13).
 * Collapsing commits synchronously and then scrolls the button into view so
 * the page never jumps away from the section (Pitfall 11). No animation and
 * no smooth scrolling (UI-SPEC Expander).
 *
 * Props are a closed section name, a count and server-rendered children; no
 * feed text is serialised into this client component (T-01-07).
 */
export function SectionExpander({
  section,
  total,
  children,
}: {
  section: Section;
  total: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // While importance/unread/flagged filters narrow the cards, the 6-card cap
  // would hide matches behind the button, so the whole section shows and the
  // button steps aside. The reader's own `open` choice is kept for later.
  const filtering = hasArticleFilters(useReaderState().prefs);
  const regionId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);

  function handleClick() {
    const next = !open;
    flushSync(() => setOpen(next));
    if (!next) {
      buttonRef.current?.scrollIntoView({ block: "nearest" });
    }
  }

  return (
    <>
      <div id={regionId} hidden={!open && !filtering} data-overflow={section}>
        {children}
      </div>
      <div hidden={filtering} className="-mx-4 border-t border-rule px-4 py-2">
        <button
          ref={buttonRef}
          type="button"
          data-expander={section}
          aria-expanded={open}
          aria-controls={regionId}
          onClick={handleClick}
          className={clsx(
            "inline-flex h-10 w-full items-center justify-center rounded-control border border-edge bg-surface px-4 text-meta font-semibold text-ink hover:bg-raised md:h-8 md:w-auto",
            CONTROL_FOCUS_CLASSES,
          )}
        >
          {open ? "Show fewer" : `Show all ${total}`}
        </button>
      </div>
    </>
  );
}
