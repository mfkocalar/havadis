"use client";

import { useId, useState, type ReactNode } from "react";

/**
 * The `+N` control of the "Also reported by" line (DUP-04, D-15). The
 * remaining outlet names are server-rendered by `ArticleCard` and arrive as
 * `children`, so they are in the initial HTML; this island only toggles the
 * plain `hidden` attribute on them, with no request. The button carries no
 * triage or expander attribute: `TriageKeys` clicks only the card's own
 * action buttons. Props are a count and server-rendered children, no feed
 * text (T-01-07).
 */
export function AlsoReportedMore({ count, children }: { count: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const regionId = useId();

  return (
    <>
      <span id={regionId} hidden={!open}>
        {children}
      </span>{" "}
      <button
        type="button"
        aria-expanded={open}
        aria-controls={regionId}
        onClick={() => setOpen(!open)}
        className="inline-flex min-h-6 min-w-6 items-center justify-center rounded-control text-meta text-ink-muted underline decoration-edge underline-offset-4 transition-colors duration-150 hover:decoration-ink motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
      >
        {open ? (
          "Show fewer"
        ) : (
          <>
            +{count}
            <span className="sr-only"> more outlets</span>
          </>
        )}
      </button>
    </>
  );
}
