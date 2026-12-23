"use client";

import { useId, useState } from "react";
import type { SignalContext } from "@/lib/signalTags";
import { SHOW_FEWER, viewKey, type DayItem } from "@/lib/cve/view";
import { CONTROL_FOCUS_CLASSES, TEXT_BUTTON_CLASSES } from "@/lib/filterControlStyles";
import { CveRow } from "./CveRow";

/**
 * One vendor's run of 5 or more CVEs on one UTC day (ADV-05, D-16, D-17): the KEV-listed, Critical-band and
 * CVSS 9.0+ rows are shown, and "Show N more" mounts the rest, so a Patch Tuesday day never puts thousands of
 * rows in the DOM. The button never moves, so focus stays on it. A group with nothing behind it has no button.
 */
export function BulkGroup({ group, ctx, selected }: { group: Extract<DayItem, { kind: "group" }>; ctx: SignalContext; selected: readonly string[] }) {
  const [open, setOpen] = useState(false);
  const restId = useId();
  const [name, ...counts] = group.header.split(" · ");
  const rows = (items: typeof group.shown) =>
    items.map(({ row, a }) => <CveRow key={row.i} row={row} a={a} ctx={ctx} inGroup heading="h4" vkey={viewKey(row, selected)} />);

  return (
    <li data-bulk-group={group.key}>
      <h3 className="flex flex-wrap gap-x-2 bg-surface px-4 py-2 text-body font-semibold wrap-anywhere">
        <span className="text-ink">{name}</span>
        {counts.length > 0 && <span className="text-ink-muted">{`· ${counts.join(" · ")}`}</span>}
      </h3>
      <ul>{rows(group.shown)}</ul>
      {group.more !== "" && (
        <div className="px-4 py-2">
          <button type="button" aria-expanded={open} aria-controls={restId} aria-label={open ? undefined : group.moreLabel}
            onClick={() => setOpen((o) => !o)} className={`${TEXT_BUTTON_CLASSES} cursor-pointer ${CONTROL_FOCUS_CLASSES}`}>
            {open ? SHOW_FEWER : group.more}
          </button>
        </div>
      )}
      <ul id={restId}>{open ? rows(group.rest) : null}</ul>
    </li>
  );
}
