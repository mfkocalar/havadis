import { ACCEPTED_MISSES, CORPUS } from "./corpus.ts";
import { evaluateRow, mismatches } from "./corpusEvaluate.ts";

/**
 * D-27 review table for the importance corpus. Run it with
 * `node --experimental-strip-types test/fixtures/importance/corpusTable.ts`.
 *
 * Test-only report script: never imported by `src` or by a test. `npm test`
 * still runs it as a file with no tests (node's default test pattern takes
 * every `.ts` under a `test/` directory), so it stays network-free and always
 * exits 0; the user judges the table at the plan 26-01 and 26-08 checkpoints,
 * not this script.
 *
 * One line per row: id | band | claim | incident | origin kind | source |
 * title | reason | detected (band, claim, incident, with `MISS` and what
 * differs when the rules disagree with the label), then the accepted misses,
 * then `misses: <n> unaccepted: <m>`, then the last line
 * `rows: <total> real: <real> synthetic: <synthetic>`.
 */

const accepted = new Set(ACCEPTED_MISSES.map((m) => m.id));
let real = 0;
let synthetic = 0;
let misses = 0;
let unaccepted = 0;
for (const r of CORPUS.rows) {
  const kind = r.origin.startsWith("synthetic:") ? "synthetic" : "real";
  if (kind === "real") real++;
  else synthetic++;
  const got = evaluateRow(r);
  const diff = mismatches(r, got);
  if (diff.length > 0) {
    misses++;
    if (!accepted.has(r.id)) unaccepted++;
  }
  const detected = `${got.band}, ${got.claim ?? "-"}, ${got.incident ?? "-"}`;
  console.log(
    [
      r.id,
      r.expect.band,
      r.expect.claim ?? "-",
      r.expect.incident ?? "-",
      kind,
      r.source,
      r.title,
      r.expect.reason,
      diff.length === 0 ? `detected: ${detected}` : `detected: ${detected} MISS (${diff.join("; ")})`,
    ].join(" | "),
  );
}
for (const m of ACCEPTED_MISSES) console.log(`accepted miss: ${m.id} | ${m.reason}`);
console.log(`misses: ${misses} unaccepted: ${unaccepted}`);
console.log(`rows: ${CORPUS.rows.length} real: ${real} synthetic: ${synthetic}`);
