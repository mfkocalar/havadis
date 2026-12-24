import { test } from "node:test";
import assert from "node:assert/strict";
import { SECTION_DISPLAY_ORDER } from "../config/sections.ts";
import { composeFrontPage } from "../pipeline/getFrontPage.ts";
import { planCveChips } from "../cveChips.ts";
import { SOURCES } from "../config/sources.ts";
import { fixtureSourceViews } from "./health.ts";
import { fixtureHistory } from "./history.ts";
import { NO_MARKS, changeMarks } from "../history/marks.ts";
import { eventId } from "../history/record.ts";
import { fixtureEpssStates, fixtureKevMap, fixtureSignals, fixtureSsvcState } from "./enrichment.ts";
import { cvssUnavailableCount, enrichmentNoticeLines, uniqueCves } from "../enrichment/enrich.ts";
import { extractCves } from "../pipeline/extractCves.ts";
import { kevRecentDate, whyText } from "../importance/why.ts";
import {
  FIXTURE_CLUSTER_TITLES,
  FIXTURE_CVSS_CRITIQUE_TITLE,
  FIXTURE_CVSS_UNAVAILABLE_TITLE,
  FIXTURE_EVERY_PART_TITLE,
  FIXTURE_KEV_CRITIQUE_TITLE,
  FIXTURE_CLUSTER_URLS,
  FIXTURE_EMPTY_SUMMARY_TITLE,
  FIXTURE_LONG_TITLE,
  FIXTURE_MARKER_TITLE,
  FIXTURE_TOKEN,
  FIXTURE_TOKEN_TITLE,
  FIXTURE_TWELVE_CVE_TITLE,
  FIXTURE_UNBROKEN_TITLE,
  FIXTURE_WORST_CASE_TITLE,
  fixtureArticles,
} from "./edition.ts";

/**
 * Composition tests for the committed fixture edition (MOB-03, D-03): every
 * adversarial case survives `composeFrontPage` for a fixed clock. Hermetic: no
 * network, no clock read.
 */

const NOW = Date.parse("2099-06-01T12:00:00.000Z");

const signals = fixtureSignals(uniqueCves(fixtureArticles(NOW).map((a) => ({ cves: extractCves(a) }))), NOW);
const page = composeFrontPage(fixtureArticles(NOW), NOW, signals);
const rows = page.articles;
const countBySection = new Map(page.sections.map((g) => [g.section, g.articles.length]));

test("all 7 sections are non-empty, in display order", () => {
  assert.deepEqual(
    page.sections.map((g) => g.section),
    [...SECTION_DISPLAY_ORDER],
  );
});

test("the section counts match the fixture's stories: Vulnerabilities 15, Advisories 9, Ransomware 8", () => {
  assert.equal(countBySection.get("Vulnerabilities"), 15);
  assert.equal(countBySection.get("Advisories"), 9);
  assert.equal(countBySection.get("Ransomware"), 8);
});

test("two sections hold 9 or more rows and one holds exactly 8", () => {
  const counts = [...countBySection.values()];
  assert.equal(counts.filter((n) => n >= 9).length, 2, `counts ${counts.join(",")}`);
  assert.equal(counts.filter((n) => n === 8).length, 1, `counts ${counts.join(",")}`);
});

test("all 6 source tiers and all 6 source types appear", () => {
  assert.equal(new Set(rows.map((a) => a.sourceTier)).size, 6);
  assert.equal(new Set(rows.map((a) => a.sourceType)).size, 6);
});

test("critical, high and normal importance all appear", () => {
  assert.deepEqual(new Set(rows.map((a) => a.importance)), new Set(["critical", "high", "normal"]));
});

test("the adversarial strings have the exact lengths", () => {
  assert.equal(FIXTURE_LONG_TITLE.length, 160);
  assert.match(FIXTURE_LONG_TITLE, / /);
  assert.equal(FIXTURE_UNBROKEN_TITLE.length, 160);
  assert.doesNotMatch(FIXTURE_UNBROKEN_TITLE, /\s/);
  assert.equal(FIXTURE_TOKEN.length, 60);
  assert.doesNotMatch(FIXTURE_TOKEN, /\s/);
  assert.ok(FIXTURE_TOKEN_TITLE.includes(FIXTURE_TOKEN));
});

test("every adversarial title is a row of the composed page", () => {
  const titles = new Set(rows.map((a) => a.title));
  for (const title of [
    FIXTURE_MARKER_TITLE,
    FIXTURE_LONG_TITLE,
    FIXTURE_UNBROKEN_TITLE,
    FIXTURE_TOKEN_TITLE,
    FIXTURE_TWELVE_CVE_TITLE,
    FIXTURE_EMPTY_SUMMARY_TITLE,
  ]) {
    assert.ok(titles.has(title), `missing ${title.slice(0, 40)}`);
  }
});

test("the 12-CVE title yields 12 distinct IDs and a chip overflow of 9", () => {
  const row = rows.find((a) => a.title === FIXTURE_TWELVE_CVE_TITLE);
  assert.ok(row);
  assert.equal(new Set(row.cves).size, 12);
  assert.equal(planCveChips(row.cves).overflow, 9);
});

test("one story has an empty summary", () => {
  const row = rows.find((a) => a.title === FIXTURE_EMPTY_SUMMARY_TITLE);
  assert.ok(row);
  assert.equal(row.summary, "");
});

test("the 5-copy cluster is one row led by Fixture Labs, with four members in trust-then-time order", () => {
  assert.equal(FIXTURE_CLUSTER_TITLES.length, 5);
  assert.equal(new Set(FIXTURE_CLUSTER_URLS).size, 5);
  const row = rows.find((a) => a.url === FIXTURE_CLUSTER_URLS[2]);
  assert.ok(row, "the Fixture Labs copy leads");
  assert.equal(row.title, FIXTURE_CLUSTER_TITLES[2]);
  assert.equal(row.source, "Fixture Labs");
  assert.equal(rows.filter((a) => FIXTURE_CLUSTER_URLS.includes(a.url)).length, 1);
  assert.deepEqual(
    row.members.map((m) => m.source),
    ["Fixture Intel Brief", "Fixture Vendor Blog", "Fixture Executive Digest", "Fixture Wire"],
  );
  assert.equal(row.independentPublishers, 5);
});

test("every fixture title and summary is ASCII-only", () => {
  for (const a of fixtureArticles(NOW)) {
    assert.match(a.title, /^[\x20-\x7E]+$/, a.title);
    assert.match(a.summary, /^[\x20-\x7E]*$/, a.title);
  }
});

test("no title holds an ampersand, angle bracket, double quote or apostrophe", () => {
  for (const a of fixtureArticles(NOW)) {
    assert.doesNotMatch(a.title, /[&<>"']/, a.title);
  }
});

test("CVE coverage matches the fixture enrichment: KEV, SSVC active, SSVC poc, scored and no-row", () => {
  const cves = new Set(rows.flatMap((a) => a.cves));
  const kev = fixtureKevMap(NOW);
  const epss = fixtureEpssStates([...cves]);
  for (const id of ["CVE-2099-10001", "CVE-2099-10003"]) {
    assert.ok(cves.has(id), id);
    assert.ok(Object.hasOwn(kev.entries, id), id);
  }
  assert.ok(cves.has("CVE-2099-10002"));
  assert.equal(fixtureSsvcState("CVE-2099-10002").state, "assessed");
  assert.ok(cves.has("CVE-2099-10004"));
  assert.equal(fixtureSsvcState("CVE-2099-10004").state, "assessed");
  assert.ok(Object.values(epss).some((s) => s.state === "scored"));
  assert.ok(Object.values(epss).some((s) => s.state === "no-row"));
});

test("stories name no real outlet or vendor: fixture.test URLs, CVE IDs in 2099", () => {
  for (const a of fixtureArticles(NOW)) {
    assert.match(a.url, /^https:\/\/[a-z]+\.fixture\.test\//, a.url);
    assert.match(a.source, /^Fixture /, a.source);
    for (const id of `${a.title} ${a.summary}`.match(/CVE-\d{4}-\d+/g) ?? []) {
      assert.match(id, /^CVE-2099-/, id);
    }
  }
});

const storyOf = (title: string) => {
  const row = rows.find((a) => a.title === title);
  assert.ok(row, `missing ${title.slice(0, 40)}`);
  return row;
};
const sentenceOf = (title: string) => {
  const row = storyOf(title);
  assert.ok(row.why !== null, `no sentence for ${title.slice(0, 40)}`);
  return whyText(row.why);
};

test("critique case 1: the KEV-listed story is Critical and its sentence starts In CISA KEV since", () => {
  assert.equal(storyOf(FIXTURE_KEV_CRITIQUE_TITLE).importance, "critical");
  assert.equal(sentenceOf(FIXTURE_KEV_CRITIQUE_TITLE), `In CISA KEV since ${kevRecentDate("2099-05-30")} \u00b7 CVSS not yet scored`);
});

test("critique case 2: CVSS 10.0 alone is High with the Severity sentence, never Critical severity", () => {
  assert.equal(storyOf(FIXTURE_CVSS_CRITIQUE_TITLE).importance, "high");
  assert.equal(sentenceOf(FIXTURE_CVSS_CRITIQUE_TITLE), "Severity: CVSS 10.0 (CNA, v3.1)");
});

test("a listed CVSS source that reads unavailable ends the sentence with CVSS data unavailable", () => {
  assert.equal(storyOf(FIXTURE_CVSS_UNAVAILABLE_TITLE).importance, "high");
  const text = sentenceOf(FIXTURE_CVSS_UNAVAILABLE_TITLE);
  assert.ok(text.startsWith("EPSS 0.18 (88th percentile)"), text);
  assert.ok(text.endsWith("CVSS data unavailable"), text);
});

test("the every-part story has 2 subject CVEs, 2 independent publishers and every signal part in order", () => {
  const row = storyOf(FIXTURE_EVERY_PART_TITLE);
  assert.equal(row.cves.length, 2);
  assert.equal(row.independentPublishers, 2);
  assert.equal(row.importance, "critical");
  assert.equal(
    sentenceOf(FIXTURE_EVERY_PART_TITLE),
    [
      "CVE-2099-10201 (+1 more CVE)",
      `In CISA KEV since ${kevRecentDate("2099-05-23")}`,
      "CISA SSVC: exploitation active",
      "Fixture Ministry Bulletin reports exploitation",
      "EPSS 0.42 (97th percentile)",
      "CVSS 9.8 (CNA, v3.1)",
      "2 independent publishers",
    ].join(" \u00b7 "),
  );
  const lead = row.why?.[0][0];
  assert.deepEqual(lead, { text: "CVE-2099-10201", mono: true, cve: "CVE-2099-10201" });
});

test("the worst-case Normal row has the longest outlet name, a scored CVE under the High cut, one other outlet and a mentioned CVE", () => {
  const row = storyOf(FIXTURE_WORST_CASE_TITLE);
  assert.equal(row.importance, "normal");
  assert.equal(row.source, "Fixture Vulnerability and Threat Research Desk");
  assert.equal(row.sourceTier, "Enterprise Security");
  assert.deepEqual(row.members.map((m) => m.source), ["Fixture Wire"]);
  assert.deepEqual(row.mentionedCves, ["CVE-2099-40012"]);
  assert.deepEqual(row.cves, ["CVE-2099-10401"]);
  assert.equal(rows.filter((a) => a.cves.includes("CVE-2099-10401")).length, 1);
  for (const s of SOURCES) assert.ok(row.source.length > s.name.length, `${s.name} is as long as the worst-case outlet`);
  const outage = fixtureSignals(["CVE-2099-10401"], NOW, "outage");
  assert.equal(outage.byCve["CVE-2099-10401"].kev.state, "unavailable");
});

test("no fixture sentence contains Critical severity, and a normal story has no sentence", () => {
  for (const a of rows) {
    if (a.importance === "normal") assert.equal(a.why, null, a.title);
    else assert.ok(!whyText(a.why ?? []).includes("Critical severity"), a.title);
  }
});

test("the same clock gives a deep-equal edition", () => {
  assert.deepEqual(composeFrontPage(fixtureArticles(NOW), NOW, signals), composeFrontPage(fixtureArticles(NOW), NOW, signals));
});

const ENABLED = SOURCES.filter((s) => s.enabled);
const DAY = 86_400_000;
const views = fixtureSourceViews(ENABLED, NOW);
const viewOf = (id: string) => {
  const v = views.find((x) => x.id === id);
  assert.ok(v, `no fixture view for ${id}`);
  return v;
};

test("fixtureSourceViews returns one view per source, in input order", () => {
  assert.deepEqual(views.map((v) => v.id), ENABLED.map((s) => s.id));
});

test("every overridden source id exists in the registry", () => {
  for (const id of ["huntress", "cyberscoop", "securityweek", "cccs", "cert-eu", "project-zero", "dfir-report"]) {
    assert.ok(ENABLED.some((s) => s.id === id), `${id} missing from the registry`);
  }
});

test("the overlay holds all five statuses", () => {
  assert.deepEqual(new Set(views.map((v) => v.status)), new Set(["healthy", "quiet", "backing-off", "degraded", "unknown"]));
});

test("backing-off: one future retry and one past retry with reason other", () => {
  const future = viewOf("cyberscoop");
  assert.equal(future.status, "backing-off");
  assert.equal(future.reason, "rate-limited");
  assert.ok(Date.parse(future.nextTryAt as string) > NOW);
  const past = viewOf("cccs");
  assert.equal(past.status, "backing-off");
  assert.equal(past.reason, "other");
  assert.ok(Date.parse(past.nextTryAt as string) < NOW);
});

test("degraded, healthy with no item and a long-quiet source are present", () => {
  assert.equal(viewOf("securityweek").status, "degraded");
  const noItem = viewOf("project-zero");
  assert.equal(noItem.status, "healthy");
  assert.equal(noItem.lastNewItemAt, null);
  const longQuiet = viewOf("dfir-report");
  assert.equal(longQuiet.status, "quiet");
  assert.ok(NOW - Date.parse(longQuiet.lastNewItemAt as string) > 300 * DAY);
  assert.equal(viewOf("cert-eu").status, "unknown");
});

test("the same now gives deep-equal views and every time derives from now", () => {
  assert.deepEqual(fixtureSourceViews(ENABLED, NOW), fixtureSourceViews(ENABLED, NOW));
  const shifted = fixtureSourceViews(ENABLED, NOW + DAY);
  for (const [i, v] of views.entries()) {
    for (const key of ["lastSuccessAt", "lastNewItemAt", "nextTryAt"] as const) {
      const a = v[key];
      const b = shifted[i][key];
      if (a === null) assert.equal(b, null);
      else assert.equal(Date.parse(b as string) - Date.parse(a), DAY, `${v.id}.${key}`);
    }
  }
});

test("fixtureSignals: KEV dates derive from now, one 5 days old and one 3 years old, and health is ok", () => {
  const snap = fixtureSignals(["CVE-2099-10001", "CVE-2099-10003", "CVE-2099-10099"], NOW);
  const recent = snap.byCve["CVE-2099-10001"].kev;
  const older = snap.byCve["CVE-2099-10003"].kev;
  assert.ok(recent.state === "listed" && older.state === "listed");
  assert.equal(recent.state === "listed" && recent.added, "2099-05-27");
  assert.equal(older.state === "listed" && older.added, "2096-06-01");
  assert.deepEqual(snap.byCve["CVE-2099-10099"], {
    kev: { state: "not-listed" },
    epss: { state: "no-row" },
    ssvc: { state: "not-assessed" },
    cvss: { state: "unscored" },
  });
  assert.equal(snap.health.kev.status, "ok");
  assert.equal(snap.health.epss.status, "ok");
  assert.equal(snap.health.ssvc.status, "ok");
});

const OUTAGE_IDS = ["CVE-2099-10001", "CVE-2099-10004", "CVE-2099-10102", "CVE-2099-10301"];

test("fixtureSignals outage: KEV stale 5 days old, EPSS and SSVC partial with one CVE each", () => {
  const { health } = fixtureSignals(OUTAGE_IDS, NOW, "outage");
  assert.deepEqual(health.kev, { status: "stale", fetchedAt: new Date(NOW - 5 * 86_400_000).toISOString() });
  assert.deepEqual(health.epss, { status: "partial", requested: 4, unavailable: 1 });
  assert.deepEqual(health.ssvc, { status: "partial", requested: 4, unavailable: 1 });
});

test("fixtureSignals outage: listed CVEs stay listed, others read kev unavailable, and the down CVEs read unavailable", () => {
  const { byCve } = fixtureSignals(OUTAGE_IDS, NOW, "outage");
  assert.equal(byCve["CVE-2099-10001"].kev.state, "listed");
  assert.deepEqual(byCve["CVE-2099-10102"].kev, { state: "unavailable" });
  assert.deepEqual(byCve["CVE-2099-10301"].epss, { state: "unavailable" });
  assert.deepEqual(byCve["CVE-2099-10004"].ssvc, { state: "unavailable" });
  assert.deepEqual(byCve["CVE-2099-10004"].cvss, { state: "unavailable" });
});

test("fixtureSignals outage: the notice has no lookup-limit line and keeps the SSVC partial and CVSS lines", () => {
  const { health, byCve } = fixtureSignals(OUTAGE_IDS, NOW, "outage");
  const lines = enrichmentNoticeLines(health, cvssUnavailableCount([{ cves: OUTAGE_IDS }], byCve), OUTAGE_IDS.length);
  assert.equal(lines.some((l) => l.includes("lookup limit")), false);
  assert.ok(lines.some((l) => l.startsWith("CISA SSVC unavailable for some CVEs")));
  assert.equal(lines.filter((l) => l.startsWith("CVSS unavailable for some CVEs")).length, 1);
  assert.deepEqual(lines, enrichmentNoticeLines(health, cvssUnavailableCount([{ cves: OUTAGE_IDS }], byCve)));
});

test("fixtureSignals outage: with neither down CVE present, EPSS and SSVC stay ok", () => {
  const { health } = fixtureSignals(["CVE-2099-10001", "CVE-2099-10102"], NOW, "outage");
  assert.equal(health.epss.status, "ok");
  assert.equal(health.ssvc.status, "ok");
  assert.equal(health.kev.status, "stale");
});

test("fixtureSignals: the default variant equals the call without a variant argument", () => {
  assert.deepEqual(fixtureSignals(OUTAGE_IDS, NOW, "default"), fixtureSignals(OUTAGE_IDS, NOW));
});

test("band-first order: the Vulnerabilities section lists Critical, then High, then normal stories", () => {
  const rank = { critical: 0, high: 1, normal: 2 } as const;
  const vulns = page.sections.find((g) => g.section === "Vulnerabilities")!.articles;
  const bands = vulns.map((a) => a.importance);
  assert.deepEqual(bands, [...bands].sort((a, b) => rank[a] - rank[b]));
  assert.deepEqual([...new Set(bands)], ["critical", "high", "normal"]);
});

const H = 3_600_000;
const D = 24 * H;
const ADVISORY_TITLE = "Fixture Advisory Desk tracks CVE-2099-10002 in a demo product";
const MINISTRY = "Fixture Ministry of Digital Affairs Security Directorate";
const MARKED_CVES = ["CVE-2099-10101", "CVE-2099-10002", "CVE-2099-10201", "CVE-2099-10202"];
const GEN_ISO = new Date(NOW).toISOString();
const fh = fixtureHistory(NOW, "default");

test("fixtureHistory default: baseline four days back and exactly five events, newest first", () => {
  const { briefDays, ...history } = fh.history;
  assert.equal(briefDays?.reduce((sum, d) => sum + d.n, 0), 8);
  assert.deepEqual(history, { status: "ok", baselineAt: new Date(NOW - 4 * D).toISOString() });
  const expected = [
    ["claim", "CVE-2099-10202", MINISTRY, 2 * H],
    ["claim", "CVE-2099-10201", "Fixture CERT", 8 * H],
    ["ssvc-active", "CVE-2099-10201", "active", 10 * H],
    ["ssvc-active", "CVE-2099-10002", "active", 20 * H],
    ["kev", "CVE-2099-10101", new Date(NOW - 2 * D).toISOString().slice(0, 10), 30 * H],
  ] as const;
  assert.deepEqual(
    fh.changes,
    expected.map(([t, s, f, ago]) => ({ id: eventId(t, s, f), t, s, f, at: NOW - ago })),
  );
});

test("fixtureHistory: every event is inside the 72 h window and none is a first event (D-21)", () => {
  for (const e of fh.changes) {
    assert.ok(e.at >= NOW - 72 * H && e.at <= NOW);
    assert.notEqual(e.t, "first");
  }
});

test("fixtureHistory outage: unavailable and no changes; empty: a baseline run at now", () => {
  assert.deepEqual(fixtureHistory(NOW, "outage"), { changes: [], history: { status: "unavailable", baselineAt: null } });
  assert.deepEqual(fixtureHistory(NOW, "empty"), { changes: [], history: { status: "ok", baselineAt: GEN_ISO } });
});

test("fixture marks: the pinned stories get the pinned marks, every other story none", () => {
  const byTitle = (title: string) => rows.find((a) => a.title === title)!;
  const marks = (title: string) => changeMarks(fh.history, fh.changes, byTitle(title), GEN_ISO);

  const kev = byTitle(FIXTURE_KEV_CRITIQUE_TITLE);
  assert.deepEqual(kev.cves, ["CVE-2099-10101"]);
  assert.deepEqual(marks(FIXTURE_KEV_CRITIQUE_TITLE).marks.map((m) => m.kind), ["kev"]);
  assert.equal(marks(FIXTURE_KEV_CRITIQUE_TITLE).more, 0);

  assert.deepEqual(byTitle(ADVISORY_TITLE).cves, ["CVE-2099-10002"]);
  assert.deepEqual(marks(ADVISORY_TITLE).marks.map((m) => m.kind), ["ssvc-active"]);
  assert.equal(marks(ADVISORY_TITLE).more, 0);

  assert.deepEqual(byTitle(FIXTURE_EVERY_PART_TITLE).cves, ["CVE-2099-10201", "CVE-2099-10202"]);
  const every = marks(FIXTURE_EVERY_PART_TITLE);
  assert.deepEqual(every.marks.map((m) => m.kind), ["ssvc-active", "claim"]);
  assert.equal(every.marks[1].text, "Newly exploited · Fixture Ministry of Digital Affairs Sec…");
  assert.equal(every.more, 1);

  for (const a of rows) {
    if (a.cves.some((c) => MARKED_CVES.includes(c))) continue;
    assert.equal(changeMarks(fh.history, fh.changes, a, GEN_ISO), NO_MARKS, a.title);
  }
});
