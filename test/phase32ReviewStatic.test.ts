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

const FILTERS = read("src/app/advisories/AdvisoryFilters.tsx");
const handler = (src: string, label: string) => {
  const at = src.search(new RegExp(`>\\s*${label}\\s*</button>`));
  assert.ok(at > 0, `${label} button exists`);
  return src.slice(src.lastIndexOf("<button", at), at);
};

test("UI-2: a reset moves focus to the first filter control, from the filter Reset and from the empty-state Reset that unmounts", () => {
  assert.match(FILTERS, /export function focusFirstFilter\(/);
  assert.match(handler(FILTERS, "Reset filters").replace(/\s+/g, " "), /onClick=\{\(\) => \{[^}]*setAdvisoryFilters\(DEFAULT_ADVISORY_FILTERS\);[^}]*focusFirstFilter\(\)/);
  assert.match(handler(LIST, "Reset filters"), /focusFirstFilter\(\)/);
  assert.match(LIST, /import \{[^}]*\bfocusFirstFilter\b[^}]*\} from "\.\/AdvisoryFilters"/);
});

test("UI-2: when the filter groups are collapsed (below md) the focus target is the Filters button", () => {
  assert.match(FILTERS, /id="advisory-filters-toggle"/);
  assert.match(FILTERS, /getElementById\("advisory-filters-toggle"\)/);
});

test("WR-03: the Briefing copy and the README do not promise vendor matching (the items carry no vendors)", () => {
  assert.doesNotMatch(read("src/components/Briefing.tsx"), /selected topics and vendors/);
  assert.doesNotMatch(read("README.md"), /selected topics and vendors/);
  assert.match(read("src/components/Briefing.tsx"), /followed by your selected topics\./);
});
