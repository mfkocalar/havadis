import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * SEC-05: every workflow under .github/workflows is held to the same hardening
 * rules, so a future workflow cannot weaken them unnoticed. SEC-04: the two CI
 * job names the main ruleset requires are pinned here, because renaming one
 * would leave every PR waiting for a check that never reports.
 *
 * The scan is hermetic and line-based (no YAML dependency); it only reads
 * files, so a second run on the same tree gives the same verdict.
 */

const WORKFLOWS_DIR = path.join(process.cwd(), ".github/workflows");

const REQUIRED_JOBS = [
  "Lint, build and test",
  "Viewport check at six widths (fixture edition)",
];

const USES = /^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/;
const RUN = /^\s*(?:-\s+)?run:\s*(.*)$/;
const PINNED = /^[\w.-]+\/[\w.-]+(?:\/[\w./-]+)?@[0-9a-f]{40}$/;
const VERSION_COMMENT = /^\s+# v\d[\w.-]*\s*$/;
const BLOCK_SCALAR = /^[|>][+-]?\d*\s*(?:#.*)?$/;
const PERSIST_FALSE = /^\s*persist-credentials:\s*false\s*(?:#.*)?$/;

const indentOf = (line: string) => line.length - line.trimStart().length;
const isBlank = (line: string) => line.trim() === "" || line.trimStart().startsWith("#");

/** Returns "file:line: rule" strings; an empty array means the workflow is clean. */
function scanWorkflow(file: string, text: string): string[] {
  const lines = text.split("\n");
  const problems: string[] = [];
  const add = (i: number, rule: string) => problems.push(`${file}:${i + 1}: ${rule}`);

  // Top-level permissions: `{}` or a block holding only `contents: read`.
  const permAt = lines.findIndex((l) => l.startsWith("permissions:"));
  if (permAt < 0) {
    add(0, "no top-level permissions key (use {} or contents: read)");
  } else {
    const value = lines[permAt].slice("permissions:".length).replace(/\s+#.*$/, "").trim();
    if (value === "") {
      const entries: string[] = [];
      for (let j = permAt + 1; j < lines.length && (isBlank(lines[j]) || indentOf(lines[j]) > 0); j++) {
        if (!isBlank(lines[j])) entries.push(lines[j].replace(/\s+#.*$/, "").trim());
      }
      if (entries.length !== 1 || entries[0] !== "contents: read") {
        add(permAt, "top-level permissions must be {} or only contents: read");
      }
    } else if (value !== "{}") {
      add(permAt, "top-level permissions must be {} or only contents: read");
    }
  }

  lines.forEach((line, i) => {
    const uses = USES.exec(line);
    if (uses && !uses[1].startsWith("./")) {
      const [, value, rest] = uses;
      if (!PINNED.test(value) || !VERSION_COMMENT.test(rest)) {
        add(i, `uses ${value} must be pinned to a 40-hex commit SHA followed by a # v version comment`);
      }
      if (value.startsWith("actions/checkout@")) {
        // The step runs from its `- ` line to the next line at the same or a shallower indent.
        let start = i;
        while (start > 0 && !(/^\s*- /.test(lines[start]) && indentOf(lines[start]) <= indentOf(line))) start--;
        const dash = indentOf(lines[start]);
        let end = start + 1;
        while (end < lines.length && (isBlank(lines[end]) || indentOf(lines[end]) > dash)) end++;
        if (!lines.slice(start, end).some((l) => PERSIST_FALSE.test(l))) {
          add(i, "actions/checkout step needs persist-credentials: false in the same step");
        }
      }
    }

    const run = RUN.exec(line);
    if (run) {
      if (BLOCK_SCALAR.test(run[1])) {
        const keyCol = line.indexOf("run:");
        for (let j = i + 1; j < lines.length && (lines[j].trim() === "" || indentOf(lines[j]) > keyCol); j++) {
          if (lines[j].includes("${{")) add(j, "GitHub expression inside a run: value (pass it through env:)");
        }
      } else if (run[1].includes("${{")) {
        add(i, "GitHub expression inside a run: value (pass it through env:)");
      }
    }
  });

  return problems;
}

// shortcut: a trailing comment is cut at the first " #", so a quoted name that itself contains " #" is misread; upgrade to a YAML parser if one is ever needed.
const declaredName = (line: string) =>
  /^name:\s*(["']?)(.*)\1\s*$/.exec(line.trim().replace(/\s+#.*$/, ""))?.[2];
// A block-scalar name (name: | or name: >-) hides the real name on the next line.
const blockScalarName = (line: string) => /^name:\s*[|>][+-]?\d?\s*(#.*)?$/.test(line.trim());

/** The ruleset (plan 29-05) requires exactly the two ci.yml job names; no other file may declare them. */
function jobNameProblems(files: Record<string, string>): string[] {
  const problems: string[] = [];
  const ci = (files["ci.yml"] ?? "").split("\n");
  for (const name of REQUIRED_JOBS) {
    const declared = ci.filter((line) => /^ {4}name:/.test(line) && declaredName(line) === name).length;
    if (declared !== 1) problems.push(`ci.yml: needs exactly one job line "    name: ${name}", found ${declared}`);
  }
  for (const [file, text] of Object.entries(files)) {
    text.split("\n").forEach((line, i) => {
      if (blockScalarName(line)) problems.push(`${file}:${i + 1}: a block-scalar name hides the job name`);
      if (file === "ci.yml") return;
      const name = declaredName(line);
      if (name !== undefined && REQUIRED_JOBS.includes(name)) {
        problems.push(`${file}:${i + 1}: declares the required job name "${name}"`);
      }
    });
  }
  return problems;
}

function loadWorkflows(): Record<string, string> {
  const names = readdirSync(WORKFLOWS_DIR).filter((f) => /\.ya?ml$/.test(f)).sort();
  return Object.fromEntries(names.map((n) => [n, readFileSync(path.join(WORKFLOWS_DIR, n), "utf8")]));
}

const CLEAN = `name: x
on: push
permissions:
  contents: read
jobs:
  a:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - run: echo hi
        env:
          REF: \${{ github.ref }}
`;

test("every real workflow scans clean and the list is non-empty and sorted", () => {
  const workflows = loadWorkflows();
  const names = Object.keys(workflows);
  assert.ok(names.length > 0, "no workflow files found under .github/workflows");
  assert.deepStrictEqual(names, [...names].sort());
  const problems = names.flatMap((n) => scanWorkflow(n, workflows[n]));
  assert.deepStrictEqual(problems, []);
});

test("a clean fixture has no problems, including an expression in env:, if: and with:", () => {
  assert.deepStrictEqual(scanWorkflow("f.yml", CLEAN), []);
  const withIf = CLEAN.replace("      - run: echo hi", "      - if: ${{ github.event_name == 'push' }}\n        run: echo hi");
  assert.deepStrictEqual(scanWorkflow("f.yml", withIf), []);
  const withWith = CLEAN + "      - uses: ./local\n        with:\n          x: ${{ github.sha }}\n";
  assert.deepStrictEqual(scanWorkflow("f.yml", withWith), []);
});

test("one step's persist-credentials never satisfies another checkout step", () => {
  const second = `      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1\n`;
  const text = CLEAN.replace("      - run: echo hi", `${second}      - run: echo hi`);
  const problems = scanWorkflow("f.yml", text);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^f\.yml:12: actions\/checkout step needs persist-credentials: false/);
});

test("a checkout without persist-credentials: false is a violation even when a name: precedes uses:", () => {
  const text = CLEAN.replace(
    "      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1\n        with:\n          persist-credentials: false\n",
    "      - name: Get code\n        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1\n",
  );
  assert.equal(scanWorkflow("f.yml", text).length, 1);
});

test("an unpinned action, or a SHA without a # v comment, is a violation", () => {
  const tag = CLEAN.replace(/@3d3c42e5\w+ # v7\.0\.1/, "@v7");
  assert.match(scanWorkflow("f.yml", tag)[0], /^f\.yml:9: uses actions\/checkout@v7 must be pinned/);
  const noComment = CLEAN.replace(" # v7.0.1", "");
  assert.match(scanWorkflow("f.yml", noComment)[0], /^f\.yml:9: uses actions\/checkout@3d3c42e5/);
  const shortSha = CLEAN.replace(/@3d3c42e5\w+/, "@3d3c42e");
  assert.equal(scanWorkflow("f.yml", shortSha).length, 1);
});

test("top-level permissions: {} with no uses: is clean; a missing key or write access is not", () => {
  const warm = "name: w\non: push\npermissions: {}\njobs:\n  a:\n    steps:\n      - run: echo hi\n";
  assert.deepStrictEqual(scanWorkflow("w.yml", warm), []);
  const none = CLEAN.replace("permissions:\n  contents: read\n", "");
  assert.match(scanWorkflow("f.yml", none)[0], /^f\.yml:1: no top-level permissions key/);
  const write = CLEAN.replace("contents: read", "contents: write");
  assert.match(scanWorkflow("f.yml", write)[0], /^f\.yml:3: top-level permissions must be/);
  const extra = CLEAN.replace("  contents: read\n", "  contents: read\n  security-events: write\n");
  assert.equal(scanWorkflow("f.yml", extra).length, 1);
  const readAll = CLEAN.replace("permissions:\n  contents: read", "permissions: read-all");
  assert.equal(scanWorkflow("f.yml", readAll).length, 1);
});

test("a GitHub expression inside a run: value is a violation, single-line or block", () => {
  const single = CLEAN.replace("echo hi", "echo ${{ github.head_ref }}");
  assert.match(scanWorkflow("f.yml", single)[0], /^f\.yml:12: GitHub expression inside a run: value/);
  const block = CLEAN.replace("      - run: echo hi", "      - run: |\n          echo start\n          echo ${{ github.event.pull_request.title }}");
  const problems = scanWorkflow("f.yml", block);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^f\.yml:14: GitHub expression inside a run: value/);
});

test("ci.yml keeps the required job names verbatim and no other workflow declares them", () => {
  const workflows = loadWorkflows();
  assert.deepStrictEqual(jobNameProblems(workflows), []);
});

test("the job-name pin fails on a renamed ci.yml job and on a duplicate in another file", () => {
  const ci = "jobs:\n  check:\n    name: Lint, build and test\n  viewports:\n    name: Viewport check at six widths (fixture edition)\n";
  assert.deepStrictEqual(jobNameProblems({ "ci.yml": ci }), []);
  assert.equal(jobNameProblems({ "ci.yml": ci.replace("Lint, build and test", "Lint and test") }).length, 1);
  assert.equal(jobNameProblems({ "ci.yml": ci.replace("    name: Viewport", "    name: Viewports -") }).length, 1);
  const dup = jobNameProblems({ "ci.yml": ci, "x.yml": "jobs:\n  a:\n    name: \"Lint, build and test\"\n" });
  assert.deepStrictEqual(dup, ['x.yml:3: declares the required job name "Lint, build and test"']);
  assert.equal(jobNameProblems({}).length, 2);
});

test("the job-name pin catches a trailing comment, a block-scalar name and a duplicate inside ci.yml", () => {
  const ci = "jobs:\n  check:\n    name: Lint, build and test\n  viewports:\n    name: Viewport check at six widths (fixture edition)\n";
  const commented = jobNameProblems({
    "ci.yml": ci,
    "x.yml": 'jobs:\n  a:\n    name: Lint, build and test # looks harmless\n  b:\n    name: "Viewport check at six widths (fixture edition)" # x\n',
  });
  assert.equal(commented.length, 2);
  assert.match(commented[0], /^x\.yml:3: declares the required job name/);
  const block = jobNameProblems({ "ci.yml": ci, "x.yml": "jobs:\n  a:\n    name: >-\n      Lint, build and test\n" });
  assert.deepStrictEqual(block, ["x.yml:3: a block-scalar name hides the job name"]);
  const twice = jobNameProblems({ "ci.yml": ci + "  again:\n    name: Lint, build and test\n" });
  assert.equal(twice.length, 1);
  assert.match(twice[0], /^ci\.yml: needs exactly one job line .*found 2$/);
});

test("dependency review runs on pull_request only and fails on high severity", () => {
  const text = readFileSync(path.join(WORKFLOWS_DIR, "dependency-review.yml"), "utf8");
  assert.match(text, /^on:\n {2}pull_request:\n(?! {2}\S)/m, "pull_request must be the only trigger");
  assert.match(text, /^\s+fail-on-severity: high\s*$/m);
});

test("dependabot keeps github-actions weekly and adds a grouped weekly npm entry capped at 3 PRs", () => {
  const text = readFileSync(path.join(process.cwd(), ".github/dependabot.yml"), "utf8");
  const entries = text.split(/^ {2}- package-ecosystem: /m).slice(1);
  const byName = Object.fromEntries(entries.map((e) => [e.split("\n")[0].trim(), e]));
  assert.match(byName["github-actions"] ?? "", /interval: weekly/);
  const npm = byName["npm"] ?? "";
  assert.match(npm, /^ {4}directory: \/$/m);
  assert.match(npm, /interval: weekly/);
  assert.match(npm, /^ {4}open-pull-requests-limit: 3$/m);
  assert.match(npm, /npm-minor-and-patch:\n\s+update-types: \[minor, patch\]/);
  assert.match(npm, /- dependency-name: typescript\n\s+versions: \[">=7"\]/, "TS 7 stays ignored until typescript-eslint supports it");
  assert.doesNotMatch(text, /auto-?merge/i, "no auto-merge of dependency updates");
});

test("release.yml triggers on v*.*.* tags and dispatch only, never cancels, and orders its steps", () => {
  const text = readFileSync(path.join(WORKFLOWS_DIR, "release.yml"), "utf8");
  assert.match(text, /^on:\n {2}push:\n {4}tags: \["v\*\.\*\.\*"\]\n {2}workflow_dispatch:\n(?! {2}\S)/m, "tag push and workflow_dispatch are the only triggers");
  assert.match(text, /^concurrency:\n {2}group: release-\$\{\{ github\.ref \}\}\n {2}cancel-in-progress: false$/m);
  const order = [
    "name: Version guard",
    "name: Build source archive, SBOM and notes",
    "uses: actions/attest@1e69f48acb82d1966a394da916b4c1698aa569d6 # v4.2.2",
    "name: Keep and verify the attestation",
    "name: Create draft release, upload, publish, verify",
  ].map((s) => {
    const at = text.indexOf(s);
    assert.ok(at >= 0, `release.yml lacks "${s}"`);
    return at;
  });
  assert.deepStrictEqual(order, [...order].sort((a, b) => a - b), "steps are out of order");
});

test("release.yml publishes only on a tag push, draft first, publish, then verify", () => {
  const text = readFileSync(path.join(WORKFLOWS_DIR, "release.yml"), "utf8");
  const step = text.slice(text.indexOf("name: Create draft release, upload, publish, verify"));
  assert.match(step, /^\s+if: github\.ref_type == 'tag'$/m);
  const create = step.indexOf("gh release create");
  const publish = step.indexOf("gh release edit");
  const verify = step.indexOf("gh release verify");
  assert.ok(create >= 0 && create < publish && publish < verify, "create, then edit, then verify");
  assert.match(step.slice(create, publish), /--draft\b(?!=)/);
  assert.match(step.slice(create, publish), /--verify-tag/);
  assert.match(step.slice(publish, verify), /--draft=false/);
});
