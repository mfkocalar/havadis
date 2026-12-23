"use client";

import { useId, useState, type ReactNode } from "react";
import { readerActions, useReaderState } from "@/components/useReaderState";
import { activeFilterCount, effectiveFilters, windowOptions } from "@/lib/cve/view";
import { CONTROL_FOCUS_CLASSES, SEGMENT_GROUP_CLASSES, TEXT_BUTTON_CLASSES, segmentClasses } from "@/lib/filterControlStyles";
import { DEFAULT_ADVISORY_FILTERS, type AdvisoryFilters } from "@/lib/readerState";

const CVSS_OPTIONS: { value: AdvisoryFilters["cvss"]; label: string }[] = [
  { value: "any", label: "Any" },
  { value: "7", label: "CVSS 7.0+" },
  { value: "9", label: "CVSS 9.0+" },
];
const EPSS_OPTIONS: { value: AdvisoryFilters["epss"]; label: string }[] = [
  { value: "any", label: "Any" },
  { value: "10", label: "10% or more" },
  { value: "50", label: "50% or more" },
];

/** A button group with its label below it, as the UI-SPEC lays the filters out. */
function Group({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <div role="group" aria-labelledby={id} className={SEGMENT_GROUP_CLASSES}>{children}</div>
      <span id={id} className="text-meta text-ink-muted">{label}</span>
    </div>
  );
}

function Toggle({ pressed, onClick, children }: { pressed: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" aria-pressed={pressed} onClick={onClick} className={segmentClasses(pressed)}>{children}</button>;
}

/**
 * Where focus goes when the control that was reset disappears: the first filter toggle, or the "Filters" button
 * while the groups are collapsed below md (a hidden control cannot take focus, so it is tried first).
 */
export function focusFirstFilter() {
  const first = document.querySelector<HTMLElement>("#advisory-filters button");
  first?.focus();
  if (first === null || document.activeElement !== first) document.getElementById("advisory-filters-toggle")?.focus();
}

/**
 * The five saved filters of /advisories (ADV-02). Each change writes the whole next record through
 * `setAdvisoryFilters`, so it survives a reload; the server HTML and the first render use the defaults (useReaderState).
 * Below md the groups sit behind a "Filters" button; from md they are always shown. Focus never moves on a change.
 */
export function AdvisoryFilters({ windowDays }: { windowDays: number }) {
  const { advisoryFilters } = useReaderState();
  const [open, setOpen] = useState(false);
  const filters = effectiveFilters(advisoryFilters, windowDays);
  const n = activeFilterCount(filters, windowDays);
  const set = (patch: Partial<AdvisoryFilters>) => readerActions.setAdvisoryFilters({ ...filters, ...patch });

  return (
    <div className="my-3">
      <button type="button" id="advisory-filters-toggle" aria-expanded={open} aria-controls="advisory-filters" onClick={() => setOpen((o) => !o)}
        className={`inline-flex min-h-10 cursor-pointer items-center rounded-control border border-edge px-4 text-meta font-semibold md:hidden ${CONTROL_FOCUS_CLASSES}`}>
        {n > 0 ? `Filters (${n})` : "Filters"}
      </button>
      <div id="advisory-filters" className={`${open ? "flex" : "hidden"} flex-wrap items-start gap-x-4 gap-y-3 pt-3 md:flex md:pt-0`}>
        <Group label="Date">
          {windowOptions(windowDays).map((o) => (
            <Toggle key={o.value} pressed={filters.window === o.value} onClick={() => set({ window: o.value })}>{o.label}</Toggle>
          ))}
        </Group>
        <Group label="CVSS severity">
          {CVSS_OPTIONS.map((o) => <Toggle key={o.value} pressed={filters.cvss === o.value} onClick={() => set({ cvss: o.value })}>{o.label}</Toggle>)}
        </Group>
        <Group label="Exploitation">
          <Toggle pressed={filters.kev} onClick={() => set({ kev: !filters.kev })}>KEV listed</Toggle>
        </Group>
        <Group label="EPSS">
          {EPSS_OPTIONS.map((o) => <Toggle key={o.value} pressed={filters.epss === o.value} onClick={() => set({ epss: o.value })}>{o.label}</Toggle>)}
        </Group>
        <Group label="Publisher">
          <Toggle pressed={filters.own} onClick={() => set({ own: !filters.own })}>Vendor&apos;s own records only</Toggle>
        </Group>
        {/* Hidden while nothing differs, so a reset hands focus to the first filter before this button goes. */}
        <button type="button" disabled={n === 0} onClick={() => { readerActions.setAdvisoryFilters(DEFAULT_ADVISORY_FILTERS); focusFirstFilter(); }}
          className={`${TEXT_BUTTON_CLASSES} cursor-pointer self-start py-1 disabled:invisible ${CONTROL_FOCUS_CLASSES}`}>
          Reset filters
        </button>
      </div>
    </div>
  );
}
