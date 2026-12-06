import { GOLDEN_CASES } from "./golden.ts";
import type { GoldenCase, GoldenRow } from "./golden.ts";
import { ACCEPTED_MISSES } from "./acceptedMisses.ts";
import { SOURCES } from "../../../src/lib/config/sources.ts";
import { canonicalizeUrl } from "../../../src/lib/pipeline/canonicalizeUrl.ts";
import { normalizeTitleForDedupe } from "../../../src/lib/pipeline/normalizeTitleForDedupe.ts";

/**
 * D-26 pair report for the golden set. Run it with
 * `node --experimental-strip-types test/fixtures/golden/pairTable.ts`.
 *
 * Test-only report script: never imported by `src` or by a test, and its name
 * has no `.test.ts` suffix, so `npm test` does not run it. It always exits 0;
 * the plan 25-01 checkpoint (Task 3) judges the report, not this script.
 *
 * It reproduces the plan 25-02 rule specification at its FIXED START VALUES
 * (nothing is tuned here, D-05): decoration stripping, token set, roundup
 * guard, and the pairwise match with the 48 h window, the 2-token floor, a
 * distinctive token (curated, or not a broad vendor and carried by at most 8
 * units of the case) and Jaccard 0.30. Plan 25-02 later replaces this inline
 * rule copy with imports of the real clusterRules.ts so one implementation
 * remains.
 *
 * Per case and truth group it prints the group's note, then one line per pair
 * of the group's rows in time order: both sources, the shared tokens, the
 * Jaccard, the distinctive shared token or `none`, and the outcome (`cve`,
 * `title`, `same-url` for an exact-copy pair, or the first failing rule:
 * `same-source`, `window`, `roundup`, `shared<2`, `no-distinctive`,
 * `jaccard<0.30`). Then it runs the D-02 anchor walk inside the group (rows in
 * time order; exact copies are one unit; each unit joins the best cluster
 * whose anchor it matches, `cve` before `title`, then higher Jaccard, then the
 * earlier cluster; otherwise it founds one) and lists every row outside the
 * cluster holding most rows (ties to the earliest cluster) as
 * `split <case> <url> accepted|UNACCEPTED`. The last line is
 * `unaccepted splits: <n>`.
 */

const WINDOW_MS = 48 * 3_600_000;
const MIN_SHARED = 2;
const JACCARD_MIN = 0.3;
const DF_CEILING = 8;
const MAX_TOKENS = 64;
const MAX_NAMED_CVES = 3;

const words = (s: string): string[] => s.split(/\s+/).filter(Boolean);

// Seed Lexicon of v1.1 Phase 8 research (lines 352-361) with the plan 25-02 Task 1 additions.
const STOPWORDS = words(
  `a an and are as at be been but by for from has have how in into is it its of on or over says say said than that
   the their this to was were what when where which who why will with after about new via up out not no can could may
   might more most you your we our us all any one two three four five six seven eight nine ten just now off only too
   very also still use used using get gets got`,
);
const GENERIC = words(
  `security critical vulnerability vulnerabilities flaw flaws bug bugs attack attacks attacker attackers hackers hacker
   hack hacked hacking data breach breaches cyber cyberattack cyberattacks patch patches patched update updates exploit
   exploited exploits exploiting malware threat threats users user million billion customers customer report reports
   warns warn warning stolen steal steals leak leaked leaks exposed expose exposes campaign campaigns targets targeting
   target targeted vulnerable fixes fix fixed risk risks software systems system service services access remote code
   execution zero day days weekly recap week company companies researchers research ransomware gang group claims claim
   claimed confirms confirmed alleged advisory advisories bulletin release
   cisa adds known catalog multiple product products affecting
   january february march april may june july august september october november december`,
);
const BROAD = words(
  `microsoft google apple cisco amazon aws meta facebook windows android linux chrome ibm oracle adobe intel samsung
   github openai ai us uk eu china chinese russia russian ukraine german european north korea iran israel`,
);
const CURATED = words(
  `netscaler citrix fortinet fortigate fortios fortiweb fortimanager fortisiem sonicwall sonicos ivanti pulse panos
   globalprotect openssh exchange sharepoint outlook azure entra mikrotik qnap synology veeam solarwinds confluence jira
   bitbucket atlassian wordpress joomla drupal php laravel openssl log4j spring struts moveit goanywhere cleo
   crowdstrike sentinelone barracuda vmware esxi vcenter broadcom juniper junos paloalto zyxel tp-link dlink netgear
   asus hikvision dahua`,
);

const MONTHS =
  "(?:january|february|march|april|may|june|july|august|september|october|november|december)";
const ROUNDUP_TITLE_PATTERNS: readonly RegExp[] = [
  /^cisa adds (?:one|two|three|four|five|six|seven|eight|nine|ten|\d{1,3}) known exploited vulnerabilit/,
  /\b\d{1,4} (?:new |security |critical |zero day )?(?:flaws|vulnerabilities|bugs|zero days)\b/,
  new RegExp(`\\b${MONTHS} (?:\\d{4} )?(?:patch tuesday|security updates?)\\b`),
  new RegExp(`\\bpatch tuesday (?:for |of )?${MONTHS}\\b`),
  /\bin other news\b/,
  /\bweek in review\b/,
  /\bweekly recap\b/,
  /\bround ?up\b/,
  /\bstormcast\b/,
  /\bthreat intelligence report\b/,
  /\bsecurity update review\b/,
  /\bcyber brief\b/,
  /\bnewsletter\b/,
  /\bdigest\b/,
  /\bpodcast\b/,
];

function fold(token: string): string {
  return token.length >= 5 && token.endsWith("s") && !token.endsWith("ss") ? token.slice(0, -1) : token;
}

// Folded sets, kept disjoint: curated wins, then stopwords, generic, broad.
const CURATED_SET = new Set(CURATED.map(fold));
const STOP_SET = new Set(STOPWORDS.map(fold).filter((t) => !CURATED_SET.has(t)));
const GENERIC_SET = new Set(GENERIC.map(fold).filter((t) => !CURATED_SET.has(t) && !STOP_SET.has(t)));
const BROAD_SET = new Set(
  BROAD.map(fold).filter((t) => !CURATED_SET.has(t) && !STOP_SET.has(t) && !GENERIC_SET.has(t)),
);

const PUBLISHER_KEYS = new Set(
  SOURCES.flatMap((s) => [s.name, s.publisher]).map((s) => normalizeTitleForDedupe(s)),
);

function stripDecor(title: string): string {
  let t = title.replace(/^\s*\[[^\]]{1,24}\]\s*/, "");
  t = t.replace(/^\s*(?:updated?|breaking|exclusive|correction)\s*:\s*/i, "");
  let cut = -1;
  let cutLen = 0;
  for (const sep of [" - ", " – ", " — ", " | ", " : "]) {
    const i = t.lastIndexOf(sep);
    if (i > cut) {
      cut = i;
      cutLen = sep.length;
    }
  }
  if (cut >= 0 && PUBLISHER_KEYS.has(normalizeTitleForDedupe(t.slice(cut + cutLen)))) t = t.slice(0, cut);
  t = t.trim();
  return t === "" ? title : t;
}

function titleTokens(title: string): string[] {
  const out: string[] = [];
  for (const w of normalizeTitleForDedupe(stripDecor(title)).split(" ").slice(0, MAX_TOKENS)) {
    if (w.length < 3 || /^\d+$/.test(w) || w === "cve") continue;
    if (/^[a-z]{1,4}\d+$/.test(w) || /^\d+(?:st|nd|rd|th)$/.test(w)) continue;
    const f = fold(w);
    if (STOP_SET.has(f) || GENERIC_SET.has(f)) continue;
    if (!out.includes(f)) out.push(f);
  }
  return out;
}

function isRoundup(row: GoldenRow): boolean {
  const t = normalizeTitleForDedupe(stripDecor(row.title));
  return (
    ROUNDUP_TITLE_PATTERNS.some((p) => p.test(t)) || row.cves.length + row.mentionedCves.length > MAX_NAMED_CVES
  );
}

type Side = { row: GoldenRow; time: number; tokens: string[]; roundup: boolean };

function side(row: GoldenRow, now: number): Side {
  return { row, time: Math.min(Date.parse(row.publishedAt), now), tokens: titleTokens(row.title), roundup: isRoundup(row) };
}

type Eval = { kind: "cve" | "title" | null; outcome: string; score: number; shared: string[]; distinctive: string[] };

/** The plan 25-02 `matches` rules, with the reason a pair fails. */
function evaluate(unit: Side, anchor: Side, df: ReadonlyMap<string, number>): Eval {
  const shared = unit.tokens.filter((t) => anchor.tokens.includes(t));
  const union = new Set([...unit.tokens, ...anchor.tokens]).size;
  const score = union === 0 ? 0 : shared.length / union;
  const distinctive = shared.filter((t) => CURATED_SET.has(t) || (!BROAD_SET.has(t) && (df.get(t) ?? 0) <= DF_CEILING));
  const fail = (outcome: string): Eval => ({ kind: null, outcome, score, shared, distinctive });
  const dt = unit.time - anchor.time;
  if (unit.row.source === anchor.row.source) return fail("same-source");
  if (!Number.isFinite(unit.time) || !Number.isFinite(anchor.time) || dt < 0 || dt > WINDOW_MS) return fail("window");
  if (unit.roundup || anchor.roundup) return fail("roundup");
  if (unit.row.cves.some((c) => anchor.row.cves.includes(c))) return { kind: "cve", outcome: "cve", score, shared, distinctive };
  if (shared.length < MIN_SHARED) return fail("shared<2");
  if (distinctive.length === 0) return fail("no-distinctive");
  if (score < JACCARD_MIN) return fail("jaccard<0.30");
  return { kind: "title", outcome: "title", score, shared, distinctive };
}

function report(c: GoldenCase): number {
  const now = Date.parse(c.now);
  const sides = new Map(c.rows.map((r) => [r.url, side(r, now)]));
  const byTime = (a: GoldenRow, b: GoldenRow): number =>
    sides.get(a.url)!.time - sides.get(b.url)!.time || canonicalizeUrl(a.url).localeCompare(canonicalizeUrl(b.url));

  // Edition document frequency: per token, how many unit anchors (exact copies are one unit) carry it.
  const units = new Map<string, GoldenRow[]>();
  for (const r of [...c.rows].sort(byTime)) {
    const k = canonicalizeUrl(r.url);
    units.set(k, [...(units.get(k) ?? []), r]);
  }
  const df = new Map<string, number>();
  for (const [, rs] of units) for (const t of sides.get(rs[0].url)!.tokens) df.set(t, (df.get(t) ?? 0) + 1);

  console.log(`== case ${c.name} (${c.rows.length} rows, ${c.truth.length} truth groups)`);
  let unaccepted = 0;
  for (const g of c.truth) {
    console.log(`-- ${g.note}`);
    const rows = g.urls.map((u) => c.rows.find((r) => r.url === u)!).sort(byTime);
    for (let i = 0; i < rows.length; i++) {
      for (let j = i + 1; j < rows.length; j++) {
        const a = sides.get(rows[i].url)!;
        const b = sides.get(rows[j].url)!;
        const sameUrl = canonicalizeUrl(a.row.url) === canonicalizeUrl(b.row.url);
        const e = evaluate(b, a, df);
        console.log(
          `  pair ${a.row.source} + ${b.row.source} | shared=${e.shared.join(",") || "-"} | J=${e.score.toFixed(2)} | distinctive=${e.distinctive.join(",") || "none"} | ${sameUrl ? "same-url" : e.outcome}`,
        );
      }
    }
    // D-02 anchor walk inside the group: compare each unit only with a cluster's anchor.
    const groupUnits = new Map<string, GoldenRow[]>();
    for (const r of rows) groupUnits.set(canonicalizeUrl(r.url), [...(groupUnits.get(canonicalizeUrl(r.url)) ?? []), r]);
    const clusters: { anchor: Side; rows: GoldenRow[] }[] = [];
    for (const rs of groupUnits.values()) {
      const unit = sides.get(rs[0].url)!;
      let best = -1;
      let bestEval: Eval | null = null;
      clusters.forEach((cl, idx) => {
        const e = evaluate(unit, cl.anchor, df);
        if (e.kind === null) return;
        if (bestEval === null || (e.kind === "cve" && bestEval.kind !== "cve") || (e.kind === bestEval.kind && e.score > bestEval.score)) {
          best = idx;
          bestEval = e;
        }
      });
      if (best >= 0) clusters[best].rows.push(...rs);
      else clusters.push({ anchor: unit, rows: [...rs] });
    }
    let main = 0;
    clusters.forEach((cl, idx) => {
      if (cl.rows.length > clusters[main].rows.length) main = idx;
    });
    clusters.forEach((cl, idx) => {
      if (idx === main) return;
      for (const r of cl.rows) {
        const ok = ACCEPTED_MISSES.some((m) => m.case === c.name && m.url === r.url);
        if (!ok) unaccepted++;
        console.log(`split ${c.name} ${r.url} ${ok ? "accepted" : "UNACCEPTED"}`);
      }
    });
  }
  return unaccepted;
}

let total = 0;
for (const c of GOLDEN_CASES) total += report(c);
console.log(`unaccepted splits: ${total}`);
