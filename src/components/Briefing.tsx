"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { changes, dailyBrief, morning, visit, type BriefItem } from "@/lib/briefing";
import { BriefResults, useBriefDays } from "./DailyBrief";
import type { EditionHistory } from "@/lib/types";
import type { HistoryLineView } from "@/lib/history/marks";
import { readerActions, useReaderState } from "./useReaderState";

const key = "havadis:editions:v1";
const panels = ["Morning Briefing", "What Changed"] as const;

export function Briefing({ at, items, links, historyLine, coverage, missingSources }: {
  at: string; items: BriefItem[]; links: Record<string, ReactNode>; historyLine: HistoryLineView;
  coverage: EditionHistory; missingSources: string[];
}) {
  const { prefs, read, vendors, flags, follows, review } = useReaderState();
  const enabled = !!(vendors.length || prefs.sections.length || Object.keys(flags).length);
  const { events, loading, retry } = useBriefDays(coverage);
  const daily = useMemo(() => dailyBrief({ end: Date.parse(at), history: coverage, events, items, vendors,
    sections: prefs.sections, flags, follows, review, missingSources }),
    [at, coverage, events, items, vendors, prefs.sections, flags, follows, review, missingSources]);
  useEffect(() => {
    if (Object.keys(flags).length) readerActions.rememberFollows(items);
  }, [items, flags]);
  const [open, setOpen] = useState<typeof panels[number] | null>(null);
  const [history, setHistory] = useState<ReturnType<typeof visit>>(null);
  useEffect(() => {
    if (!items.length) return;
    let active = true;
    function remember() {
      if (!active || document.visibilityState !== "visible") return;
      active = false;
      try {
        const next = visit(localStorage.getItem(key), at, items);
        if (next) localStorage.setItem(key, JSON.stringify(next));
        setHistory(next);
      } catch {
        setHistory(null);
      }
    }
    document.addEventListener("visibilitychange", remember);
    remember();
    return () => { active = false; document.removeEventListener("visibilitychange", remember); };
  }, [at, items]);

  const showCount = enabled && !loading && ["ready", "partial", "empty"].includes(daily.status);
  const previous = history?.previous;
  const updates = previous ? changes(items, previous) : [];
  const brief = open === panels[0];
  const rows = brief ? morning(items, read, prefs.sections, vendors).map(item => ({ item, label: "" })) : updates;
  const historyP = (place: string) => (
    <p title={historyLine.title ?? undefined}
      className={`${place} text-meta leading-snug ${historyLine.available ? "text-ink-subtle" : "text-ink-muted"}`}>
      {historyLine.text}
      {historyLine.title ? <span className="sr-only">{`. ${historyLine.title}`}</span> : null}
    </p>
  );
  return (
    <section aria-label="Daily briefing" className="my-2 rounded-xl bg-surface text-meta text-ink-muted">
      <div className="flex flex-wrap items-center gap-x-1 px-1 sm:gap-x-3">
        {panels.map((name, i) => (
          <button key={name} type="button" aria-expanded={open === name} aria-controls="briefing-content"
            onClick={() => setOpen(open === name ? null : name)}
            className="flex min-h-11 flex-1 items-center justify-center gap-1 rounded-lg px-1 font-semibold text-ink hover:underline aria-expanded:text-identity sm:flex-none sm:gap-2 sm:px-3">
            <svg className={showCount ? "hidden sm:block" : undefined} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={i ? "M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l4 2" : "M2 17h20M5 21h14M6 17a6 6 0 0 1 12 0M12 2v3M3 7l2 2M21 7l-2 2"} />
            </svg>
            <span className="sm:contents">
              {name}
              {i === 0 && showCount && (
                <span className="block text-identity tabular-nums sm:inline">
                  {daily.matches.length} pending
                  <span className={daily.critical ? undefined : "hidden sm:inline"}> · {daily.critical} critical</span>
                  {daily.status === "partial" && <span className={daily.critical ? "hidden sm:inline" : undefined}> · partial</span>}
                </span>
              )}
            </span>
            {i === 1 && updates.length > 0 && <span className="text-identity tabular-nums">{updates.length}</span>}
            <span aria-hidden="true" className="hidden sm:inline">{open === name ? "−" : "+"}</span>
          </button>
        ))}
        {/* Beside the tabs from sm up; below sm any extra row pushes the first headline below the fold, so it moves into the open panel.
            "Unavailable" stays on the tab row at every width (WR-06, D-16): unmarked rows must not read as "nothing changed". */}
        {historyP(historyLine.available ? "hidden px-3 sm:ml-auto sm:block" : "w-full px-3 sm:ml-auto sm:w-auto")}
      </div>
      <div id="briefing-content" hidden={!open} className="border-t border-rule px-4 py-3">
        {open && <>
          {historyLine.available && historyP("mb-2 sm:hidden")}
          {brief && <>
            <BriefResults brief={daily} titles={Object.fromEntries(items.flatMap(item => item.ids.map(id => [id, item.title ?? item.id])))}
              loading={enabled && loading} retry={retry} />
            {!!items.length && <h3 className="mb-1 text-body font-semibold text-ink">Unread news</h3>}
          </>}
          <p role="status">{brief
            ? !items.length ? "No news in this edition." : rows.length ? "Up to five unread stories. Critical stories come first, followed by your selected topics." : "You’ve read every story in this edition."
            : previous ? `${updates.length ? "New stories and priority changes" : "No new stories or priority changes"} in this edition since ${new Date(previous.at).toUTCString()}.`
            : history ? "First visit saved. The next edition will show new stories and priority changes here." : "Comparison unavailable. This feature needs browser storage and a current edition."}</p>
          <ol className="divide-y divide-rule">
            {rows.map(({ item, label }) => (
              <li key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
                <div className="min-w-0 flex-1 basis-64 wrap-anywhere">
                  <p className="mb-1">{label && <strong className="mr-2 text-identity capitalize">{label}</strong>}{item.section} · {item.importance}</p>
                  {links[item.id]}
                </div>
                {brief && <button type="button" className="min-h-10 font-semibold text-ink hover:underline" onClick={() => readerActions.markRead(item.ids)}>Mark read</button>}
              </li>
            ))}
          </ol>
        </>}
      </div>
    </section>
  );
}
