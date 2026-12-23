"use client";

import { Fragment, useState } from "react";
import { SignalTagView } from "@/components/CveChips";
import { EDGE_CLASSES, OUTLET_LINK, WhyRunView } from "@/components/WhyRunView";
import { CVE_LINK_CLASSES, IMPORTANCE_TAG_CLASSES, SEVERITY_TAG_CLASSES } from "@/lib/cveChipStyles";
import { advisoryTags, cveOrgUrl, matchReason, productsLine, publisherLabel, rowDetail, rowTitle } from "@/lib/cve/view";
import { capText, type CveRow as Row } from "@/lib/cve/row";
import { UNMAPPED, vendorName } from "@/lib/cve/vendors";
import { CONTROL_FOCUS_CLASSES } from "@/lib/filterControlStyles";
import { formatUtcDateTime, formatUtcTime } from "@/lib/formatUtcTime";
import type { Assessment } from "@/lib/importance/assess";
import type { SignalContext } from "@/lib/signalTags";

/** The vendor line: the mapped vendor's name, or for an unmapped record the vendor it states itself (UI-SPEC "Unmapped row vendor label"). */
function vendorLabel(row: Row, key: string): string {
  if (row.k !== UNMAPPED) return vendorName(key);
  const stated = row.a[0]?.[0].replace(/\s+/g, " ").trim() ?? "";
  return stated === "" ? "Vendor not stated" : capText(stated, 40);
}

/**
 * One CVE row (ADV-03, ADV-04): the UI-SPEC anatomy, with the title as a disclosure button that opens the record detail
 * (not saved, several rows can be open). Every string is a React text child; the hrefs are `cveOrgUrl`, which builds one only
 * for an id of the CVE shape, and reference URLs that `parseDayRows` already limited to http(s) (T-32-24, T-32-25).
 * `vkey` is the vendor key the row is read under (see `viewKey`).
 */
export function CveRow({ row, a, ctx, inGroup, heading: Heading, vkey }: {
  row: Row;
  a: Assessment;
  ctx: SignalContext;
  inGroup: boolean;
  heading: "h3" | "h4";
  vkey: string;
}) {
  const href = cveOrgUrl(row.i);
  const pub = publisherLabel(row, vkey);
  const level = a.importance === "normal" ? null : a.importance;
  const tags = advisoryTags(row, ctx);
  const reason = matchReason(row, vkey);
  const withdrawn = row.w === 1;
  const [open, setOpen] = useState(false);
  const detail = rowDetail(row);
  const detailId = `detail-${row.i}`;
  const recordLink = href === null ? null : (
    <a href={href} target="_blank" rel="noopener noreferrer" className={OUTLET_LINK}>CVE record</a>
  );
  const publisher = (
    <span title={pub.title ?? undefined} className={pub.own ? "text-ink" : "text-ink-muted"}>
      {pub.text}
    </span>
  );

  return (
    <li
      data-cve-row={row.i}
      className={`grid gap-1 border-b border-l-4 border-rule py-4 pl-2 [content-visibility:auto] [contain-intrinsic-size:auto_6rem] md:grid-cols-[9rem_minmax(0,1fr)] md:gap-4 lg:grid-cols-[12rem_minmax(0,1fr)] ${EDGE_CLASSES[a.importance]}`}
    >
      <div className="flex min-w-0 flex-wrap gap-x-2 gap-y-1 text-meta wrap-anywhere md:flex-col md:gap-y-0">
        {!inGroup && <span className="font-semibold text-ink">{vendorLabel(row, vkey)}</span>}
        {href === null ? <span className="font-mono">{row.i}</span> : (
          <a href={href} target="_blank" rel="noopener noreferrer" className={CVE_LINK_CLASSES}>{row.i}</a>
        )}
        <span className="md:hidden">{publisher}</span>
        <span className="text-ink-muted">{`Observed ${formatUtcTime(new Date(row.ob).toISOString())}`}</span>
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <Heading className="min-w-0 text-body font-semibold text-ink">
          <button type="button" aria-expanded={open} aria-controls={detailId} onClick={() => setOpen((o) => !o)}
            className={`flex min-h-8 w-full cursor-pointer items-start gap-1 rounded-control py-1 text-left ${CONTROL_FOCUS_CLASSES}`}>
            <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" className="mt-1.5 shrink-0 text-ink-subtle">
              <path d={open ? "M2.5 4.5 6 8l3.5-3.5" : "M4.5 2.5 8 6 4.5 9.5"} />
            </svg>
            <span className="min-w-0 line-clamp-2 wrap-anywhere md:line-clamp-1">{rowTitle(row)}</span>
          </button>
        </Heading>
        <p className="hidden text-meta md:block">{publisher}</p>
        <p className="text-meta text-ink-muted wrap-anywhere">{productsLine(row)}</p>
        {reason !== null && <p data-match-reason className="text-meta text-ink-muted wrap-anywhere">{reason}</p>}
        {(level !== null || tags.length > 0 || withdrawn) && (
          <div className="flex flex-wrap items-center gap-2">
            {withdrawn && <span className={SEVERITY_TAG_CLASSES}>Withdrawn</span>}
            {level !== null && (
              <span data-importance-tag={level} className={IMPORTANCE_TAG_CLASSES[level]}>{level === "critical" ? "Critical" : "High"}</span>
            )}
            {tags.map((tag) => <SignalTagView key={tag.signal} tag={tag} />)}
          </div>
        )}
        {a.why !== null && (
          <p data-why-it-matters className="text-meta text-ink-muted wrap-anywhere">
            {a.why.map((part, i) => (
              <Fragment key={i}>
                {i > 0 ? " · " : null}
                {part.map((run, j) => <WhyRunView key={j} run={run} />)}
              </Fragment>
            ))}
          </p>
        )}
        <div id={detailId} hidden={!open} className="mt-2 space-y-2 text-meta text-ink wrap-anywhere">
          <div>
            <p className="font-semibold text-ink-muted">Description</p>
            <p className="whitespace-pre-line">{detail.description}</p>
            {row.dc === 1 && <p className="text-ink-muted">Description shortened in this edition. See the CVE record for the full text.</p>}
          </div>
          <div>
            <p className="font-semibold text-ink-muted">Affected products</p>
            <ul className="list-disc pl-5">{detail.affected.map((text, i) => <li key={i}>{text}</li>)}</ul>
            {detail.affectedNote !== null && <p className="text-ink-muted">{detail.affectedNote} {recordLink}</p>}
          </div>
          <div>
            <p className="font-semibold text-ink-muted">Vendor references</p>
            {detail.references.length > 0 && (
              <ul>
                {detail.references.map((ref, i) => (
                  <li key={i}><a href={ref.url} target="_blank" rel="noopener noreferrer" className={OUTLET_LINK}>{ref.text}</a></li>
                ))}
              </ul>
            )}
            {detail.referencesNote !== null && <p className="text-ink-muted">{detail.referencesNote}</p>}
          </div>
          <div>
            <p className="font-semibold text-ink-muted">Record</p>
            <p className="flex flex-wrap items-center gap-x-2">
              {recordLink}
              <span>{`Observed ${formatUtcDateTime(new Date(row.ob).toISOString())}`}</span>
            </p>
          </div>
        </div>
      </div>
    </li>
  );
}
