import type { SourceConfig } from "../types.ts";

export const GROUP_COUNT = 5;
export const groupKey = (group: number) => `collector/v2/group-${group}.json`;

// Spread the fast tiers evenly across minutes. Registry changes can move a
// source, so both sides use the same registry and the reader checks coverage.
export function groupSources(sources: readonly SourceConfig[], group: number) {
  return sources.filter(s => s.enabled)
    .sort((a, b) => a.pollTier === b.pollTier ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.pollTier < b.pollTier ? -1 : 1)
    .filter((_, i) => i % GROUP_COUNT === group);
}
