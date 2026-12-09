"use client";

import { useId, useState, type ReactNode } from "react";

/**
 * The row's two in-place expanders, "+n publishers" and "+k CVEs" (D-13 amended,
 * D-02, D-39). The meta strip's children and both panels are server-rendered by
 * `ArticleCard` and arrive as nodes, so the panels are in the initial HTML; this
 * island only toggles the plain `hidden` attribute, with no request. Props are
 * counts and server-rendered nodes, never feed text (T-01-07). `details` (the
 * source type and time) opens each panel below 768 px, where the strip drops them
 * (D-43). The hook is `data-row-expander`: the section expander owns the
 * shorter attribute, and `TriageKeys` clicks only the card's own action buttons.
 */
type Part = { count: number; panel: ReactNode } | null;

const TRIGGER =
  "inline-flex min-h-6 items-center gap-1 rounded-control text-meta text-ink-muted underline decoration-identity underline-offset-4 hover:decoration-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";

function Chevron({ open }: { open: boolean }) {
  return (
    <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d={open ? "M2.5 4.5 6 8l3.5-3.5" : "M4.5 2.5 8 6 4.5 9.5"} />
    </svg>
  );
}

export function RowExpanders({
  titleId,
  strip,
  details,
  publishers,
  cves,
}: {
  /** The headline's id: completes each trigger's name with the story it controls, as `ArticleActions` does. */
  titleId: string;
  strip: ReactNode;
  details: ReactNode | null;
  publishers: Part;
  cves: Part;
}) {
  const [parts, setParts] = useState({ publishers: false, cves: false });
  const ids = { publishers: useId(), cves: useId() };
  const toggles = [
    { key: "publishers", label: "publishers", part: publishers },
    { key: "cves", label: "CVEs", part: cves },
  ] as const;

  return (
    <>
      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0 text-meta text-ink-muted [grid-area:meta]">
        {strip}
        {toggles.map(({ key, label, part }) =>
          part === null ? null : (
            <button
              key={key}
              type="button"
              data-row-expander={key}
              aria-expanded={parts[key]}
              aria-controls={ids[key]}
              aria-describedby={titleId}
              onClick={() => setParts((p) => ({ ...p, [key]: !p[key] }))}
              className={TRIGGER}
            >
              {`+${part.count} ${label}`}
              <Chevron open={parts[key]} />
            </button>
          ),
        )}
      </div>

      {publishers !== null || cves !== null ? (
        <div className="max-w-prose break-words text-meta text-ink-muted [grid-area:panel]">
          {toggles.map(({ key, part }) =>
            part === null ? null : (
              // No display class on the hidden wrapper, so `hidden` is never overridden.
              <div key={key} id={ids[key]} hidden={!parts[key]} className="mt-2 space-y-2">
                {details !== null ? <p className="md:hidden">{details}</p> : null}
                {part.panel}
              </div>
            ),
          )}
        </div>
      ) : null}
    </>
  );
}
