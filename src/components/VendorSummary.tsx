"use client";

import { useReaderState } from "@/components/useReaderState";
import { homeSummary, type VendorCount } from "@/lib/cve/homeSummary";

export function VendorSummary({ counts, vendorCount, available, incomplete, joint24h }: { counts: VendorCount[]; vendorCount: number; available: boolean; incomplete: boolean; joint24h?: string[][] }) {
  const { vendors } = useReaderState();
  const summary = homeSummary({ counts, followed: vendors, vendorCount, available, incomplete, joint24h });
  const followed = vendors.length > 0;

  return (
    <aside aria-label="My vendors" className="flex min-w-0 flex-col justify-center pt-1 text-meta text-ink-muted md:rounded-2xl md:border md:border-rule md:p-4 xl:p-5">
      <div className="flex items-center justify-between gap-2 md:contents">
        <h2 className="flex items-center gap-2 text-body font-semibold text-ink md:text-heading">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 2 3 6v6c0 5 5 8 9 10 4-2 9-5 9-10V6zM8 12l3 3 5-6" />
          </svg>
          My vendors
        </h2>
        <a className="inline-flex min-h-8 items-center gap-2 font-semibold text-ink hover:underline md:order-last md:mt-4 md:min-h-9 md:self-start md:rounded-control md:bg-ink md:px-4 md:text-ground" href={followed ? "/advisories" : "/advisories#vendor-selection"}>
          {followed ? "View advisories" : "Choose vendors"}
          <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M2 10h15m-6-6 6 6-6 6" /></svg>
        </a>
      </div>
      {summary.followed ? (
        <div role="status">
          {summary.detail && (
            <details className="md:hidden">
              <summary className="min-h-6 cursor-pointer font-semibold leading-6 text-ink">{summary.headline}</summary>
              <p>{summary.detail}</p>
            </details>
          )}
          <div className={summary.detail ? "hidden md:block" : undefined}>
            <p className="font-semibold text-ink md:my-1 md:text-body">{summary.headline}</p>
            {summary.detail && <p>{summary.detail}</p>}
          </div>
        </div>
      ) : (
        <div className="mt-2 hidden md:block">
          <p>{summary.headline}</p>
          {summary.detail && <p className="mt-1">{summary.detail}</p>}
        </div>
      )}
    </aside>
  );
}
