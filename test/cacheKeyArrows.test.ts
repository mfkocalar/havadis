import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * Pins the one cached arrow callback in src/lib/snapshot.ts (PLAT-04, F2).
 * `unstable_cache` derives its key from the callback's SOURCE TEXT plus the
 * key parts plus the arguments, so editing the arrow changes the key and
 * cold-starts the shared cache. The KEV and SSVC arrows are gone (ENR-13); the
 * budget lines live inside the producers, never in the arrow.
 *
 * It is a text scan, not a module import: `src/lib/snapshot.ts` cannot load
 * under `node --test` (it imports `next/cache`). It passes at HEAD by design:
 * it is a regression pin, so it is not a RED test.
 */

const SNAPSHOT = readFileSync(path.join(process.cwd(), "src/lib/snapshot.ts"), "utf8");

const ARROW = "cachedSnapshot(EDITION_CACHE_KEY, () => produceEdition(Date.now()));";

function occurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

test(`the cached arrow appears exactly once, unchanged: ${ARROW}`, () => {
  assert.equal(occurrences(SNAPSHOT, ARROW), 1);
});

test("snapshot.ts holds no other cache arrow", () => {
  assert.equal(occurrences(SNAPSHOT, "cachedSnapshot("), 1, "only the edition arrow calls the seam");
  assert.equal(occurrences(SNAPSHOT, "cachedLookup"), 0);
});
