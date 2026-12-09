import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { contrast, hexToLinear } from "./fixtures/contrast.ts";

/**
 * Contrast gate for the Phase 27 UI-SPEC colour roles (Obsidian bulletin),
 * measured on the real values in src/app/globals.css in both themes. Dark is
 * `:root`; light is the one `prefers-color-scheme: light` block. Later plans
 * inherit these roles, so a token edit cannot silently break the UI-SPEC
 * table. Text pairs T1-T15 need 4.5:1 (WCAG SC 1.4.3), non-text pairs N1-N15
 * need 3:1 (SC 1.4.11). Ground is --background, ink is --foreground.
 *
 * Documented exemptions, not measured: rule on ground and surface (a
 * decorative divider), grid on ground (a decorative texture), and crit and
 * high on the ink-filled pressed segment (the segment label carries the
 * meaning, and the hue is never the only signal). Hermetic: file reads only.
 */

const css = readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");

/** Every six-digit hex custom property declared in a CSS block. */
function hexProps(block: string): Record<string, string> {
  const props: Record<string, string> = {};
  for (const m of block.matchAll(/--([a-z-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) props[m[1]] = m[2];
  return props;
}

function rootBlock(source: string): string {
  const m = source.match(/:root\s*\{([^}]*)\}/);
  assert.ok(m, "a :root block exists");
  return m[1];
}

const lightMedia = css.match(/@media \(prefers-color-scheme: light\)\s*\{\s*(:root\s*\{[^}]*\})/);
assert.ok(lightMedia, "a light :root block exists in globals.css");

const THEMES: Record<string, Record<string, string>> = {
  dark: hexProps(rootBlock(css)),
  light: hexProps(rootBlock(lightMedia[1])),
};

const ROLES = [
  "background",
  "grid",
  "surface",
  "raised",
  "rule",
  "foreground",
  "ink-muted",
  "ink-subtle",
  "edge",
  "identity",
  "crit",
  "crit-text",
  "crit-fill",
  "high",
  "high-text",
  "high-fill",
];

// Pair names use the Tailwind role names: ground = background, ink = foreground.
const ROLE_OF: Record<string, string> = { ground: "background", ink: "foreground" };
const role = (name: string) => ROLE_OF[name] ?? name;

const TEXT_PAIRS: Array<[string, string, string]> = [
  ["T1", "ink", "ground"],
  ["T2", "ink", "surface"],
  ["T3", "ink", "raised"],
  ["T4", "ink-muted", "ground"],
  ["T5", "ink-muted", "surface"],
  ["T6", "ink-muted", "raised"],
  ["T7", "ink-subtle", "ground"],
  ["T8", "ink-subtle", "surface"],
  ["T9", "ink-subtle", "raised"],
  ["T10", "ground", "ink"],
  ["T11", "ground", "ink-muted"],
  ["T12", "crit-text", "crit-fill"],
  ["T13", "high-text", "high-fill"],
  ["T14", "crit-text", "surface"],
  ["T15", "high-text", "surface"],
];

const NON_TEXT_PAIRS: Array<[string, string, string]> = [
  ["N1", "edge", "ground"],
  ["N2", "edge", "surface"],
  ["N3", "edge", "raised"],
  ["N4", "identity", "ground"],
  ["N5", "identity", "surface"],
  ["N6", "identity", "raised"],
  ["N7", "crit", "ground"],
  ["N8", "crit", "surface"],
  ["N9", "crit", "raised"],
  ["N10", "crit", "crit-fill"],
  ["N11", "high", "ground"],
  ["N12", "high", "surface"],
  ["N13", "high", "raised"],
  ["N14", "high", "high-fill"],
  ["N15", "ground", "ink"],
];

test("dark is the default: :root declares color-scheme dark and no dark media block remains", () => {
  assert.match(rootBlock(css), /color-scheme:\s*dark\s*;/);
  assert.match(lightMedia[1], /color-scheme:\s*light\s*;/);
  assert.doesNotMatch(css, /prefers-color-scheme:\s*dark/);
  assert.equal(css.match(/prefers-color-scheme:\s*light/g)?.length, 1, "exactly one light media block");
});

for (const [theme, props] of Object.entries(THEMES)) {
  test(`${theme} theme: every UI-SPEC colour role is a six-digit hex and no accent role remains`, () => {
    for (const r of ROLES) assert.ok(props[r], `--${r} missing in the ${theme} theme`);
    assert.deepEqual(Object.keys(props).sort(), [...ROLES].sort(), `${theme}: role list is exactly the 16 UI-SPEC roles`);
  });

  test(`${theme} theme: text pairs T1-T15 are at least 4.5:1`, () => {
    for (const [id, fg, bg] of TEXT_PAIRS) {
      const ratio = contrast(hexToLinear(props[role(fg)]), hexToLinear(props[role(bg)]));
      assert.ok(ratio >= 4.5, `${theme}: ${id} ${fg} on ${bg} is ${ratio.toFixed(2)}, needs 4.5`);
    }
  });

  test(`${theme} theme: non-text pairs N1-N15 are at least 3:1`, () => {
    for (const [id, fg, bg] of NON_TEXT_PAIRS) {
      const ratio = contrast(hexToLinear(props[role(fg)]), hexToLinear(props[role(bg)]));
      assert.ok(ratio >= 3, `${theme}: ${id} ${fg} on ${bg} is ${ratio.toFixed(2)}, needs 3`);
    }
  });
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx|css)$/.test(e.name) ? [p] : [];
  });
}

test("coral and blue are text only through the -text role (D-09)", () => {
  const bad: string[] = [];
  for (const file of sourceFiles(path.join(process.cwd(), "src"))) {
    const m = readFileSync(file, "utf8").match(/\btext-(?:crit|high)(?!-text)(?![\w-])/);
    if (m) bad.push(`${path.relative(process.cwd(), file)}: ${m[0]}`);
  }
  assert.deepEqual(bad, [], "use text-crit-text / text-high-text, never text-crit / text-high");
});
