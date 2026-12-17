import { readBodyWithCap } from "../pipeline/boundedFetch.ts";
import { articlesFromRecord, parseHealthRecord, parseItemsRecord } from "../state/store.ts";
import type { SourceConfig } from "../types.ts";
import { GROUP_COUNT, groupKey, groupSources } from "./collectorGroups.ts";
import { toSourceView } from "./health.ts";
import { sourceWindows } from "./runIngest.ts";

export function collectorEnabled(env: Record<string, string | undefined>) {
  return env.VERCEL_ENV === "preview" && Boolean(env.HAVADIS_COLLECTOR_URLS);
}

// Only presigned GET URLs for private R2 objects. Do not include URLs or
// network error messages in logs, cache keys or the returned edition.
export async function readGroup(group: number) {
  try {
    const urls = JSON.parse(process.env.HAVADIS_COLLECTOR_URLS ?? "null");
    if (!Array.isArray(urls) || urls.length !== GROUP_COUNT) throw new Error();
    const url = new URL(urls[group]);
    if (url.protocol !== "https:" || !url.hostname.endsWith(".r2.cloudflarestorage.com")
      || !url.pathname.endsWith("/" + groupKey(group)) || !url.searchParams.has("X-Amz-Signature")) throw new Error();
    const signal = AbortSignal.timeout(6000);
    const response = await fetch(url, { signal, redirect: "error", cache: "no-store" });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error();
    }
    return await readBodyWithCap(response, 2 * 1024 * 1024, signal);
  } catch {
    throw new Error("collector group unavailable");
  }
}

export async function readCollector(sources: readonly SourceConfig[], now: number, read = readGroup) {
  const groups = await Promise.all(Array.from({ length: GROUP_COUNT }, async (_, group) => {
    const raw = await read(group);
    let data;
    try { data = JSON.parse(raw); } catch { throw new Error("invalid collector JSON"); }
    if (data?.version !== 2 || data.group !== group || !Number.isSafeInteger(data.at)
      || data.at > now || now - data.at > 15 * 60_000 || !data.health || !data.items) {
      throw new Error("stale or invalid collector group");
    }
    return groupSources(sources, group).map(source => {
      const health = parseHealthRecord(data.health[source.id]);
      const items = parseItemsRecord(data.items[source.id]);
      if (!health || health.checkedAt > data.at || (!health.fails && !items)
        || (items && items.fetchedAt > data.at)) throw new Error("incomplete collector group");
      const input = items ? articlesFromRecord(items, source) : [];
      return [source.id, { ...sourceWindows(input, source, now), view: toSourceView(source.id, health, now) }] as const;
    });
  }));
  const records = new Map(groups.flat());
  const ordered = sources.filter(s => s.enabled).map(s => records.get(s.id)!);
  const articles = ordered.flatMap(r => r.articles);
  if (!articles.length) throw new Error("empty collector edition");
  return { articles, archive: ordered.flatMap(r => r.archive), views: ordered.map(r => r.view) };
}
