import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { applySourceWindow } from "./applySourceWindow.ts";
import { composeFrontPage } from "./getFrontPage.ts";
import { LOOKBACK_HOURS, SOURCE_TYPES } from "../config/sourceTypes.ts";
import { makeArticle, makeSource } from "../../../test/fixtures/makeArticle.ts";
import type { Article, SourceConfig } from "../types.ts";

/**
 * Tests for applySourceWindow (SRC-04, D-05, PLAT-03).
 */

const NOW = Date.parse("2026-09-23T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;

function hoursAgo(h: number): string {
  return new Date(NOW - h * HOUR).toISOString();
}

function articleFor(source: SourceConfig, publishedAt: string, title: string): Article {
  return makeArticle({
    title,
    url: `https://fixture.test/${title.replace(/\s+/g, "-").toLowerCase()}`,
    source: source.name,
    sourceTier: source.tier,
    sourceType: source.sourceType,
    publishedAt,
  });
}

test("a 48h-old cert item reaches the composed front page and a 48h-old news item does not", () => {
  const certSrc = makeSource({
    id: "cert-src",
    name: "Cert Src",
    tier: "Government",
    sourceType: "cert",
  });
  const newsSrc = makeSource({ id: "news-src", name: "News Src", sourceType: "news" });
  const certArticle = articleFor(certSrc, hoursAgo(48), "Cert advisory");
  const newsArticle = articleFor(newsSrc, hoursAgo(48), "News story");

  const result = composeFrontPage(
    [
      ...applySourceWindow([certArticle], certSrc, NOW),
      ...applySourceWindow([newsArticle], newsSrc, NOW),
    ],
    NOW
  );
  const urls = result.articles.map((a) => a.url);
  assert.ok(urls.includes(certArticle.url), "48h-old cert item must survive");
  assert.ok(!urls.includes(newsArticle.url), "48h-old news item must be dropped");
});

for (const type of SOURCE_TYPES) {
  test(`window band for sourceType ${type}`, () => {
    const source = makeSource({ sourceType: type });
    const fresh = articleFor(source, hoursAgo(1), `fresh ${type}`);
    const ancient = articleFor(source, hoursAgo(200), `ancient ${type}`);
    const mid = articleFor(source, hoursAgo(48), `mid ${type}`);
    const kept = applySourceWindow([fresh, ancient, mid], source, NOW);
    assert.ok(kept.includes(fresh));
    assert.ok(!kept.includes(ancient));
    assert.equal(kept.includes(mid), LOOKBACK_HOURS[type] > 48);
  });
}

test("applySourceWindow never reads the wall clock", () => {
  const source = makeSource({ sourceType: "cert" });
  const articles = [articleFor(source, hoursAgo(1), "a"), articleFor(source, hoursAgo(100), "b")];
  const spy = mock.method(Date, "now", () => {
    throw new Error("Date.now must not be called");
  });
  try {
    applySourceWindow(articles, source, NOW);
    assert.equal(spy.mock.callCount(), 0);
  } finally {
    spy.mock.restore();
  }
});

// ---- maxItems cap (D-07, T-05-12) ----

function eightInWindow(source: SourceConfig): Article[] {
  // Hours ago 1..8, deliberately shuffled so input order is not newest-first.
  return [5, 2, 8, 1, 6, 3, 7, 4].map((h) => articleFor(source, hoursAgo(h), `cap story ${h}h`));
}

for (const k of [1, 2, 5]) {
  test(`maxItems ${k} keeps exactly the ${k} newest in-window articles`, () => {
    const source = makeSource({ sourceType: "news", maxItems: k });
    const input = eightInWindow(source);
    const kept = applySourceWindow(input, source, NOW);
    assert.equal(kept.length, k);
    const expected = new Set(
      [...input]
        .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
        .slice(0, k)
        .map((a) => a.url)
    );
    assert.deepEqual(new Set(kept.map((a) => a.url)), expected);
  });
}

test("maxItems larger than the in-window count returns every in-window article", () => {
  const source = makeSource({ sourceType: "news", maxItems: 50 });
  assert.equal(applySourceWindow(eightInWindow(source), source, NOW).length, 8);
});

test("out-of-window stragglers never use up the cap (lookback runs before the cap)", () => {
  const source = makeSource({ sourceType: "news", maxItems: 3 });
  const inWindow = [1, 2, 3].map((h) => articleFor(source, hoursAgo(h), `in ${h}h`));
  const stale = [30, 40, 50, 60, 70].map((h) => articleFor(source, hoursAgo(h), `stale ${h}h`));
  const kept = applySourceWindow([...stale, ...inWindow], source, NOW);
  assert.deepEqual(new Set(kept.map((a) => a.url)), new Set(inWindow.map((a) => a.url)));
});

test("applySourceWindow does not mutate its input array", () => {
  const source = makeSource({ sourceType: "news", maxItems: 2 });
  const input = eightInWindow(source);
  const before = input.map((a) => a.url);
  applySourceWindow(input, source, NOW);
  assert.deepEqual(input.map((a) => a.url), before);
});

test("a maxItems that is not a positive integer applies no cap and does not throw", () => {
  for (const bad of [0, -1, 2.5]) {
    const source = makeSource({ sourceType: "news", maxItems: bad });
    assert.equal(applySourceWindow(eightInWindow(source), source, NOW).length, 8, `maxItems ${bad}`);
  }
});

// ---- titleInclude (Phase 7.1 D-14) ----

const INCLUDE = /^.*?\b(?:malware|ransomware)\b/i;

test("a source without titleInclude keeps non-matching titles, exactly as before", () => {
  const source = makeSource({ sourceType: "news" });
  const input = [articleFor(source, hoursAgo(1), "Weekly digest"), articleFor(source, hoursAgo(2), "Malware found")];
  assert.deepEqual(applySourceWindow(input, source, NOW), input);
});

test("with titleInclude set, articles whose title does not match are dropped", () => {
  const source = makeSource({ sourceType: "news", titleInclude: INCLUDE });
  const match = articleFor(source, hoursAgo(1), "New Malware Campaign");
  const other = articleFor(source, hoursAgo(1), "Our Partner Webinar");
  assert.deepEqual(applySourceWindow([other, match], source, NOW), [match]);
});

test("the title include runs before the cap: 4 of 8 in-window items match, maxItems 3 keeps the 3 newest matching", () => {
  const source = makeSource({ sourceType: "news", maxItems: 3, titleInclude: INCLUDE });
  // Newest first by hours ago: the 4 newest items do not match, so a cap-first order would keep none.
  const nonMatching = [1, 2, 3, 4].map((h) => articleFor(source, hoursAgo(h), `Product update ${h}h`));
  const matching = [5, 6, 7, 8].map((h) => articleFor(source, hoursAgo(h), `Ransomware report ${h}h`));
  const kept = applySourceWindow([...nonMatching, ...matching], source, NOW);
  assert.deepEqual(
    kept.map((a) => a.url),
    matching.slice(0, 3).map((a) => a.url)
  );
});

test("the title include and the lookback both apply", () => {
  const source = makeSource({ sourceType: "news", titleInclude: INCLUDE });
  const fresh = articleFor(source, hoursAgo(1), "Fresh malware story");
  const oldMatch = articleFor(source, hoursAgo(200), "Old malware story");
  const freshOther = articleFor(source, hoursAgo(1), "Fresh product story");
  assert.deepEqual(applySourceWindow([oldMatch, freshOther, fresh], source, NOW), [fresh]);
});

// ---- titleExclude (Phase 24 D-07) ----

const EXCLUDE = /^Sponsored:/;

test("without titleExclude every in-window title is kept", () => {
  const source = makeSource({ sourceType: "news" });
  const input = [articleFor(source, hoursAgo(1), "Sponsored: ad"), articleFor(source, hoursAgo(2), "Real story")];
  assert.deepEqual(applySourceWindow(input, source, NOW), input);
});

test("titleExclude drops only matching titles and keeps the rest in input order", () => {
  const source = makeSource({ sourceType: "news", titleExclude: EXCLUDE });
  const a = articleFor(source, hoursAgo(3), "Story A");
  const ad = articleFor(source, hoursAgo(1), "Sponsored: ad");
  const b = articleFor(source, hoursAgo(2), "Story B");
  assert.deepEqual(applySourceWindow([a, ad, b], source, NOW), [a, b]);
});

test("the cap counts only items titleExclude kept", () => {
  const source = makeSource({ sourceType: "news", maxItems: 2, titleExclude: EXCLUDE });
  const ads = [1, 2].map((h) => articleFor(source, hoursAgo(h), `Sponsored: ad ${h}`));
  const real = [3, 4, 5].map((h) => articleFor(source, hoursAgo(h), `Story ${h}`));
  assert.deepEqual(applySourceWindow([...ads, ...real], source, NOW), real.slice(0, 2));
});

test("the cap keeps the first of a same-timestamp tie in input order after titleExclude", () => {
  const source = makeSource({ sourceType: "news", maxItems: 2, titleExclude: EXCLUDE });
  const at = hoursAgo(1);
  const input = [
    articleFor(source, at, "Tie one"),
    articleFor(source, at, "Sponsored: ad"),
    articleFor(source, at, "Tie two"),
    articleFor(source, at, "Tie three"),
  ];
  assert.deepEqual(applySourceWindow(input, source, NOW).map((a) => a.title), ["Tie one", "Tie two"]);
});

test("a title matching both titleInclude and titleExclude is dropped: the exclude wins", () => {
  const source = makeSource({ sourceType: "news", titleInclude: /^Sponsored:/, titleExclude: /^Sponsored: Ad/ });
  const keep = articleFor(source, hoursAgo(1), "Sponsored: Interview");
  const drop = articleFor(source, hoursAgo(1), "Sponsored: Ad block");
  assert.deepEqual(applySourceWindow([drop, keep], source, NOW), [keep]);
});

test("titleExclude on no input, or on a batch it excludes entirely, gives []", () => {
  const source = makeSource({ sourceType: "news", titleExclude: EXCLUDE });
  assert.deepEqual(applySourceWindow([], source, NOW), []);
  assert.deepEqual(applySourceWindow([articleFor(source, hoursAgo(1), "Sponsored: a")], source, NOW), []);
});
