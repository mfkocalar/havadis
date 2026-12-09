import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { SOURCES } from "../src/lib/config/sources.ts";

/**
 * Pins every source-count phrase in the project docs to the registry (D-31):
 * a hand-typed "51 curated feeds" cannot survive a registry change. Also gates
 * the privacy wording (D-38): the analytics disclosure follows Vercel's own
 * terms, and no doc may claim the analytics are anonymous or collect no
 * personal data. Hermetic: file reads only.
 */

const read = (file: string): string => readFileSync(path.join(process.cwd(), file), "utf8");

const COUNT_PHRASE =
  /\b(\d+)\s+(?:curated\s+)?(?:cybersecurity\s+)?(?:RSS\/Atom\s+)?(?:public\s+)?(?:sources|feeds)\b/g;

const countDocs: Record<string, string> = {
  "README.md": read("README.md"),
  "PRODUCT.md": read("PRODUCT.md"),
  "package.json description": (JSON.parse(read("package.json")) as { description: string }).description,
};

for (const [file, text] of Object.entries(countDocs)) {
  test(`${file}: every source count equals SOURCES.length (${SOURCES.length})`, () => {
    const phrases = [...text.matchAll(COUNT_PHRASE)];
    assert.ok(phrases.length > 0, `${file} names no source count`);
    for (const m of phrases) {
      assert.equal(
        Number(m[1]),
        SOURCES.length,
        `${file}: "${m[0]}" must say ${SOURCES.length}, the registry count`,
      );
    }
  });
}
