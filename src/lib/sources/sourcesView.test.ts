import { test } from "node:test";
import assert from "node:assert/strict";
import { makeSource } from "../../../test/fixtures/makeArticle.ts";
import { HEALTH_POLICY } from "../ingest/health.ts";
import type { CoverageGap, RemovedSource } from "../config/sourceLog.ts";
import type { ErrorReason, SourceConfig, SourceStatus, SourceView } from "../types.ts";
import {
  ALL_UNKNOWN_SENTENCE,
  CATEGORY_ORDER,
  REASON_LABEL,
  STATUS_ORDER,
  buildSourcesView,
  filterOrCapText,
  formatSourceTime,
  STATUS_DEFINITION,
  introText,
} from "./sourcesView.ts";

const EDITION = "2026-11-17T12:00:00.000Z";
const DAY = 86_400_000;
const ago = (ms: number) => new Date(Date.parse(EDITION) - ms).toISOString();

function view(id: string, status: SourceStatus, extra: Partial<SourceView> = {}): SourceView {
  return { id, status, lastSuccessAt: null, lastNewItemAt: null, reason: null, nextTryAt: null, ...extra };
}

function build(sources: SourceConfig[], views: SourceView[], removed: RemovedSource[] = [], gaps: CoverageGap[] = []) {
  return buildSourcesView({ sources, views, removed, gaps, generatedAt: EDITION });
}

test("counts carry all five keys and sum to the row count", () => {
  const sources = [makeSource(), makeSource(), makeSource(), makeSource(), makeSource()];
  const statuses: SourceStatus[] = ["healthy", "quiet", "backing-off", "degraded", "unknown"];
  const result = build(sources, sources.map((s, i) => view(s.id, statuses[i])));
  assert.deepEqual(Object.keys(result.counts).sort(), [...STATUS_ORDER].sort());
  assert.equal(Object.values(result.counts).reduce((a, b) => a + b, 0), 5);
  assert.deepEqual(result.counts, { healthy: 1, quiet: 1, "backing-off": 1, degraded: 1, unknown: 1 });
  assert.equal(result.allUnknown, false);
});

test("a status with no sources counts 0", () => {
  const s = makeSource();
  assert.equal(build([s], [view(s.id, "healthy")]).counts.degraded, 0);
});

test("allUnknown is true only when every row is unknown; false for a mix and for zero rows", () => {
  const a = makeSource();
  const b = makeSource();
  assert.equal(build([a, b], [view(a.id, "unknown"), view(b.id, "unknown")]).allUnknown, true);
  assert.equal(build([a, b], [view(a.id, "unknown"), view(b.id, "healthy")]).allUnknown, false);
  assert.equal(build([], []).allUnknown, false);
});

test("a registry source with no view is Unknown, never Healthy", () => {
  const a = makeSource();
  const result = build([a], []);
  assert.equal(result.sections[0].rows[0].status, "unknown");
  assert.equal(result.allUnknown, true);
  assert.equal(result.counts.unknown, 1);
});

test("a disabled source gets no row and is not counted in the intro", () => {
  const on = makeSource();
  const off = makeSource({ enabled: false });
  const result = build([on, off], []);
  assert.equal(result.sections.flatMap((s) => s.rows).length, 1);
  assert.equal(result.intro, introText(1));
});

test("intro text carries the source count", () => {
  assert.match(introText(51), /^Havadis reads the public feeds of 51 sources\. /);
});

test("asOf is the short generated time unless every source is unknown", () => {
  const a = makeSource();
  assert.equal(build([a], [view(a.id, "healthy")]).asOf, "Nov 17, 12:00 UTC");
  assert.equal(build([a], []).asOf, null);
});

test("Unknown rows read Not recorded in both time cells, even if times leak in", () => {
  const a = makeSource();
  const row = build([a], [view(a.id, "unknown", { lastSuccessAt: EDITION, lastNewItemAt: EDITION })]).sections[0].rows[0];
  assert.deepEqual(row.lastSuccess, { iso: null, text: "Not recorded" });
  assert.deepEqual(row.lastNewItem, { iso: null, text: "Not recorded" });
});

test("a known source with no item reads None seen, and Not recorded for no success", () => {
  const a = makeSource();
  const row = build([a], [view(a.id, "healthy")]).sections[0].rows[0];
  assert.equal(row.lastNewItem.text, "None seen");
  assert.equal(row.lastSuccess.text, "Not recorded");
  const timed = build([a], [view(a.id, "quiet", { lastSuccessAt: ago(DAY), lastNewItemAt: ago(2 * DAY) })]).sections[0].rows[0];
  assert.equal(timed.lastSuccess.iso, ago(DAY));
  assert.equal(timed.lastSuccess.text, "Nov 16, 12:00 UTC");
});

test("time boundary: exactly 300 days is the short form, 300 days plus one minute is the date", () => {
  assert.equal(formatSourceTime(ago(300 * DAY), EDITION), "Jan 21, 12:00 UTC");
  assert.equal(formatSourceTime(ago(300 * DAY + 60_000), EDITION), "2026-01-21");
  assert.equal(formatSourceTime(ago(2 * 3600_000), EDITION), "Nov 17, 10:00 UTC");
});

test("publisher is hidden when equal to the name after trim and case folding", () => {
  const same = makeSource({ name: "Huntress Blog", publisher: "  huntress blog " });
  const diff = makeSource({ name: "Huntress Blog", publisher: "Huntress" });
  const rows = build([same, diff], []).sections[0].rows;
  const bySource = new Map(rows.map((r) => [r.id, r]));
  assert.equal(bySource.get(same.id)?.publisher, null);
  assert.equal(bySource.get(diff.id)?.publisher, "Huntress");
});

test("filter or cap vocabulary", () => {
  assert.equal(filterOrCapText(makeSource()), "None");
  assert.equal(filterOrCapText(makeSource({ maxItems: 5 })), "Capped at 5 items");
  assert.equal(filterOrCapText(makeSource({ maxItems: 1 })), "Capped at 1 item");
  assert.equal(filterOrCapText(makeSource({ titleInclude: /malware/i })), "Filtered by title");
  assert.equal(
    filterOrCapText(makeSource({ maxItems: 5, titleInclude: /malware/i })),
    "Capped at 5 items. Filtered by title.",
  );
  assert.equal(filterOrCapText(makeSource({ titleExclude: /^Sponsored:/ })), "Filtered by title");
  assert.equal(
    filterOrCapText(makeSource({ maxItems: 5, titleExclude: /^Sponsored:/ })),
    "Capped at 5 items. Filtered by title.",
  );
  assert.equal(
    filterOrCapText(makeSource({ titleInclude: /malware/i, titleExclude: /^Sponsored:/ })),
    "Filtered by title",
  );
});

test("detail line only for backing-off and degraded", () => {
  const sources = (["healthy", "quiet", "unknown"] as const).map(() => makeSource());
  const views = (["healthy", "quiet", "unknown"] as const).map((st, i) =>
    view(sources[i].id, st, { reason: "rate-limited", nextTryAt: new Date(Date.parse(EDITION) + DAY).toISOString() }),
  );
  for (const row of build(sources, views).sections.flatMap((s) => s.rows)) assert.equal(row.detail, null);
});

test("detail line: future retry, past retry, null retry and reason other", () => {
  const a = makeSource();
  const b = makeSource();
  const c = makeSource();
  const d = makeSource();
  const rows = new Map(
    build(
      [a, b, c, d],
      [
        view(a.id, "backing-off", { reason: "rate-limited", nextTryAt: "2026-11-17T12:45:00.000Z" }),
        view(b.id, "degraded", { reason: "server-error", nextTryAt: ago(5 * 60_000) }),
        view(c.id, "backing-off", { reason: "timeout", nextTryAt: null }),
        view(d.id, "backing-off", { reason: "other", nextTryAt: EDITION }),
      ],
    )
      .sections.flatMap((s) => s.rows)
      .map((r) => [r.id, r.detail]),
  );
  assert.equal(rows.get(a.id), "Rate-limited. Next try Nov 17, 12:45 UTC.");
  assert.equal(rows.get(b.id), "Server error. Next try at the next update.");
  assert.equal(rows.get(c.id), "Timed out. Next try at the next update.");
  assert.equal(rows.get(d.id), "Fetch failed. Next try at the next update.");
});

test("a recorded reason outside the fixed five renders Fetch failed", () => {
  const a = makeSource();
  const row = build([a], [view(a.id, "degraded", { reason: "HTTP 403 blocked" as unknown as ErrorReason })]).sections[0].rows[0];
  assert.match(row.detail ?? "", /^Fetch failed\./);
  assert.ok(!(row.detail ?? "").includes("403"));
  assert.equal(REASON_LABEL.other, "Fetch failed");
});

test("rows sort by name then id, never by status or input order", () => {
  const z = makeSource({ id: "z", name: "Zeta" });
  const a2 = makeSource({ id: "b-second", name: "alpha" });
  const a1 = makeSource({ id: "a-first", name: "Alpha" });
  const result = build([z, a2, a1], [view("z", "healthy"), view("b-second", "degraded"), view("a-first", "unknown")]);
  assert.deepEqual(result.sections[0].rows.map((r) => r.id), ["a-first", "b-second", "z"]);
});

test("sections follow CATEGORY_ORDER, empty categories are omitted, labels and slugs are fixed", () => {
  const exec = makeSource({ tier: "Executive News" });
  const gov = makeSource({ tier: "Government" });
  const tech1 = makeSource({ tier: "Tech & General" });
  const tech2 = makeSource({ tier: "Tech & General" });
  const result = build([exec, tech1, gov, tech2], []);
  assert.deepEqual(result.sections.map((s) => s.tier), ["Government", "Tech & General", "Executive News"]);
  assert.deepEqual(result.sections.map((s) => s.slug), ["government", "tech-general", "executive-news"]);
  assert.deepEqual(result.sections.map((s) => s.countLabel), ["1 source", "2 sources", "1 source"]);
  assert.deepEqual([...CATEGORY_ORDER], [
    "Government",
    "Security Research",
    "Enterprise Security",
    "Threat Intelligence",
    "Tech & General",
    "Executive News",
  ]);
});

test("row href is the registry homepage", () => {
  const a = makeSource({ homepage: "https://example.test/home" });
  assert.equal(build([a], []).sections[0].rows[0].href, "https://example.test/home");
});

test("removed sort by date descending then name; gaps by name with fixed labels", () => {
  const removed: RemovedSource[] = [
    { id: "b", name: "Bravo", removedAt: "2026-11-02", reason: "r1" },
    { id: "a", name: "Alpha", removedAt: "2026-11-02", reason: "r2" },
    { id: "c", name: "Charlie", removedAt: "2026-12-01", reason: "r3" },
  ];
  const gaps: CoverageGap[] = [
    { id: "y", name: "Yankee", reason: "volume" },
    { id: "x", name: "Xray", reason: "no-feed" },
  ];
  const result = build([], [], removed, gaps);
  assert.deepEqual(result.removed.map((r) => r.name), ["Charlie", "Alpha", "Bravo"]);
  assert.equal(result.removed[0].date, "2026-12-01");
  assert.deepEqual(result.gaps.map((g) => g.name), ["Xray", "Yankee"]);
  assert.equal(result.gaps[0].reason, "No first-party feed could be verified.");
});

test("the view never carries internal registry keys or a feed url (D-02)", () => {
  const a = makeSource({ url: "https://secret-feed.test/rss.xml", maxItems: 5, titleInclude: /x/ });
  const b = makeSource({ relation: "rewriter", termsCheckedAt: "2026-12-01", titleExclude: /^Sponsored:/ });
  const json = JSON.stringify(build([a, b], [view(a.id, "healthy"), view(b.id, "healthy")]));
  for (const needle of [
    "trustWeight", "priority", "licencePolicy", "redistribution", "secret-feed.test", "rss.xml",
    "rewriter", "relation", "termsCheckedAt", "Sponsored",
  ]) {
    assert.ok(!json.includes(needle), `view leaks ${needle}`);
  }
});

test("the all-Unknown sentence is the fixed copy", () => {
  assert.equal(
    ALL_UNKNOWN_SENTENCE,
    "Health data is not available right now, so every source shows Unknown. The list of sources is complete.",
  );
});

test("the Degraded copy is tied to HEALTH_POLICY: three failures and 72 hours", () => {
  assert.equal(HEALTH_POLICY.degradedFails, 3);
  assert.equal(HEALTH_POLICY.degradedAfterMs, 72 * 60 * 60 * 1000);
  assert.match(STATUS_DEFINITION.degraded, /Three failures/);
  assert.match(STATUS_DEFINITION.degraded, /72 hours/);
});
