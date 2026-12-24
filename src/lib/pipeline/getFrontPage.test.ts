import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeArticle } from "../../../test/fixtures/makeArticle.ts";
import type { Article } from "../types.ts";
import { SECTION_DISPLAY_ORDER } from "../config/sections.ts";
import { buildEdition, composeFrontPage, getFrontPage } from "./getFrontPage.ts";
import { unavailableSnapshot } from "../enrichment/enrich.ts";
import { whyText } from "../importance/why.ts";
import { findFeedVariant, toJsonFeed } from "../feeds/buildFeed.ts";
import { NULL_STORE, type Store } from "../state/store.ts";
import { kvCveKey } from "../state/kv.ts";
import { SSVC_MAX_LOOKUPS, SSVC_RECORD_URL_BASE } from "../enrichment/config.ts";
import { cvssUnavailableCount, enrichmentNoticeLines, uniqueCves } from "../enrichment/enrich.ts";
import { cvssMetric, ssvcRecord } from "../../../test/fixtures/enrichmentServer.ts";
import { detectClaim } from "../importance/claims.ts";
import { extractCves } from "./extractCves.ts";
import type { EnrichmentSnapshot } from "../types.ts";

/**
 * Hermetic tests proving the composed pipeline (classify -> cluster ->
 * group/rank) end to end (ROADMAP SC-1). Importing `composeFrontPage`
 * performs no network I/O — this test never touches the live feeds.
 * Fixed `NOW` so results are deterministic; fixtures are full
 * `Article` objects built via the shared makeArticle() builder, with
 * `publishedAt` derived arithmetically from `NOW`.
 * Assertions are on selected fields only, never a whole-object deepEqual
 * on a classified article — Plan 03-03 adds a `cves` field to every
 * classified article, and a whole-object assertion here would break then.
 */

const NOW = Date.parse("2026-09-23T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;

function article(overrides: Partial<Article>): Article {
  return makeArticle({
    title: "Fixture Article",
    url: "https://fixture.test/story",
    source: "Fixture Source",
    sourceTier: "Tech & General",
    publishedAt: new Date(NOW).toISOString(),
    summary: "A fixture summary.",
    ...overrides,
  });
}

test("three outlets give one Breaches story led by the Bleeping Computer copy", () => {
  const bleepingComputer = article({
    title: "Foo Corp confirms data breach",
    url: "https://www.example-news.test/foo-corp-breach",
    source: "Bleeping Computer",
    sourceTier: "Threat Intelligence",
    publishedAt: new Date(NOW - 2 * HOUR).toISOString(),
  });
  const theHackerNews = article({
    title: "Foo Corp breach: what we know",
    url: "http://WWW.example-news.test/foo-corp-breach/?utm_source=rss#top",
    source: "The Hacker News",
    sourceTier: "Threat Intelligence",
    publishedAt: new Date(NOW - 3 * HOUR).toISOString(),
  });
  const techCrunch = article({
    title: "FOO CORP CONFIRMS DATA BREACH!",
    url: "https://techcrunch.test/2026/09/23/foo",
    source: "TechCrunch Security",
    sourceTier: "Tech & General",
    publishedAt: new Date(NOW - 1 * HOUR).toISOString(),
  });

  const result = composeFrontPage([bleepingComputer, theHackerNews, techCrunch], NOW);

  assert.equal(result.articles.length, 1);
  assert.equal(result.articles[0].title, "Foo Corp confirms data breach");
  assert.equal(result.articles[0].section, "Breaches");
  assert.deepEqual(result.articles[0].members.map((m) => m.source), ["The Hacker News", "TechCrunch Security"]);
  assert.equal(result.articles[0].independentPublishers, 2);
  assert.equal(result.sections.length, 1);
  assert.equal(result.sections[0].section, "Breaches");
});

test("the two differently worded headlines are one story", () => {
  const hackerNews = article({
    title: "ShinyHunters Claims FBI Breach, Says It Stole Data on Agents and Job Applicants",
    url: "https://thehackernews.test/shinyhunters-fbi-breach",
    source: "The Hacker News",
  });
  const techCrunch = article({
    title: "Hacking group ShinyHunters claims it breached the FBI, stole agents' and applicants' data",
    url: "https://techcrunch.test/shinyhunters-claims-fbi-breach",
    source: "TechCrunch Security",
  });

  const result = composeFrontPage([hackerNews, techCrunch], NOW);

  assert.equal(result.articles.length, 1);
  assert.equal(result.sections.length, 1);
  assert.equal(result.sections[0].section, "Breaches");
  assert.equal(result.sections[0].articles.length, 1);
  assert.equal(result.articles[0].source, "TechCrunch Security");
  assert.equal(result.articles[0].members.length, 1);
});

test("ten copies from ten outlets log exactly two cap lines with the story id and integers only (T-25-10)", (t) => {
  const title = "Zorbex gateway flaw CVE-2026-48888 exploited in the wild";
  const copies = Array.from({ length: 10 }, (_, i) =>
    article({
      title,
      url: `https://outlet${i}.test/zorbex`,
      source: `Unknown Outlet ${i}`,
      publishedAt: new Date(NOW - (10 - i) * 60_000).toISOString(),
    })
  );
  const warn = t.mock.method(console, "warn", () => {});

  composeFrontPage(copies, NOW);

  const lines = warn.mock.calls.map((c) => String(c.arguments[0]));
  assert.equal(lines.length, 2);
  for (const line of lines) {
    assert.ok(line.startsWith("cluster "));
    const parsed = JSON.parse(line.slice("cluster ".length));
    assert.deepEqual(Object.keys(parsed).sort(), ["cap", "id", "n"]);
    assert.equal(parsed.cap, 1);
    assert.equal(parsed.id.length, 12);
    assert.equal(parsed.n, 8);
    assert.ok(!line.includes("Zorbex") && !line.includes("CVE-"), "no input title in a cap line");
  }
});

test("an empty input array produces the ok variant with empty articles and empty sections", () => {
  const result = composeFrontPage([], NOW);
  assert.equal(result.status, "ok");
  assert.deepEqual(result.articles, []);
  assert.deepEqual(result.sections, []);
});

test("composeFrontPage stamps generatedAt from the injected now, never from the wall clock", () => {
  const expected = "2026-09-23T12:00:00.000Z";
  assert.equal(composeFrontPage([], NOW).generatedAt, expected);
  const one = article({ url: "https://fixture.test/generated-at" });
  assert.equal(composeFrontPage([one], NOW).generatedAt, expected);
});

test("n distinct stories across three sections produce n articles, groups in SECTION_DISPLAY_ORDER, flat articles equal to the groups flattened", () => {
  const vuln = article({
    title: "New CVE-2026-1234 patched in widely-used library",
    url: "https://a.test/vuln-story",
    source: "Source A",
  });
  const ransomware = article({
    title: "Ransomware gang demands ransom from hospital network",
    url: "https://b.test/ransomware-story",
    source: "Source B",
  });
  const industryPolicy = article({
    title: "Quarterly earnings call discusses cloud growth",
    url: "https://c.test/industry-story",
    source: "Source C",
  });

  const result = composeFrontPage([vuln, ransomware, industryPolicy], NOW);

  assert.equal(result.articles.length, 3);
  assert.deepEqual(
    result.sections.map((g) => g.section),
    ["Vulnerabilities", "Ransomware", "Industry/Policy"],
    "expected sections in SECTION_DISPLAY_ORDER, not input order"
  );

  let lastIndex = -1;
  for (const group of result.sections) {
    const index = SECTION_DISPLAY_ORDER.indexOf(group.section);
    assert.ok(index > lastIndex);
    lastIndex = index;
  }

  assert.deepEqual(
    result.articles,
    result.sections.flatMap((g) => g.articles)
  );
});

test("an article with a CVE ID in its summary gets cves through the composed pipeline and lands in Vulnerabilities", () => {
  const withCve = article({
    title: "Emergency patch released",
    url: "https://d.test/cve-story",
    source: "Source D",
    summary: "Addresses cve-2026-4242 in a widely-used library.",
  });

  const result = composeFrontPage([withCve], NOW);

  assert.equal(result.articles.length, 1);
  assert.deepEqual(result.articles[0].cves, ["CVE-2026-4242"]);
  assert.equal(result.articles[0].section, "Vulnerabilities");
});

test("an article with no CVE ID gets an empty cves array through the composed pipeline", () => {
  const noCve = article({
    title: "Quarterly earnings call discusses cloud growth",
    url: "https://e.test/no-cve-story",
    source: "Source E",
  });

  const result = composeFrontPage([noCve], NOW);

  assert.equal(result.articles.length, 1);
  assert.deepEqual(result.articles[0].cves, []);
});

// This test guards a copy contract, not behaviour: the zero-article guard
// branch renders EmptyState (D-29), and that component keeps its fixed copy,
// its /sources link and a lookback sentence built from config, never typed hours.
test("D-29 copy contract: the guard branch renders EmptyState with the lookback copy and a source-status link", () => {
  const pageSource = readFileSync(new URL("../../app/page.tsx", import.meta.url), "utf-8");
  const emptySource = readFileSync(new URL("../../components/EmptyState.tsx", import.meta.url), "utf-8");
  assert.match(pageSource, /<EmptyState/, "page.tsx renders EmptyState in the guard branch");
  assert.match(emptySource, /No stories in the lookback window/);
  assert.match(emptySource, /See source status/);
  assert.match(emptySource, /href="\/sources"/);
  assert.match(emptySource, /lookbackSentence\(\)/);
  assert.doesNotMatch(emptySource, /\d+ hours/, "the hours come from LOOKBACK_HOURS, never typed in the component");
});

const DAY = 24 * HOUR;
const CVE_ID = "CVE-2026-4242";

/** A snapshot for CVE_ID with every provider answering and nothing exploited or scored. */
function knownAbsent(): EnrichmentSnapshot {
  const snap = unavailableSnapshot([CVE_ID]);
  snap.byCve[CVE_ID] = {
    kev: { state: "not-listed" },
    epss: { state: "no-row" },
    ssvc: { state: "not-assessed" },
    cvss: { state: "unscored" },
  };
  return snap;
}

const cveStory = (url: string) =>
  article({ title: `Emergency patch for ${CVE_ID}`, url, source: "Source D", summary: "A fixture summary." });

test("D-16: a CVE alone no longer makes a story High, whether the signals read absent or unavailable", () => {
  for (const enrichment of [knownAbsent(), undefined]) {
    const story = composeFrontPage([cveStory("https://f.test/cve-alone")], NOW, enrichment).articles[0];
    assert.equal(story.importance, "normal");
    assert.equal(story.why, null);
    assert.equal(story.importanceReason, null);
  }
});

test("a CVE listed in KEV 5 days before now is Critical and importanceReason is whyText(why)", () => {
  const enrichment = knownAbsent();
  const added = new Date(NOW - 5 * DAY).toISOString().slice(0, 10);
  enrichment.byCve[CVE_ID].kev = { state: "listed", added, due: "", ransomware: false };
  const story = composeFrontPage([cveStory("https://f.test/kev-recent")], NOW, enrichment).articles[0];
  assert.equal(story.importance, "critical");
  assert.ok(story.why !== null);
  assert.equal(story.importanceReason, whyText(story.why));
  assert.deepEqual(composeFrontPage([cveStory("https://f.test/kev-recent")], NOW, enrichment).enrichment, enrichment);
});

test("IMP-06: every feed item carries the importance and importance_reason of the edition's own story", () => {
  const enrichment = knownAbsent();
  enrichment.byCve[CVE_ID].kev = { state: "listed", added: new Date(NOW - 5 * DAY).toISOString().slice(0, 10), due: "", ransomware: false };
  const edition = composeFrontPage(
    [cveStory("https://f.test/imp06-a"), article({ title: "Quarterly earnings call", url: "https://f.test/imp06-b", source: "Source E" })],
    NOW,
    enrichment
  );
  const feed = JSON.parse(
    toJsonFeed({
      variant: findFeedVariant("all")!,
      articles: edition.articles,
      generatedAt: edition.generatedAt,
      siteUrl: "https://news.example",
      siteName: "Havadis",
      siteDescription: "Desc",
    })
  );
  assert.equal(feed.items.length, edition.articles.length);
  assert.ok(edition.articles.some((a) => a.importance === "critical") && edition.articles.some((a) => a.importance === "normal"));
  for (const a of edition.articles) {
    const item = feed.items.find((i: { id: string }) => i.id === a.id);
    assert.equal(item._havadis.importance, a.importance);
    assert.equal(item._havadis.importance_reason, a.importanceReason);
  }
});

test("IMP-06 empty: no articles, or articles naming no subject CVE, give an ok edition with an empty byCve", async () => {
  const none = composeFrontPage([], NOW);
  assert.equal(none.status, "ok");
  assert.deepEqual(none.enrichment.byCve, {});
  const noCve = composeFrontPage([article({ title: "Quarterly earnings call", url: "https://f.test/no-cve" })], NOW);
  assert.deepEqual(noCve.enrichment.byCve, {});
  assert.equal(noCve.articles[0].importance, "normal");
  const built = await buildEdition([article({ title: "Quarterly earnings call", url: "https://f.test/no-cve-2" })], NOW, NULL_STORE);
  assert.equal(built.status, "ok");
  assert.deepEqual(built.enrichment.byCve, {});
});

test("buildEdition awaits loadSignals: with KV down and the KEV fetch failing, every subject CVE reads unavailable", async () => {
  const fetcher = (async () => new Response("nope", { status: 500 })) as never;
  const built = await buildEdition([cveStory("https://f.test/outage")], NOW, NULL_STORE, { fetcher });
  assert.deepEqual(Object.keys(built.enrichment.byCve), [CVE_ID]);
  assert.equal(built.enrichment.byCve[CVE_ID].kev.state, "unavailable");
  assert.equal(built.articles[0].importance, "normal");
});

/** A news outlet leads and a vendor member of the same cluster says "exploited in attacks" (D-12, D-13). */
function claimCluster(): Article[] {
  return [
    article({
      title: `Widget gateway flaw ${CVE_ID} hits customers`,
      url: "https://f.test/claim-news",
      source: "Bleeping Computer",
      sourceType: "news",
      publishedAt: new Date(NOW - HOUR).toISOString(),
    }),
    article({
      title: `Security advisory for ${CVE_ID}: exploited in attacks`,
      url: "https://f.test/claim-vendor",
      source: "Microsoft Security Blog",
      sourceType: "vendor",
      publishedAt: new Date(NOW - 2 * HOUR).toISOString(),
    }),
  ];
}

test("an authority claim from a vendor member makes its cluster Critical with an attributed sentence (D-12)", () => {
  const stories = composeFrontPage(claimCluster(), NOW, knownAbsent()).articles;
  assert.equal(stories.length, 1);
  assert.equal(stories[0].importance, "critical");
  assert.ok(stories[0].importanceReason?.includes("Microsoft reports exploitation"), String(stories[0].importanceReason));
});

test("D-34: the same authority claim with KEV unavailable is High, never Critical", () => {
  const enrichment = unavailableSnapshot([CVE_ID]);
  enrichment.byCve[CVE_ID] = {
    kev: { state: "unavailable" },
    epss: { state: "no-row" },
    ssvc: { state: "not-assessed" },
    cvss: { state: "unscored" },
  };
  const story = composeFrontPage(claimCluster(), NOW, enrichment).articles[0];
  assert.equal(story.importance, "high");
  // Two outlets cover it, so the corroboration part sits before the unavailable sources (D-35).
  assert.equal(
    story.importanceReason,
    "Microsoft reports exploitation · CVSS not yet scored · 2 independent publishers · KEV data unavailable"
  );
});

/** A store whose one getMany records its keys; the 500 fetcher keeps every network lookup unavailable. */
function spyStore(): { store: Store; calls: string[][] } {
  const calls: string[][] = [];
  const store: Store = {
    ...NULL_STORE,
    getMany: async (keys: string[]) => {
      calls.push(keys);
      return null;
    },
  };
  return { store, calls };
}
const fetcher500 = (async () => new Response("nope", { status: 500 })) as never;

/** One news roundup naming `ids` in its title. */
const roundup = (ids: string[]): Article =>
  article({ title: `Patch roundup: ${ids.join(" ")}`, url: "https://f.test/roundup", source: "Roundup Daily", sourceType: "news" });

const cveRange = (from: number, count: number): string[] =>
  Array.from({ length: count }, (_, i) => `CVE-2026-${from + i}`);

test("ENR-16: a 150-CVE roundup first no longer starves five claim stories of their lookups; article order would", async () => {
  const roundupIds = cveRange(20000, 150);
  const claimIds = cveRange(30000, 5);
  const claims = claimIds.map((id, i) =>
    article({
      title: `Security advisory for ${id}: exploited in attacks`,
      url: `https://vendor-${i}.test/advisory-${id}`,
      source: `Vendor ${i}`,
      sourceType: "vendor",
    })
  );
  for (const c of claims) assert.notEqual(detectClaim(c), null, c.title);
  const articles = [roundup(roundupIds), ...claims];
  const articleOrder = uniqueCves(articles.map((a) => ({ cves: extractCves(a) }))).slice(0, SSVC_MAX_LOOKUPS);
  assert.equal(articleOrder.filter((id) => claimIds.includes(id)).length, 0);

  const { store, calls } = spyStore();
  await buildEdition(articles, NOW, store, { fetcher: fetcher500 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].length, 5 + SSVC_MAX_LOOKUPS);
  for (const id of claimIds) assert.ok(calls[0].includes(kvCveKey(id)), id);
});

test("ENR-18: ten outlets on one subject CVE through buildEdition log the cluster cap lines once", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const outlets = Array.from({ length: 10 }, (_, i) =>
    article({
      title: "Nexora relay flaw CVE-2026-48888 exploited",
      url: `https://cap-outlet-${i}.test/nexora-relay-flaw`,
      source: `Cap Outlet ${i}`,
      publishedAt: new Date(NOW - (20 - i) * 60_000).toISOString(),
    })
  );
  await buildEdition(outlets, NOW, NULL_STORE, { fetcher: fetcher500 });
  const capLines = warn.mock.calls.filter((c) => String(c.arguments[0]).startsWith("cluster "));
  assert.equal(capLines.length, 2);
});

test("ENR-15 boundary: exactly 100 distinct CVEs are all looked up; with 101 only the one ranked last is not", async () => {
  for (const [count, absent] of [[100, null], [101, "CVE-2026-20100"]] as const) {
    const ids = cveRange(20000, count);
    const { store, calls } = spyStore();
    await buildEdition([roundup(ids)], NOW, store, { fetcher: fetcher500 });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].length, 5 + SSVC_MAX_LOOKUPS);
    for (const id of ids) assert.equal(calls[0].includes(kvCveKey(id)), id !== absent, id);
  }
});

test("ENR-17: a 150-CVE edition keeps the 50 past the cap unavailable and the notice states the exact count", async () => {
  const ids = cveRange(20000, 150);
  const recordFetcher = (async (url: string) =>
    url.startsWith(`${SSVC_RECORD_URL_BASE}/`)
      ? new Response(
          JSON.stringify(ssvcRecord(url.slice(SSVC_RECORD_URL_BASE.length + 1), "poc", { cna: [cvssMetric("cvssV3_1", "3.1", 7.5)] })),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      : new Response("nope", { status: 500 })) as never;
  const built = await buildEdition([roundup(ids)], NOW, NULL_STORE, { fetcher: recordFetcher });
  const { byCve, health } = built.enrichment;
  assert.equal(Object.keys(byCve).length, 150);
  assert.equal(ids.filter((id) => byCve[id].ssvc.state !== "unavailable").length, SSVC_MAX_LOOKUPS);
  for (const id of ids.slice(SSVC_MAX_LOOKUPS)) {
    assert.equal(byCve[id].ssvc.state, "unavailable", id);
    assert.equal(byCve[id].cvss.state, "unavailable", id);
  }
  const lines = enrichmentNoticeLines(health, cvssUnavailableCount(built.articles, byCve), Object.keys(byCve).length);
  assert.ok(
    lines.includes(
      "50 of 150 CVEs were not looked up because of the lookup limit; SSVC and CVSS are unavailable for them."
    ),
    lines.join(" | ")
  );
  assert.equal(lines.filter((l) => l.startsWith("CISA SSVC unavailable for some") || l.startsWith("CVSS unavailable for some")).length, 0);
});

test("a production-path edition with no store carries an unavailable CVE status and makes no collector request (CVE-07)", async (t) => {
  const urls: string[] = [];
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    urls.push(String(input instanceof Request ? input.url : input));
    throw new Error("offline");
  });
  const result = await getFrontPage(Date.parse("2026-12-23T15:25:00Z"), NULL_STORE);
  assert.ok(result.status === "ok");
  assert.equal(result.cves.state, "unavailable");
  assert.equal(result.cves.vendorCount, 0);
  assert.deepEqual(urls.filter((u) => /cvelist|CVEProject/i.test(u)), []);
});
