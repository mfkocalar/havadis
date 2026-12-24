"use client";

import { useEffect, useRef, useState } from "react";
import { finding, parseBriefDay, type DailyBrief, type Match } from "@/lib/briefing";
import { LABELS, labelExport } from "@/lib/readerState";
import { formatUtcDateTime } from "@/lib/formatUtcTime";
import type { ChangeEvent, EditionHistory } from "@/lib/types";
import { readerActions, useReaderState } from "./useReaderState";

const control = "min-h-10 font-semibold text-identity hover:underline focus-visible:outline-2";
const utc = (at: number) => formatUtcDateTime(new Date(at).toISOString());

// Fetch the same public buckets regardless of reader choices. Filtering never triggers a request.
export function useBriefDays(history: EditionHistory) {
  const [attempt, retry] = useState(0);
  const [loaded, setLoaded] = useState<{ history: EditionHistory; attempt: number; events: ChangeEvent[] }>();
  const needed = history.status === "ok" && !!history.briefDays?.length;
  useEffect(() => {
    if (!needed) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    let active = true;
    Promise.all(history.briefDays!.map(async ({ day }) => {
      try {
        const response = await fetch("/brief/" + day, { signal: controller.signal, credentials: "omit" });
        return response.ok ? parseBriefDay(day, await response.json()) : [];
      } catch {
        return [];
      }
    })).then(days => {
      clearTimeout(timeout);
      if (active) setLoaded({ history, attempt, events: days.flat() });
    });
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, [history, needed, attempt]);
  const current = loaded?.history === history && loaded.attempt === attempt;
  return { loading: needed && !current, events: current ? loaded.events : [], retry: () => retry(n => n + 1) };
}

function Finding({ match, title, onReview }: { match: Match; title?: string; onReview?: () => void }) {
  const { labels } = useReaderState();
  const [copy, setCopy] = useState<"idle" | "copied" | "manual">("idle");
  const { subject, fact, reason, observed, step, note } = finding(match, title);
  const id = match.event.id;
  async function copyNote() {
    try {
      await navigator.clipboard.writeText(note);
      setCopy("copied");
    } catch {
      setCopy("manual");
    }
  }
  return (
    <li className="space-y-1 py-4">
      <p>{match.critical && <strong className="text-ink">Critical · </strong>}Observed {observed}{match.carried && " · Earlier, unreviewed"}</p>
      <h4 className="text-body font-semibold text-ink">{subject} · {fact}</h4>
      <p>{reason}</p>
      <p className="text-ink">{step}</p>
      <div className="flex flex-wrap items-center gap-x-4">
        <a href={match.source} target="_blank" rel="noopener noreferrer" className="py-2 font-semibold text-identity underline">View source · {new URL(match.source).hostname}</a>
        <button type="button" className={control} onClick={copyNote}>Copy review note</button>
        {onReview && <button type="button" className={control} onClick={onReview}>Mark reviewed</button>}
      </div>
      <p role="status">{copy === "copied" ? "Review note copied" : copy === "manual" ? "Clipboard unavailable. Select and copy the note below." : ""}</p>
      {copy === "manual" && <textarea readOnly aria-label="Review note" rows={6} value={note} onFocus={e => e.currentTarget.select()} className="w-full rounded-lg border border-rule bg-surface p-2 text-ink" />}
      <div role="group" aria-label={"Relevance for " + subject} className="flex flex-wrap gap-1">
        {LABELS.map(label => (
          <button type="button" key={label} aria-pressed={labels[id]?.label === label}
            onClick={() => readerActions.labelFinding(id, label)}
            className="min-h-10 rounded-lg border border-rule px-2 text-ink capitalize hover:underline aria-pressed:border-identity aria-pressed:font-bold aria-pressed:text-identity">
            {labels[id]?.label === label && "✓ "}{label}
          </button>
        ))}
      </div>
    </li>
  );
}

function exportLabels(data: ReturnType<typeof labelExport>) {
  const link = document.createElement("a");
  link.download = "havadis-brief-labels-v1.json";
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function BriefResults({ brief, titles, loading, retry }: {
  brief: DailyBrief; titles: Record<string, string>; loading: boolean; retry: () => void;
}) {
  const { labels, saveFailed, review } = useReaderState();
  const [all, setAll] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const { matches, status, missingDays, missingSources, gap } = brief;
  const visible = all ? matches : matches.slice(0, 5);
  const data = labelExport(labels);
  const { counts } = data;
  const canFinish = (status === "ready" || status === "empty") && visible.length === matches.length;
  const stale = (review.completed ?? 0) > brief.end;
  const active = !loading && status !== "setup" && status !== "unavailable" && status !== "baseline";
  function mark(ids: string[], complete: boolean) {
    readerActions.reviewBrief(brief, ids, complete);
    heading.current?.focus();
  }
  return (
    <section aria-label="Daily Brief" className="mb-4 space-y-2 border-b border-rule pb-4 wrap-anywhere">
      <h3 ref={heading} tabIndex={-1} className="text-body font-semibold text-ink">
        Daily Brief{active && ` · ${matches.length} pending · ${brief.critical} critical`}
      </h3>
      {!!missingSources.length && <p>Incomplete sources · {missingSources.join(", ")}</p>}
      {loading ? <p role="status">Loading changes…</p>
        : status === "setup" ? <p>Follow a vendor, select a section or flag a story to see matching changes.</p>
        : status === "unavailable" ? <p>Change history is unavailable. You can still read the news below.</p>
        : status === "baseline" ? <p>History needs a later observation before changes can be compared.</p>
        : <>
          <p>{utc(brief.start)} – {utc(brief.end)}</p>
          {gap && <p>Coverage missing from {utc(gap[0])} to {utc(gap[1])}. <a className="underline" href="/advisories">Check Advisories</a></p>}
          {stale && <p>This edition is older than your last review. Refresh to review changes.</p>}
          {!!missingDays.length && <p>Days unavailable (UTC) · {missingDays.join(", ")} <button type="button" className={control} onClick={retry}>Retry</button></p>}
          {!matches.length && <p role="status">{status === "partial" ? "No pending matches in the available data." : "No pending changes match this interval."}</p>}
          {matches.some(m => m.reasons.vendors.length) && <p>Vendor matches don’t confirm that your product or version is affected.</p>}
          {matches.length > 5 && <button type="button" className={control} aria-expanded={all} aria-controls="brief-matches" onClick={() => setAll(!all)}>
            {all ? "Show first five" : `Show all ${matches.length} changes${brief.critical > 5 ? " · " + (brief.critical - 5) + " more critical" : ""}`}
          </button>}
          <ol id="brief-matches" className="divide-y divide-rule">
            {visible.map(match => <Finding key={match.event.id} match={match} title={titles[match.event.s]}
              onReview={stale ? undefined : () => mark([match.event.id], false)} />)}
          </ol>
          {canFinish && !stale && (review.completed === brief.end && !matches.length
            ? <p role="status">Reviewed through {utc(brief.end)}</p>
            : <button type="button" className={control} onClick={() => mark(visible.map(m => m.event.id), true)}>
              {matches.length ? "Mark all displayed changes reviewed" : "Complete review"}
            </button>)}
        </>}
      {saveFailed && <p role="alert">Browser storage unavailable. Changes may be lost when you leave.</p>}
      <div className="flex flex-wrap items-center justify-between gap-x-3 border-t border-rule pt-2">
        <p>{counts.total} labelled · {counts.relevant} relevant · {counts.irrelevant} irrelevant · {counts.uncertain} uncertain
          {counts.total > 0 && ` · ${Math.round(100 * counts.relevant / counts.total)}% relevant`}</p>
        <button type="button" className={control} onClick={() => exportLabels(data)}>Export labels (JSON)</button>
      </div>
    </section>
  );
}
