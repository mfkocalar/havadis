import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  FIXTURE_GUARD_MESSAGE,
  FIXTURE_KEY_SUFFIX,
  FIXTURE_VARIANT_MESSAGE,
  fixtureCacheKey,
  fixtureEditionEnabled,
  fixtureVariant,
} from "./fixtureMode.ts";

/**
 * Table test of the fixture switch's allow-list guard (D-02, MOB-01). Every case
 * passes its own env object, so process.env is never mutated here.
 */

// Not NodeJS.ProcessEnv: next/types makes NODE_ENV required there, which fails the build type-check.
type Env = Record<string, string | undefined>;

const SWITCH = "HAVADIS_FIXTURE_EDITION";
const LOCAL = "HAVADIS_FIXTURE_LOCAL";

const allowed: Array<[string, Env]> = [
  ["switch 1 with GITHUB_ACTIONS true", { [SWITCH]: "1", GITHUB_ACTIONS: "true" }],
  ["switch 1 with HAVADIS_FIXTURE_LOCAL 1", { [SWITCH]: "1", [LOCAL]: "1" }],
  ["VERCEL_ENV preview with HAVADIS_FIXTURE_LOCAL 1 (only production is refused)", { [SWITCH]: "1", [LOCAL]: "1", VERCEL_ENV: "preview" }],
  [
    "an unrelated VERCEL_ variable beside the local opt-in (no prefix matching)",
    { [SWITCH]: "1", [LOCAL]: "1", VERCEL_PLUGIN_BOOTSTRAP_HINTS: "x" },
  ],
];

const off: Array<[string, Env]> = [
  ["switch unset", {}],
  ["switch 0", { [SWITCH]: "0" }],
  ["switch true", { [SWITCH]: "true" }],
];

const throwing: Array<[string, Env]> = [
  ["switch alone", { [SWITCH]: "1" }],
  ["CI 1", { [SWITCH]: "1", CI: "1" }],
  ["VERCEL 1", { [SWITCH]: "1", VERCEL: "1" }],
  ["VERCEL_ENV production", { [SWITCH]: "1", VERCEL_ENV: "production" }],
  ["VERCEL_ENV production with CI 1", { [SWITCH]: "1", VERCEL_ENV: "production", CI: "1" }],
  ["VERCEL_ENV production with GITHUB_ACTIONS true", { [SWITCH]: "1", VERCEL_ENV: "production", GITHUB_ACTIONS: "true" }],
  ["VERCEL_ENV production with HAVADIS_FIXTURE_LOCAL 1", { [SWITCH]: "1", VERCEL_ENV: "production", [LOCAL]: "1" }],
  ["GITHUB_ACTIONS false", { [SWITCH]: "1", GITHUB_ACTIONS: "false" }],
  ["GITHUB_ACTIONS 1 (not exact)", { [SWITCH]: "1", GITHUB_ACTIONS: "1" }],
  ["HAVADIS_FIXTURE_LOCAL true (not exact)", { [SWITCH]: "1", [LOCAL]: "true" }],
  ["HAVADIS_FIXTURE_LOCAL 0", { [SWITCH]: "1", [LOCAL]: "0" }],
];

for (const [name, env] of off) {
  test(`fixtureEditionEnabled is false: ${name}`, () => {
    assert.equal(fixtureEditionEnabled(env), false);
  });
}

for (const [name, env] of allowed) {
  test(`fixtureEditionEnabled is true: ${name}`, () => {
    assert.equal(fixtureEditionEnabled(env), true);
  });
}

for (const [name, env] of throwing) {
  test(`fixtureEditionEnabled throws the guard message: ${name}`, () => {
    assert.throws(
      () => fixtureEditionEnabled(env),
      (err: unknown) => err instanceof Error && err.message === FIXTURE_GUARD_MESSAGE,
    );
  });
}

test("the guard message is fixed text and names no environment value", () => {
  assert.equal(
    FIXTURE_GUARD_MESSAGE,
    "HAVADIS_FIXTURE_EDITION=1 is honoured only in GitHub Actions or with HAVADIS_FIXTURE_LOCAL=1 from the local npm scripts",
  );
});

test("fixtureCacheKey is unchanged when off, suffixed when allowed, and throws when disallowed", () => {
  assert.equal(fixtureCacheKey("edition-v1", {}), "edition-v1");
  assert.equal(fixtureCacheKey("edition-v1", { [SWITCH]: "0" }), "edition-v1");
  assert.equal(FIXTURE_KEY_SUFFIX, "-fixture");
  assert.equal(fixtureCacheKey("edition-v1", { [SWITCH]: "1", GITHUB_ACTIONS: "true" }), "edition-v1-fixture");
  assert.equal(fixtureCacheKey("edition-v1", { [SWITCH]: "1", [LOCAL]: "1" }), "edition-v1-fixture");
  assert.throws(() => fixtureCacheKey("edition-v1", { [SWITCH]: "1", CI: "1" }), {
    message: FIXTURE_GUARD_MESSAGE,
  });
});

test("fixtureCacheKey names the variant, so no variant shares a key with another", () => {
  const on = { [SWITCH]: "1", [LOCAL]: "1" };
  assert.equal(fixtureCacheKey("edition-v1", { ...on, HAVADIS_FIXTURE_VARIANT: "empty" }), "edition-v1-fixture-empty");
  assert.equal(fixtureCacheKey("edition-v1", { ...on, HAVADIS_FIXTURE_VARIANT: "outage" }), "edition-v1-fixture-outage");
  assert.equal(fixtureCacheKey("edition-v1", { ...on, HAVADIS_FIXTURE_VARIANT: "" }), "edition-v1-fixture");
});

test("HAVADIS_FIXTURE_EDITION is not set in the npm test process", () => {
  // Assumes node:test runs each test file in its own child process (the default
  // --test isolation), so noUpstream.test.ts, which sets the switch inside its
  // own process, cannot leak it into this one.
  assert.notEqual(
    process.env.HAVADIS_FIXTURE_EDITION,
    "1",
    "HAVADIS_FIXTURE_EDITION=1 must never be set for the whole npm test process: the switch belongs on the build step and the viewport job only",
  );
});

test("snapshot.ts routes its one cache seam through fixtureCacheKey exactly once", () => {
  const text = readFileSync(new URL("../snapshot.ts", import.meta.url), "utf8");
  assert.equal(text.split("[fixtureCacheKey(key)]").length - 1, 1);
});

const VARIANT = "HAVADIS_FIXTURE_VARIANT";
const FIXTURE_ON: Env = { [SWITCH]: "1", [LOCAL]: "1" };

test("fixtureVariant is default when the variable is unset or empty, with the fixture on or off", () => {
  for (const base of [{}, FIXTURE_ON]) {
    assert.equal(fixtureVariant(base), "default");
    assert.equal(fixtureVariant({ ...base, [VARIANT]: "" }), "default");
  }
});

test("fixtureVariant returns empty, outage and patch-tuesday in an allowed fixture environment", () => {
  for (const value of ["empty", "outage", "patch-tuesday"]) {
    assert.equal(fixtureVariant({ ...FIXTURE_ON, [VARIANT]: value }), value);
    assert.equal(fixtureVariant({ [SWITCH]: "1", GITHUB_ACTIONS: "true", [VARIANT]: value }), value);
  }
});

test("the variant message names every accepted value, patch-tuesday included, and the guard still covers it", () => {
  assert.match(FIXTURE_VARIANT_MESSAGE, /empty, outage or patch-tuesday/);
  assert.throws(() => fixtureVariant({ [VARIANT]: "patch-tuesday" }), { message: FIXTURE_VARIANT_MESSAGE });
  assert.throws(() => fixtureVariant({ [SWITCH]: "1", CI: "1", [VARIANT]: "patch-tuesday" }), { message: FIXTURE_GUARD_MESSAGE });
  assert.throws(() => fixtureVariant({ [SWITCH]: "1", VERCEL_ENV: "production", GITHUB_ACTIONS: "true", [VARIANT]: "patch-tuesday" }), { message: FIXTURE_GUARD_MESSAGE });
  assert.equal(fixtureCacheKey("k", { ...FIXTURE_ON, [VARIANT]: "patch-tuesday" }), "k-fixture-patch-tuesday");
});

test("a variant without the fixture switch throws the variant message", () => {
  assert.throws(() => fixtureVariant({ [VARIANT]: "empty" }), { message: FIXTURE_VARIANT_MESSAGE });
  assert.throws(() => fixtureVariant({ [SWITCH]: "0", [LOCAL]: "1", [VARIANT]: "outage" }), {
    message: FIXTURE_VARIANT_MESSAGE,
  });
});

test("a variant with the switch in a disallowed environment throws the guard message", () => {
  assert.throws(() => fixtureVariant({ [SWITCH]: "1", CI: "1", [VARIANT]: "empty" }), {
    message: FIXTURE_GUARD_MESSAGE,
  });
});

test("any other variant value throws the one fixed variant message (never the value)", () => {
  for (const value of ["Empty", "1", "outage ", "default", "patch_tuesday", "Patch-Tuesday"]) {
    assert.throws(() => fixtureVariant({ ...FIXTURE_ON, [VARIANT]: value }), { message: FIXTURE_VARIANT_MESSAGE });
  }
});

test("HAVADIS_FIXTURE_VARIANT is not set in the npm test process", () => {
  assert.equal(
    process.env[VARIANT],
    undefined,
    "HAVADIS_FIXTURE_VARIANT must never be set for the whole npm test process: it belongs on a variant build step and its viewport step only",
  );
});
