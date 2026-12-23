import { SignalTagView } from "@/components/CveChips";
import { EDGE_CLASSES } from "@/components/WhyRunView";
import { CVE_LINK_CLASSES, IMPORTANCE_TAG_CLASSES } from "@/lib/cveChipStyles";
import { advisoryTags, cveOrgUrl, productsLine, publisherLabel, rowTitle } from "@/lib/cve/view";
import { capText, type CveRow as Row } from "@/lib/cve/row";
import { UNMAPPED, vendorName } from "@/lib/cve/vendors";
import { formatUtcTime } from "@/lib/formatUtcTime";
import type { Assessment } from "@/lib/importance/assess";
import type { SignalContext } from "@/lib/signalTags";

/** The vendor line: the mapped vendor's name, or for an unmapped record the vendor it states itself (UI-SPEC "Unmapped row vendor label"). */
function vendorLabel(row: Row, key: string): string {
  if (row.k !== UNMAPPED) return vendorName(key);
  const stated = row.a[0]?.[0].replace(/\s+/g, " ").trim() ?? "";
  return stated === "" ? "Vendor not stated" : capText(stated, 40);
}

/**
 * One CVE row (ADV-03): the collapsed anatomy of the UI-SPEC. Every string is a React text child, and the only
 * href is `cveOrgUrl`, which builds one for an id of the CVE shape and returns null otherwise (T-32-24).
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
  const publisher = (
    <span title={pub.title ?? undefined} className={pub.own ? "text-ink" : "text-ink-muted"}>
      {pub.text}
    </span>
  );

  return (
    <li
      data-cve-row={row.i}
      className={`grid gap-1 border-b border-l-4 border-rule py-4 pl-2 md:grid-cols-[9rem_minmax(0,1fr)] md:gap-4 lg:grid-cols-[12rem_minmax(0,1fr)] ${EDGE_CLASSES[a.importance]}`}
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
        <Heading className="min-w-0 text-body font-semibold text-ink wrap-anywhere">{rowTitle(row)}</Heading>
        <p className="hidden text-meta md:block">{publisher}</p>
        <p className="text-meta text-ink-muted wrap-anywhere">{productsLine(row)}</p>
        {(level !== null || tags.length > 0) && (
          <div className="flex flex-wrap items-center gap-2">
            {level !== null && (
              <span data-importance-tag={level} className={IMPORTANCE_TAG_CLASSES[level]}>{level === "critical" ? "Critical" : "High"}</span>
            )}
            {tags.map((tag) => <SignalTagView key={tag.signal} tag={tag} />)}
          </div>
        )}
      </div>
    </li>
  );
}
