import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { SOURCES } from "../src/lib/config/sources.ts";

/**
 * Pins every source-count phrase in the project docs to the registry (D-31):
 * a hand-typed "51 curated feeds" cannot survive a registry change. Also gates
 * the privacy wording (D-38): the analytics disclosure follows Vercel's own
 * terms, and no doc may claim the analytics are anonymous or collect no
 * personal data. The docs may not name a `src/` path that does not exist
 * (G-27-2). The README may not name a backticked constant or environment
 * variable that appears nowhere in src/ (G-27-3). Hermetic: file reads only.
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

// JSX wraps long sentences across lines, so compare on collapsed whitespace.
const about = read("src/app/about/page.tsx").replace(/\s+/g, " ");
const prose: Record<string, string> = {
  "README.md": countDocs["README.md"],
  "PRODUCT.md": countDocs["PRODUCT.md"],
  "src/app/about/page.tsx": about,
};

test("About renders the registry length at build time", () => {
  assert.match(about, /\{SOURCES\.length\}/);
});

test("About names the five health states and the three importance bands", () => {
  for (const word of ["Healthy", "Quiet", "Backing off", "Degraded", "Unknown", "Critical", "High", "Normal"]) {
    assert.ok(about.includes(word), `about/page.tsx must describe "${word}"`);
  }
});

test("About says reader marks stay in the browser", () => {
  assert.match(about, /browser/);
  assert.match(about, /never sent to Havadis/);
});

for (const [file, text] of Object.entries(prose)) {
  if (file === "src/app/about/page.tsx" || file === "README.md" || file === "PRODUCT.md") {
    test(`${file}: analytics disclosed in Vercel's terms`, () => {
      assert.ok(text.includes("Vercel Web Analytics"), `${file} must name Vercel Web Analytics`);
      assert.ok(text.includes("24 hours"), `${file} must state the 24 hour hash lifetime`);
    });
  }
  test(`${file}: no privacy overclaim`, () => {
    assert.doesNotMatch(text, /no personal data|anonymous/i, `${file} overclaims privacy (D-38)`);
  });
}

test("README says flags and read marks stay in the browser", () => {
  assert.match(countDocs["README.md"], /never sent to Havadis/);
});

// G-27-2: a doc naming a deleted file (the removed front-page layout config) is stale.
const SRC_PATH = /\bsrc\/[\w./-]+/g;

for (const file of ["README.md", "PRODUCT.md", "DESIGN.md"]) {
  test(`${file}: every src/ path it names exists on disk`, () => {
    const paths = [...new Set([...read(file).matchAll(SRC_PATH)].map((m) => m[0].replace(/\.+$/, "")))];
    if (file !== "PRODUCT.md") assert.ok(paths.length > 0, `${file} names no src/ path; the pattern is broken`);
    const missing = paths.filter((p) => !existsSync(path.join(process.cwd(), p)));
    assert.deepEqual(missing, [], `${file} names src/ paths that do not exist: ${missing.join(", ")}`);
  });
}

// G-27-3: a README naming a retired constant (the old SSVC revalidate window) is stale.
const UPPER_SNAKE = /`([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)`/g;
const srcText = readdirSync(path.join(process.cwd(), "src"), { recursive: true, encoding: "utf8" })
  .filter((f) => /\.(?:ts|tsx|mjs|css)$/.test(f))
  .map((f) => read(`src/${f}`))
  .join("\n");

test("README.md: every UPPER_SNAKE name in backticks appears in src/", () => {
  const names = [...new Set([...read("README.md").matchAll(UPPER_SNAKE)].map((m) => m[1]))];
  assert.ok(names.length > 0, "README.md names no UPPER_SNAKE constant; the pattern is broken");
  const missing = names.filter((n) => !new RegExp(`\\b${n}\\b`).test(srcText));
  assert.deepEqual(missing, [], `README.md names constants that appear nowhere in src/: ${missing.join(", ")}`);
});
