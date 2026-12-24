import { test } from "node:test";
import assert from "node:assert/strict";
import * as styles from "./filterControlStyles.ts";

/**
 * Class-shape gate for the console control constants (D-05). Every constant is
 * one whole literal that names token roles only, with no `dark:` variant and
 * no ring utility. Contrast is owned by test/designTokens.test.ts, which
 * measures the roles themselves in both themes. Hermetic: no file reads.
 */

const ROLES = ["ink", "ground", "surface", "raised", "edge", "ink-muted", "ink-subtle", "transparent", "identity"]; // identity: link underline on text buttons (UI-SPEC accent rule)

const COLOR_UTILITY = /^(?:[^\s:]+:)*(?:text|bg|border|outline|decoration)-([a-z-]+?)(?:\/\d+)?$/;
// Sizing and style utilities that share a colour prefix but carry no colour.
const NOT_A_COLOUR = new Set(["meta", "body", "heading", "display", "offset-2", "2", "1", "0", "wrap", "nowrap"]);

test("the export names are the ones the console and the advisories page use", () => {
  assert.deepEqual(Object.keys(styles).sort(), [
    "CONTROL_FOCUS_CLASSES",
    "MUTED_CONTROL_TEXT_CLASSES",
    "SEGMENT_BASE_CLASSES",
    "SEGMENT_GROUP_CLASSES",
    "SEGMENT_IDLE_CLASSES",
    "SEGMENT_PRESSED_CLASSES",
    "TEXT_BUTTON_CLASSES",
    "segmentClasses",
  ]);
});

test("segmentClasses output is byte-identical to the strings the console composed before the move", () => {
  assert.equal(
    styles.segmentClasses(true),
    "inline-flex h-8 items-center gap-2 px-3 text-meta font-semibold whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink rounded-md bg-raised font-semibold text-ink outline outline-1 -outline-offset-1 outline-edge",
  );
  assert.equal(
    styles.segmentClasses(false),
    "inline-flex h-8 items-center gap-2 px-3 text-meta font-semibold whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink rounded-md text-ink-muted hover:text-ink",
  );
});

for (const [name, value] of Object.entries(styles as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string")) {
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
