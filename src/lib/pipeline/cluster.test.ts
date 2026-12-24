import { test } from "node:test";
import assert from "node:assert/strict";
import { makeArticle } from "../../../test/fixtures/makeArticle.ts";
import type { Article, ClassifiedArticle } from "../types.ts";
import { GOLDEN_CASES, goldenArticles } from "../../../test/fixtures/golden/golden.ts";
import { canonicalizeUrl } from "./canonicalizeUrl.ts";
import { clusterStories } from "./cluster.ts";
import { matches, toMatchSide } from "./clusterRules.ts";
import { extractCves } from "./extractCves.ts";
import { articleId, storyId } from "./storyId.ts";

/**
 * Hermetic fixture tests for clusterStories() (DUP-01, DUP-02, DUP-03,
 * SRC-17). Fixtures are full ClassifiedArticle objects built via the shared
 * makeArticle() builder, with fixed ISO timestamps and `.test` hostnames only:
 * no clock, no network.
 */

const NOW = Date.parse("2026-09-23T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const at = (hoursAgo: number): string => new Date(NOW - hoursAgo * HOUR).toISOString();

function article(overrides: Partial<ClassifiedArticle>): ClassifiedArticle {
  const base: Article = makeArticle(overrides);
  return {
    section: "Breaches",
    importance: "normal",
    importanceReason: null,
    id: storyId(base.url),
    cves: extractCves(base),
    ...base,
    ...overrides,
  };
}

function fooCorp(): ClassifiedArticle[] {
  return [
    article({
      title: "Foo Corp confirms data breach",
      url: "https://www.example-news.test/foo-corp-breach",
      source: "Bleeping Computer",
      publishedAt: at(2),
    }),
    article({
      title: "Foo Corp breach: what we know",
      url: "http://WWW.example-news.test/foo-corp-breach/?utm_source=rss#top",
      source: "The Hacker News",
      publishedAt: at(3),
    }),
    article({
      title: "FOO CORP CONFIRMS DATA BREACH!",
      url: "https://techcrunch.test/2026/09/23/foo",
      source: "TechCrunch Security",
      publishedAt: at(1),
    }),
  ];
}

test("Foo Corp, three outlets: one story, Bleeping Computer leads, rewriter not counted", () => {
  const input = fooCorp();
  const { stories } = clusterStories(input, NOW);
  assert.equal(stories.length, 1);
  const s = stories[0];
  assert.equal(s.title, "Foo Corp confirms data breach");
  assert.equal(s.source, "Bleeping Computer");
  assert.deepEqual(
    s.members.map((m) => m.source),
    ["The Hacker News", "TechCrunch Security"],
  );
  assert.equal(s.independentPublishers, 2);
  assert.equal(s.id, storyId(input[1].url), "id is the story id of the earliest copy");
  assert.equal(s.id, storyId(input[0].url), "the earliest copy shares the canonical URL with the lead");
});

test("the two ShinyHunters headlines are one story led by TechCrunch Security", () => {
  const hackerNews = article({
    title: "ShinyHunters Claims FBI Breach, Says It Stole Data on Agents and Job Applicants",
    url: "https://thehackernews.test/shinyhunters-fbi-breach",
    source: "The Hacker News",
    publishedAt: at(1),
  });
  const techCrunch = article({
    title: "Hacking group ShinyHunters claims it breached the FBI, stole agents' and applicants' data",
    url: "https://techcrunch.test/shinyhunters-claims-fbi-breach",
    source: "TechCrunch Security",
    publishedAt: at(1),
  });
  const { stories } = clusterStories([hackerNews, techCrunch], NOW);
  assert.equal(stories.length, 1);
  assert.equal(stories[0].source, "TechCrunch Security");
  assert.deepEqual(stories[0].members, [{ source: "The Hacker News", url: hackerNews.url }]);
  assert.equal(stories[0].independentPublishers, 1);
});

test("a single article is a story with no members, its own story id and both ids", () => {
  const a = article({ title: "Solo Story", url: "https://solo.test/story", source: "Bleeping Computer" });
  const { stories, capHits, comparisons } = clusterStories([a], NOW);
  assert.equal(stories.length, 1);
  assert.deepEqual(stories[0].members, []);
  assert.equal(stories[0].independentPublishers, 1);
  assert.equal(stories[0].id, storyId(a.url));
  assert.deepEqual(stories[0].memberIds, [...new Set([storyId(a.url), articleId(a.url)])]);
  assert.deepEqual(capHits, []);
  assert.equal(comparisons, 0);
});

test("a lone rewriter story counts zero independent publishers", () => {
  const a = article({ title: "Solo Story", url: "https://solo.test/story", source: "The Hacker News" });
  assert.equal(clusterStories([a], NOW).stories[0].independentPublishers, 0);
});

test("every input article's legacy id is in exactly one story's memberIds", () => {
  const input = [
    ...fooCorp(),
    article({ title: "Unrelated Zebra Herd Migration", url: "https://zebra.test/herd", source: "Krebs on Security" }),
  ];
  const { stories } = clusterStories(input, NOW);
  for (const a of input) {
    assert.equal(stories.filter((s) => s.memberIds.includes(articleId(a.url))).length, 1, a.url);
  }
});

// ---- Task 2: guards, properties and the ported dedupe cases ----

/** Small seeded generator (mulberry32), same as composeCpu.test.ts. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(xs: readonly T[], seed: number): T[] {
  const rnd = mulberry32(seed);
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Three-link chain: A~B share {zorvex, plimbo}, B~C share {drafal, quenta}, A and C share nothing. */
function chain(): ClassifiedArticle[] {
  return [
    article({ title: "zorvex plimbo karnet wyndle", url: "https://a.test/a", source: "Outlet A", publishedAt: at(3) }),
    article({ title: "zorvex plimbo drafal quenta", url: "https://b.test/b", source: "Outlet B", publishedAt: at(2) }),
    article({ title: "drafal quenta lorbit hastel", url: "https://c.test/c", source: "Outlet C", publishedAt: at(1) }),
  ];
}

const storyOf = (stories: ReturnType<typeof clusterStories>["stories"], a: ClassifiedArticle) => {
  const hit = stories.filter((s) => s.memberIds.includes(articleId(a.url)));
  assert.equal(hit.length, 1, `exactly one story holds ${a.url}`);
  return hit[0];
};

test("D-14: a roundup sharing CVEs with six single-CVE stories leaves all seven separate", () => {
  const ids = ["CVE-2026-10001", "CVE-2026-10002", "CVE-2026-10003", "CVE-2026-10004", "CVE-2026-10005", "CVE-2026-10006"];
  const roundup = article({
    title: "Vendor bulletin fixes many problems",
    url: "https://roundup.test/bulletin",
    source: "SecurityWeek",
    publishedAt: at(5),
    cves: ids.slice(0, 2),
    mentionedCves: ids.slice(2).concat(["CVE-2026-10007", "CVE-2026-10008"]),
  });
  const singles = ids.map((cve, i) =>
    article({
      title: `Singular${i} product${i} flaw number ${i}`,
      url: `https://single${i}.test/story`,
      source: `Single Outlet ${i}`,
      publishedAt: at(4),
      cves: [cve],
    }),
  );
  const { stories } = clusterStories([roundup, ...singles], NOW);
  assert.equal(stories.length, 7);
  const r = storyOf(stories, roundup);
  assert.deepEqual(r.members, []);
  for (const a of singles) assert.ok(!storyOf(stories, a).memberIds.includes(articleId(roundup.url)));
});

test("D-13: two copies of one roundup URL from two feeds are one story", () => {
  const mk = (source: string) =>
    article({ title: "Weekly recap of everything", url: "https://roundup.test/recap", source, publishedAt: at(2) });
  const { stories } = clusterStories([mk("SecurityWeek"), mk("Krebs on Security")], NOW);
  assert.equal(stories.length, 1);
  assert.equal(stories[0].members.length, 1);
});

test("D-12: ten outlets on one subject CVE give one story of 8, two refusals recorded, nobody dropped", () => {
  const input = Array.from({ length: 10 }, (_, i) =>
    article({
      title: "Nexora relay flaw exploited",
      url: `https://cap-outlet-${i}.test/nexora-relay-flaw`,
      source: `Cap Outlet ${i}`,
      publishedAt: new Date(NOW - (20 - i) * 60_000).toISOString(),
      cves: ["CVE-2026-48888"],
    }),
  );
  const { stories, capHits } = clusterStories(input, NOW);
  const sizes = stories.map((s) => s.members.length + 1).sort((a, b) => b - a);
  assert.equal(sizes[0], 8);
  assert.equal(sizes.reduce((x, y) => x + y, 0), 10);
  assert.equal(capHits.length, 2);
  for (const h of capHits) assert.equal(h.n, 8);
  for (const a of input) storyOf(stories, a);
});

test("D-02: A-B-C chain in time order gives A and B one story, C alone", () => {
  const [a, b, c] = chain();
  const { stories } = clusterStories([a, b, c], NOW);
  assert.equal(stories.length, 2);
  assert.equal(storyOf(stories, a), storyOf(stories, b));
  assert.notEqual(storyOf(stories, c), storyOf(stories, a));
});

test("no-chaining property: every non-anchor unit matches an anchor-unit article through the real matcher", () => {
  const cases = [...GOLDEN_CASES.map((c) => ({ name: c.name, now: Date.parse(c.now), input: goldenArticles(c) })), { name: "chain", now: NOW, input: chain() }];
  const noDf = new Map<string, number>();
  for (const c of cases) {
    const { stories } = clusterStories(c.input, c.now);
    for (const s of stories) {
      const arts = c.input.filter((a) => storyOf(stories, a) === s);
      const units = new Map<string, ClassifiedArticle[]>();
      for (const a of arts) units.set(canonicalizeUrl(a.url), [...(units.get(canonicalizeUrl(a.url)) ?? []), a]);
      const time = (a: ClassifiedArticle): number => toMatchSide(a, c.now).time;
      const ordered = [...units].sort(([ka, xa], [kb, xb]) => Math.min(...xa.map(time)) - Math.min(...xb.map(time)) || (ka < kb ? -1 : 1));
      const [, anchorUnit] = ordered[0];
      for (const [, unit] of ordered.slice(1)) {
        const ok = unit.some((u) => anchorUnit.some((a) => matches(toMatchSide(u, c.now), toMatchSide(a, c.now), noDf) !== null));
        assert.ok(ok, `${c.name}: a non-anchor unit does not match the anchor unit (${unit[0].url})`);
      }
    }
  }
});

test("shuffled input gives identical output", () => {
  const cases = [...GOLDEN_CASES.map((c) => ({ now: Date.parse(c.now), input: goldenArticles(c) })), { now: NOW, input: [...fooCorp(), ...chain()] }];
  for (const c of cases) {
    const want = clusterStories(c.input, c.now);
    for (const seed of [1, 2, 3]) assert.deepStrictEqual(clusterStories(shuffled(c.input, seed), c.now), want);
  }
});

test("D-07 identity churn: the id follows the earliest member, and moves when that member has left the window", () => {
  const news = article({ title: "Quillon Verge router takeover", url: "https://news.test/quillon", source: "Bleeping Computer", publishedAt: at(5) });
  const advisory = article({
    title: "Quillon Verge router takeover advisory",
    url: "https://cert.test/quillon",
    source: "CCCS Alerts and Advisories",
    sourceType: "cert",
    publishedAt: at(3),
  });
  const both = clusterStories([news, advisory], NOW).stories;
  assert.equal(both.length, 1);
  assert.equal(both[0].id, storyId(news.url));
  assert.equal(both[0].url, advisory.url, "the advisory leads");
  const alone = clusterStories([advisory], NOW).stories;
  assert.equal(alone[0].id, storyId(advisory.url));
});

test("stories are JSON-safe and the input is not mutated", () => {
  const input = fooCorp();
  const before = structuredClone(input);
  const { stories } = clusterStories(input, NOW);
  assert.deepEqual(input, before);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(stories)), stories);
});

test("D-04: the story carries the lead's placeholder importance, a null why, and the union of cves, lead first", () => {
  const lead = article({
    title: "Quillon Verge router takeover",
    url: "https://a.test/q",
    source: "Bleeping Computer",
    publishedAt: at(3),
    cves: ["CVE-2026-20001"],
  });
  const member = article({
    title: "Quillon Verge router takeover exploited",
    url: "https://b.test/q",
    source: "SecurityWeek",
    publishedAt: at(2),
    cves: ["CVE-2026-20002", "CVE-2026-20001"],
    importance: "critical",
    importanceReason: "known exploited",
  });
  const { stories } = clusterStories([member, lead], NOW);
  assert.equal(stories.length, 1);
  assert.equal(stories[0].url, lead.url);
  assert.equal(stories[0].importance, lead.importance);
  assert.equal(stories[0].importanceReason, lead.importanceReason);
  assert.equal(stories[0].why, null);
  assert.deepEqual(stories[0].cves, ["CVE-2026-20001", "CVE-2026-20002"]);
});

test("SRC-17: Google Project Zero plus Google Threat Intelligence plus an unknown outlet is 2; two rewriters is 0 and the earlier leads", () => {
  const mk = (source: string, h: number, sourceType: ClassifiedArticle["sourceType"] = "news") =>
    article({ title: "Quillon Verge router takeover", url: `https://${source.replace(/\W/g, "")}.test/q`, source, sourceType, publishedAt: at(h) });
  const three = clusterStories([mk("Google Project Zero", 4, "research"), mk("Google Threat Intelligence", 3, "vendor"), mk("Totally Unknown Outlet", 2)], NOW).stories;
  assert.equal(three.length, 1);
  assert.equal(three[0].independentPublishers, 2);
  const two = clusterStories([mk("Help Net Security", 2), mk("The Hacker News", 3)], NOW).stories;
  assert.equal(two.length, 1);
  assert.equal(two[0].independentPublishers, 0);
  assert.equal(two[0].source, "The Hacker News");
});

test("D-23: a rewriter never leads while a non-rewriter copy exists", () => {
  const rewriter = article({ title: "Quillon Verge router takeover", url: "https://r.test/q", source: "The Hacker News", publishedAt: at(5) });
  const original = article({ title: "Quillon Verge router takeover", url: "https://o.test/q", source: "Bleeping Computer", publishedAt: at(1) });
  const { stories } = clusterStories([rewriter, original], NOW);
  assert.equal(stories[0].source, "Bleeping Computer");
  assert.equal(stories[0].id, storyId(rewriter.url), "the id still follows the earliest member");
});

test("the lead's Article fields are unchanged; the story adds exactly members, independentPublishers, memberIds, why", () => {
  const a = article({ title: "Solo Story", url: "https://solo.test/story", source: "Bleeping Computer" });
  const s = clusterStories([a], NOW).stories[0];
  assert.deepEqual(Object.keys(s).sort(), [...Object.keys(a), "independentPublishers", "memberIds", "members", "why"].sort());
  for (const k of ["title", "url", "source", "sourceTier", "sourceType", "publishedAt", "summary", "mentionedCves", "section"] as const) {
    assert.deepStrictEqual(s[k], a[k], k);
  }
});

// Ported from dedupe.test.ts (meaning unchanged unless named as a flip).

test("ported: empty input gives no stories", () => {
  assert.deepEqual(clusterStories([], NOW), { stories: [], capHits: [], comparisons: 0 });
});

test("ported: same URL and same title from two sources are one story", () => {
  const mk = (source: string, h: number) => article({ title: "Same Story", url: "https://news.test/a", source, publishedAt: at(h) });
  assert.equal(clusterStories([mk("Krebs on Security", 2), mk("SecurityWeek", 1)], NOW).stories.length, 1);
});

test("ported: URL-only match (tracking params, scheme, case) is one story despite different titles", () => {
  const a = article({ title: "Headline One", url: "https://news.test/a", source: "Krebs on Security", publishedAt: at(2) });
  const b = article({ title: "Headline Two", url: "http://NEWS.test/a/?utm_source=rss#x", source: "SecurityWeek", publishedAt: at(1) });
  const { stories } = clusterStories([a, b], NOW);
  assert.equal(stories.length, 1);
  assert.equal(stories[0].members.length, 1);
});

test("ported: title-only match is one story across different URLs", () => {
  const a = article({ title: "Foo Corp Confirms Data Breach", url: "https://outlet-one.test/foo", source: "Krebs on Security", publishedAt: at(2) });
  const b = article({ title: "foo corp confirms data breach!", url: "https://outlet-two.test/other", source: "SecurityWeek", publishedAt: at(1) });
  assert.equal(clusterStories([a, b], NOW).stories.length, 1);
});

test("flip: the transitive URL-then-title chain no longer joins C; C stands alone", () => {
  const a = article({ title: "A's Own Headline", url: "https://shared.test/story", source: "Outlet A", publishedAt: at(3) });
  const b = article({ title: "Chain Title", url: "https://shared.test/story", source: "Outlet B", publishedAt: at(2) });
  const c = article({ title: "Chain Title", url: "https://unrelated.test/c-story", source: "Outlet C", publishedAt: at(1) });
  const { stories } = clusterStories([a, b, c], NOW);
  assert.equal(stories.length, 2);
  assert.equal(storyOf(stories, a), storyOf(stories, b));
  assert.notEqual(storyOf(stories, c), storyOf(stories, a));
});

test("ported: the earliest copy anchors the story id", () => {
  const early = article({ title: "Same Story", url: "https://news.test/early", source: "Krebs on Security", publishedAt: at(5) });
  const late = article({ title: "Same Story", url: "https://news.test/early?utm_source=x", source: "SecurityWeek", publishedAt: at(1) });
  assert.equal(clusterStories([late, early], NOW).stories[0].id, storyId(early.url));
});

test("ported: a publishedAt tie between two trust ranks goes to the better rank, in either input order", () => {
  const cert = article({ title: "Same Story", url: "https://news.test/a", source: "CCCS Alerts and Advisories", sourceType: "cert", publishedAt: at(2) });
  const news = article({ title: "Same Story", url: "https://news.test/a", source: "Krebs on Security", sourceType: "news", publishedAt: at(2) });
  assert.equal(clusterStories([news, cert], NOW).stories[0].sourceType, "cert");
  assert.equal(clusterStories([cert, news], NOW).stories[0].sourceType, "cert");
});

test("ported: a double tie ends on canonical URL, not input order", () => {
  const x = article({ title: "Same Story", url: "https://x.test/a", source: "Krebs on Security", publishedAt: at(2) });
  const y = article({ title: "Same Story", url: "https://y.test/a", source: "SecurityWeek", publishedAt: at(2) });
  assert.equal(clusterStories([x, y], NOW).stories[0].url, x.url);
  assert.equal(clusterStories([y, x], NOW).stories[0].url, x.url);
});

test("ported: emoji-only titles never match", () => {
  const a = article({ title: "\u{1F525}\u{1F525}", url: "https://a.test/fire-1", source: "Krebs on Security" });
  const b = article({ title: "\u{1F525}\u{1F525}", url: "https://b.test/fire-2", source: "SecurityWeek" });
  assert.equal(clusterStories([a, b], NOW).stories.length, 2);
});

test("ported: an unparseable date never anchors a fuzzy match and sorts last", () => {
  const bad = article({ title: "Quillon Verge router takeover", url: "https://bad.test/q", source: "Krebs on Security", publishedAt: "not-a-date" });
  const good = article({ title: "Quillon Verge router takeover", url: "https://good.test/q", source: "SecurityWeek", publishedAt: at(2) });
  for (const input of [[bad, good], [good, bad]]) {
    const { stories } = clusterStories(input, NOW);
    assert.equal(stories.length, 2);
    assert.equal(stories[0].url, good.url);
    assert.equal(stories[1].url, bad.url);
  }
});

test("ported: clustering the leads again gives the same stories (idempotent on unrelated stories)", () => {
  const once = clusterStories([...fooCorp(), article({ title: "Unrelated Zebra Herd Migration", url: "https://zebra.test/herd", source: "Krebs on Security" })], NOW).stories;
  const twice = clusterStories(once, NOW).stories;
  assert.deepEqual(twice.map((s) => s.id), once.map((s) => s.id));
});
