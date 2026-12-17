"use client";

import { useState, type ReactNode } from "react";
import { readerActions, useReaderState } from "@/components/useReaderState";
import type { SourceStatus } from "@/lib/types";

type Vendor = { id: string; name: string; alias: string; status: SourceStatus };

export function VendorList({ vendors, rows }: {
  vendors: Vendor[];
  rows: { vendorId: string; content: ReactNode }[];
}) {
  const { vendors: saved } = useReaderState();
  const [mode, setMine] = useState<boolean | null>(null);
  const [query, setQuery] = useState("");
  const selected = vendors.filter((v) => saved.includes(v.id));
  const mine = mode ?? selected.length > 0;
  const active = mine ? selected : vendors;
  const visible = rows.filter((row) => active.some((v) => v.id === row.vendorId));
  const matches = vendors.filter((v) =>
    [v.name, v.alias, v.id].some((term) => term.toLowerCase().includes(query.trim().toLowerCase())),
  );
  const failed = active.filter((v) => v.status === "degraded" || v.status === "backing-off");
  const unknown = active.filter((v) => v.status === "unknown");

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
        {matches.map(({ id, name }) => (
          <label key={id} className="flex min-h-10 cursor-pointer items-center gap-3 rounded-control px-2 text-meta hover:bg-raised has-checked:bg-raised has-checked:font-semibold">
            <input type="checkbox" className="size-6 shrink-0 accent-identity" checked={saved.includes(id)}
              onChange={(e) => {
                readerActions.setVendors(e.target.checked ? [...saved, id] : saved.filter((v) => v !== id));
                if (e.target.checked) setMine(true);
              }} />
            {name}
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
              {label}{index === 1 ? ` (${selected.length})` : ""}
            </button>
          ))}
        </div>
        <div role="status" className="my-4 space-y-1 rounded-xl bg-surface p-4 text-meta text-ink-muted">
          {active.length === 0 ? <p>Choose a vendor to see its advisories.</p> : (
            <>
              <p>{visible.length ? `${visible.length} ${visible.length === 1 ? "advisory" : "advisories"} in this edition` : "No advisories in this edition for these vendors."}</p>
              {failed.length > 0 && <p className="font-semibold text-ink">Feed updates interrupted for {failed.map((v) => v.name).join(", ")}. Coverage may be incomplete.</p>}
              {unknown.length > 0 && <p>{unknown.length === active.length ? "Feed health is unknown for all vendors in this view." : `Feed health unknown for ${unknown.map((v) => v.name).join(", ")}.`}</p>}
              <p><a href="/sources" className="inline-flex min-h-6 items-center font-medium text-ink underline decoration-identity underline-offset-4">Source status</a></p>
            </>
          )}
        </div>
        <a href="#vendor-selection" className="mb-3 inline-flex min-h-10 items-center rounded-control bg-ink px-4 text-meta font-semibold text-ground md:hidden">Choose vendors</a>
        <ul>{visible.map((row) => row.content)}</ul>
        {visible.length > 0 && <p className="mt-4 text-meta text-ink-muted">Separate bulletin IDs are unavailable in this feed. Check the original notice for its identifier.</p>}
      </section>
    </div>
  );
}
