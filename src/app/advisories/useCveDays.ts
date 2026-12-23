"use client";

import { useEffect, useMemo, useState } from "react";
import { parseDayRows, type CveRow, type DayPayload } from "@/lib/cve/row";
import { mergeDays } from "@/lib/cve/view";

type Loaded = { payloads: DayPayload[]; failedDays: string[] };

/**
 * The day rows of the edition window (D-23): one request per day with records, in parallel, once.
 * Never a query string: the route answers 400 to one, and a varying URL would only bust the CDN cache (T-32-17).
 * A non-200 answer, a thrown fetch or a body that does not validate marks that day as failed; a failed
 * day is never an empty day.
 */
export function useCveDays(days: readonly { day: string; n: number }[]): {
  rows: CveRow[];
  loading: boolean;
  failedDays: string[];
  epssMissing: boolean;
} {
  const wanted = useMemo(() => days.filter((d) => d.n > 0).map((d) => d.day), [days]);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (wanted.length === 0) return;
    const abort = new AbortController();
    const one = async (day: string): Promise<DayPayload | null> => {
      try {
        const res = await fetch(`/advisories/cves/${day}`, { signal: abort.signal });
        return res.status === 200 ? parseDayRows(await res.json()) : null;
      } catch {
        return null;
      }
    };
    Promise.all(wanted.map(one)).then((results) => {
      if (abort.signal.aborted) return;
      setLoaded({
        payloads: results.filter((p): p is DayPayload => p !== null),
        failedDays: wanted.filter((_, i) => results[i] === null),
      });
    });
    return () => abort.abort();
  }, [wanted]);

  const rows = useMemo(() => (loaded === null ? [] : mergeDays(loaded.payloads)), [loaded]);
  return {
    rows,
    loading: wanted.length > 0 && loaded === null,
    failedDays: loaded?.failedDays ?? [],
    epssMissing: loaded?.payloads.some((p) => p.epssDate === null) ?? false,
  };
}
