"use client";

import { reviewBrief, type BriefItem, type dailyBrief } from "@/lib/briefing";
import type { SortKey } from "@/lib/storyTable";
import { useSyncExternalStore } from "react";
import {
  addMarks,
  addSavedSearch,
  DEFAULT_ADVISORY_FILTERS,
  DEFAULT_PREFS,
  parseAdvisoryFilters,
  followStories,
  parseFollows,
  parseReview,
  parseLabels,
  type Label,
  type Labels,
  parseMarks,
  parsePrefs,
  parseSavedSearches,
  removeSavedSearch,
  toggleMark,
  type AdvisoryFilters,
  type BriefReview,
  type Follows,
  type Marks,
  type ReaderPrefs,
} from "@/lib/readerState";

/**
 * The reader's triage state (view prefs, read marks, flags, saved searches), persisted in
 * localStorage and shared by every client component on the page.
 *
 * One module-level snapshot object is replaced on every change, so
 * `useSyncExternalStore` sees a new reference exactly when something changed.
 * Hydration contract: the server snapshot is the constant `SERVER_STATE`
 * (defaults, nothing marked), and React uses it again for the hydration pass,
 * so the first client render equals the prerendered HTML. The stored state is
 * applied on the re-render straight after.
 *
 * Every storage access is wrapped: private windows, blocked site data or a
 * full quota throw, and the page must keep working with in-memory state.
 * Other tabs stay in sync through the `storage` event.
 */

export type ReaderState = { sort: SortKey; prefs: ReaderPrefs; read: Marks; flags: Marks; follows: Follows; review: BriefReview; labels: Labels; saveFailed: boolean; tableView: boolean; vendors: string[]; savedSearches: readonly string[]; advisoryFilters: AdvisoryFilters };

const KEYS = {
  sort: "havadis:sort:v1",
  tableView: "havadis:table-view:v1",
  vendors: "havadis:vendors:v1",
  prefs: "havadis:prefs:v1",
  read: "havadis:read:v1",
  flags: "havadis:flags:v1",
  follows: "havadis:followed-cves:v1",
  review: "havadis:brief-review:v1",
  labels: "havadis:brief-labels:v1",
  savedSearches: "havadis:saved-searches:v1",
  advisoryFilters: "havadis:advisory-filters:v1",
} as const;

const SERVER_STATE: ReaderState = { sort: "latest", prefs: DEFAULT_PREFS, read: {}, flags: {}, follows: {}, review: parseReview(null), labels: {}, saveFailed: false, tableView: false, vendors: [], savedSearches: [], advisoryFilters: DEFAULT_ADVISORY_FILTERS };

let state: ReaderState | null = null;
const listeners = new Set<() => void>();

function readItem(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeItem(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    if (state) state = { ...state, saveFailed: true };
  }
}

function loadVendors(): string[] {
  try {
    const ids = JSON.parse(readItem(KEYS.vendors) ?? "[]");
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function load(): ReaderState {
  const savedSort = readItem(KEYS.sort);
  const sort = (["latest", "importance", "epss", "cvss"] as const)
    .find(key => JSON.stringify(key) === savedSort);
  const now = Date.now();
  const flags = parseMarks(readItem(KEYS.flags), now);
  return {
    sort: sort ?? "latest",
    tableView: readItem(KEYS.tableView) === "true",
    vendors: loadVendors(),
    prefs: parsePrefs(readItem(KEYS.prefs)),
    read: parseMarks(readItem(KEYS.read), now),
    flags,
    follows: parseFollows(readItem(KEYS.follows), flags),
    review: parseReview(readItem(KEYS.review)),
    labels: parseLabels(readItem(KEYS.labels)),
    saveFailed: false,
    savedSearches: parseSavedSearches(readItem(KEYS.savedSearches)),
    advisoryFilters: parseAdvisoryFilters(readItem(KEYS.advisoryFilters)),
  };
}

function emit() {
  listeners.forEach((listener) => listener());
}

function onStorage(event: StorageEvent) {
  if (event.key === null || Object.values(KEYS).includes(event.key as (typeof KEYS)[keyof typeof KEYS])) {
    state = load();
    emit();
  }
}

function subscribe(onChange: () => void) {
  if (listeners.size === 0) window.addEventListener("storage", onStorage);
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
  };
}

function getSnapshot(): ReaderState {
  state ??= load();
  return state;
}

function getServerSnapshot(): ReaderState {
  return SERVER_STATE;
}

function update(next: Partial<ReaderState>) {
  const current = getSnapshot();
  state = { ...current, ...next };
  if (next.sort) writeItem(KEYS.sort, next.sort);
  if (next.tableView !== undefined) writeItem(KEYS.tableView, next.tableView);
  if (next.vendors) writeItem(KEYS.vendors, next.vendors);
  if (next.prefs) writeItem(KEYS.prefs, next.prefs);
  if (next.read) writeItem(KEYS.read, next.read);
  if (next.follows) writeItem(KEYS.follows, next.follows);
  if (next.labels) writeItem(KEYS.labels, next.labels);
  if (next.review) writeItem(KEYS.review, next.review);
  if (next.flags) writeItem(KEYS.flags, next.flags);
  if (next.savedSearches) writeItem(KEYS.savedSearches, next.savedSearches);
  if (next.advisoryFilters) writeItem(KEYS.advisoryFilters, next.advisoryFilters);
  emit();
}

export function useReaderState(): ReaderState {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

export const readerActions = {
  setSort(sort: SortKey) { update({ sort }); },
  setTableView(tableView: boolean) {
    update({ tableView });
  },
  setVendors(vendors: string[]) {
    update({ vendors });
  },
  setAdvisoryFilters(advisoryFilters: AdvisoryFilters) {
    update({ advisoryFilters });
  },
  setPrefs(patch: Partial<ReaderPrefs>) {
    update({ prefs: { ...getSnapshot().prefs, ...patch } });
  },
  toggleRead(ids: readonly string[]) {
    update({ read: toggleMark(getSnapshot().read, ids, Date.now()) });
  },
  toggleFlag(ids: readonly string[], cves: readonly string[]) {
    const current = getSnapshot();
    const flags = toggleMark(current.flags, ids, Date.now());
    update({ flags, follows: followStories(flags, current.follows, [{ ids, cves }]) });
  },
  rememberFollows(items: readonly BriefItem[]) {
    const current = getSnapshot();
    const follows = followStories(current.flags, current.follows, items);
    if (JSON.stringify(follows) !== JSON.stringify(current.follows)) update({ follows });
  },
  labelFinding(id: string, label: Label) {
    update({ labels: { ...getSnapshot().labels, [id]: { label, at: Date.now() } } });
  },
  reviewBrief(brief: ReturnType<typeof dailyBrief>, displayed: readonly string[], complete: boolean) {
    const current = getSnapshot().review;
    const review = reviewBrief(current, brief, displayed, complete);
    if (current !== review) update({ review });
  },
  markRead(ids: readonly string[]) {
    update({ read: addMarks(getSnapshot().read, ids, Date.now()) });
  },
  saveSearch(query: string) {
    const saved = getSnapshot().savedSearches;
    const next = addSavedSearch(saved, query);
    if (next !== saved) update({ savedSearches: next });
  },
  removeSearch(query: string) {
    update({ savedSearches: removeSavedSearch(getSnapshot().savedSearches, query) });
  },
  /** Resets the filters only; the reader's shortcut setting is not a filter. */
  resetFilters() {
    update({ prefs: { ...DEFAULT_PREFS, keyShortcuts: getSnapshot().prefs.keyShortcuts } });
  },
};
