import type { StripCounts } from "@/lib/storyTable";

const KEV_UNKNOWN = "KEV data unavailable, count unknown";

/**
 * The count strip above the story table (R3-4): four edition-wide totals, server
 * rendered, ignoring the reader's filters. A null KEV count reads "?", never 0
 * (ENR-14). No trend line: the store keeps no daily history.
 */
export function CountStrip({ counts }: { counts: StripCounts }) {
  const tiles = [
    { key: "critical", label: "Critical", value: counts.critical, tone: "text-crit-text" },
    { key: "high", label: "High", value: counts.high, tone: "text-high-text" },
    { key: "kev", label: "New KEV entries, last 7 days", value: counts.kev, tone: "text-ink" },
    { key: "recent", label: "Stories, last 24 hours", value: counts.recent, tone: "text-ink" },
  ];
  return (
    <section aria-label="Counts" data-count-strip="">
      <dl className="grid grid-cols-2 gap-2 md:grid-cols-4 md:gap-3">
        {tiles.map(({ key, label, value, tone }) => (
          <div key={key} data-count={key} className="flex items-baseline justify-between gap-2 rounded-control border border-rule bg-surface px-3 py-2 md:flex-col md:items-stretch md:justify-start md:gap-1 md:px-4 md:py-3">
            <dt className="text-meta text-ink-muted">{label}</dt>
            {value === null ? (
              <dd className="font-mono text-display font-semibold text-ink-muted" title={KEV_UNKNOWN}>
                <span aria-hidden="true">?</span>
                <span className="sr-only">{KEV_UNKNOWN}</span>
              </dd>
            ) : (
              <dd
                className={`font-mono text-display font-semibold ${tone}`}
                {...(key === "critical" || key === "high" ? { "data-importance-stat": key } : {})}
              >
                {value}
              </dd>
            )}
          </div>
        ))}
      </dl>
    </section>
  );
}
