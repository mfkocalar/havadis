import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * Phase 32 review fixes that live in components, which this repo pins by reading the source
 * (UI-SPEC "Interaction and Accessibility"). Hermetic: file reads only.
 */

const read = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");
const LIST = read("src/app/advisories/VendorList.tsx");

test("UI-1: the count line is the only live region of the results; the box around it and the loading line are not", () => {
  // The results box is the element that holds the hidden-by-signal and failed-day lines.
  const boxAt = LIST.lastIndexOf("<div", LIST.indexOf("view.hidden.map"));
  const boxTag = LIST.slice(boxAt, LIST.indexOf(">", boxAt));
  assert.doesNotMatch(boxTag, /role=/, "the results box must not be a live region");

  const loading = LIST.split("\n").find((l) => l.includes("Loading CVEs…"));
  assert.ok(loading);
  assert.doesNotMatch(loading, /role=/, "the loading line must not be a live region");

  assert.match(LIST, /<p role="status"[^>]*>\{[^}]*countLine\(/, "the count line carries role=status");
});

test("UI-1: the failed-day lines stay visible in the results box", () => {
  const boxAt = LIST.lastIndexOf("<div", LIST.indexOf("view.hidden.map"));
  const box = LIST.slice(boxAt, LIST.indexOf("</div>", boxAt));
  assert.match(box, /failedDays\.map\(\(day\) => <p /);
  assert.match(box, /could not be loaded/);
});
