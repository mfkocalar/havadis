import { isMarked, type ArticleMeta, type Marks } from "./readerState.ts";
import type { Importance, Section } from "./types.ts";

export type BriefItem = ArticleMeta & { section: Section; published: number; vendors: string[] };
const rank = { critical: 0, high: 1, normal: 2 };

export function morning(items: BriefItem[], read: Marks, sections: readonly Section[], vendors: string[]) {
  const match = (item: BriefItem) => sections.includes(item.section) || item.vendors.some(id => vendors.includes(id));
  return items.filter(item => !isMarked(read, item.ids))
    .sort((a, b) => Number(b.importance === "critical") - Number(a.importance === "critical")
      || Number(match(b)) - Number(match(a)) || rank[a.importance] - rank[b.importance])
    .slice(0, 5);
}

type Edition = { at: string; bands: Record<string, Importance> };
type History = { latest: Edition; previous: Edition | null };

function valid(value: unknown): value is Edition {
  if (!value || typeof value !== "object" || !("at" in value) || typeof value.at !== "string"
    || !Number.isFinite(Date.parse(value.at)) || !("bands" in value) || !value.bands
    || typeof value.bands !== "object" || Array.isArray(value.bands)) return false;
  const bands = Object.values(value.bands);
  return bands.length > 0 && bands.every(b => b === "normal" || b === "high" || b === "critical");
}

// Keep the comparison stable across reloads of the same cached edition.
export function visit(raw: string | null, at: string, items: BriefItem[]): History | null {
  let stored;
  try { stored = JSON.parse(raw ?? "null"); } catch { stored = null; }
  const last = valid(stored?.latest) ? stored.latest : null;
  if (last && Date.parse(last.at) > Date.parse(at)) return null;
  const previous = last?.at === at ? valid(stored.previous) ? stored.previous : null : last;
  const bands = Object.fromEntries(items.flatMap(item => item.ids.map(id => [id, item.importance])));
  return { latest: { at, bands }, previous };
}

export function changes(items: BriefItem[], previous: Edition) {
  return items.flatMap(item => {
    const before = item.ids.filter(id => Object.hasOwn(previous.bands, id))
      .map(id => previous.bands[id]).sort((a, b) => rank[a] - rank[b])[0];
    if (before === item.importance) return [];
    return [{ item, label: before ? `${before} → ${item.importance}` : "New" }];
  }).sort((a, b) => b.item.published - a.item.published);
}
