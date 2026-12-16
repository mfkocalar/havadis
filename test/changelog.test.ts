import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * REL-02, REL-03, D-05, D-06: CHANGELOG.md is the hand-written release record.
 * Its first released heading must equal the package version (package.json and
 * package-lock.json), [Unreleased] sits above it, the SemVer rule opens the
 * file, and no internal planning code leaks into text meant for site users.
 */

const ROOT = process.cwd();
const changelog = readFileSync(path.join(ROOT, "CHANGELOG.md"), "utf8");
const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
const lock = JSON.parse(readFileSync(path.join(ROOT, "package-lock.json"), "utf8"));

const headings = [...changelog.matchAll(/^## (.+)$/gm)].map((m) => ({
  text: m[1],
  index: m.index ?? 0,
}));
const firstReleased = headings.find((h) => /^\[\d+\.\d+\.\d+\]/.test(h.text));

test("the first released heading equals the package.json version", () => {
  assert.ok(firstReleased, "no released heading found");
  const version = /^\[(\d+\.\d+\.\d+)\]/.exec(firstReleased.text)?.[1];
  assert.equal(version, pkg.version);
});

test("package-lock.json agrees with package.json", () => {
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[""].version, pkg.version);
});

test("[Unreleased] exists above the first released heading", () => {
  const unreleased = headings.find((h) => h.text === "[Unreleased]");
  assert.ok(unreleased, "## [Unreleased] is missing");
  assert.ok(firstReleased && unreleased.index < firstReleased.index);
});

test("every released heading is ## [x.y.z] - YYYY-MM-DD", () => {
  const released = headings.filter((h) => h.text.startsWith("[") && h.text !== "[Unreleased]");
  assert.ok(released.length >= 2);
  for (const h of released) {
    assert.match(h.text, /^\[\d+\.\d+\.\d+\] - \d{4}-\d{2}-\d{2}$/);
  }
});

test("## Versioning comes before [Unreleased] and states the SemVer rule", () => {
  const versioning = headings.find((h) => h.text === "Versioning");
  const unreleased = headings.find((h) => h.text === "[Unreleased]");
  assert.ok(versioning, "## Versioning is missing");
  assert.ok(unreleased && versioning.index < unreleased.index);
  const section = changelog.slice(versioning.index, unreleased.index);
  for (const word of ["Major", "Minor", "Patch", "feed URL", "guid", "route", "feed field"]) {
    assert.ok(section.includes(word), `Versioning section lacks "${word}"`);
  }
});

test("the changelog carries no internal phase, decision or requirement code", () => {
  const internal = /\bPhase \d|\bD-\d{2}\b|\bG-\d+-\d+\b|\bT-\d+-\d+\b|\b[A-Z]{2,6}-\d{2}\b/;
  assert.doesNotMatch(changelog, internal);
});
