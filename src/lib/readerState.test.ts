import { test } from "node:test";
import assert from "node:assert/strict";
import {
  labelExport,
  parseLabels,
  addMarks,
  addSavedSearch,
  countVisible,
  DEFAULT_ADVISORY_FILTERS,
  DEFAULT_PREFS,
  hasArticleFilters,
  isArticleVisible,
  isMarked,
  matchesImportanceFilter,
  MARK_RETENTION_MS,
  MAX_SAVED_SEARCHES,
  MAX_SAVED_SEARCH_LENGTH,
  meetsImportance,
  parseAdvisoryFilters,
  parseMarks,
  parsePrefs,
  parseSavedSearches,
  removeSavedSearch,
  searchKey,
  toggleMark,
  type ArticleMeta,
} from "./readerState.ts";

/**
 * Unit tests for readerState.ts: storage parsing is defensive (localStorage is
 * user-editable and may hold a stale schema), and visibility combines every
 * filter with AND.
 */

const NOW = 1_800_000_000_000;

test("parsePrefs returns defaults for missing, malformed or non-object input", () => {
  assert.deepEqual(parsePrefs(null), DEFAULT_PREFS);
  assert.deepEqual(parsePrefs("{not json"), DEFAULT_PREFS);
  assert.deepEqual(parsePrefs("42"), DEFAULT_PREFS);
});

test("saved searches preserve spelling and share the case-insensitive search key", () => {
  const initial = ["Kubernetes"];
  assert.equal(searchKey("  Kubernetes  "), "kubernetes");
  assert.strictEqual(addSavedSearch(initial, "  KUBERNETES  "), initial);
  assert.strictEqual(addSavedSearch(initial, "  "), initial);
  assert.strictEqual(addSavedSearch(initial, "x".repeat(MAX_SAVED_SEARCH_LENGTH + 1)), initial);
  assert.deepEqual(addSavedSearch(initial, "  Linux  "), ["Kubernetes", "Linux"]);
  assert.deepEqual(removeSavedSearch(initial, " kubernetes "), []);
  assert.deepEqual(initial, ["Kubernetes"]);
});

test("saved search parsing rejects invalid storage and keeps a bounded, ordered list", () => {
  for (const raw of [null, "invalid JSON", '{"term":"Linux"}', "false"]) {
    assert.deepEqual(parseSavedSearches(raw), []);
  }
  const full = Array.from({ length: MAX_SAVED_SEARCHES }, (_, index) => `Term ${index}`);
  const raw = JSON.stringify([null, {}, 42, " ", "x".repeat(MAX_SAVED_SEARCH_LENGTH + 1), " Term 0 ", "term 0", ...full.slice(1), "extra"]);
  assert.deepEqual(parseSavedSearches(raw), full);
  assert.strictEqual(addSavedSearch(full, "extra"), full);
});

test("parsePrefs keeps keyboard shortcuts on unless explicitly turned off", () => {
  assert.equal(parsePrefs(JSON.stringify({})).keyShortcuts, true);
  assert.equal(parsePrefs(JSON.stringify({ keyShortcuts: "no" })).keyShortcuts, true);
  assert.equal(parsePrefs(JSON.stringify({ keyShortcuts: false })).keyShortcuts, false);
});

test("parsePrefs keeps valid fields and drops unknown sections and values", () => {
  const prefs = parsePrefs(
    JSON.stringify({ sections: ["Breaches", "Nope", "Breaches", 3], minImportance: "critical", unreadOnly: true, flaggedOnly: "yes" }),
  );
  assert.deepEqual(prefs, {
    sections: ["Breaches"],
    minImportance: "critical",
    unreadOnly: true,
    flaggedOnly: false,
    keyShortcuts: true,
  });
  assert.equal(parsePrefs(JSON.stringify({ minImportance: "urgent" })).minImportance, "all");
});

test("stored High+ falls back to All without clearing other preferences", () => {
  const legacy = parsePrefs(JSON.stringify({ minImportance: "high", flaggedOnly: true }));
  assert.equal(legacy.minImportance, "all");
  assert.equal(legacy.flaggedOnly, true);
  assert.equal(parsePrefs(JSON.stringify({ minImportance: "high-only" })).minImportance, "high-only");
});

test("parseMarks drops malformed and expired entries", () => {
  const raw = JSON.stringify({ a: NOW - 1000, b: NOW - MARK_RETENTION_MS, c: "x", d: null });
  assert.deepEqual(parseMarks(raw, NOW), { a: NOW - 1000 });
  assert.deepEqual(parseMarks("[1,2]", NOW), {});
  assert.deepEqual(parseMarks("oops", NOW), {});
});

test("toggleMark adds then removes without mutating its input", () => {
  const empty = {};
  const on = toggleMark(empty, ["x"], NOW);
  assert.deepEqual(on, { x: NOW });
  assert.deepEqual(empty, {});
  assert.deepEqual(toggleMark(on, ["x"], NOW), {});
});

test("toggleMark adds under the story id, clears under every member id (D-21, D-07)", () => {
  const T = NOW - 1000;
  assert.deepEqual(toggleMark({}, ["s", "a"], NOW), { s: NOW });
  assert.deepEqual(toggleMark({ a: T }, ["s", "a"], NOW), {}, "a legacy mark is cleared");
  assert.deepEqual(toggleMark({ s: T, a: T, x: T }, ["s", "a"], NOW), { x: T });
});

test("isMarked matches the story id or any member id (D-21)", () => {
  assert.equal(isMarked({}, ["s", "a"]), false);
  assert.equal(isMarked({ a: NOW }, ["s", "a"]), true, "a legacy member mark");
  assert.equal(isMarked({ s: NOW }, ["s", "a"]), true);
  assert.equal(isMarked({ x: NOW }, []), false);
});

test("addMarks keeps existing timestamps", () => {
  assert.deepEqual(addMarks({ a: 1 }, ["a", "b"], NOW), { a: 1, b: NOW });
});

test("High and Critical are exact, and All allows every band", () => {
  const bands = ["normal", "high", "critical"] as const;
  assert.deepEqual(bands.filter((band) => matchesImportanceFilter(band, "all")), bands);
  assert.deepEqual(bands.filter((band) => matchesImportanceFilter(band, "high-only")), ["high"]);
  assert.deepEqual(bands.filter((band) => matchesImportanceFilter(band, "critical")), ["critical"]);
});

test("the High feed still includes Critical", () => {
  assert.equal(meetsImportance("normal", "high"), false);
  assert.equal(meetsImportance("high", "high"), true);
  assert.equal(meetsImportance("critical", "high"), true);
});

test("visibility ANDs importance, unread-only and flagged-only", () => {
  const a: ArticleMeta = { id: "a", ids: ["a"], importance: "critical" };
  const prefs = { ...DEFAULT_PREFS, minImportance: "critical" as const, unreadOnly: true, flaggedOnly: true };
  assert.equal(isArticleVisible(a, prefs, {}, { a: NOW }), true);
  assert.equal(isArticleVisible(a, prefs, { a: NOW }, { a: NOW }), false, "read is hidden by unread-only");
  assert.equal(isArticleVisible(a, prefs, {}, {}), false, "unflagged is hidden by flagged-only");
  assert.equal(isArticleVisible({ ids: ["a"], importance: "normal" }, prefs, {}, { a: NOW }), false);
});

test("filters treat any member mark as the story's mark (D-21)", () => {
  const story: ArticleMeta = { id: "s", ids: ["s", "a"], importance: "critical" };
  const unread = { ...DEFAULT_PREFS, unreadOnly: true };
  const flagged = { ...DEFAULT_PREFS, flaggedOnly: true };
  assert.equal(isArticleVisible(story, unread, { a: NOW }, {}), false);
  assert.equal(isArticleVisible(story, flagged, {}, { a: NOW }), true);
  assert.equal(isArticleVisible(story, flagged, {}, {}), false);
  assert.equal(countVisible([story], unread, { a: NOW }, {}), 0);
});

test("countVisible and hasArticleFilters", () => {
  const list: ArticleMeta[] = [
    { id: "a", ids: ["a"], importance: "critical" },
    { id: "b", ids: ["b"], importance: "high" },
    { id: "c", ids: ["c"], importance: "normal" },
  ];
  assert.equal(countVisible(list, DEFAULT_PREFS, {}, {}), 3);
  assert.equal(countVisible(list, { ...DEFAULT_PREFS, minImportance: "high-only" }, {}, {}), 1);
  assert.equal(hasArticleFilters(DEFAULT_PREFS), false);
  assert.equal(hasArticleFilters({ ...DEFAULT_PREFS, sections: ["Breaches"] }), false, "sections alone are not article filters");
  assert.equal(hasArticleFilters({ ...DEFAULT_PREFS, unreadOnly: true }), true);
});

test("parseAdvisoryFilters: strict record, anything else is the defaults (T-32-21)", () => {
  const on = { window: "24h", cvss: "9", kev: true, epss: "10", own: true };
  assert.deepEqual(DEFAULT_ADVISORY_FILTERS, { window: 7, cvss: "any", kev: false, epss: "any", own: false });
  assert.deepEqual(parseAdvisoryFilters(JSON.stringify(on)), on);
  assert.deepEqual(parseAdvisoryFilters(JSON.stringify({ ...on, window: 31 })), { ...on, window: 31 });
  for (const raw of [null, "x", "42", "null", "[]", '{"window":7}', JSON.stringify({ ...on, extra: 1 })]) {
    assert.deepEqual(parseAdvisoryFilters(raw), DEFAULT_ADVISORY_FILTERS, String(raw));
  }
  for (const bad of [{ window: 0 }, { window: 32 }, { window: 2.5 }, { window: "7d" }, { cvss: "8" }, { kev: "yes" }, { epss: 10 }, { own: 1 }]) {
    assert.deepEqual(parseAdvisoryFilters(JSON.stringify({ ...DEFAULT_ADVISORY_FILTERS, ...bad })), DEFAULT_ADVISORY_FILTERS, JSON.stringify(bad));
  }
});

test("brief labels round trip by event ID, replace a decision and count uncertain", () => {
  const id = "a".repeat(16);
  const two = "b".repeat(16);
  const labels = parseLabels(JSON.stringify({ [id]: { label: "relevant", at: 100 }, [two]: { label: "uncertain", at: 200 } }));
  assert.equal(labelExport(labels).counts.relevant, 1);
  const changed = labelExport({ ...labels, [id]: { label: "irrelevant", at: 300 } });
  assert.equal(changed.version, 1);
  assert.deepEqual(changed.counts, { relevant: 0, irrelevant: 1, uncertain: 1, total: 2 });
  assert.deepEqual(changed.decisions[0], { id, label: "irrelevant", at: 300 });
  assert.deepEqual(parseLabels(JSON.stringify(labels)), labels);
});

test("invalid labels cannot enter the export and empty exports have no percentage", () => {
  for (const raw of ["{", null, "[]", '{"bad":{"label":"relevant","at":1}}',
    '{"aaaaaaaaaaaaaaaa":{"label":"other","at":1}}', '{"aaaaaaaaaaaaaaaa":{"label":"relevant","at":-1}}']) {
    assert.deepEqual(labelExport(parseLabels(raw)), {
      version: 1, decisions: [], counts: { relevant: 0, irrelevant: 0, uncertain: 0, total: 0 },
    });
  }
});
