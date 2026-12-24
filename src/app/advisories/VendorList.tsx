"use client";

import { useMemo, useState } from "react";
import { readerActions, useReaderState } from "@/components/useReaderState";
import { capText } from "@/lib/cve/row";
import { UNMAPPED, matchesVendorQuery, vendorName } from "@/lib/cve/vendors";
import { countLine, effectiveFilters, filterLine, filterRows, hiddenLines, layoutDays, selectRows, vendorCounts, viewKey } from "@/lib/cve/view";
import { CONTROL_FOCUS_CLASSES, TEXT_BUTTON_CLASSES } from "@/lib/filterControlStyles";
import { formatUtcDay } from "@/lib/formatUtcTime";
import { DEFAULT_ADVISORY_FILTERS } from "@/lib/readerState";
import { signalContext, type SignalContext } from "@/lib/signalTags";
import type { CveStatus, EnrichmentHealth } from "@/lib/types";
import { AdvisoryFilters, focusFirstFilter } from "./AdvisoryFilters";
import { BulkGroup } from "./BulkGroup";
import { CveRow } from "./CveRow";
import { useCveDays } from "./useCveDays";

const dayLabel = (day: string): string => formatUtcDay(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T00:00:00Z`);

/** A selector option; `count` is null while the rows are not here, so a number the page does not know is never shown as 0. */
type Option = { key: string; name: string; count: number | null };

const byCountNameKey = (a: Option, b: Option): number =>
  (b.count ?? 0) - (a.count ?? 0) ||
  (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : 0) ||
  (a.key < b.key ? -1 : 1);

function DayList({ days, ctx, selected }: { days: ReturnType<typeof layoutDays>; ctx: SignalContext; selected: readonly string[] }) {
  return (
    <ol>
      {days.map((d) => (
        <li key={d.day}>
          <h2 className="flex items-baseline gap-2 border-b border-rule pt-6 pb-2">
            <span className="text-body font-semibold">{d.label}</span>
            <span className="text-meta text-ink-muted">{d.count}</span>
          </h2>
          <ul>
            {d.items.map((item) =>
              item.kind === "row" ? (
                <CveRow key={item.row.i} row={item.row} a={item.a} ctx={ctx} inGroup={false} heading="h3" vkey={viewKey(item.row, selected)} />
              ) : (
                <BulkGroup key={`group-${item.key}`} group={item} ctx={ctx} selected={selected} />
              ),
            )}
          </ul>
        </li>
      ))}
    </ol>
  );
}

export function VendorList({ generatedAt, cves, health, incomplete, noticeLines }: { noticeLines: string[]; generatedAt: string; cves: CveStatus; health: EnrichmentHealth; incomplete: boolean }) {
  const { vendors: saved, advisoryFilters } = useReaderState();
  const [mode, setMine] = useState<boolean | null>(null);
  const [query, setQuery] = useState("");
  const [unmappedOpened, setUnmappedOpened] = useState(false);
  const { rows, loading, failedDays, epssMissing } = useCveDays(cves.days);

  const mine = mode ?? saved.length > 0;
  const noSelection = mine && saved.length === 0;
  const selected = useMemo(() => (mine ? saved : []), [mine, saved]);
  const filters = useMemo(() => effectiveFilters(advisoryFilters, cves.windowDays), [advisoryFilters, cves.windowDays]);
  const defaults = useMemo(() => effectiveFilters(DEFAULT_ADVISORY_FILTERS, cves.windowDays), [cves.windowDays]);

  // The rows are here when they loaded, or when nothing failed (an empty edition); with every day failed the selector keeps the edition's own counts.
  const loaded = !loading && (rows.length > 0 || failedDays.length === 0);

  const view = useMemo(() => {
    const picked = mine ? selectRows(rows, saved) : rows;
    const result = filterRows(picked, filters, generatedAt, selected);
    // What the default filters would leave: more than the result means the filters, not the data, emptied the list.
    const baseline = filterRows(picked, defaults, generatedAt, selected).rows.length;
    const mapped = mine ? result.rows : result.rows.filter((r) => r.k !== UNMAPPED);
    const unmapped = mine ? [] : result.rows.filter((r) => r.k === UNMAPPED);
    return {
      kept: result.rows,
      baseline,
      hidden: hiddenLines(result, filters),
      days: layoutDays(mapped, generatedAt),
      unmappedDays: layoutDays(unmapped, generatedAt),
      unmappedCount: unmapped.length,
    };
  }, [rows, mine, saved, selected, filters, defaults, generatedAt]);

  // Counts follow the date and signal filters, not the vendor selection (UI-SPEC "Selector panel").
  const options = useMemo((): Option[] => {
    if (loaded) {
      const counted = filterRows(rows, { ...filters, own: false }, generatedAt).rows;
      return vendorCounts(rows, counted, [...saved, ...cves.vendors.map(([key]) => key)], filters.own);
    }
    const counts = new Map(cves.vendors);
    for (const key of saved) if (!counts.has(key)) counts.set(key, 0);
    counts.delete(UNMAPPED);
    const mapped = [...counts].map(([key, count]): Option => ({ key, name: vendorName(key), count })).sort(byCountNameKey);
    return [...mapped, { key: UNMAPPED, name: vendorName(UNMAPPED), count: null }];
  }, [loaded, rows, filters, generatedAt, saved, cves.vendors]);
  const matches = options.filter((o) => matchesVendorQuery(o.key, query));
  const mappedMatches = matches.filter((o) => o.key !== UNMAPPED);
  const unmappedMatch = matches.find((o) => o.key === UNMAPPED);

  const ctx = signalContext(health, generatedAt);
  const unavailable = cves.state === "unavailable" && cves.days.every((d) => d.n === 0);
  const filterText = filterLine(filters, cves.windowDays);
  const partial = failedDays.length > 0 && rows.length > 0;

  // The empty copy, never "no new CVEs", and never "no CVEs" while the data could just be unread or failed to load.
  const span = defaults.window === "24h" ? "24 hours" : `${defaults.window} ${defaults.window === 1 ? "day" : "days"}`;
  const who = mine ? "from these vendors " : "";
  const empty = loading || view.kept.length > 0 || failedDays.length > 0 || view.baseline > 0 ? null
    : incomplete ? `No CVEs ${who}in this edition. The CVE List may not be fully read yet; see the data status notice above.`
    : `No CVEs ${who}in the last ${span}.`;
  const filtersEmpty = !loading && view.kept.length === 0 && view.baseline > 0;

  const renderOption = ({ key, name, count }: Option) => {
    const shown = capText(name.replace(/\s+/g, " "), 40);
    return (
      <label key={key} className="flex min-h-10 cursor-pointer items-center gap-3 rounded-control px-2 text-meta hover:bg-raised has-checked:bg-raised has-checked:font-semibold">
        <input type="checkbox" className="size-6 shrink-0 accent-identity" checked={saved.includes(key)}
          onChange={(e) => {
            readerActions.setVendors(e.target.checked ? [...saved, key] : saved.filter((v) => v !== key));
            if (e.target.checked) setMine(true);
          }} />
        <span className="min-w-0 truncate" title={shown === name ? undefined : name}>{shown}</span>
        <span className="ml-auto shrink-0 pl-2 font-mono text-ink-muted">{count}</span>
      </label>
    );
  };

  const grid = (
    <div className="grid items-start gap-5 md:grid-cols-[17rem_minmax(0,1fr)] md:gap-8">
      <section id="vendor-selection" aria-label="Vendor selection" className="hidden rounded-2xl border border-rule bg-surface p-4 target:block md:sticky md:top-4 md:col-start-1 md:row-start-1 md:block">
        <div className="flex items-center justify-between">
          <h2 className="text-heading font-semibold">My vendors</h2>
          <button type="button" disabled={!saved.length} onClick={() => { readerActions.setVendors([]); setMine(true); }}
            className="min-h-8 cursor-pointer text-meta underline disabled:invisible">Clear selection</button>
        </div>
        <p className="mt-1 text-meta text-ink-muted">Saved only in this browser.</p>
        <input type="search" aria-label="Find a vendor" placeholder="Find a vendor" value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="my-3 min-h-11 w-full rounded-control border border-edge bg-ground px-3 text-body" />
        <div id="vendor-list" role="group" tabIndex={0} aria-label="Vendor list" className={`rounded-control md:max-h-[60vh] md:overflow-y-auto ${CONTROL_FOCUS_CLASSES}`}>
          {mappedMatches.map(renderOption)}
          {unmappedMatch && <div className="mt-1 border-t border-rule pt-1">{renderOption(unmappedMatch)}</div>}
        </div>
        {!matches.length && <p role="status">No supported vendor matches. <a className="inline-flex min-h-6 items-center underline" href="https://github.com/mfkocalar/havadis/issues/new?template=source_request.yml">Request a source</a></p>}
        <a href="#vendor-results" className="mt-4 flex min-h-10 items-center justify-center rounded-control bg-ink font-semibold text-ground md:hidden">View results</a>
      </section>
      <section id="vendor-results" aria-label="Advisory results" className="min-w-0 md:col-start-2 md:row-start-1">
        <div className="flex items-center gap-4 border-b border-rule text-body font-semibold">
          {["All vendors", "My vendors"].map((label, index) => (
            <button key={label} type="button" aria-pressed={mine === (index === 1)}
              onClick={() => setMine(index === 1)}
              className="min-h-11 cursor-pointer text-ink-muted aria-pressed:underline decoration-identity decoration-2 underline-offset-8 aria-pressed:text-ink">
              {label}{index === 1 ? ` (${saved.length})` : ""}
            </button>
          ))}
        </div>
        <AdvisoryFilters windowDays={cves.windowDays} />
        {noSelection ? (
          <div role="status" className="my-4 space-y-1 rounded-xl bg-surface p-4 text-meta text-ink-muted"><p>Choose a vendor to see its advisories.</p></div>
        ) : unavailable ? (
          <div className="my-4 space-y-2 rounded-xl bg-surface p-4 text-meta text-ink-muted">
            <h3 className="text-heading font-semibold text-ink">CVE records unavailable</h3>
            <p>Havadis has no CVE data for this edition. This does not mean no CVEs were published. Try again after the next hourly release.</p>
            <p><a href="/sources" className="inline-flex min-h-6 items-center font-medium text-ink underline decoration-identity underline-offset-4">Source status</a></p>
          </div>
        ) : (
          <div className="my-4 space-y-1 rounded-xl bg-surface p-4 text-meta text-ink-muted">
            {/* The only live region of the results (UI-SPEC); mounted always so a screen reader sees the text change. */}
            <p role="status" className="empty:sr-only">{!loading && view.kept.length > 0 && countLine(view.kept, filters, generatedAt, selected)}</p>
            {empty !== null && <p>{empty}</p>}
            {filterText !== null && <p>{filterText}</p>}
            {view.hidden.map((line) => <p key={line}>{line}</p>)}
            {filters.kev && health.kev.status !== "ok" && <p>KEV data is unavailable, so the KEV filter may hide listed CVEs.</p>}
            {failedDays.map((day) => <p key={day} className="font-semibold text-ink">{`CVE records for ${dayLabel(day)} could not be loaded. Reload the page to try again.`}</p>)}
            {partial && <p>Counts and lists leave out the days that could not be loaded.</p>}
            {epssMissing && <p>EPSS data unavailable. Exploitation probability may be missing.</p>}
            <p><a href="/sources" className="inline-flex min-h-6 items-center font-medium text-ink underline decoration-identity underline-offset-4">Source status</a></p>
          </div>
        )}
        <a href="#vendor-selection" className="mb-3 inline-flex min-h-10 items-center rounded-control bg-ink px-4 text-meta font-semibold text-ground md:hidden">Choose vendors</a>
        {!noSelection && !unavailable && (
          <>
            {loading && <p className="min-h-24 text-meta text-ink-muted">Loading CVEs…</p>}
            <noscript><p className="text-meta text-ink-muted">CVE records load in the browser. Turn on JavaScript to see them.</p></noscript>
            {filtersEmpty && (
              <div className="my-4 space-y-2 rounded-xl bg-surface p-4 text-meta text-ink-muted">
                <h3 className="text-heading font-semibold text-ink">No CVEs match these filters</h3>
                <p>Widen the date range or reset the filters.</p>
                <button type="button" onClick={() => { readerActions.setAdvisoryFilters(DEFAULT_ADVISORY_FILTERS); focusFirstFilter(); }}
                  className={`${TEXT_BUTTON_CLASSES} cursor-pointer ${CONTROL_FOCUS_CLASSES}`}>Reset filters</button>
              </div>
            )}
            <DayList days={view.days} ctx={ctx} selected={selected} />
            {view.unmappedCount > 0 && (
              <details className="mt-6 border-t border-rule" onToggle={(e) => { if (e.currentTarget.open) setUnmappedOpened(true); }}>
                <summary className="min-h-10 cursor-pointer py-2 text-body font-semibold">{`Unmapped vendors (${view.unmappedCount})`}</summary>
                <p className="text-meta text-ink-muted">These records name a vendor Havadis has no key for. They are listed here, never dropped.</p>
                {unmappedOpened && <DayList days={view.unmappedDays} ctx={ctx} selected={[]} />}
              </details>
            )}
            {!loading && view.kept.length > 0 && (
              <p className="mt-4 text-meta text-ink-muted">Times are when Havadis observed the record, in UTC. Check affected versions in the vendor&apos;s own notice.</p>
            )}
          </>
        )}
      </section>
    </div>
  );

  const lines = [...noticeLines];
  if (failedDays.length > 0) lines.push(`CVE records could not be loaded for ${failedDays.map(dayLabel).join(", ")}.`);
  const notices = (
    <ul className="space-y-1">
      {lines.map((line) => <li key={line}>{line}</li>)}
    </ul>
  );
  return (
    <>
      {lines.length > 0 && (
        <section aria-label="Data status" className="mb-5 rounded-control bg-surface px-3 py-2 text-meta text-ink-muted">
          {lines.length === 1 ? notices : (
            <details>
              <summary className="min-h-6 cursor-pointer font-semibold leading-6 text-ink">Some CVE data is missing or stale</summary>
              {notices}
            </details>
          )}
        </section>
      )}
      {grid}
    </>
  );
}
