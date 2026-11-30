import type { Article, SourceConfig, SourceView } from "../types.ts";
import { applySourceWindow } from "../pipeline/applySourceWindow.ts";
import { fetchFeed } from "../pipeline/fetchSource.ts";
import { unknownSourceView } from "./health.ts";
import { formatIngestLine, type IngestCounts } from "./outcome.ts";

export type IngestResult = { articles: Article[]; views: SourceView[]; counts: IngestCounts };
export type IngestDeps = { fetchFeed?: typeof fetchFeed; emit?: (line: string) => void };

/**
 * The one fetch loop (SRC-10): every source yields exactly one outcome per
 * regeneration, and a failure is counted, never swallowed. `Promise.allSettled`
 * is load-bearing: a rejected fetcher is one more error, so it can never reach
 * `getFrontPage`'s outer catch and collapse the page. With no health store
 * (Plan 23-05) every source is fetched every time and every view is Unknown
 * (D-12, SRC-14). Never throws; never reads the wall clock (`now` is passed).
 *
 * The `ingest` line is integers only and goes through `emit` inside a
 * try/catch, so logging never changes a value (budgetLine.ts convention).
 */
export async function runIngest(
  sources: readonly SourceConfig[],
  now: number,
  deps: IngestDeps = {}
): Promise<IngestResult> {
  const fetcher = deps.fetchFeed ?? fetchFeed;
  const settled = await Promise.allSettled(sources.map((source) => fetcher(source, null, now)));

  const articles: Article[] = [];
  const counts: IngestCounts = { ok: 0, notModified: 0, skipped: 0, error: 0 };
  settled.forEach((s, i) => {
    if (s.status === "rejected" || s.value.kind === "error") counts.error++;
    else if (s.value.kind === "not-modified") counts.notModified++;
    else {
      counts.ok++;
      articles.push(...applySourceWindow(s.value.articles, sources[i], now));
    }
  });

  try {
    (deps.emit ?? console.info)(formatIngestLine(counts));
  } catch {
    // Logging must never change a value.
  }

  return { articles, views: sources.map((s) => unknownSourceView(s.id)), counts };
}
