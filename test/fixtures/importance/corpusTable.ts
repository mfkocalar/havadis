import { ACCEPTED_MISSES, CORPUS } from "./corpus.ts";

/**
 * D-27 review table for the importance corpus. Run it with
 * `node --experimental-strip-types test/fixtures/importance/corpusTable.ts`.
 *
 * Test-only report script: never imported by `src` or by a test. `npm test`
 * still runs it as a file with no tests (node's default test pattern takes
 * every `.ts` under a `test/` directory), so it stays network-free and always
 * exits 0; the plan 26-01 checkpoint (Task 3) judges the table, not this
 * script. It prints the labels only and runs no rule (none exists yet, D-27).
 *
 * One line per row: id | band | claim | incident | origin kind | source |
 * title | reason, then the accepted misses, then the last line
 * `rows: <total> real: <real> synthetic: <synthetic>`.
 */

let real = 0;
let synthetic = 0;
for (const r of CORPUS.rows) {
  const kind = r.origin.startsWith("synthetic:") ? "synthetic" : "real";
  if (kind === "real") real++;
  else synthetic++;
  console.log(
    [r.id, r.expect.band, r.expect.claim ?? "-", r.expect.incident ?? "-", kind, r.source, r.title, r.expect.reason].join(" | "),
  );
}
for (const m of ACCEPTED_MISSES) console.log(`accepted miss: ${m.id} | ${m.reason}`);
console.log(`rows: ${CORPUS.rows.length} real: ${real} synthetic: ${synthetic}`);
