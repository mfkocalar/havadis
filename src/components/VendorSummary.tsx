"use client";

import type { ReactNode } from "react";
import { useReaderState } from "@/components/useReaderState";
import type { SourceStatus } from "@/lib/types";

type Publisher = { id: string; name: string; status: SourceStatus; count: number };

export function VendorSummary({ publishers, latest }: { publishers: Publisher[]; latest: { vendorId: string; link: ReactNode }[] }) {
  const { vendors } = useReaderState();
  const followed = publishers.filter((p) => vendors.includes(p.id));
  const top = latest.find((b) => vendors.includes(b.vendorId));
  const total = followed.reduce((sum, p) => sum + p.count, 0);
  const interrupted = followed.filter((p) => p.status === "degraded" || p.status === "backing-off");
  const unknown = followed.some((p) => p.status === "unknown");

  return (
    <aside aria-label="My vendors" className="flex min-w-0 flex-col justify-center pt-1 text-meta text-ink-muted md:rounded-2xl md:border md:border-rule md:p-5 xl:p-7">
      <div className="flex items-center justify-between gap-2 md:contents">
        <h2 className="flex items-center gap-2 text-body font-semibold text-ink md:text-heading">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 2 3 6v6c0 5 5 8 9 10 4-2 9-5 9-10V6zM8 12l3 3 5-6" />
          </svg>
          My vendors
        </h2>
        <a className="inline-flex min-h-8 items-center gap-2 font-semibold text-ink hover:underline md:order-last md:mt-4 md:min-h-9 md:self-start md:rounded-control md:bg-ink md:px-4 md:text-ground" href={followed.length ? "/advisories" : "/advisories#vendor-selection"}>
          {followed.length ? "View advisories" : "Choose vendors"}
          <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M2 10h15m-6-6 6 6-6 6" /></svg>
        </a>
      </div>
      {followed.length ? (
        <div role="status">
          <p className="my-1 text-body font-semibold text-ink">{total} {total === 1 ? "advisory" : "advisories"} in this edition</p>
          {top && <div className="my-2 hidden wrap-anywhere md:block">{top.link}</div>}
          <p>{followed.map((p) => `${p.name} (${p.count})`).join(" · ")}</p>
          {interrupted.length > 0 && <p className="font-semibold text-ink">Updates interrupted for {interrupted.map((p) => p.name).join(", ")}.</p>}
          {unknown && <p>Some feed health data is unavailable.</p>}
        </div>
      ) : (
        <div className="mt-2 hidden md:block">
          <p>Follow security bulletins from {publishers.length} vendors, including Cisco, Fortinet and AWS.</p>
          <p className="mt-1">Saved only in this browser.</p>
        </div>
      )}
    </aside>
  );
}
