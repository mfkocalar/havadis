import { test } from "node:test";
import assert from "node:assert/strict";
import * as styles from "./filterControlStyles.ts";

/**
 * Class-shape gate for the filter control constants (D-05). Every constant is
 * one whole literal that names token roles only, with no `dark:` variant and
 * no ring utility. Contrast is owned by test/designTokens.test.ts, which
 * measures the roles themselves in both themes. Hermetic: no file reads.
 */

const ROLES = ["ink", "ground", "surface", "raised", "edge", "ink-muted", "ink-subtle", "transparent"];

const COLOR_UTILITY = /^(?:[^\s:]+:)*(?:text|bg|border|outline|decoration)-([a-z-]+?)(?:\/\d+)?$/;
// Sizing and style utilities that share a colour prefix but carry no colour.
const NOT_A_COLOUR = new Set(["meta", "body", "heading", "display", "offset-2", "2", "1", "0", "wrap", "nowrap"]);

test("the existing export names are unchanged", () => {
  assert.deepEqual(Object.keys(styles).sort(), [
    "CONTROL_FOCUS_CLASSES",
    "MUTED_CONTROL_TEXT_CLASSES",
    "NEUTRAL_CONTROL_CLASSES",
    "PILL_BASE_CLASSES",
    "PILL_PRESSED_CLASSES",
    "PILL_UNPRESSED_CLASSES",
    "PRESSED_COUNT_TEXT_CLASSES",
    "READ_ROW_CLASSES",
    "ZERO_COUNT_CONTROL_CLASSES",
  ]);
});

for (const [name, value] of Object.entries(styles)) {
  test(`${name}: one whole literal, token roles only, no dark: variant, no ring`, () => {
    assert.equal(typeof value, "string");
    assert.equal(value, value.trim());
    assert.doesNotMatch(value, /\s{2,}/, "single spaces only");
    for (const cls of value.split(" ")) {
      assert.doesNotMatch(cls, /(?:^|:)dark:|^dark:/, `${cls}: dark: variant`);
      assert.doesNotMatch(cls, /(?:^|:)ring(?:-|$)/, `${cls}: ring utility`);
      const m = cls.match(COLOR_UTILITY);
      if (!m || NOT_A_COLOUR.has(m[1])) continue;
      assert.ok(ROLES.includes(m[1]), `${name}: ${cls} names "${m[1]}", not a token role`);
    }
  });
}
