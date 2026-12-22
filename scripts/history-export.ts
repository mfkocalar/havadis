/**
 * Maintainer export of the change history to a local JSON file (HIST-04, D-14): the only recovery
 * path when the database has no backup.
 *
 * Run: HAVADIS_KV_READ=1 KV_REST_API_URL=... KV_REST_API_READ_ONLY_TOKEN=... \
 *      node --experimental-strip-types scripts/history-export.ts --out history-2026-12-21.json
 *
 * Never imported by src or a test. Read-only: it refuses unless the store is in read-only mode, so
 * it never uses the read-write token and sends no write command. It prints counts only, never an
 * env value, id or record. The file is written to a temp name, synced, then hard-linked to the
 * output path, so a failed write leaves nothing at that path. It is created with mode 0600 and never
 * overwrites an existing one; keep it out of the repository.
 *
 * Exit codes: 0 written; 1 refused (fixture switch, not read-only) or the listing failed (no file);
 * 2 bad arguments or the output file already exists.
 */
import { closeSync, existsSync, fsyncSync, linkSync, openSync, unlinkSync, writeFileSync } from "node:fs";
import { fixtureEditionEnabled } from "../src/lib/config/fixtureMode.ts";
import { exportHistory } from "../src/lib/history/export.ts";
import { createStore, kvMode } from "../src/lib/state/kv.ts";

let fixtureOn: boolean;
try {
  fixtureOn = fixtureEditionEnabled();
} catch {
  fixtureOn = true; // a disallowed switch is still a switch
}
if (fixtureOn) {
  console.error("refusing to export: the fixture switch is on");
  process.exit(1);
}
if (kvMode(process.env) !== "read-only") {
  console.error("refusing to export: set HAVADIS_KV_READ=1 with the read-only token");
  process.exit(1);
}

const flag = process.argv.indexOf("--out");
const out = flag === -1 ? undefined : process.argv[flag + 1];
if (!out) {
  console.error("usage: node --experimental-strip-types scripts/history-export.ts --out <path>");
  process.exit(2);
}
if (existsSync(out)) {
  console.error("refusing to overwrite an existing file");
  process.exit(2);
}

const json = await exportHistory(createStore(process.env), Date.now());
if (json === null) {
  console.error("export failed: the store listing did not complete; no file written");
  process.exit(1);
}
const tmp = `${out}.${process.pid}.tmp`;
let failure: unknown;
try {
  const fd = openSync(tmp, "wx", 0o600);
  try {
    writeFileSync(fd, json);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  linkSync(tmp, out); // fails on an existing target, so nothing is overwritten
} catch (err) {
  failure = err;
}
try {
  unlinkSync(tmp);
} catch {
  // the temp file was never created, or is already gone
}
if (failure !== undefined) {
  const exists = (failure as { code?: string }).code === "EEXIST" && existsSync(out);
  console.error(exists ? "refusing to overwrite an existing file" : "export failed: the file could not be written");
  process.exit(exists ? 2 : 1);
}

const dump = JSON.parse(json) as { stories: object; cves: object; events: Record<string, object> };
const events = Object.values(dump.events).reduce((n, day) => n + Object.keys(day).length, 0);
console.log(
  `history-export ${JSON.stringify({ stories: Object.keys(dump.stories).length, cves: Object.keys(dump.cves).length, days: Object.keys(dump.events).length, events })}`
);
