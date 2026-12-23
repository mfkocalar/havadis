"use client";

import { useMemo, useState } from "react";
import { readerActions, useReaderState } from "@/components/useReaderState";
import { matchesVendorQuery, vendorName } from "@/lib/cve/vendors";
import { countLine, effectiveFilters, filterLine, filterRows, hiddenLines, layoutDays, selectRows, viewKey } from "@/lib/cve/view";
import { formatUtcDay } from "@/lib/formatUtcTime";
import { signalContext } from "@/lib/signalTags";
import type { CveStatus, EnrichmentHealth } from "@/lib/types";
import { AdvisoryFilters } from "./AdvisoryFilters";
import { BulkGroup } from "./BulkGroup";
import { CveRow } from "./CveRow";
import { useCveDays } from "./useCveDays";

const dayLabel = (day: string): string => formatUtcDay(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T00:00:00Z`);

export function VendorList({ generatedAt, cves, health }: { generatedAt: string; cves: CveStatus; health: EnrichmentHealth }) {
  const { vendors: saved, advisoryFilters } = useReaderState();
  const [mode, setMine] = useState<boolean | null>(null);
  const [query, setQuery] = useState("");
  const { rows, loading, failedDays, epssMissing } = useCveDays(cves.days);

  // The selector comes from the edition's vendor counts, so it renders on the server; a saved key with no record stays listed at 0.
  const options = useMemo(() => {
    const counts = new Map(cves.vendors);
    for (const key of saved) if (!counts.has(key)) counts.set(key, 0);
    return [...counts]
      .map(([key, count]) => ({ key, name: vendorName(key), count }))
      .sort((a, b) => b.count - a.count || (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : 0) || (a.key < b.key ? -1 : 1));
  }, [cves.vendors, saved]);
  const matches = options.filter((o) => matchesVendorQuery(o.key, query));
  const mine = mode ?? saved.length > 0;
  const noSelection = mine && saved.length === 0;

  const filters = useMemo(() => effectiveFilters(advisoryFilters, cves.windowDays), [advisoryFilters, cves.windowDays]);
  const view = useMemo(() => {
    const picked = mine ? selectRows(rows, saved) : rows;
    const result = filterRows(picked, filters, generatedAt, mine ? saved : []);
    return { kept: result.rows, hidden: hiddenLines(result, filters), days: layoutDays(result.rows, generatedAt) };
  }, [rows, mine, saved, filters, generatedAt]);
  const filterText = filterLine(filters, cves.windowDays);
  const ctx = signalContext(health, generatedAt);
  const unavailable = cves.state === "unavailable" && cves.days.every((d) => d.n === 0);

  return (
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
        {matches.map(({ key, name, count }) => (
          <label key={key} className="flex min-h-10 cursor-pointer items-center gap-3 rounded-control px-2 text-meta hover:bg-raised has-checked:bg-raised has-checked:font-semibold">
            <input type="checkbox" className="size-6 shrink-0 accent-identity" checked={saved.includes(key)}
              onChange={(e) => {
                readerActions.setVendors(e.target.checked ? [...saved, key] : saved.filter((v) => v !== key));
                if (e.target.checked) setMine(true);
              }} />
            <span className="min-w-0 wrap-anywhere">{name}</span>
            <span className="ml-auto font-mono text-ink-muted">{count}</span>
          </label>
        ))}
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
          <div role="status" className="my-4 space-y-1 rounded-xl bg-surface p-4 text-meta text-ink-muted">
            {!loading && !(failedDays.length > 0 && rows.length === 0) && <p>{countLine(view.kept, filters, generatedAt, mine ? saved : [])}</p>}
            {filterText !== null && <p>{filterText}</p>}
            {view.hidden.map((line) => <p key={line}>{line}</p>)}
            {filters.kev && health.kev.status !== "ok" && <p>KEV data is unavailable, so the KEV filter may hide listed CVEs.</p>}
            {failedDays.map((day) => <p key={day} className="font-semibold text-ink">{`CVE records for ${dayLabel(day)} could not be loaded. Reload the page to try again.`}</p>)}
            {epssMissing && <p>EPSS data unavailable. Exploitation probability may be missing.</p>}
            <p><a href="/sources" className="inline-flex min-h-6 items-center font-medium text-ink underline decoration-identity underline-offset-4">Source status</a></p>
          </div>
        )}
        <a href="#vendor-selection" className="mb-3 inline-flex min-h-10 items-center rounded-control bg-ink px-4 text-meta font-semibold text-ground md:hidden">Choose vendors</a>
        {!noSelection && !unavailable && (
          <>
            {loading && <p role="status" className="min-h-24 text-meta text-ink-muted">Loading CVEs…</p>}
            <noscript><p className="text-meta text-ink-muted">CVE records load in the browser. Turn on JavaScript to see them.</p></noscript>
            <ol>
              {view.days.map((d) => (
                <li key={d.day}>
                  <h2 className="flex items-baseline gap-2 border-b border-rule pt-6 pb-2">
                    <span className="text-body font-semibold">{d.label}</span>
                    <span className="text-meta text-ink-muted">{d.count}</span>
                  </h2>
                  <ul>
                    {d.items.map((item) =>
                      item.kind === "row" ? (
                        <CveRow key={item.row.i} row={item.row} a={item.a} ctx={ctx} inGroup={false} heading="h3" vkey={viewKey(item.row, mine ? saved : [])} />
                      ) : (
                        <BulkGroup key={`group-${item.key}`} group={item} ctx={ctx} selected={mine ? saved : []} />
                      ),
                    )}
                  </ul>
                </li>
              ))}
            </ol>
            {!loading && view.days.length > 0 && (
              <p className="mt-4 text-meta text-ink-muted">Times are when Havadis observed the record, in UTC. Check affected versions in the vendor&apos;s own notice.</p>
            )}
          </>
        )}
      </section>
    </div>
  );
}
