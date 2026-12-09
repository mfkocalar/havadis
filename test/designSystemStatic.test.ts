import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

/**
 * Static design-system gate (Phase 27, D-05 and D-08): the front-page tree holds no warm-palette
 * class, display font, case or tracking utility, ring utility or animation, and globals.css keeps
 * the forced-colors, print, narrow-width and reduced-motion rules. Comments count, so reword a
 * comment rather than name a banned class. Hermetic: file reads only.
 */

const root = process.cwd();
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

function walk(dir: string): string[] {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) return walk(rel);
    return /\.(tsx?|css)$/.test(e.name) ? [rel] : [];
  });
}

const FILES = [
  ...walk("src/app"),
  ...walk("src/components"),
  "src/lib/cveChipStyles.ts",
  "src/lib/filterControlStyles.ts",
];

const BANNED: Array<[string, RegExp]> = [
  ["warm-palette class", /\b(?:stone|orange|yellow|red|slate)-\d{2,3}\b/],
  ["display font class", /font-display/],
  ["uppercase utility", /\buppercase\b/],
  ["tracking utility", /\btracking-/],
  ["ring utility", /\bring-/],
];

test("the front-page tree uses no warm palette, display font, case, tracking or ring utility", () => {
  const hits: string[] = [];
  for (const file of FILES) {
    const src = read(file);
    for (const [what, re] of BANNED) if (re.test(src)) hits.push(`${file}: ${what}`);
  }
  assert.deepEqual(hits, [], `scanned ${FILES.join(", ")}`);
});

test("globals.css and layout.tsx hold no keyframes or animation", () => {
  for (const file of ["src/app/globals.css", "src/app/layout.tsx"]) {
    const src = read(file);
    assert.ok(!/@keyframes/.test(src), `${file} has @keyframes`);
    assert.ok(!/\banimation\b/.test(src), `${file} has an animation property`);
    assert.ok(!/\banimate-/.test(src), `${file} has an animate- class`);
  }
});

test("globals.css keeps the forced-colors, print, narrow-width and reduced-motion rules", () => {
  const css = read("src/app/globals.css");
  const block = (head: RegExp) => {
    const m = head.exec(css);
    assert.ok(m, `globals.css has no ${head}`);
    let depth = 0;
    for (let i = css.indexOf("{", m.index); i < css.length; i++) {
      if (css[i] === "{") depth += 1;
      else if (css[i] === "}" && --depth === 0) return css.slice(m.index, i + 1);
    }
    throw new Error(`unterminated ${head}`);
  };
  const forced = block(/@media \(forced-colors: active\)/);
  assert.match(forced, /\[data-frame-line\]/);
  assert.match(forced, /\[data-mark\]/);
  assert.match(block(/@media print/), /\[data-frame\]\s*\{\s*display:\s*none/);
  assert.match(block(/@media \(width < 40rem\)/), /body\s*\{\s*background-image:\s*none/);
  assert.match(block(/@media \(prefers-reduced-motion: reduce\)/), /transition:\s*none/);
});
