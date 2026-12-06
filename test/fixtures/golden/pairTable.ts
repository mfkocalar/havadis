import { GOLDEN_CASES } from "./golden.ts";
import type { GoldenCase, GoldenRow } from "./golden.ts";
import { ACCEPTED_MISSES } from "./acceptedMisses.ts";
import { CLUSTER_WINDOW_HOURS, JACCARD_MIN, MIN_SHARED_TOKENS } from "../../../src/lib/config/clusterLexicon.ts";
import { canonicalizeUrl } from "../../../src/lib/pipeline/canonicalizeUrl.ts";
import { isDistinctive, jaccard, matches, toMatchSide } from "../../../src/lib/pipeline/clusterRules.ts";
import type { MatchSide } from "../../../src/lib/pipeline/clusterRules.ts";

/**
 * D-26 pair report for the golden set. Run it with
 * `node --experimental-strip-types test/fixtures/golden/pairTable.ts`.
 *
 * Test-only report script: never imported by `src` or by a test, and its name
 * has no `.test.ts` suffix, so `npm test` does not run it. It always exits 0;
 * the plan 25-01 checkpoint (Task 3) judges the report, not this script.
 *
 * It runs the real clusterRules.ts (D-26: one implementation, nothing is
 * tuned here, D-05): decoration stripping, token set, roundup guard and the
 * pairwise match, with the constants of clusterLexicon.ts. Only the label of
 * the first failing rule on a refused pair is derived here, for the report.
 *
 * Per case and truth group it prints the group's note, then one line per pair
 * of the group's rows in time order: both sources, the shared tokens, the
 * Jaccard, the distinctive shared token or `none`, and the outcome (`cve`,
 * `title`, `same-url` for an exact-copy pair, or the first failing rule:
 * `same-source`, `window`, `roundup`, `shared<N`, `no-distinctive`,
 * `jaccard<J`). Then it runs the D-02 anchor walk inside the group (rows in
 * time order; exact copies are one unit; each unit joins the best cluster
 * whose anchor it matches, `cve` before `title`, then higher Jaccard, then the
 * earlier cluster; otherwise it founds one) and lists every row outside the
 * cluster holding most rows (ties to the earliest cluster) as
 * `split <case> <url> accepted|UNACCEPTED`. The last line is
 * `unaccepted splits: <n>`.
 */

type Side = MatchSide & { row: GoldenRow };

function side(row: GoldenRow, now: number): Side {
  return { row, ...toMatchSide(row, now) };
}

type Eval = { kind: "cve" | "title" | null; outcome: string; score: number; shared: string[]; distinctive: string[] };

/** The real `matches` verdict, plus the first failing rule for the report line. */
function evaluate(unit: Side, anchor: Side, df: ReadonlyMap<string, number>): Eval {
  const shared = unit.tokens.filter((t) => anchor.tokens.includes(t));
  const distinctive = shared.filter((t) => isDistinctive(t, df));
  const m = matches(unit, anchor, df);
  const score = jaccard(unit.tokens, anchor.tokens);
  if (m) return { kind: m.kind, outcome: m.kind, score, shared, distinctive };
  const fail = (outcome: string): Eval => ({ kind: null, outcome, score, shared, distinctive });
  const dt = unit.time - anchor.time;
  if (unit.source === anchor.source) return fail("same-source");
  if (!Number.isFinite(unit.time) || !Number.isFinite(anchor.time) || dt < 0 || dt > CLUSTER_WINDOW_HOURS * 3_600_000) return fail("window");
  if (unit.roundup || anchor.roundup) return fail("roundup");
  if (shared.length < MIN_SHARED_TOKENS) return fail(`shared<${MIN_SHARED_TOKENS}`);
  if (distinctive.length === 0) return fail("no-distinctive");
  return fail(`jaccard<${JACCARD_MIN.toFixed(2)}`);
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
