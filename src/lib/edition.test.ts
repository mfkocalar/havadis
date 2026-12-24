import { test } from "node:test";
import assert from "node:assert/strict";
import { makeArticle } from "../../test/fixtures/makeArticle.ts";
import { EDITION_SCHEMA_KEY, editionCacheKey, produceEdition } from "./edition.ts";
import { NULL_STORE } from "./state/store.ts";
import { unknownSourceView } from "./ingest/health.ts";
import { parseBudgetLine } from "./budgetLine.ts";
import { SECTION_DISPLAY_ORDER } from "./config/sections.ts";
import { composeFrontPage } from "./pipeline/getFrontPage.ts";
import { unavailableCveStatus } from "./cve/collect.ts";
import type { Article, SectionedFrontPageResult } from "./types.ts";

/** composeFrontPage output with the sources view and the CVE collector status the loader attaches. */
function compose(articles: Article[], now: number) {
  return { ...composeFrontPage(articles, now), archive: [], sources: [unknownSourceView("pin")], cves: unavailableCveStatus(now) };
}

/**
 * Hermetic tests of the pure edition policy (D-05): every call injects a
 * loader, so nothing touches the network or the clock.
 */

const NOW = Date.parse("2026-09-23T12:00:00.000Z");
const HOUR = 3_600_000;

test("an errored load is rejected with its reason", async () => {
  const load = async (): Promise<SectionedFrontPageResult> => ({ status: "error", reason: "boom" });
  await assert.rejects(produceEdition(NOW, load), /edition rejected: boom/);
});

test("a load with zero articles is rejected", async () => {
  const load = async (now: number): Promise<SectionedFrontPageResult> => compose([], now);
  await assert.rejects(produceEdition(NOW, load), /edition rejected: zero articles/);
});

test("the empty fixture variant is the one case where a zero-article load is accepted", async () => {
  const keys = ["HAVADIS_FIXTURE_EDITION", "HAVADIS_FIXTURE_LOCAL", "HAVADIS_FIXTURE_VARIANT"] as const;
  const prev = keys.map((k) => process.env[k]);
  process.env.HAVADIS_FIXTURE_EDITION = "1";
  process.env.HAVADIS_FIXTURE_LOCAL = "1";
  process.env.HAVADIS_FIXTURE_VARIANT = "empty";
  try {
    const edition = await produceEdition(NOW, async (now) => compose([], now));
    assert.equal(edition.articles.length, 0);
  } finally {
    keys.forEach((k, i) => (prev[i] === undefined ? delete process.env[k] : (process.env[k] = prev[i])));
  }
});

test("a partial edition with at least one article is published unchanged", async () => {
  const composed = compose(
    [makeArticle({ publishedAt: new Date(NOW - HOUR).toISOString() })],
    NOW
  );
  const edition = await produceEdition(NOW, async () => composed);
  assert.equal(edition, composed);
  assert.equal(edition.status, "ok");
  assert.ok(edition.articles.length >= 1);
});

test("the loader is called once, with exactly the now it was given", async () => {
  const seen: number[] = [];
  const load = async (now: number): Promise<SectionedFrontPageResult> => {
    seen.push(now);
    return compose([makeArticle({ publishedAt: new Date(NOW).toISOString() })], now);
  };
  await produceEdition(NOW, load);
  assert.deepEqual(seen, [NOW]);
});

/**
 * Fixed article set for the golden and round-trip tests. Titles are chosen
 * against SECTION_KEYWORDS: a CVE id (Vulnerabilities), ransomware, breach
 * and advisory headlines, and a plain policy headline that falls into the
 * Industry/Policy default bucket. Two articles share one URL so dedupe
 * collapses them, and the Vulnerabilities section holds two articles of
 * different tiers so ranking has something to order.
 */
const SHARED_URL = "https://fixture.test/shared-story";

function goldenFixture(): Article[] {
  const at = (hoursAgo: number): string => new Date(NOW - hoursAgo * HOUR).toISOString();
  return [
    makeArticle({
      title: "CVE-2026-1111 allows remote code execution in a router",
      url: "https://fixture.test/vuln-gov",
      source: "Gov Source",
      sourceTier: "Government",
      summary: "A critical flaw is being patched.",
      publishedAt: at(2),
    }),
    makeArticle({
      title: "Researchers describe a new zero-day exploited in a popular browser",
      url: "https://fixture.test/vuln-general",
      source: "General Source",
      sourceTier: "Tech & General",
      summary: "Tracked as CVE-2026-2222 by the vendor.",
      publishedAt: at(1),
    }),
    makeArticle({
      title: "A ransomware crew hits a hospital network",
      url: "https://fixture.test/ransom",
      source: "Research Source",
      sourceTier: "Security Research",
      summary: "Operations were disrupted.",
      publishedAt: at(5),
    }),
    makeArticle({
      title: "Retailer confirms a customer breach",
      url: "https://fixture.test/breach",
      source: "Enterprise Source",
      sourceTier: "Enterprise Security",
      summary: "Notification letters are going out.",
      publishedAt: at(8),
    }),
    makeArticle({
      title: "Agency issues advisory for industrial controllers",
      url: "https://fixture.test/advisory",
      source: "Gov Source",
      sourceTier: "Government",
      summary: "Operators should review their exposure.",
      publishedAt: at(11),
    }),
    makeArticle({
      title: "Parliament debates a new reporting rule",
      url: "https://fixture.test/policy",
      source: "General Source",
      sourceTier: "Tech & General",
      summary: "Lawmakers return next week.",
      publishedAt: at(14),
    }),
    makeArticle({
      title: "Shared story, first outlet",
      url: SHARED_URL,
      source: "Research Source",
      sourceTier: "Security Research",
      summary: "Covered by two outlets.",
      publishedAt: at(18),
    }),
    makeArticle({
      title: "Shared story, second outlet",
      url: SHARED_URL,
      source: "General Source",
      sourceTier: "Tech & General",
      summary: "Covered by two outlets.",
      publishedAt: at(17),
    }),
  ];
}

/** What unstable_cache stores and returns: the edition through JSON. */
function viaJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

test("golden: the cached read path shows the same edition as the existing composition (D-04)", async () => {
  const articles = goldenFixture();
  const direct = compose(structuredClone(articles), NOW);
  const cached = viaJson(
    await produceEdition(NOW, async (now) => compose(structuredClone(articles), now))
  );

  assert.deepStrictEqual(cached, direct);

  const names = cached.sections.map((g) => g.section);
  assert.deepStrictEqual(
    names,
    direct.sections.map((g) => g.section)
  );
  const displayIndex = names.map((n) => SECTION_DISPLAY_ORDER.indexOf(n));
  assert.ok(displayIndex.every((i) => i >= 0), "every section is a known section");
  assert.deepStrictEqual(
    displayIndex,
    [...displayIndex].sort((a, b) => a - b),
    "sections follow SECTION_DISPLAY_ORDER"
  );
  assert.ok(names.length >= 3, "the fixture spreads over at least three sections");

  assert.deepStrictEqual(
    cached.sections.map((g) => g.articles.length),
    direct.sections.map((g) => g.articles.length)
  );
  assert.deepStrictEqual(
    cached.sections.map((g) => g.articles.map((a) => a.url)),
    direct.sections.map((g) => g.articles.map((a) => a.url))
  );
  assert.equal(cached.generatedAt, new Date(NOW).toISOString());
  assert.deepStrictEqual(
    cached.articles,
    cached.sections.flatMap((g) => g.articles)
  );
  assert.equal(cached.articles.filter((a) => a.url === SHARED_URL).length, 1);
});

test("the edition survives a JSON round trip unchanged (D-02)", async () => {
  const articles = goldenFixture();
  const edition = await produceEdition(NOW, async (now) =>
    compose(structuredClone(articles), now)
  );
  assert.deepStrictEqual(viaJson(edition), edition);

  // Negative controls: the same assertion must fail for values JSON cannot carry.
  const withDate = { ...edition, extra: new Date(NOW) };
  assert.throws(() => assert.deepStrictEqual(JSON.parse(JSON.stringify(withDate)), withDate));
  const withMap = { ...edition, extra: new Map([["a", 1]]) };
  assert.throws(() => assert.deepStrictEqual(JSON.parse(JSON.stringify(withMap)), withMap));
});

/**
 * Key sets of the cached edition, per snapshot cache-key version. NEVER edit
 * an existing entry: a shape change adds a new entry under the next version
 * (havadis-snapshot-v5) and bumps EDITION_SCHEMA_KEY in src/lib/edition.ts in
 * the same commit, because Vercel's Data Cache persists across deployments
 * and an unchanged key would serve old-shape JSON to new code.
 */
const PINNED_SHAPES: Record<
  string,
  {
    edition: string[];
    group: string[];
    article: string[];
    source?: string[];
    enrichment?: string[];
    byCve?: string[];
    health?: string[];
    cves?: string[];
  }
> = {
  "havadis-snapshot-v1": {
    edition: ["archive", "articles", "generatedAt", "sections", "status"],
    group: ["articles", "section"],
    article: ["cves", "publishedAt", "section", "source", "sourceTier", "sourceType", "summary", "title", "url"],
  },
  "havadis-snapshot-v2": {
    edition: ["archive", "articles", "generatedAt", "sections", "status"],
    group: ["articles", "section"],
    article: ["cves", "id", "importance", "importanceReason", "publishedAt", "section", "source", "sourceTier", "sourceType", "summary", "title", "url"],
  },
  "havadis-snapshot-v3": {
    edition: ["archive", "articles", "generatedAt", "sections", "sources", "status"],
    group: ["articles", "section"],
    article: ["cves", "id", "importance", "importanceReason", "mentionedCves", "publishedAt", "section", "source", "sourceTier", "sourceType", "summary", "title", "url"],
    source: ["id", "lastNewItemAt", "lastSuccessAt", "nextTryAt", "reason", "status"],
  },
  "havadis-snapshot-v4": {
    edition: ["archive", "articles", "generatedAt", "sections", "sources", "status"],
    group: ["articles", "section"],
    article: ["cves", "id", "importance", "importanceReason", "independentPublishers", "memberIds", "members", "mentionedCves", "publishedAt", "section", "source", "sourceTier", "sourceType", "summary", "title", "url"],
    source: ["id", "lastNewItemAt", "lastSuccessAt", "nextTryAt", "reason", "status"],
  },
  "havadis-snapshot-v5": {
    edition: ["archive", "articles", "enrichment", "generatedAt", "sections", "sources", "status"],
    group: ["articles", "section"],
    article: ["cves", "id", "importance", "importanceReason", "independentPublishers", "memberIds", "members", "mentionedCves", "publishedAt", "section", "source", "sourceTier", "sourceType", "summary", "title", "url", "why"],
    source: ["id", "lastNewItemAt", "lastSuccessAt", "nextTryAt", "reason", "status"],
    enrichment: ["byCve", "health"],
    byCve: ["cvss", "epss", "kev", "ssvc"],
    health: ["epss", "kev", "ssvc"],
  },
  "havadis-snapshot-v8": {
    edition: ["archive", "articles", "bulletins", "enrichment", "generatedAt", "sections", "sources", "status"],
    group: ["articles", "section"],
    article: ["cves", "id", "importance", "importanceReason", "independentPublishers", "memberIds", "members", "mentionedCves", "publishedAt", "section", "source", "sourceTier", "sourceType", "summary", "title", "url", "why"],
    source: ["id", "lastNewItemAt", "lastSuccessAt", "nextTryAt", "reason", "status"],
    enrichment: ["byCve", "health"],
    byCve: ["cvss", "epss", "kev", "ssvc"],
    health: ["epss", "kev", "ssvc"],
  },
  "havadis-snapshot-v9": {
    edition: ["archive", "articles", "bulletins", "changes", "enrichment", "generatedAt", "history", "sections", "sources", "status"],
    group: ["articles", "section"],
    article: ["cves", "id", "importance", "importanceReason", "independentPublishers", "memberIds", "members", "mentionedCves", "publishedAt", "section", "source", "sourceTier", "sourceType", "summary", "title", "url", "why"],
    source: ["id", "lastNewItemAt", "lastSuccessAt", "nextTryAt", "reason", "status"],
    enrichment: ["byCve", "health"],
    byCve: ["cvss", "epss", "kev", "ssvc"],
    health: ["epss", "kev", "ssvc"],
  },
  "havadis-snapshot-v10": {
    edition: ["archive", "articles", "changes", "cves", "enrichment", "generatedAt", "history", "sections", "sources", "status"],
    group: ["articles", "section"],
    article: ["cves", "id", "importance", "importanceReason", "independentPublishers", "memberIds", "members", "mentionedCves", "publishedAt", "section", "source", "sourceTier", "sourceType", "summary", "title", "url", "why"],
    source: ["id", "lastNewItemAt", "lastSuccessAt", "nextTryAt", "reason", "status"],
    enrichment: ["byCve", "health"],
    byCve: ["cvss", "epss", "kev", "ssvc"],
    health: ["epss", "kev", "ssvc"],
    cves: ["counts24h", "days", "failAt", "lastReadAt", "missingDays", "okAt", "skipped", "state", "vendorCount", "vendors", "windowDays"],
  },
  "havadis-snapshot-v11": {
    edition: ["archive", "articles", "changes", "cves", "enrichment", "generatedAt", "history", "sections", "sources", "status"],
    group: ["articles", "section"],
    article: ["cves", "id", "importance", "importanceReason", "independentPublishers", "memberIds", "members", "mentionedCves", "publishedAt", "section", "source", "sourceTier", "sourceType", "summary", "title", "url", "why"],
    source: ["id", "lastNewItemAt", "lastSuccessAt", "nextTryAt", "reason", "status"],
    enrichment: ["byCve", "health"],
    byCve: ["cvss", "epss", "kev", "ssvc"],
    health: ["epss", "kev", "ssvc"],
    cves: ["counts24h", "days", "failAt", "joint24h", "lastReadAt", "missingDays", "okAt", "skipped", "state", "vendorCount", "vendors", "windowDays"],
  },
  "havadis-snapshot-v12": {
    edition: ["archive", "articles", "changes", "cves", "enrichment", "generatedAt", "history", "sections", "sources", "status"],
    group: ["articles", "section"],
    article: ["cves", "id", "importance", "importanceReason", "independentPublishers", "memberIds", "members", "mentionedCves", "publishedAt", "section", "source", "sourceTier", "sourceType", "summary", "title", "url", "why"],
    source: ["id", "lastNewItemAt", "lastSuccessAt", "nextTryAt", "reason", "status"],
    enrichment: ["byCve", "health"],
    byCve: ["cvss", "epss", "kev", "ssvc"],
    health: ["epss", "kev", "ssvc"],
    cves: ["counts24h", "days", "failAt", "joint24h", "lastReadAt", "missingDays", "okAt", "skipped", "state", "vendorCount", "vendors", "windowDays"],
  },
};

test("the edition schema key is v12: history includes brief coverage (Phase 33)", () => {
  assert.equal(EDITION_SCHEMA_KEY, "havadis-snapshot-v12");
});

test("composeFrontPage builds no vendor bulletins: the field left the edition (ADV-01)", () => {
  assert.equal(Object.hasOwn(composeFrontPage([], NOW), "bulletins"), false);
});

test("schema pin: a shape change must ship with a new snapshot key (Pitfall 5)", async () => {
  const pinned = PINNED_SHAPES[EDITION_SCHEMA_KEY];
  assert.ok(pinned, `no pinned shape for ${EDITION_SCHEMA_KEY}: add one when bumping the key`);

  const articles = goldenFixture();
  const edition = await produceEdition(NOW, async (now) =>
    compose(structuredClone(articles), now)
  );
  const keys = (o: object): string[] => Object.keys(o).sort();

  assert.deepStrictEqual(keys(edition), pinned.edition);
  if (pinned.cves) assert.deepStrictEqual(keys(edition.cves), pinned.cves);
  assert.ok(edition.sources.length > 0);
  for (const source of edition.sources) {
    assert.deepStrictEqual(keys(source), pinned.source);
  }
  assert.ok(edition.sections.length > 0);
  for (const group of edition.sections) {
    assert.deepStrictEqual(keys(group), pinned.group);
    assert.ok(group.articles.length > 0);
    for (const article of group.articles) {
      assert.deepStrictEqual(keys(article), pinned.article);
    }
  }
});

/**
 * One budget line per produceEdition call (PLAT-04, D-03): console.info is
 * mocked, so the line is read from the mock's calls.
 */
function budgetLinesOf(info: { mock: { calls: Array<{ arguments: unknown[] }> } }) {
  return info.mock.calls.map((c) => parseBudgetLine(String(c.arguments[0])));
}

test("an ok load logs exactly one edition budget line with the edition's own counts", async (t) => {
  const info = t.mock.method(console, "info", () => {});
  const composed = compose(
    [
      makeArticle({ publishedAt: new Date(NOW - HOUR).toISOString() }),
      makeArticle({ publishedAt: new Date(NOW - 2 * HOUR).toISOString() }),
    ],
    NOW
  );
  const edition = await produceEdition(NOW, async () => composed);

  const lines = budgetLinesOf(info);
  assert.equal(lines.length, 1);
  const line = lines[0];
  assert.ok(line, "the logged line parses");
  assert.equal(line.p, "edition");
  assert.equal(line.ok, 1);
  assert.equal(line.n, edition.articles.length);
  assert.equal(line.bytes, Buffer.byteLength(JSON.stringify(edition), "utf-8"));
  assert.equal(line.rcW, 1);
});

test("an errored load logs one budget line with ok 0 and rcW 0 and still rejects", async (t) => {
  const info = t.mock.method(console, "info", () => {});
  const load = async (): Promise<SectionedFrontPageResult> => ({ status: "error", reason: "boom" });
  await assert.rejects(produceEdition(NOW, load), /edition rejected: boom/);

  const lines = budgetLinesOf(info);
  assert.equal(lines.length, 1);
  assert.equal(lines[0]?.p, "edition");
  assert.equal(lines[0]?.ok, 0);
  assert.equal(lines[0]?.rcW, 0);
});

test("a zero-article load logs one budget line with ok 0 and rcW 0 and still rejects", async (t) => {
  const info = t.mock.method(console, "info", () => {});
  const load = async (now: number): Promise<SectionedFrontPageResult> => compose([], now);
  await assert.rejects(produceEdition(NOW, load), /edition rejected: zero articles/);

  const lines = budgetLinesOf(info);
  assert.equal(lines.length, 1);
  assert.equal(lines[0]?.ok, 0);
  assert.equal(lines[0]?.rcW, 0);
});

test("produceEdition logs the Critical story count as crit, and none for a rejected edition (D-26)", async (t) => {
  const info = t.mock.method(console, "info", () => {});
  const titles = [
    "Botnet takes down regional ISP",
    "Phishing kit targets Okta customers",
    "Kernel bug lets local users escalate",
    "Router firmware ships with default password",
    "Ransomware crew leaks hospital records",
  ];
  const articles = titles.map((title, i) =>
    makeArticle({ title, url: `https://example.com/story-${i}`, publishedAt: new Date(NOW - (i + 1) * HOUR).toISOString() })
  );
  const composed = compose(articles, NOW);
  assert.equal(composed.articles.length, 5);
  composed.articles.slice(0, 2).forEach((a) => {
    a.importance = "critical";
  });
  await produceEdition(NOW, async () => composed);
  const none = compose(articles, NOW);
  await produceEdition(NOW, async () => none);
  await assert.rejects(produceEdition(NOW, async () => ({ status: "error", reason: "boom" })));

  const lines = budgetLinesOf(info);
  assert.equal(lines[0]?.n, 5);
  assert.equal(lines[0]?.crit, 2);
  assert.equal(lines[1]?.crit, 0);
  assert.equal(lines[2]?.ok, 0);
  assert.equal(lines[2]?.crit, undefined);
  assert.equal(String(info.mock.calls[2]?.arguments[0]).includes("crit"), false);
});

test("produceEdition passes its own store to the loader and logs the store's command count as kvCmd", async (t) => {
  const info = t.mock.method(console, "info", () => {});
  const store = { ...NULL_STORE, load: async () => null, save: async () => {}, commands: () => 3, writable: false };
  let seen: unknown;
  await produceEdition(
    NOW,
    async (now, s) => {
      seen = s;
      return compose([makeArticle({ publishedAt: new Date(NOW - HOUR).toISOString() })], now);
    },
    store
  );
  assert.equal(seen, store);
  const lines = budgetLinesOf(info);
  assert.equal(lines.length, 1);
  assert.equal(lines[0]?.kvCmd, 3);
});

test("a loader that throws after the store counted 2 commands logs ok 0 and kvCmd 2", async (t) => {
  const info = t.mock.method(console, "info", () => {});
  let commands = 0;
  const store = { ...NULL_STORE, load: async () => null, save: async () => {}, commands: () => commands, writable: false };
  const load = async (): Promise<SectionedFrontPageResult> => {
    commands = 2;
    throw new Error("kv exploded");
  };
  await assert.rejects(produceEdition(NOW, load, store), /kv exploded/);
  const lines = budgetLinesOf(info);
  assert.equal(lines[0]?.ok, 0);
  assert.equal(lines[0]?.kvCmd, 2);
});

test("with the default store the edition line carries kvCmd 0", async (t) => {
  const info = t.mock.method(console, "info", () => {});
  await produceEdition(NOW, async (now) => compose([makeArticle({ publishedAt: new Date(NOW - HOUR).toISOString() })], now));
  assert.equal(budgetLinesOf(info)[0]?.kvCmd, 0);
});

test("editionCacheKey: production is the bare schema key, every other environment is suffixed (D-09)", () => {
  const table: Array<[Record<string, string | undefined>, string]> = [
    [{ VERCEL_ENV: "production" }, EDITION_SCHEMA_KEY],
    [{ VERCEL_ENV: "preview" }, `${EDITION_SCHEMA_KEY}-preview`],
    [{ VERCEL_ENV: "development" }, `${EDITION_SCHEMA_KEY}-development`],
    [{}, `${EDITION_SCHEMA_KEY}-local`],
  ];
  for (const [env, expected] of table) assert.equal(editionCacheKey(env), expected);
});

test("produceEdition logs hEv and hSt from the edition's changes and history (D-19)", async (t) => {
  const info = t.mock.method(console, "info", () => {});
  const composed = compose([makeArticle({ publishedAt: new Date(NOW - HOUR).toISOString() })], NOW);
  const at = Date.parse(composed.generatedAt);
  const ev = (id: string, when: number) => ({ id, t: "kev" as const, s: id, f: "2026-09-23", at: when });
  const changes = [ev("a", at), ev("b", at), ev("c", at - HOUR)];
  const earlier = new Date(at - 24 * HOUR).toISOString();
  await produceEdition(NOW, async () => ({ ...composed, changes, history: { status: "ok", baselineAt: earlier } }));
  await produceEdition(NOW, async () => ({ ...composed, changes: [], history: { status: "ok", baselineAt: composed.generatedAt } }));
  await produceEdition(NOW, async () => ({ ...composed, changes: [], history: { status: "unavailable", baselineAt: null } }));
  const lines = budgetLinesOf(info);
  assert.deepStrictEqual(lines.map((l) => [l?.hEv, l?.hSt]), [[2, "ok"], [0, "baseline"], [0, "unavailable"]]);
});
