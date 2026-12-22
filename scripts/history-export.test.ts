import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * The export script runs as a child process (D-14). Every refusal case stops before createStore.
 * The two success/failure cases preload a stub `fetch` that answers only the fake host, so no
 * request leaves the machine; the stub records each command it saw.
 */

const SCRIPT = new URL("./history-export.ts", import.meta.url).pathname;
const URL_VALUE = "https://fake-kv.example.invalid";
const RO_TOKEN = "faketoken-31-ro";
const RW_TOKEN = "faketoken-31-rw";
const READ_ONLY = { HAVADIS_KV_READ: "1", KV_REST_API_URL: URL_VALUE, KV_REST_API_READ_ONLY_TOKEN: RO_TOKEN };

const STUB = `
import fs, { appendFileSync, readFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const data = JSON.parse(readFileSync(process.env.STUB_DATA, "utf8"));
if (data.failWrite) {
  // A write that lands 5 bytes and then fails, as a full disk would.
  const real = fs.writeFileSync;
  fs.writeFileSync = (target, body, options) => {
    if (options?.flag === "a") return real(target, body, options); // appendFileSync (the stub log) lands here
    real(target, String(body).slice(0, 5), options);
    throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
  };
  syncBuiltinESMExports();
}
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const flat = (k) => [...Object.entries(data.hashes[k] ?? {})].flat();
function answer(args) {
  const name = String(args[0]).toLowerCase();
  appendFileSync(process.env.STUB_LOG, name + "\\n");
  if (data.refuse === name) return { error: "NOPERM no permissions to run the command" };
  if (name === "mget") return { result: args.slice(1).map((k) => data.strings[String(k)] ?? null) };
  if (name === "hscan") return { result: ["0", flat(String(args[1]))] };
  if (name === "hgetall") return { result: flat(String(args[1])) };
  throw new Error("stub: unexpected command " + name);
}
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input.url ?? String(input);
  if (new URL(url).host !== "fake-kv.example.invalid") throw new Error("stub: unexpected host");
  const body = JSON.parse(init.body);
  // The SDK batches same-tick commands into one pipeline request: an array of commands.
  if (Array.isArray(body[0])) return json(body.map(answer));
  const r = answer(body);
  return json(r, r.error ? 400 : 200);
};
`;

function run(env: Record<string, string>, args: string[] | null, extra: { preload?: { data: unknown } } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "history-export-"));
  const out = path.join(dir, "history.json");
  const log = path.join(dir, "commands.log");
  const nodeArgs = ["--experimental-strip-types"];
  const childEnv: Record<string, string> = { PATH: process.env.PATH ?? "", ...env };
  if (extra.preload) {
    const stub = path.join(dir, "stub.mjs");
    const data = path.join(dir, "data.json");
    writeFileSync(stub, STUB);
    writeFileSync(data, JSON.stringify(extra.preload.data));
    writeFileSync(log, "");
    nodeArgs.push("--import", stub);
    childEnv.STUB_DATA = data;
    childEnv.STUB_LOG = log;
  }
  nodeArgs.push(SCRIPT, ...(args ?? ["--out", out]));
  const r = spawnSync("node", nodeArgs, { env: childEnv as NodeJS.ProcessEnv, encoding: "utf8", timeout: 20_000 });
  return { ...r, out, dir, log, text: `${r.stdout}${r.stderr}` };
}

const secretsAbsent = (text: string) => {
  for (const v of [URL_VALUE, "fake-kv.example.invalid", RO_TOKEN, RW_TOKEN, "faketoken"]) assert.ok(!text.includes(v), `output contains ${v}`);
};

test("refuses to export when the fixture switch is on: exit 1, fixed message, no file", () => {
  const r = run({ HAVADIS_FIXTURE_EDITION: "1", HAVADIS_FIXTURE_LOCAL: "1", ...READ_ONLY }, null);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /refusing to export: the fixture switch is on/);
  assert.equal(existsSync(r.out), false);
  secretsAbsent(r.text);
});

test("refuses to export when the fixture switch is set in a disallowed environment too", () => {
  const r = run({ HAVADIS_FIXTURE_EDITION: "1" }, null);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /refusing to export: the fixture switch is on/);
});

test("refuses to export with no KV variables (store mode off): exit 1, no file", () => {
  const r = run({}, null);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /refusing to export: set HAVADIS_KV_READ=1 with the read-only token/);
  assert.equal(existsSync(r.out), false);
});

test("refuses to export in read-write mode and prints neither the URL nor a token (T-31-16, T-31-19)", () => {
  const r = run({ VERCEL_ENV: "production", KV_REST_API_URL: URL_VALUE, KV_REST_API_TOKEN: RW_TOKEN }, null);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /refusing to export: set HAVADIS_KV_READ=1 with the read-only token/);
  assert.equal(existsSync(r.out), false);
  secretsAbsent(r.text);
});

test("without --out it exits 2 with a usage line", () => {
  const r = run(READ_ONLY, []);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: .*--out <path>/);
  secretsAbsent(r.text);
});

test("refuses to overwrite an existing file: exit 2, file untouched, no command sent (T-31-17)", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "history-export-"));
  const out = path.join(dir, "existing.json");
  writeFileSync(out, "keep me");
  const r = run(READ_ONLY, ["--out", out], { preload: { data: {} } });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /refusing to overwrite an existing file/);
  assert.equal(readFileSync(out, "utf8"), "keep me");
  assert.equal(readFileSync(r.log, "utf8"), "", "no command reached the store");
  secretsAbsent(r.text);
});

const SEEDED = {
  strings: { "prod:v1:h:meta": '{"v":1}' },
  hashes: {
    "prod:v1:h:i": { AAAAAAAAAAAA: "s1", BBBBBBBBBBBB: "s2" },
    "prod:v1:h:c": { "CVE-2099-0001": "c1" },
  },
};

test("a successful export writes a 0600 file with every record and prints numbers only (HIST-04, T-31-16)", () => {
  const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const data = { ...SEEDED, hashes: { ...SEEDED.hashes, [`prod:v1:h:ev:${day}`]: { e1: "ev1", e2: "ev2" } } };
  const r = run(READ_ONLY, null, { preload: { data } });
  assert.equal(r.status, 0, r.text);
  assert.equal(statSync(r.out).mode & 0o777, 0o600);
  const file = JSON.parse(readFileSync(r.out, "utf8"));
  assert.equal(file.meta, '{"v":1}');
  assert.deepEqual(file.stories, { AAAAAAAAAAAA: "s1", BBBBBBBBBBBB: "s2" });
  assert.deepEqual(file.cves, { "CVE-2099-0001": "c1" });
  assert.deepEqual(file.events, { [day]: { e1: "ev1", e2: "ev2" } });
  assert.equal(r.stdout.trim(), 'history-export {"stories":2,"cves":1,"days":1,"events":2}');
  secretsAbsent(r.text);
  for (const id of ["AAAAAAAAAAAA", "CVE-2099-0001", "ev1"]) assert.ok(!r.text.includes(id), `output contains ${id}`);
  const sent = new Set(readFileSync(r.log, "utf8").split("\n").filter(Boolean));
  assert.deepEqual([...sent].sort(), ["hgetall", "hscan", "mget"], "reads only");
});

test("a refused listing command exits 1 with one readable message and writes no file (T-31-18)", () => {
  const r = run(READ_ONLY, null, { preload: { data: { ...SEEDED, refuse: "hscan" } } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /export failed: the store listing did not complete; no file written/);
  assert.equal(existsSync(r.out), false);
  secretsAbsent(r.text);
  assert.ok(!r.text.includes("NOPERM"), "no Upstash error text is echoed");
});

test("a failed write leaves no file at the output path and a retry under the same name succeeds", () => {
  const failed = run(READ_ONLY, null, { preload: { data: { ...SEEDED, failWrite: true } } });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /export failed: the file could not be written/);
  assert.equal(existsSync(failed.out), false, "no partial file at the output path");
  assert.deepEqual(readdirSync(failed.dir).sort(), ["commands.log", "data.json", "stub.mjs"], "no temp file left behind");
  const retry = run(READ_ONLY, ["--out", failed.out], { preload: { data: SEEDED } });
  assert.equal(retry.status, 0, retry.text);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(failed.out, "utf8")).stories).sort(), ["AAAAAAAAAAAA", "BBBBBBBBBBBB"]);
});
