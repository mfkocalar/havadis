import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as styles from "./cveChipStyles.ts";

/**
 * Class-shape and hue-ownership gate for the signal tag constants (D-18, D-09
 * amended). Every constant is one whole literal that names token roles only,
 * with no `dark:` variant and no ring utility. Coral roles live only in the
 * critical importance class, blue roles only in the high one, and cyan only as
 * the CVE link underline. Contrast is owned by test/designTokens.test.ts.
 * Hermetic: no network, no clock.
 */

const ROLES = [
  "ink", "ground", "surface", "raised", "edge", "ink-muted", "ink-subtle", "transparent",
  "crit", "crit-fill", "crit-text", "high", "high-fill", "high-text", "identity",
];
const CRIT_ROLES = ["crit", "crit-fill", "crit-text"];
const HIGH_ROLES = ["high", "high-fill", "high-text"];
const COLOR_UTILITY = /^(?:[^\s:]+:)*(?:text|bg|border|outline|decoration)-([a-z-]+?)(?:\/\d+)?$/;
// Sizing and style utilities that share a colour prefix but carry no colour.
const NOT_A_COLOUR = new Set(["meta", "body", "heading", "display", "offset-2", "2", "1", "0", "wrap", "nowrap", "dashed"]);

function roles(classes: string): string[] {
  return classes.split(" ").flatMap((cls) => {
    const m = cls.match(COLOR_UTILITY);
    return m && !NOT_A_COLOUR.has(m[1]) ? [m[1]] : [];
  });
}

/** Every exported class string, the importance object flattened to one entry per level. */
const CONSTANTS: Record<string, string> = {};
for (const [name, value] of Object.entries(styles)) {
  if (typeof value === "string") CONSTANTS[name] = value;
  else for (const [level, classes] of Object.entries(value)) CONSTANTS[`${name}.${level}`] = classes;
}

test("the export names are the signal tag set", () => {
  assert.deepEqual(Object.keys(styles).sort(), [
    "CVE_LINK_CLASSES",
    "EPSS_CLASSES",
    "EPSS_NOT_SCORED_CLASSES",
    "EPSS_STRONG_CLASSES",
    "EXPLOITED_TAG_CLASSES",
    "IMPORTANCE_TAG_CLASSES",
    "SEVERITY_TAG_CLASSES",
    "UNKNOWN_TOKEN_CLASSES",
  ]);
});

for (const [name, value] of Object.entries(CONSTANTS)) {
  test(`${name}: token roles only, no dark: variant, no ring`, () => {
    assert.equal(value, value.trim());
    assert.doesNotMatch(value, /\s{2,}/, "single spaces only");
    for (const cls of value.split(" ")) {
      assert.doesNotMatch(cls, /(?:^|:)dark:|^dark:/, `${cls}: dark: variant`);
      assert.doesNotMatch(cls, /(?:^|:)ring(?:-|$)/, `${cls}: ring utility`);
    }
    for (const role of roles(value)) assert.ok(ROLES.includes(role), `${name}: "${role}" is not a token role`);
  });

  test(`${name}: hue is importance and identity only`, () => {
    const used = roles(value);
    const critical = name === "IMPORTANCE_TAG_CLASSES.critical";
    const high = name === "IMPORTANCE_TAG_CLASSES.high";
    for (const role of used) {
      if (CRIT_ROLES.includes(role)) assert.ok(critical, `${name}: coral role ${role} outside the critical class`);
      if (HIGH_ROLES.includes(role)) assert.ok(high, `${name}: blue role ${role} outside the high class`);
      if (role === "identity") {
        assert.equal(name, "CVE_LINK_CLASSES", `${name}: cyan outside the CVE link`);
        assert.ok(value.includes("decoration-identity"), "cyan is only the underline");
      }
    }
  });
}

test("the importance words use the text roles, never the keyline roles as text colour", () => {
  const textRole = (classes: string) => classes.split(" ").find((c) => c.startsWith("text-") && c !== "text-meta");
  assert.equal(textRole(styles.IMPORTANCE_TAG_CLASSES.critical), "text-crit-text");
  assert.equal(textRole(styles.IMPORTANCE_TAG_CLASSES.high), "text-high-text");
});

test("the old palette chip constants are gone", () => {
  const source = readFileSync(new URL("./cveChipStyles.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /(?:stone|yellow|red|orange)-\d/);
  for (const name of ["KEV_CHIP_CLASSES", "SSVC_ACTIVE_CHIP_CLASSES", "SSVC_POC_CHIP_CLASSES", "EPSS_NONE_YET_CHIP_CLASSES"]) {
    assert.ok(!(name in styles), name);
  }
});

test("non-vacuity: a coral role in a neutral class is caught by the hue check", () => {
  assert.ok(roles("text-ink bg-crit-fill").some((r) => CRIT_ROLES.includes(r)));
});
