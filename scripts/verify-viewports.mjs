/**
 * UI-05 tier 2: emulated real-width verification of the production build.
 *
 * Runs the console contract (27-UI-SPEC.md R3-13) against `next start` in
 * Chromium at six widths (360, 390, 768, 1024, 1280, 1440) and prints one
 * PASS / FAIL / SKIP line per check. Checks: no sideways scroll, frame (the fixed
 * viewport frame is aria-hidden, pointer-events none, an 8 px Ground gutter with an
 * Identity hairline, four 14 px ticks from 640 px, the margin grid off below it, and never meets text
 * or controls, in dark at six widths and in light at 390 and 1280), hue-allow-list (every colour is a
 * token of the active scheme or transparent; coral and blue only on the importance tags, markers,
 * count-strip values and the left edge of Critical and High rows; cyan only on the frame, ticks, mark,
 * underlines and a pressed topic's left edge; box-shadow only on the frame line and the mark),
 * no-placards (no uppercase, Condensed face, letter-spacing or 2 px Ink border; the mark is not
 * rotated), first-headline (at scroll 0 the first headline's bottom edge is inside the first
 * viewport, D-17a), the two-line title-clamp, tap-target sizes (every interactive element 24 px,
 * TAP_TARGET_SEL, D-07), focus-not-obscured (a headline that j moves to below the fold lies fully
 * inside the viewport, WCAG 2.2 SC 2.4.11), relative "Updated" text in the console header after
 * hydration (D-13), zero network requests while filtering by topic (FILTER-01), the empty state,
 * the outage tokens (KEV and EPSS cells, the detail row's CVE line and the count strip's "?"), and a
 * clean console. The console's own checks (R3-13) run at the same six widths: table-semantics (one
 * captioned table, eight th scope=col, one aria-sort, a main and a detail row per tbody), columns (the
 * headers visible per width), count-strip (tile order, Critical and High equal the tbody counts, two
 * tiles per row below 768 px), topic-rail (pinned 8 px from the top from 1024 px, one scrolling row
 * below with its scrollbar not hidden on a fine pointer below 1024 px, a topic round trip), sort (EPSS highest first, unscored last, aria-sort, j lands on the first
 * sorted row, Importance restores), row-expand (toggle and story-cell click open the detail row in
 * place; the headline link and the detail row do not toggle) and search ("/" focuses, a CVE id leaves
 * only the rows that contain it, clearing restores; a query with no match shows the search message and
 * Reset filters clears the box); each asserts zero network requests. Three more
 * passes hold UAT test 2 on the console, each once: forced-colors (390 and 1280 px, borders and
 * outlines stay on tags, row edges, the EPSS bar, a pressed topic and a focused headline), reflow-320
 * (320 x 640 CSS px at device scale 2: no sideways page scroll, nothing clipped, every story present)
 * and no-js (every story and headline link in importance order, none hidden, detail rows collapsed).
 * /about, /feeds, /sources and an unknown URL (404) get a shorter pass at the same
 * widths. Every one of those shell pages also checks the header: header-links (exactly the
 * three nav links /sources, /feeds, /about, in that order) and header-rows (the header
 * is at most 48 px tall and the wordmark and every link share one row, D-28). Pages run
 * in the dark scheme by default (D-05); screenshots() still captures both. /sources adds sources-row-layout
 * (five grid columns from 1024 px, stacked below) and sources-details-open-overflow
 * (both details open, no sideways scroll). reader-legacy-mark seeds localStorage with
 * only a cluster member's pre-Phase-25 article id and expects its story shown as read (D-21).
 *
 * Playwright 1.65.0 is an exact-pinned devDependency (D-05). Install the
 * browser once with:
 *
 *     npx playwright install --only-shell chromium
 *
 * CI runs the same check in the `viewports` job.
 *
 * This file lives in scripts/, not test/, on purpose: Node's default
 * `node --test` glob runs every .js / .mjs / .ts file under any test/
 * directory, so a file there would be executed by `npm test`.
 *
 * Usage:
 *     npm run build:fixture && npm run verify:viewports
 *
 * Environment: VIEWPORT_PORT overrides the port (default 3200). The server
 * binds 127.0.0.1 only.
 *
 * Exit codes: 0 everything passed AND the checks were actually performed
 * (prints VIEWPORTS_OK), 1 at least one check failed (prints VIEWPORTS_FAILED
 * <count>), 2 Playwright is missing from node_modules. A build that renders the empty
 * state is a failure, not a pass: no layout check can run against it, and a
 * green result would be a false green.
 *
 * focus-not-obscured moves focus with the j key, the shortcut a reader uses.
 *
 * A failing check is a defect in the page: fix the page, never the check.
 *
 * Every page the check opens with JavaScript enabled also records securitypolicyviolation events;
 * any CSP violation, in the report or the enforce disposition, fails the csp-violations check, which
 * is how the Report-Only phase is judged (SEC-08, D-01, D-02). The no-js pass runs with scripts off,
 * so the recorder never runs there and that page is not covered.
 */

import { spawn } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  FIXTURE_CLUSTER_TITLES,
  FIXTURE_CLUSTER_URLS,
  FIXTURE_CVSS_UNAVAILABLE_TITLE,
  FIXTURE_EVERY_PART_TITLE,
  FIXTURE_MARKER_TITLE,
  FIXTURE_WORST_CASE_TITLE,
} from "../src/lib/fixture/edition.ts";
import { articleId } from "../src/lib/pipeline/storyId.ts";
import { IMPORTANCE_RANK } from "../src/lib/storyTable.ts";
import { LOOKBACK_HOURS } from "../src/lib/config/sourceTypes.ts";
import { FIXTURE_OUTAGE_EPSS_DOWN, FIXTURE_OUTAGE_RECORD_DOWN } from "../src/lib/fixture/enrichment.ts";

const PORT = Number(process.env.VIEWPORT_PORT ?? 3200);
const BASE_URL = `http://127.0.0.1:${PORT}/`;
const READY_TIMEOUT_MS = 30_000;
// One tbody per story; its main row holds the headline `h2 a` (R3-6).
const STORY_SEL = "main tbody[data-story]";
const HEADLINE_SEL = `${STORY_SEL} tr[data-story-row] h2 a`;
// The 24 px rule (D-07, MOB-02) applies to exactly this list. No inline-link
// or heading/paragraph exemption: a redesign must not exempt a row silently.
const TAP_TARGET_SEL = "a, button, summary, input, select, [role=button]";
const TAP_MIN = 24;
const UPDATED_RE = /^Updated (just now|\d+m ago|\d+h ago)$/;

const MOBILE = { deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const CONFIGS = [
  { name: "mobile-360", width: 360, height: 800, ...MOBILE },
  { name: "mobile-390", width: 390, height: 844, ...MOBILE },
  { name: "tablet-768", width: 768, height: 1024 },
  { name: "desktop-1024", width: 1024, height: 768 },
  { name: "desktop-1280", width: 1280, height: 800 },
  { name: "desktop-1440", width: 1440, height: 900 },
];
const SCREENSHOT_CONFIGS = new Set(["mobile-360", "desktop-1024", "desktop-1280"]);

// HAVADIS_FIXTURE_VARIANT selects the committed fixture the build was made from (D-37):
// "empty" has no stories, so the empty-state check replaces the page checks.
const VARIANT = process.env.HAVADIS_FIXTURE_VARIANT ?? "";

let failures = 0;
/** Every CSP violation seen on any page of any context, as "directive blocked=uri (disposition) at path". */
const cspViolations = new Set();
const pass = (cfg, check) => console.log(`PASS ${cfg} ${check}`);
const skip = (cfg, check, why) => console.log(`SKIP ${cfg} ${check}: ${why}`);
const fail = (cfg, check, detail) => {
  failures += 1;
  console.log(`FAIL ${cfg} ${check}: ${detail}`);
};

/** Runs one check; a thrown error is a FAIL. `fn` returns null for pass, a string for fail. */
async function check(cfg, name, fn) {
  try {
    const detail = await fn();
    if (detail === null || detail === undefined) pass(cfg, name);
    else fail(cfg, name, detail);
  } catch (err) {
    fail(cfg, name, `threw ${err instanceof Error ? err.message : String(err)}`);
  }
}

let playwright;
try {
  playwright = await import("playwright");
} catch {
  console.error(
    "Playwright is not installed: run npm ci (playwright 1.65.0 is a pinned devDependency), " +
      "then npx playwright install --only-shell chromium.",
  );
  process.exit(2);
}
const chromium = playwright.chromium ?? playwright.default?.chromium;

let server = null;
let stderrLog = "";

function stopServer() {
  if (server) {
    server.kill();
    server = null;
  }
}
process.on("SIGINT", () => {
  stopServer();
  process.exit(130);
});

async function startServer() {
  const nextBin = path.join(process.cwd(), "node_modules", ".bin", "next");
  server = spawn(nextBin, ["start", "-H", "127.0.0.1", "-p", String(PORT)], {
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env },
  });
  server.stderr?.on("data", (chunk) => {
    stderrLog += chunk.toString();
  });
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(BASE_URL, { signal: AbortSignal.timeout(2_000) });
      await res.body?.cancel();
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw new Error(
    `Production server never answered on ${BASE_URL} within ${READY_TIMEOUT_MS}ms.\n` +
      `Captured stderr:\n${stderrLog}`,
  );
}

/** The D-07 rule: every visible TAP_TARGET_SEL element is at least 24 x 24 in its own box. */
async function smallTargets(page) {
  const bad = await page.$$eval(
    TAP_TARGET_SEL,
    (els, min) =>
      els
        .filter((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden")
        .map((el) => ({ el, r: el.getBoundingClientRect() }))
        .filter(({ r }) => r.height < min - 0.01 || r.width < min - 0.01)
        .map(
          ({ el, r }) =>
            `${el.tagName.toLowerCase()} "${(el.textContent ?? "").trim().slice(0, 30)}" ${Math.round(r.width * 10) / 10}x${Math.round(r.height * 10) / 10}`,
        ),
    TAP_MIN,
  );
  return bad.length ? `${bad.length} interactive element(s) under ${TAP_MIN}px: ${bad.slice(0, 5).join(" | ")}` : null;
}

/** The 16 colour roles in src/app/globals.css (UI-SPEC section 1). */
const TOKEN_NAMES = [
  "background", "grid", "surface", "raised", "rule", "foreground", "ink-muted", "ink-subtle", "edge",
  "identity", "crit", "crit-text", "crit-fill", "high", "high-text", "high-fill",
];

/**
 * Check the brand assets and the safe area around the page. `name` labels the
 * scheme pass. Text and controls are measured after clipping each rect to its nearest
 * overflow-clipping ancestor; content scrolling under the top or bottom gutter is by design,
 * so the top gutter is read at scroll 0 and the bottom gutter at the page bottom.
 */
async function frameChecks(page, name, width) {
  await check(name, "frame", async () => {
    const scrollTo = (where) =>
      page.evaluate(
        (w) =>
          new Promise((resolve) => {
            window.scrollTo(0, w === "top" ? 0 : document.documentElement.scrollHeight);
            requestAnimationFrame(() => requestAnimationFrame(resolve));
          }),
        where,
      );
    const read = (where) =>
      page.evaluate(
        ({ where }) => {
          const GUTTER = 8;
          const vw = document.documentElement.clientWidth;
          const vh = document.documentElement.clientHeight;
          const problems = [];
          const logo = document.querySelector("header [data-mark]");
          if (!logo?.complete || !logo.naturalWidth) problems.push("brand icon did not load");
          const wordmark = document.querySelector("header .wordmark");
          if (!wordmark || getComputedStyle(wordmark).maskImage === "none") problems.push("wordmark missing");
          if (document.querySelector("[data-frame], [data-tick]")) problems.push("obsolete viewport overlay");
          // Clip a rect to the nearest overflow-clipping ancestors of `el`.
          const clipped = (rect, el, own) => {
            let r = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
            for (let a = own ? el : el.parentElement; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
              const s = getComputedStyle(a);
              if (s.overflowX === "visible" && s.overflowY === "visible") continue;
              const b = a.getBoundingClientRect();
              r = { left: Math.max(r.left, b.left), top: Math.max(r.top, b.top), right: Math.min(r.right, b.right), bottom: Math.min(r.bottom, b.bottom) };
            }
            return r.right - r.left >= 2 && r.bottom - r.top >= 2 ? r : null;
          };
          const targets = [];
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const el = n.parentElement;
            if (!n.nodeValue.trim() || el.closest("script, style, [data-frame]")) continue;
            const range = document.createRange();
            range.selectNodeContents(n);
            for (const r of range.getClientRects()) {
              const c = clipped(r, el, true);
              if (c) targets.push({ what: `text "${n.nodeValue.trim().slice(0, 20)}"`, r: c });
            }
          }
          for (const el of document.querySelectorAll("a, button, summary, input, select, [role=button]")) {
            if (el.getClientRects().length === 0 || getComputedStyle(el).visibility === "hidden") continue;
            const c = clipped(el.getBoundingClientRect(), el);
            if (c) targets.push({ what: `${el.tagName.toLowerCase()} "${(el.textContent ?? "").trim().slice(0, 20)}"`, r: c });
          }
          const hits = [];
          for (const { what, r } of targets) {
            const onScreen = r.bottom > 0 && r.top < vh;
            if (!onScreen) continue;
            if (r.left < GUTTER || r.right > vw - GUTTER) hits.push(`${what} reaches a side gutter`);
            else if (where === "top" && r.top < GUTTER && r.bottom > 0) hits.push(`${what} reaches the top gutter`);
            else if (where === "bottom" && r.bottom > vh - GUTTER && r.top < vh) hits.push(`${what} reaches the bottom gutter`);
          }
          if (hits.length) problems.push(`${hits.length} intersection(s): ${[...new Set(hits)].slice(0, 4).join(" | ")}`);
          return problems;
        },
        { where, width },
      );
    try {
      await scrollTo("top");
      const top = await read("top");
      await scrollTo("bottom");
      const bottom = await read("bottom");
      const all = [...top.map((p) => `scroll 0: ${p}`), ...bottom.map((p) => `page bottom: ${p}`)];
      return all.length ? all.slice(0, 6).join(" | ") : null;
    } finally {
      await scrollTo("top");
    }
  });
}

/**
 * UI-SPEC section 12 hue-allow-list (D-09 amended, D-05, D-10 kept) and no-placards (D-08).
 * Colours are read as computed values: border, outline and text-decoration colours default to
 * currentColor, which is itself a token; transparent is rgba(0, 0, 0, 0); box-shadow glows are
 * not colours here but only the frame line and the mark may have one. The 2 px ink-border ban
 * reads border-*-width only (the focus ring is an outline).
 */
async function hueChecks(page, name) {
  // Reduced motion also ends any colour transition a hover from an earlier check left half-way.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await check(name, "hue-allow-list", () =>
    page.evaluate((tokenNames) => {
      const toRgb = (s) => {
        s = s.trim();
        if (/^#[0-9a-f]{3}$/i.test(s)) s = s.replace(/[0-9a-f]/gi, "$&$&");
        const hex = s.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
        if (hex) return [hex[1], hex[2], hex[3]].map((h) => parseInt(h, 16));
        const srgb = s.match(/^color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/);
        if (srgb) return [srgb[1], srgb[2], srgb[3]].map((v) => Math.round(Number(v) * 255));
        const m = s.match(/^rgba?\(([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)/);
        return m ? [m[1], m[2], m[3]].map(Number) : null;
      };
      const root = getComputedStyle(document.documentElement);
      const tokens = tokenNames.map((n) => ({ n, v: toRgb(root.getPropertyValue(`--${n}`)) }));
      if (tokens.some((t) => !t.v)) return `could not read every token from :root (${tokens.filter((t) => !t.v).map((t) => t.n)})`;
      const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 1);
      const crit = new Set(["crit", "crit-text", "crit-fill"]);
      const high = new Set(["high", "high-text", "high-fill"]);
      const path = (el) => {
        const parts = [];
        for (let e = el; e && e !== document.body; e = e.parentElement) {
          parts.unshift(e.tagName.toLowerCase() + (e.id ? `#${e.id}` : "") + [...e.attributes].filter((a) => a.name.startsWith("data-")).slice(0, 1).map((a) => `[${a.name}]`).join(""));
        }
        return parts.slice(-3).join(" > ") || "body";
      };
      // R3-9: the importance tag, marker and count-strip value of that level, and, for the left border
      // only, the two rows of a story in that band.
      const ownsLevel = (el, prop, level) =>
        el.closest(`[data-importance-tag="${level}"], [data-importance-marker="${level}"], [data-importance-stat="${level}"]`) !== null ||
        (prop === "borderLeftColor" && el.matches(`tbody[data-importance="${level}"] tr`));
      const PROPS = [
        "color", "backgroundColor", "borderTopColor", "borderRightColor", "borderBottomColor", "borderLeftColor",
        "outlineColor", "textDecorationColor",
      ];
      const bad = [];
      for (const el of [document.body, ...document.body.querySelectorAll("*")]) {
        if (el.getClientRects().length === 0) continue;
        const cs = getComputedStyle(el);
        if (cs.boxShadow !== "none" && !el.matches("[data-frame-line], [data-mark]")) bad.push(`${path(el)} has box-shadow`);
        for (const p of PROPS) {
          const value = cs[p];
          const c = toRgb(value);
          if (!c) { bad.push(`${path(el)} ${p} ${value} is unreadable`); continue; }
          if (/^rgba\(.*,\s*0\)$/.test(value) || /\/ 0\)$/.test(value)) continue;
          const hit = tokens.filter((t) => near(c, t.v)).map((t) => t.n);
          if (hit.length === 0) { bad.push(`${path(el)} ${p} ${value} is not a token`); continue; }
          if (hit.every((t) => crit.has(t)) && !ownsLevel(el, p, "critical")) {
            bad.push(`${path(el)} ${p} uses ${hit[0]} outside a critical tag, marker, stat or row edge`);
          } else if (hit.every((t) => high.has(t)) && !ownsLevel(el, p, "high")) {
            bad.push(`${path(el)} ${p} uses ${hit[0]} outside a high tag, marker, stat or row edge`);
          } else if (hit.every((t) => t === "identity")) {
            const owner = el.matches("[data-frame-line], [data-tick], [data-mark]");
            const underline =
              p === "textDecorationColor" && (el.matches("a") || (el.matches("button") && cs.textDecorationLine.includes("underline")));
            const topicEdge = p === "borderLeftColor" && el.matches('button[data-topic][aria-pressed="true"]');
            if (!owner && !underline && !topicEdge) {
              bad.push(`${path(el)} ${p} uses identity (cyan) off the frame, ticks, mark, underlines and a pressed topic's edge`);
            }
          }
        }
      }
      return bad.length ? `${bad.length} colour violation(s): ${[...new Set(bad)].slice(0, 5).join(" | ")}` : null;
    }, TOKEN_NAMES),
  );
  await page.emulateMedia({ reducedMotion: null });
}

async function placardChecks(page, name) {
  await check(name, "no-placards", () =>
    page.evaluate(() => {
      const ink = getComputedStyle(document.body).color.match(/[\d.]+/g).slice(0, 3).map(Number);
      const bad = [];
      for (const el of [document.body, ...document.body.querySelectorAll("*")]) {
        if (el.getClientRects().length === 0) continue;
        const cs = getComputedStyle(el);
        const who = `${el.tagName.toLowerCase()} "${(el.textContent ?? "").trim().slice(0, 20)}"`;
        if (cs.textTransform === "uppercase") bad.push(`${who} is uppercase`);
        if (/condensed/i.test(cs.fontFamily)) bad.push(`${who} uses a Condensed face`);
        if (cs.letterSpacing !== "normal") bad.push(`${who} letter-spacing ${cs.letterSpacing}`);
        for (const side of ["Top", "Right", "Bottom", "Left"]) {
          const w = parseFloat(cs[`border${side}Width`]);
          const c = cs[`border${side}Color`].match(/[\d.]+/g).slice(0, 3).map(Number);
          if (cs[`border${side}Style`] !== "none" && w >= 2 && c.every((v, i) => Math.abs(v - ink[i]) <= 1)) {
            bad.push(`${who} has a ${w}px Ink border-${side.toLowerCase()}`);
          }
        }
      }
      const mark = document.querySelector("[data-mark]");
      if (!mark) bad.push("no [data-mark]");
      else if (getComputedStyle(mark).transform !== "none") bad.push("the mark is transformed");
      return bad.length ? `${bad.length} placard violation(s): ${[...new Set(bad)].slice(0, 5).join(" | ")}` : null;
    }),
  );
}

/** Light-scheme pass (D-09 amended): the frame and the hue allow-list against the light tokens. */
async function runLightPass(browser, cfg) {
  const name = `${cfg.name}-light`;
  const context = await browser.newContext({
    viewport: { width: cfg.width, height: cfg.height },
    deviceScaleFactor: cfg.deviceScaleFactor ?? 1,
    isMobile: cfg.isMobile ?? false,
    hasTouch: cfg.hasTouch ?? false,
    colorScheme: "light",
  });
  await context.route("**/_vercel/insights/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
  );
  try {
    const page = await context.newPage();
    await page.goto(BASE_URL, { waitUntil: "networkidle" });
    await frameChecks(page, name, cfg.width);
    await hueChecks(page, name);
    await placardChecks(page, name);
  } finally {
    await context.close();
  }
}

/**
 * D-29: the zero-article page is one container with the heading, a lookback sentence whose
 * numbers are the min and max of LOOKBACK_HOURS, and a link to /sources; no rail, header, strip,
 * table bar or table.
 */
/** The empty state renders none of the console parts. */
async function noConsole(page) {
  const found = await page.evaluate(() =>
    ["data-topic-rail", "data-console-header", "data-count-strip", "data-table-bar", "data-story-table"].filter(
      (a) => document.querySelector(`[${a}]`) !== null,
    ),
  );
  return found.length ? `the empty state renders ${found.join(", ")}` : null;
}

async function emptyStateChecks(page, name, width, problems) {
  await check(name, "empty-state", async () => {
    const hours = Object.values(LOOKBACK_HOURS);
    const min = Math.min(...hours);
    const max = Math.max(...hours);
    const r = await page.evaluate(() => {
      const box = document.querySelector('section[aria-labelledby="empty-heading"]');
      return {
        boxes: document.querySelectorAll('section[aria-labelledby="empty-heading"]').length,
        heading: box?.querySelector("h2#empty-heading")?.textContent?.trim() ?? null,
        text: box?.textContent ?? "",
        link: box?.querySelector('a[href="/sources"]')?.textContent?.trim() ?? null,
      };
    });
    const bad = [];
    if (r.boxes !== 1) bad.push(`${r.boxes} empty-state containers, expected 1`);
    if (r.heading !== "No stories in the lookback window") bad.push(`heading ${JSON.stringify(r.heading)}`);
    for (const h of new Set([min, max])) if (!r.text.includes(`${h} hours`)) bad.push(`no "${h} hours" in the container`);
    if (r.link !== "See source status") bad.push(`/sources link text ${JSON.stringify(r.link)}`);
    return bad.length ? bad.join("; ") : null;
  });
  await check(name, "empty-state-no-console", () => noConsole(page));
  await check(name, "no-horizontal-overflow", async () => {
    const r = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
    if (r.iw !== width) return `layout viewport widened to ${r.iw} (device width ${width})`;
    return r.sw <= width ? null : `scrollWidth ${r.sw} > device width ${width}`;
  });
  skip(name, "page-checks", "empty variant: no rows to measure");
  await check(name, "console-clean", async () => (problems.length ? problems.join(" | ") : null));
}

/**
 * D-20, D-21 over D-24, D-24 on the HAVADIS_FIXTURE_VARIANT=outage build: the Data status section
 * lists KEV stale, EPSS, SSVC and CVSS partial in that order; a CVE whose EPSS and KEV are
 * unavailable shows "KEV ?" and "EPSS ?" in its row's KEV and EPSS cells (the signal line below
 * 768 px) and never "Exploited"; a CVE whose record is down shows no PoC or CVSS tag and no "none"
 * or "low" in the detail row's CVE line; KEV-listed rows keep "Exploited · KEV"; the worst-case
 * story carries its "KEV ?" token beside its CVE link; and the count strip's KEV tile reads "?"
 * with its sr-only text, never 0 (R3-4). A detail row is opened for the read and closed afterwards.
 */
const OUTAGE_NOTICE_STARTS = [
  "KEV data last refreshed",
  "EPSS unavailable for some CVEs",
  "CISA SSVC unavailable for some CVEs",
  "CVSS unavailable for some CVEs",
];

function readOutageRow({ title, cveId }) {
  const shown = (n) => n.getClientRects().length > 0 && getComputedStyle(n).visibility !== "hidden";
  const visText = (root, skipHeading) => {
    const parts = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!n.nodeValue.trim() || el.closest(".sr-only") || (skipHeading && el.closest("h2")) || !shown(el)) continue;
      parts.push(n.nodeValue.trim());
    }
    return parts.join(" ");
  };
  const tagInfo = (n) => ({
    signal: n.getAttribute("data-signal-tag"),
    kind: n.getAttribute("data-signal-kind"),
    text: visText(n, false),
    shown: shown(n),
  });
  const bodies = [...document.querySelectorAll("main tbody[data-story]")];
  const body = title
    ? bodies.find((b) => b.querySelector("h2")?.textContent?.trim().startsWith(title))
    : bodies.find((b) => [...b.querySelectorAll("p[data-cve-line] a")].some((l) => l.textContent.trim() === cveId));
  if (!body) return { error: "story not found: run the outage fixture build first" };
  const main = body.querySelector("tr[data-story-row]");
  const line = body.querySelector("p[data-cve-line]");
  const link = line ? [...line.querySelectorAll("a")].find((l) => l.textContent.trim() === cveId) : undefined;
  const lineTags = [];
  for (let n = link?.nextElementSibling; n && n.tagName !== "A"; n = n.nextElementSibling) {
    if (n.hasAttribute("data-signal-tag")) lineTags.push(tagInfo(n));
  }
  return {
    id: body.getAttribute("data-story"),
    rowTags: [...main.querySelectorAll("[data-signal-tag]")].map(tagInfo),
    lineTags,
    lineLink: !!link,
    subLineLink: [...main.querySelectorAll("a")].some((l) => l.textContent.trim() === cveId && shown(l)),
    rowText: visText(main, true),
    lineText: line ? visText(line, false) : "",
  };
}

async function outageChecks(page, name, press) {
  await check(name, "outage-tokens", async () => {
    const bad = [];
    const status = page.locator('section[aria-label="Data status"]');
    const summary = status.locator("summary");
    if (!(await summary.isVisible())) return "missing visible data status summary";
    await press(summary);
    const lines = await status.locator("li:visible").allTextContents();
    await press(summary);
    OUTAGE_NOTICE_STARTS.forEach((start, i) => {
      if (!lines[i]?.startsWith(start)) bad.push(`Data status line ${i + 1} is ${JSON.stringify(lines[i] ?? null)}, expected it to start "${start}"`);
    });
    const tagOf = (tags, signal, kind) => tags.find((t) => t.signal === signal && t.kind === kind && t.shown);
    // Reads a story with its detail row opened, then closes it again.
    const withDetail = async (query) => {
      const first = await page.evaluate(readOutageRow, query);
      if (first.error) return first;
      const toggle = page.locator(`main tbody[data-story="${first.id}"] button[data-row-toggle]`);
      await press(toggle);
      try {
        return await page.evaluate(readOutageRow, query);
      } finally {
        if ((await toggle.getAttribute("aria-expanded")) === "true") await press(toggle);
      }
    };
    const epssDown = FIXTURE_OUTAGE_EPSS_DOWN[0];
    const recordDown = FIXTURE_OUTAGE_RECORD_DOWN[0];

    const down = await withDetail({ title: FIXTURE_CVSS_UNAVAILABLE_TITLE, cveId: epssDown });
    if (down.error) bad.push(`${epssDown}: ${down.error}`);
    else {
      if (!tagOf(down.rowTags, "kev", "unknown")?.text.includes("KEV ?")) bad.push(`${epssDown} shows no visible "KEV ?" in its row`);
      if (!tagOf(down.rowTags, "epss", "unknown")?.text.includes("EPSS ?")) bad.push(`${epssDown} shows no visible "EPSS ?" in its row`);
      if (/Exploited/.test(`${down.rowText} ${down.lineText}`)) bad.push(`${epssDown} story shows "Exploited" while KEV is unavailable`);
    }

    const rec = await withDetail({ title: null, cveId: recordDown });
    if (rec.error) bad.push(`${recordDown}: ${rec.error}`);
    else {
      for (const kind of ["poc", "severity"]) {
        if (rec.lineTags.some((t) => t.kind === kind)) bad.push(`${recordDown} shows a ${kind} tag while its record is unavailable`);
      }
      const word = `${rec.rowText} ${rec.lineText}`.match(/\bnone\b|\blow\b/i);
      if (word) bad.push(`${recordDown} story shows the visible word "${word[0]}"`);
    }

    const exploited = await page.$$eval('[data-signal-kind="exploited"]', (els) =>
      els.filter((e) => e.textContent.trim().startsWith("Exploited · KEV")).length,
    );
    if (exploited === 0) bad.push('no row shows "Exploited · KEV"');

    const worst = await page.evaluate(readOutageRow, { title: FIXTURE_WORST_CASE_TITLE, cveId: "CVE-2099-10401" });
    if (worst.error) bad.push(`worst-case story: ${worst.error}`);
    else if (!worst.subLineLink) bad.push("worst-case story has no visible CVE-2099-10401 link in its story cell");
    else if (!tagOf(worst.rowTags, "kev", "unknown")?.text.includes("KEV ?")) bad.push('worst-case story shows no visible "KEV ?" in its row');

    // R3-4: a KEV count that rests on unavailable data is "?", with its sr-only text, never a number.
    const tile = await page.$eval('[data-count-strip] [data-count="kev"] dd', (dd) => ({
      hidden: dd.querySelector('[aria-hidden="true"]')?.textContent ?? null,
      sr: dd.querySelector(".sr-only")?.textContent ?? null,
    }));
    if (tile.hidden !== "?") bad.push(`count strip KEV tile shows ${JSON.stringify(tile.hidden)}, expected "?"`);
    if (tile.sr !== "KEV data unavailable, count unknown") bad.push(`count strip KEV tile sr-only text is ${JSON.stringify(tile.sr)}`);
    return bad.length ? bad.join("; ") : null;
  });
}

/**
 * R3-13 table-semantics, columns and count-strip: the console's structure at every width.
 * `columns` reads header texts that have client rects (display none has none; the sr-only
 * Actions header keeps its 1 px box). `count-strip` reads the tiles' tops for the grid.
 */
async function consoleStructureChecks(page, name, width) {
  await check(name, "table-semantics", () =>
    page.evaluate(() => {
      const tables = document.querySelectorAll("main table");
      if (tables.length !== 1) return `${tables.length} tables in main, expected 1`;
      const table = tables[0];
      const bad = [];
      if (!table.closest("[data-story-table]")) bad.push("the table is outside [data-story-table]");
      if (!table.caption?.textContent?.trim()) bad.push("no table caption");
      const ths = [...table.querySelectorAll("thead th")];
      const cols = ths.filter((th) => th.getAttribute("scope") === "col");
      if (ths.length !== 8 || cols.length !== 8) bad.push(`${ths.length} header cells, ${cols.length} with scope=col, expected 8 and 8`);
      const sorted = table.querySelectorAll("th[aria-sort]");
      if (sorted.length !== 1) bad.push(`${sorted.length} th with aria-sort, expected 1`);
      const bodies = [...table.querySelectorAll("tbody")];
      if (bodies.length === 0) bad.push("no tbody");
      if (bodies.length !== document.querySelectorAll("main tbody[data-story]").length) bad.push("a tbody has no data-story");
      for (const b of bodies) {
        const main = b.querySelectorAll(":scope > tr[data-story-row]").length;
        const detail = b.querySelectorAll(":scope > tr[data-story-detail]").length;
        if (main !== 1 || detail !== 1 || b.rows.length !== 2) {
          bad.push(`tbody ${b.getAttribute("data-story")} has ${main} main and ${detail} detail rows of ${b.rows.length}`);
          break;
        }
      }
      return bad.length ? bad.join("; ") : null;
    }),
  );

  await check(name, "columns", async () => {
    const layout = page.getByRole("group", { name: "Story layout" });
    const news = layout.getByRole("button", { name: "News" });
    const table = layout.getByRole("button", { name: "Table" });
    const before = await readRows(page);
    if (await news.getAttribute("aria-pressed") !== "true") return "news should be the initial layout";
    const title = await page.locator("main tbody h2").first().boundingBox();
    if (!title || title.width < width * 0.4) return "news headline narrower than 40% of the viewport";
    const inline = page.locator("main [data-inline-signals]:visible");
    const inNews = await inline.count();
    if (!inNews) return "news rows have no visible inline signals";
    await table.click();
    const inTable = await inline.count();
    const shown = await page.$$eval("main table thead th", (ths) =>
      ths.filter((th) => th.getClientRects().length > 0).map((th) => th.textContent.trim()),
    );
    const after = await readRows(page);
    await news.click();
    if (before.map((r) => r.id).join() !== after.map((r) => r.id).join()) return "switching layouts changed the stories";
    if (inTable !== (width < 768 ? inNews : 0)) return "inline signals should appear only when signal columns are hidden";
    const all = ["Importance", "Story", "Topic", "KEV", "EPSS", "CVSS", "Published", "Actions"];
    const want = width < 768 ? ["Story", "Actions"] : width < 1280 ? ["Importance", "Story", "KEV", "EPSS", "Actions"] : all;
    return JSON.stringify(shown) === JSON.stringify(want) ? null : `visible headers ${JSON.stringify(shown)}, expected ${JSON.stringify(want)}`;
  });

  await check(name, "count-strip", async () => {
    const r = await page.evaluate(() => {
      const tiles = [...document.querySelectorAll("[data-count-strip] [data-count]")];
      const body = (level) => document.querySelectorAll(`main tbody[data-story][data-importance="${level}"]`).length;
      return {
        keys: tiles.map((t) => t.getAttribute("data-count")),
        tops: tiles.map((t) => Math.round(t.getBoundingClientRect().top)),
        critical: tiles[0]?.querySelector("dd")?.textContent?.trim(),
        high: tiles[1]?.querySelector("dd")?.textContent?.trim(),
        bodies: { critical: body("critical"), high: body("high") },
      };
    });
    const bad = [];
    if (r.keys.join() !== "critical,high,kev,recent") bad.push(`tiles are ${r.keys.join(",")}`);
    if (r.critical !== String(r.bodies.critical)) bad.push(`Critical tile ${r.critical}, ${r.bodies.critical} Critical tbodies`);
    if (r.high !== String(r.bodies.high)) bad.push(`High tile ${r.high}, ${r.bodies.high} High tbodies`);
    const [a, b, c, d] = r.tops;
    if (width < 768 ? !(a === b && c === d && c > a) : !(a === b && b === c && c === d)) {
      bad.push(`expected ${width < 768 ? "two tiles per row" : "four tiles in one row"}, tops ${r.tops.join(",")}`);
    }
    return bad.length ? bad.join("; ") : null;
  });
}

/**
 * Presses one rail topic that has stories, expects only that topic's story bodies to stay visible,
 * then expects All stories to restore them, with zero network requests (FILTER-01). `which` picks the
 * first or the last topic with stories, so filter-zero-network and topic-rail cover different buttons.
 */
async function topicRoundTrip(page, press, net, which) {
  net.reset();
  await page.evaluate(() => window.scrollTo(0, 0));
  const topics = page.locator("button[data-topic]:not([data-topic=all]):not([disabled])");
  if ((await topics.count()) === 0) return "no topic with stories in the rail";
  const topic = which === "last" ? topics.last() : topics.first();
  const section = await topic.getAttribute("data-topic");
  const stories = () =>
    page.$$eval(STORY_SEL, (els) => els.map((el) => ({ section: el.getAttribute("data-section"), hidden: el.hasAttribute("hidden") })));

  await press(topic);
  if ((await topic.getAttribute("aria-pressed")) !== "true") return `topic ${section} did not become aria-pressed=true`;
  let rows = await stories();
  if (!rows.some((r) => r.section === section && !r.hidden)) return `no ${section} story is visible after pressing its topic`;
  const wrong = rows.filter((r) => (r.section === section) === r.hidden);
  if (wrong.length) return `after pressing ${section}, ${wrong.length} stor(ies) had the wrong visibility`;

  const all = page.locator('button[data-topic="all"]');
  await press(all);
  if ((await all.getAttribute("aria-pressed")) !== "true") return "All stories did not become aria-pressed=true";
  rows = await stories();
  if (rows.some((r) => r.hidden)) return `${rows.filter((r) => r.hidden).length} stor(ies) still hidden after All stories`;
  if ((await topic.getAttribute("aria-pressed")) !== "false") return `topic ${section} still pressed after All stories`;
  return net.count() === 0 ? null : `${net.count()} network request(s) while filtering`;
}

/** The story bodies that are rendered (no `hidden`), in document order, with the importance band and the visible EPSS percent. */
const readRows = (page) =>
  page.evaluate(() => {
    const shown = (el) => el.getClientRects().length > 0;
    return [...document.querySelectorAll("main tbody[data-story]")].filter(shown).map((b) => {
      const tag = [...b.querySelectorAll('tr[data-story-row] [data-signal-tag="epss"]')].find(shown);
      const m = tag?.getAttribute("data-signal-kind") === "probability" ? tag.textContent.match(/(\d+(?:\.\d+)?)\s*%/) : null;
      return { id: b.getAttribute("data-story"), importance: b.getAttribute("data-importance"), epss: m ? Number(m[1]) : null };
    });
  });

/** The id of the fixture's every-part story and its strongest CVE (the CVE link in its story cell). */
/** A search query that no story contains. */
const NO_MATCH = "zz-no-story-matches-zz";

const everyPartStory = (page) =>
  page.evaluate((title) => {
    const b = [...document.querySelectorAll("main tbody[data-story]")].find((el) => el.querySelector("h2")?.textContent?.includes(title));
    const cve = [...(b?.querySelectorAll("tr[data-story-row] a") ?? [])].map((a) => a.textContent.trim()).find((t) => /^CVE-\d{4}-\d+$/.test(t));
    return { id: b?.getAttribute("data-story") ?? null, cve: cve ?? null };
  }, FIXTURE_EVERY_PART_TITLE);

/**
 * R3-13 topic-rail, sort, row-expand and search at one width. Each leaves the page as it found it
 * (All stories, importance order, detail rows closed, empty search box) and asserts zero network
 * requests while state changes.
 */
async function consoleInteractionChecks(page, cfg, press, net) {
  const { name, width } = cfg;
  const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const reset = () =>
    page.evaluate(() => {
      window.scrollTo(0, 0);
      document.activeElement?.blur();
    });

  await check(name, "importance-filter", async () => {
    await reset();
    const group = page.getByRole("group", { name: "Importance filter" });
    const start = await readRows(page);
    const bad = [];
    const ids = (rows) => rows.map((row) => row.id).join(",");
    net.reset();

    for (const [label, band] of [["High", "high"], ["Critical", "critical"], ["All", null]]) {
      const expected = band === null ? start : start.filter((row) => row.importance === band);
      if (expected.length === 0) bad.push(`fixture has no ${label} stories`);
      const option = group.getByRole("button", { name: label, exact: true });
      await press(option);
      await settle();
      if (ids(await readRows(page)) !== ids(expected)) bad.push(`${label} showed the wrong stories`);
      if (await option.getAttribute("aria-pressed") !== "true" || await group.locator('[aria-pressed="true"]').count() !== 1) {
        bad.push(`${label} was not the sole selected filter`);
      }
    }
    if (net.count()) bad.push(`${net.count()} network request(s) while filtering by importance`);
    await reset();
    return bad.length ? bad.join("; ") : null;
  });

  await check(name, "topic-rail", async () => {
    await reset();
    const r = await page.evaluate(async () => {
      const rail = document.querySelector("[data-topic-rail]");
      const main = document.querySelector("main");
      if (!rail || !main) return { error: "no [data-topic-rail] or main" };
      const cs = getComputedStyle(rail);
      const rr = rail.getBoundingClientRect();
      const centres = [...rail.querySelectorAll("button")]
        .filter((b) => b.getClientRects().length > 0)
        .map((b) => b.getBoundingClientRect().top + b.getBoundingClientRect().height / 2);
      const out = {
        beforeMain: rr.right <= main.getBoundingClientRect().left + 1,
        flexDirection: cs.flexDirection,
        flexWrap: cs.flexWrap,
        overflowX: cs.overflowX,
        scrollbarWidth: cs.scrollbarWidth,
        finePointer: matchMedia("(pointer: fine)").matches,
        spread: Math.max(...centres) - Math.min(...centres),
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
      window.scrollTo(0, 1500);
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
      out.scrollY = window.scrollY;
      out.top = rail.getBoundingClientRect().top;
      window.scrollTo(0, 0);
      return out;
    });
    if (r.error) return r.error;
    const bad = [];
    if (width >= 1024) {
      if (!r.beforeMain) bad.push("the rail is not left of main");
      if (r.scrollY < 400) bad.push(`the page scrolled only ${Math.round(r.scrollY)}px, too short to test the pinned rail`);
      else if (Math.abs(r.top - 8) > 1) bad.push(`after scrolling ${Math.round(r.scrollY)}px the rail top is ${Math.round(r.top * 10) / 10}px, expected 8`);
      if (r.scrollbarWidth !== "none") bad.push(`the desktop rail scrollbar-width is ${r.scrollbarWidth}, expected none`);
    } else {
      if (r.flexDirection !== "row" || r.flexWrap !== "nowrap") bad.push(`the rail is ${r.flexDirection} ${r.flexWrap}, expected one non-wrapping row`);
      if (r.spread > 2) bad.push(`the rail's buttons span ${Math.round(r.spread)}px vertically, expected one row`);
      if (r.overflowX !== "auto" && r.overflowX !== "scroll") bad.push(`the rail overflow-x is ${r.overflowX}, expected its own scroller`);
      if (r.pageOverflow > 0) bad.push(`the document overflows by ${r.pageOverflow}px`);
      // Touch swipes; a mouse needs the scrollbar to see that more topics follow (WR-01).
      if (!cfg.hasTouch) {
        if (!r.finePointer) bad.push(`${name} does not report a fine pointer, so the scrollbar rule was not exercised`);
        else if (r.scrollbarWidth === "none") bad.push("below 1024 px on a fine pointer the rail hides its scrollbar, so mouse users cannot see or reach the trailing topics (WR-01)");
      }
    }
    const trip = await topicRoundTrip(page, press, net, "last");
    if (trip) bad.push(trip);
    await reset();
    return bad.length ? bad.join("; ") : null;
  });

  await check(name, "sort", async () => {
    await reset();
    net.reset();
    const layout = page.getByRole("group", { name: "Story layout" });
    await press(layout.getByRole("button", { name: "Table" }));
    const sortPress = (key, label) =>
      width >= 1280
        ? press(page.locator(`th button[data-sort="${key}"]`))
        : press(page.locator("[data-sort-group] button", { hasText: new RegExp(`^${label}$`) }));
    const sortedBy = () =>
      page.evaluate(() => ({
        n: document.querySelectorAll("th[aria-sort]").length,
        key: document.querySelector("th[aria-sort]")?.querySelector("button")?.getAttribute("data-sort") ?? null,
      }));
    const base = await readRows(page);
    const bad = [];

    await sortPress("epss", "EPSS");
    const rows = await readRows(page);
    const scored = rows.filter((r) => r.epss !== null);
    const firstUnscored = rows.findIndex((r) => r.epss === null);
    if (scored.length < 2 || firstUnscored < 0) bad.push(`the fixture has ${scored.length} scored and ${rows.length - scored.length} unscored EPSS rows, too few to prove the order`);
    if (rows.some((r, i) => i > firstUnscored && firstUnscored >= 0 && r.epss !== null)) bad.push("a scored row sits after an unscored one");
    if (scored.some((r, i) => i > 0 && r.epss > scored[i - 1].epss)) bad.push(`scored rows are not highest first (${scored.map((r) => r.epss).join(",")})`);
    if (rows.map((r) => r.id).join() === base.map((r) => r.id).join()) bad.push("the EPSS order equals the importance order, so the sort proved nothing");
    const a = await sortedBy();
    if (a.n !== 1 || a.key !== "epss") bad.push(`aria-sort is on ${a.n} header(s), the first is ${a.key}, expected only epss`);

    await reset();
    await page.keyboard.press("j");
    const focused = await page.evaluate(() => {
      const first = [...document.querySelectorAll("main tbody[data-story]")].find((b) => b.getClientRects().length > 0);
      const el = document.activeElement;
      return el?.matches("h2 a") && el.closest("tbody[data-story]") === first;
    });
    if (!focused) bad.push("j did not focus the first headline in the sorted order");

    await sortPress("importance", "Priority");
    const back = await readRows(page);
    if (back.some((r,i) => i && IMPORTANCE_RANK[r.importance] < IMPORTANCE_RANK[back[i-1].importance])) bad.push("Priority order incorrect");

    const b = await sortedBy();
    if (b.n !== 1 || b.key !== "importance") bad.push(`after Importance aria-sort is on ${b.n} header(s), the first is ${b.key}`);
    await sortPress("latest", "Latest");
    if ((await readRows(page)).map(r => r.id).join() !== base.map(r => r.id).join()) bad.push("Latest did not restore publication order");
    await press(layout.getByRole("button", { name: "News" }));
    if (net.count() !== 0) bad.push(`${net.count()} network request(s) while sorting`);
    await reset();
    return bad.length ? bad.join("; ") : null;
  });

  await check(name, "row-expand", async () => {
    await reset();
    const { id } = await everyPartStory(page);
    if (id === null) return "the every-part fixture story was not found: run the default fixture build";
    const body = page.locator(`main tbody[data-story="${id}"]`);
    const toggle = body.locator("button[data-row-toggle]");
    const state = () =>
      body.evaluate((b) => ({
        expanded: b.querySelector("button[data-row-toggle]").getAttribute("aria-expanded"),
        shown: b.querySelector("tr[data-story-detail]").getClientRects().length > 0,
        top: b.querySelector("tr[data-story-row]").getBoundingClientRect().top + window.scrollY,
      }));
    // The cell's bottom-right corner: a touch tap near a link is adjusted onto the link, so the corner is the safest non-link spot.
    const corner = async (loc) => {
      const box = await loc.boundingBox();
      return { position: { x: box.width - 3, y: box.height - 3 } };
    };
    const bad = [];
    await toggle.scrollIntoViewIfNeeded();
    const first = await state();
    if (first.expanded !== "false" || first.shown) return "the detail row starts open";
    net.reset();
    const expectOpen = async (how, open) => {
      const s = await state();
      if (s.expanded !== String(open) || s.shown !== open) bad.push(`${how}: aria-expanded ${s.expanded}, detail row ${s.shown ? "visible" : "hidden"}, expected ${open ? "open" : "closed"}`);
      if (Math.abs(s.top - first.top) > 1) bad.push(`${how}: the main row moved ${Math.round(s.top - first.top)}px`);
    };

    await press(toggle);
    await expectOpen("toggle opens", true);
    await press(toggle);
    await expectOpen("toggle closes", false);
    const cell = body.locator("tr[data-story-row] > td:nth-child(2)");
    await (cfg.hasTouch ? cell.tap(await corner(cell)) : cell.click(await corner(cell)));
    await expectOpen("a click on the story cell opens", true);
    const detail = body.locator("tr[data-story-detail] > td");
    await detail.click(await corner(detail));
    await expectOpen("a click in the detail row leaves it open", true);
    await press(toggle);
    await expectOpen("toggle closes again", false);
    // The headline opens in a new tab; stop that navigation so the click can only toggle or not.
    const link = body.locator("tr[data-story-row] h2 a");
    await link.evaluate((a) => a.addEventListener("click", (e) => e.preventDefault(), { once: true }));
    await press(link);
    await expectOpen("a click on the headline link leaves it closed", false);
    if (net.count() !== 0) bad.push(`${net.count()} network request(s) while expanding`);
    await reset();
    return bad.length ? bad.join("; ") : null;
  });

  await check(name, "search", async () => {
    await reset();
    const { cve } = await everyPartStory(page);
    if (cve === null) return "the every-part story shows no CVE link in its story cell";
    const read = () =>
      page.evaluate((q) => {
        const text = (b) => `${b.querySelector("tr[data-story-row]")?.textContent} ${b.querySelector("p[data-cve-line]")?.textContent}`.toLowerCase();
        return [...document.querySelectorAll("main tbody[data-story]")].map((b) => ({ hidden: b.hasAttribute("hidden"), has: text(b).includes(q.toLowerCase()) }));
      }, cve);
    const input = page.locator("input[data-search-input]");
    const bad = [];
    net.reset();
    await page.keyboard.press("/");
    if (!(await input.evaluate((el) => el === document.activeElement))) return 'the "/" key did not focus the search box';
    await page.keyboard.type(cve);
    await settle();
    const hits = await read();
    if (hits.every((r) => r.hidden)) bad.push(`no row is visible for ${cve}`);
    const wrong = hits.filter((r) => r.hidden === r.has).length;
    if (wrong) bad.push(`${wrong} row(s) are shown or hidden against their text for ${cve}`);
    if (hits.every((r) => !r.hidden)) bad.push(`typing ${cve} hid nothing`);
    await input.fill("");
    await settle();
    const cleared = (await read()).filter((r) => r.hidden).length;
    if (cleared) bad.push(`${cleared} row(s) still hidden after clearing the box`);
    // A query with no match: its own message, and Reset filters clears the box and restores every row (WR-02).
    await input.fill(NO_MATCH);
    await settle();
    const none = await page.evaluate(() => ({
      hidden: [...document.querySelectorAll("main tbody[data-story]")].filter((b) => b.hasAttribute("hidden")).length,
      total: document.querySelectorAll("main tbody[data-story]").length,
      message: document.querySelector("main [data-filtered-empty]")?.textContent?.trim() ?? null,
    }));
    if (none.hidden !== none.total) bad.push(`${none.total - none.hidden} row(s) still shown for a query with no match`);
    if (none.message !== "No stories match this search.") bad.push(`a query with no match shows ${JSON.stringify(none.message)}, expected "No stories match this search."`);
    const resetBtn = page.locator("[data-table-bar] button", { hasText: /^Reset filters$/ });
    if ((await resetBtn.count()) !== 1) bad.push("a search alone does not offer exactly one Reset filters button");
    else {
      await press(resetBtn);
      await settle();
      const after = await page.evaluate(() => ({
        value: document.querySelector("input[data-search-input]")?.value,
        hidden: [...document.querySelectorAll("main tbody[data-story]")].filter((b) => b.hasAttribute("hidden")).length,
        empty: document.querySelector("main [data-filtered-empty]") !== null,
        reset: [...document.querySelectorAll("[data-table-bar] button")].some((b) => b.textContent.trim() === "Reset filters"),
      }));
      if (after.value !== "") bad.push(`Reset filters left ${JSON.stringify(after.value)} in the search box`);
      if (after.hidden) bad.push(`${after.hidden} row(s) still hidden after Reset filters`);
      if (after.empty) bad.push("the filtered-empty message is still shown after Reset filters");
      if (after.reset) bad.push("Reset filters is still offered after it cleared the search");
    }
    if (net.count() !== 0) bad.push(`${net.count()} network request(s) while searching`);
    await reset();
    return bad.length ? bad.join("; ") : null;
  });

  if (name === "mobile-360" || name === "desktop-1280") {
    await check(name, "saved-search", async () => {
      const { id, cve } = await everyPartStory(page);
      if (id === null || cve === null) return "no fixture story with a CVE to save";
      const input = page.getByRole("searchbox", { name: "Search stories" });
      const saved = page.getByRole("list", { name: "Saved searches" });
      const apply = saved.getByRole("button", { name: cve, exact: true });
      const flag = page.locator(`${STORY_SEL}[data-story=${JSON.stringify(id)}] button[data-action=flag]`);
      const flagged = (await flag.getAttribute("aria-pressed")) === "true";
      const ids = async () => (await readRows(page)).map((row) => row.id).sort().join(",");
      const url = page.url();
      const bad = [];

      net.reset();
      if (!flagged) await press(flag);
      await input.fill(`  ${cve}  `);
      await settle();
      const typedMatches = await ids();
      if (!typedMatches) bad.push("typed test query found no stories");
      const save = page.getByRole("button", { name: "Save search", exact: true });
      if (cfg.hasTouch) await press(save);
      else await save.press("Enter");
      if ((await apply.count()) !== 1) bad.push("saved search was not shown");
      await input.fill(cve.toLowerCase());
      if (!(await page.getByRole("button", { name: "Saved", exact: true }).isDisabled())) {
        bad.push("duplicate search was not blocked");
      }
      if (net.count()) bad.push(`${net.count()} network request(s) while saving`);

      await page.reload({ waitUntil: "networkidle" });
      await apply.waitFor({ timeout: 5000 });
      if (await input.inputValue()) bad.push("saved search was applied automatically on reload");
      net.reset();
      await press(apply);
      await settle();
      if (await input.inputValue() !== cve || await ids() !== typedMatches) bad.push("saved search did not reproduce the typed results");
      if (await apply.getAttribute("aria-pressed") !== "true") bad.push("applied saved search is not marked pressed");
      await press(page.getByRole("button", { name: "Reset filters", exact: true }));
      if (await input.inputValue() || await apply.count() !== 1) bad.push("reset removed a saved search or did not clear the input");
      await press(apply);
      await press(saved.getByRole("button", { name: `Remove saved search: ${cve}`, exact: true }));
      if (await saved.count()) bad.push("saved search was not removed");
      if (await input.inputValue() !== cve) bad.push("removing the saved search cleared the current filter");
      if (await flag.getAttribute("aria-pressed") !== "true") bad.push("an unrelated flag was lost");
      if (page.url() !== url) bad.push("the search changed the URL");
      if (net.count()) bad.push(`${net.count()} network request(s) while applying or removing`);

      if (!flagged) await press(flag);
      await input.fill("");
      await page.reload({ waitUntil: "networkidle" });
      if (await saved.isVisible()) bad.push("the removed search returned on reload");
      return bad.length ? bad.join("; ") : null;
    });

    await check(name, "publisher-search", async () => {
      const source = "Fixture Vendor Blog";
      const row = (title) => page.locator(STORY_SEL).filter({
        has: page.locator("tr[data-story-row] h2 a", { hasText: title }),
      });
      const alternate = row(FIXTURE_CLUSTER_TITLES[2]);
      const lead = row("Fixture Vendor Blog describes a vulnerability in a demo storage appliance");
      const unrelated = row(FIXTURE_MARKER_TITLE);
      if (await alternate.locator("[data-also-reported] a", { hasText: source }).count() !== 1 ||
          (await alternate.locator("tr[data-story-row]").textContent()).includes(source) ||
          await lead.count() !== 1 || await unrelated.count() !== 1) {
        return "fixture does not provide both lead and alternate publisher matches and an unrelated story";
      }

      const input = page.getByRole("searchbox", { name: "Search stories" });
      const saved = page.getByRole("list", { name: "Saved searches" });
      const apply = saved.getByRole("button", { name: source.toLowerCase(), exact: true });
      const bad = [];
      const checkResults = async (step) => {
        await settle();
        if (!(await alternate.isVisible())) bad.push(`${step} missed the alternate publisher`);
        if (!(await lead.isVisible())) bad.push(`${step} missed the lead publisher`);
        if (await unrelated.isVisible()) bad.push(`${step} included an unrelated story`);
        if (await alternate.locator("tr[data-story-detail]").isVisible()) bad.push(`${step} opened the story details`);
      };

      net.reset();
      await input.fill("also reported by");
      await settle();
      if ((await readRows(page)).length) bad.push("the details label matched a search");
      await input.fill(`  ${source.toLowerCase()}  `);
      await checkResults("typed search");
      await press(page.getByRole("button", { name: "Save search", exact: true }));
      if (net.count()) bad.push(`${net.count()} network request(s) while searching or saving`);

      await page.reload({ waitUntil: "networkidle" });
      await apply.waitFor({ timeout: 5000 });
      net.reset();
      await press(apply);
      await checkResults("saved search");
      await press(saved.getByRole("button", { name: `Remove saved search: ${source.toLowerCase()}`, exact: true }));
      await input.fill("");
      await settle();
      if (!(await unrelated.isVisible())) bad.push("clearing the query did not restore all stories");
      if (net.count()) bad.push(`${net.count()} network request(s) while using the saved search`);
      await reset();
      return bad.length ? bad.join("; ") : null;
    });
  }
}

async function runConfig(browser, cfg, ctxExtra = {}) {
  const { name, width, height } = cfg;
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: cfg.deviceScaleFactor ?? 1,
    isMobile: cfg.isMobile ?? false,
    hasTouch: cfg.hasTouch ?? false,
    colorScheme: "dark",
    ...ctxExtra,
  });
  await context.route("**/_vercel/insights/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
  );
  const page = await context.newPage();
  const problems = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(`console.error: ${msg.text()}`);
  });
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));

  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  const press = (locator) => (cfg.hasTouch ? locator.tap() : locator.click());

  const storyCount = await page.locator(STORY_SEL).count();
  if (VARIANT === "empty") {
    await emptyStateChecks(page, name, width, problems);
    await context.close();
    return;
  }
  if (storyCount === 0) {
    console.log(`NOTE ${name}: EMPTY STATE on this build (no ${STORY_SEL})`);
    // The layout checks below cannot run against the empty state. Verifying
    // nothing is a failure, never a pass (review WR-02).
    fail(name, "page-has-stories", "empty state rendered: table, rail and filter checks could not run");
    await check(name, "empty-state-no-console", () => noConsole(page));
    for (const c of [
      "no-horizontal-overflow", "frame", "hue-allow-list", "no-placards", "first-headline", "tap-targets", "title-clamp",
      "hydrated-updated", "focus-not-obscured", "filter-zero-network", "table-semantics", "columns", "count-strip",
      "topic-rail", "sort", "row-expand", "search",
    ]) {
      skip(name, c, "empty state on this build");
    }
    await check(name, "console-clean", async () => (problems.length ? problems.join(" | ") : null));
    await context.close();
    return;
  }

  await check(name, "daily-briefing", async () => {
    const panel = page.locator("#briefing-content");
    const changes = page.getByRole("button", { name: "What Changed" });
    await press(page.getByRole("button", { name: "Morning Briefing" }));
    if (VARIANT === "outage" && !await panel.getByText(/Change history is unavailable/).isVisible()) return "missing history outage";
    const count = await panel.locator("li a").count();
    if (count !== Math.min(storyCount, 5)) return "unexpected morning story count";
    if (await page.evaluate(() => document.documentElement.scrollWidth) > width) return "briefing overflow";
    await press(changes);
    const first = await panel.getByText(/First visit saved/).isVisible();
    await press(changes);
    return first ? null : "missing first visit guidance";
  });

  // a. no sideways scroll
  await check(name, "no-horizontal-overflow", async () => {
    // Mobile browsers widen the LAYOUT viewport (innerWidth) when content
    // overflows, so innerWidth alone is a vacuous reference. Compare against
    // the configured device width as well.
    const r = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      iw: window.innerWidth,
    }));
    if (r.iw !== width) return `layout viewport widened to ${r.iw} (device width ${width})`;
    return r.sw <= width ? null : `scrollWidth ${r.sw} > device width ${width}`;
  });

  await frameChecks(page, name, width);
  await consoleStructureChecks(page, name, width);

  // b. first headline (D-17a): at scroll 0 the first visible headline ends inside the first viewport.
  await check(name, "first-headline", async () => {
    await page.evaluate(() => window.scrollTo(0, 0));
    const r = await page.evaluate((sel) => {
      const a = [...document.querySelectorAll(sel)].find((el) => el.getClientRects().length > 0);
      return a ? { bottom: a.getBoundingClientRect().bottom, ih: window.innerHeight } : null;
    }, HEADLINE_SEL);
    if (!r) return "no visible headline";
    return r.bottom <= r.ih ? null : `first headline ends at ${Math.round(r.bottom)}px, below the ${r.ih}px viewport`;
  });

  // c. tap targets (D-07): every interactive element is at least 24 x 24.
  await check(name, "tap-targets", () => smallTargets(page));

  // d. title clamp: the element carrying the two-line clamp must not be
  // taller than two of its own line heights (the headline is locked at two, D-42).
  await check(name, "title-clamp", async () => {
    const r = await page.evaluate((sel) => {
      const titles = [...document.querySelectorAll(sel)].filter((h) => h.getClientRects().length > 0);
      const bad = [];
      for (const h of titles) {
        const clamp = [h, ...h.querySelectorAll("a")].find((el) => getComputedStyle(el).webkitLineClamp === "2");
        if (!clamp) {
          bad.push(`no element with line-clamp 2: ${h.textContent.slice(0, 30)}`);
          continue;
        }
        const lh = parseFloat(getComputedStyle(clamp).lineHeight);
        if (clamp.clientHeight > 2 * lh + 1) bad.push(`${clamp.clientHeight}px > 2 x ${lh}px: ${h.textContent.slice(0, 30)}`);
      }
      return { bad, n: titles.length };
    }, `${STORY_SEL} tr[data-story-row] h2`);
    if (r.n === 0) return "no visible story titles";
    return r.bad.length ? `${r.bad.length} unclamped: ${r.bad.slice(0, 3).join(" | ")}` : null;
  });

  // e. hydrated Updated text, read in the console header
  await check(name, "hydrated-updated", async () => {
    const sel = "[data-console-header] time[data-last-updated]";
    try {
      await page.waitForFunction(
        ([re, s]) => new RegExp(re).test(document.querySelector(s)?.textContent?.trim() ?? ""),
        [UPDATED_RE.source, sel],
        { timeout: 5_000 },
      );
      return null;
    } catch {
      const t = await page.$eval(sel, (el) => el.textContent).catch(() => null);
      return `text after 5s was ${JSON.stringify(t)}`;
    }
  });

  // f. focus not obscured (WCAG 2.2 SC 2.4.11): nothing is pinned over the page, so a headline that
  // j moves to below the fold must end up fully inside the viewport.
  const long = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight > 400);
  if (long) {
    await check(name, "focus-not-obscured", async () => {
      await page.evaluate(() => {
        window.scrollTo(0, 0);
        document.activeElement?.blur();
      });
      const below = await page.evaluate((sel) => {
        const links = [...document.querySelectorAll(sel)].filter((el) => el.getClientRects().length > 0);
        return links.findIndex((a) => a.getBoundingClientRect().top > window.innerHeight);
      }, HEADLINE_SEL);
      if (below < 0) return "no headline below the fold to move to";
      for (let i = 0; i <= below; i += 1) await page.keyboard.press("j");
      // scrollIntoView may animate: wait until the scroll position holds still.
      let last = -1;
      for (let i = 0; i < 40; i += 1) {
        const y = await page.evaluate(() => window.scrollY);
        if (y === last) break;
        last = y;
        await page.waitForTimeout(50);
      }
      const r = await page.evaluate(() => {
        const el = document.activeElement;
        const b = el?.getBoundingClientRect();
        return { headline: !!el?.matches("main tbody[data-story] h2 a"), top: b?.top ?? NaN, bottom: b?.bottom ?? NaN, ih: window.innerHeight };
      });
      if (!r.headline) return "j did not focus a headline link";
      return r.top >= 0 && r.bottom <= r.ih
        ? null
        : `focused headline spans ${Math.round(r.top)}..${Math.round(r.bottom)}px, outside the ${r.ih}px viewport`;
    });
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      document.activeElement?.blur();
    });
  } else {
    skip(name, "focus-not-obscured", "page not taller than viewport + 400px");
  }

  // g. filter by topic, zero network: pressing a rail topic leaves only that topic's stories, All stories restores them.
  let requests = 0;
  page.on("request", () => {
    requests += 1;
  });
  const net = { reset: () => { requests = 0; }, count: () => requests };
  await check(name, "filter-zero-network", () => topicRoundTrip(page, press, net, "first"));
  await consoleInteractionChecks(page, cfg, press, net);

  if (VARIANT === "outage" && (name === "mobile-360" || name === "desktop-1280")) {
    await outageChecks(page, name, press);
  }

  // h. hue discipline and no placards, in the dark scheme (the light pass runs at 390 and 1280).
  await hueChecks(page, name);
  await placardChecks(page, name);

  // Title clamp evidence (reported, never asserted).
  if (name === "desktop-1024" || name === "desktop-1280") {
    const r = await page.evaluate((sel) => {
      const titles = [...document.querySelectorAll(sel)];
      const clampEl = (h) => [h, ...h.querySelectorAll("a")].find((el) => getComputedStyle(el).webkitLineClamp === "2") ?? h;
      const clamped = titles.filter((h) => {
        const el = clampEl(h);
        return el.scrollHeight - el.clientHeight > 1;
      }).length;
      return { clamped, n: titles.length };
    }, `${STORY_SEL} tr[data-story-row] h2`);
    console.log(`TITLE_CLAMP_RATE ${name} ${r.clamped}/${r.n}`);
  }

  // i. console clean
  await check(name, "console-clean", async () => (problems.length ? problems.join(" | ") : null));

  await context.close();
}

/**
 * cve-wrap (UI-SPEC backstop): with every group opened, no row, group or group header on /advisories is wider than its box,
 * so a long vendor, version summary or signal tag wraps instead of scrolling or clipping. Run at 360 px and at 320 px with 200 % zoom.
 */
async function cveWrap(page, width) {
  await page.goto(new URL("/advisories", BASE_URL).href, { waitUntil: "networkidle" });
  await page.getByText("Loading CVEs…").waitFor({ state: "detached", timeout: 15000 });
  for (const button of await page.locator("#vendor-results button[aria-controls]").all()) {
    if (/^Show \d+ more/.test((await button.textContent()) ?? "")) await button.click();
  }
  const r = await page.evaluate(() => {
    // Rows below the fold skip layout (content-visibility), so make them measurable first.
    for (const el of document.querySelectorAll("[data-cve-row]")) el.style.contentVisibility = "visible";
    const clipped = (el) => el.scrollWidth > el.clientWidth + 1;
    const lis = [...document.querySelectorAll("#vendor-results li")].filter(clipped);
    const heads = [...document.querySelectorAll("#vendor-results [data-bulk-group] > h3")].filter((h) => clipped(h) || [...h.children].some(clipped));
    return { rows: document.querySelectorAll("[data-cve-row]").length, lis: lis.length, heads: heads.length, sw: document.documentElement.scrollWidth };
  });
  if (r.rows < 10) return `only ${r.rows} rows rendered`;
  if (r.lis > 0 || r.heads > 0) return `${r.lis} row(s) and ${r.heads} group header(s) are wider than their box`;
  return r.sw <= width ? null : `scrollWidth ${r.sw} > ${width}`;
}

/**
 * pt-groups (CVE-08, ADV-05, T-32-30) on the patch-tuesday build: the Microsoft group has a header, the DOM holds far fewer
 * rows than the day, "Show N more" adds exactly N rows (none of them KEV listed) and "Show fewer" removes them, and below
 * 768 px the selection and results anchors still work.
 */
async function ptGroups(page, width) {
  await page.goto(new URL("/advisories", BASE_URL).href, { waitUntil: "networkidle" });
  await page.getByText("Loading CVEs…").waitFor({ state: "detached", timeout: 15000 });
  const rowCount = () => page.locator("[data-cve-row]").count();
  const dayTotal = await page.locator("#vendor-results h2").first().evaluate((h) => Number((h.lastElementChild.textContent.match(/^(\d+) CVEs?$/) ?? [])[1]));
  const group = page.locator('[data-bulk-group="microsoft"]');
  if (!(await group.locator("h3").isVisible())) return "the Microsoft group header is not visible";
  const before = await rowCount();
  if (!(Number.isFinite(dayTotal) && before < dayTotal / 2)) return `${before} rows in the DOM for a day of ${dayTotal}`;
  const restLists = await page.locator("[data-bulk-group] > ul[id]").evaluateAll((uls) => uls.map((ul) => ul.children.length));
  if (restLists.length === 0 || restLists.some((n) => n !== 0)) return "a group's rest list holds rows before it is opened";
  const kevShown = await page.locator("[data-cve-row]", { hasText: "Exploited" }).count();
  if (kevShown < 3) return `${kevShown} KEV-listed rows shown, expected the three Microsoft ones`;
  const more = group.getByRole("button", { name: /^Show \d+ more Microsoft CVEs$/ });
  const n = Number(((await more.getAttribute("aria-label")) ?? "").match(/\d+/)?.[0]);
  await more.click();
  const after = await rowCount();
  if (after - before !== n) return `Show ${n} more added ${after - before} rows`;
  const rest = await group.locator(":scope > ul[id]").evaluate((ul) => [...ul.children].filter((li) => li.textContent.includes("Exploited")).length);
  if (rest !== 0) return `${rest} KEV-listed row(s) in the rest list`;
  await group.getByRole("button", { name: "Show fewer", exact: true }).click();
  if ((await rowCount()) !== before) return "Show fewer did not remove the rest rows";
  if (width < 768) {
    await page.getByText("Choose vendors", { exact: true }).click();
    if (!(await page.locator("#vendor-selection").isVisible())) return "Choose vendors did not reach the selection";
    await page.getByText("View results", { exact: true }).click();
    if (!(await page.locator("#vendor-results").isVisible())) return "View results did not reach the results";
  }
  return null;
}

/** UI-SPEC backstop at 200 % zoom: /advisories at 320 x 640 CSS px, device scale 2. */
async function runAdvisoryReflowPass(browser) {
  const context = await newPassContext(browser, { viewport: { width: 320, height: 640 }, deviceScaleFactor: 2 });
  try {
    const page = await context.newPage();
    await check("reflow-320", "cve-wrap", () => cveWrap(page, 320));
  } finally {
    await context.close();
  }
}

/**
 * Shell-page pass (D-07, UI-SPEC "Tap targets"): /about, /feeds and one
 * unknown URL at every width. The unknown URL must answer 404; only its own
 * document-404 console line is tolerated, never any other console error.
 */
const SHELL_PAGES = [
  { path: "/advisories", status: 200 },
  { path: "/about", status: 200 },
  { path: "/feeds", status: 200 },
  { path: "/sources", status: 200 },
  { path: "/no-such-page-22", status: 404 },
];

async function runShellPage(browser, cfg, shell) {
  const { width, height } = cfg;
  const label = `${cfg.name} ${shell.path}`;
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: cfg.deviceScaleFactor ?? 1,
    isMobile: cfg.isMobile ?? false,
    hasTouch: cfg.hasTouch ?? false,
    colorScheme: "dark",
  });
  await context.route("**/_vercel/insights/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
  );
  const page = await context.newPage();
  const problems = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push({ text: msg.text(), kind: "console.error" });
  });
  page.on("pageerror", (err) => problems.push({ text: err.message, kind: "pageerror" }));

  const res = await page.goto(new URL(shell.path, BASE_URL).href, { waitUntil: "networkidle" });
  const status = res?.status();

  await check(label, "shell-status", async () =>
    status === shell.status ? null : `expected ${shell.status}, got ${status}`,
  );
  await check(label, "shell-overflow", async () => {
    const r = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      iw: window.innerWidth,
    }));
    if (r.iw !== width) return `layout viewport widened to ${r.iw} (device width ${width})`;
    return r.sw <= width ? null : `scrollWidth ${r.sw} > device width ${width}`;
  });
  await check(label, "shell-tap-targets", () => smallTargets(page));
  await check(label, "header-links", async () => {
    const hrefs = await page.$$eval("header nav a", (els) => els.map((el) => el.getAttribute("href")));
    const want = ["/sources", "/feeds", "/about"];
    return JSON.stringify(hrefs) === JSON.stringify(want) ? null : `header nav links ${JSON.stringify(hrefs)}`;
  });
  await check(label, "header-rows", async () => {
    const r = await page.evaluate(() => {
      const mid = (el) => el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2;
      const header = document.querySelector("header");
      const items = [...document.querySelectorAll("header p:first-of-type, header nav a")];
      const centres = items.map(mid);
      return {
        height: header ? header.getBoundingClientRect().height : -1,
        spread: Math.max(...centres) - Math.min(...centres),
      };
    });
    if (r.height > 64) return `header is ${r.height}px tall, the cap is 64`;
    return r.spread <= 4 ? null : `wordmark and nav links are not on one row (centres differ by ${r.spread}px)`;
  });
  if (shell.path === "/advisories") {
    // Rows load in the browser from /advisories/cves/<day> (D-23), so wait for the loading line to go before counting them.
    // Runs before vendor-selection, which leaves "My vendors" empty. The empty variant has no records: no row is the pass.
    await check(label, "cve-rows", async () => {
      await page.getByText("Loading CVEs…").waitFor({ state: "detached", timeout: 15000 });
      const r = await page.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        rows: [...document.querySelectorAll("main li")].filter((li) =>
          [...li.querySelectorAll("a")].some(
            (a) => a.href.startsWith("https://www.cve.org/CVERecord?id=") && /^CVE-\d{4}-\d{4,}$/.test(a.textContent.trim()),
          ),
        ).length,
      }));
      if (VARIANT === "empty") return r.rows === 0 ? null : `${r.rows} rows rendered in the empty variant`;
      if (r.rows === 0) return "no row with a cve.org link rendered";
      return r.sw <= width ? null : `scrollWidth ${r.sw} > device width ${width}`;
    });
    // ADV-02: a filter changes, survives a reload and resets, at every width. Below 768 px the groups sit behind the "Filters" button.
    if (VARIANT === "empty") skip(label, "advisory-filters", "empty variant: no rows to filter");
    else {
      await check(label, "advisory-filters", async () => {
        const kev = page.getByRole("button", { name: "KEV listed", exact: true });
        const reset = page.getByRole("button", { name: "Reset filters", exact: true });
        const openFilters = async () => {
          if (width < 768) await page.getByRole("button", { name: /^Filters( \(\d+\))?$/ }).click();
        };
        await openFilters();
        await kev.click();
        if ((await kev.getAttribute("aria-pressed")) !== "true") return "KEV listed is not pressed after a click";
        await page.reload({ waitUntil: "networkidle" });
        await openFilters();
        if ((await kev.getAttribute("aria-pressed")) !== "true") return "KEV listed was lost after reload";
        await page.locator("#vendor-results", { hasText: "Filters: KEV listed" }).waitFor({ timeout: 10000 });
        // The count line is the only live region of the results (UI-SPEC), so the filter line is plain text beside it.
        const live = await page.locator("#vendor-results [role=status]").count();
        if (live !== 1) return `${live} live regions in the results, expected only the count line`;
        await reset.click();
        // Reset hides itself, so focus must have moved to a filter control instead of falling to body.
        const focusKept = await page.evaluate(() => document.activeElement?.closest("#advisory-filters") !== null && document.activeElement !== document.body);
        if (!focusKept) return "focus was lost after Reset filters";
        if ((await kev.getAttribute("aria-pressed")) !== "false") return "KEV listed is still pressed after Reset filters";
        return (await reset.isVisible()) ? "Reset filters is still visible with every filter at its default" : null;
      });
    }
    // ADV-01, MAP-01: selector order and counts, then the filtered-empty and selection-empty states. Honest in the outage variant too.
    if (VARIANT === "empty") skip(label, "advisory-states", "empty variant: no rows");
    else if (VARIANT === "patch-tuesday") skip(label, "advisory-states", "patch-tuesday variant: today's rows are real records, so the fixed counts are checked on the default build");
    else {
      await check(label, "advisory-states", async () => {
        const load = async (vendors, filters) => {
          await page.evaluate(([v, f]) => {
            window.localStorage.setItem("havadis:vendors:v1", JSON.stringify(v));
            window.localStorage.setItem("havadis:advisory-filters:v1", JSON.stringify(f));
          }, [vendors, filters]);
          await page.reload({ waitUntil: "networkidle" });
          await page.getByText("Loading CVEs…").waitFor({ state: "detached", timeout: 15000 });
        };
        const options = () =>
          page.evaluate(() => [...document.querySelectorAll("#vendor-list label")].map((l) => {
            const spans = l.querySelectorAll("span");
            return { name: spans[0].textContent, count: spans[1].textContent, enabled: !l.querySelector("input").disabled };
          }));
        const DEFAULTS = { window: 7, cvss: "any", kev: false, epss: "any", own: false };
        await load([], DEFAULTS);
        const all = await options();
        if (all.length < 3 || all[all.length - 1].name !== "Unmapped vendors" || all[all.length - 1].count !== "2") return `selector order or Unmapped count wrong: ${JSON.stringify(all.slice(-2))}`;
        const counts = all.slice(0, -1).map((o) => Number(o.count));
        if (counts.some((n, i) => i > 0 && n > counts[i - 1])) return `selector counts are not in descending order: ${counts.join(",")}`;
        if (!(await page.locator("#vendor-list").evaluate((el) => el.tabIndex === 0 && el.getAttribute("aria-label") === "Vendor list"))) return "#vendor-list is not a focusable, labelled list";
        // KEV on: Cisco has no KEV row, so it reads 0 and stays selectable; the filtered-empty state offers Reset filters.
        await load(["cisco"], { ...DEFAULTS, kev: true });
        const cisco = (await options()).find((o) => o.name === "Cisco");
        if (cisco === undefined || cisco.count !== "0" || !cisco.enabled) return `Cisco under the KEV filter: ${JSON.stringify(cisco)}`;
        if (!(await page.getByRole("heading", { name: "No CVEs match these filters" }).isVisible())) return "the filtered-empty heading is missing";
        if (!(await page.getByText("Widen the date range or reset the filters.").isVisible())) return "the filtered-empty body is missing";
        await page.getByRole("button", { name: "Reset filters", exact: true }).last().click();
        await page.getByRole("heading", { name: "No CVEs match these filters" }).waitFor({ state: "detached", timeout: 5000 });
        // The empty-state Reset unmounts with the heading; focus lands on the first filter control, or on "Filters" while the groups are collapsed.
        const landed = await page.evaluate(() => document.activeElement?.id === "advisory-filters-toggle" || document.activeElement?.closest("#advisory-filters") != null);
        if (!landed) return "focus was lost after the empty-state Reset filters";
        // A selection with no record at all.
        await load(["zzz-unknown"], DEFAULTS);
        const text = await page.locator("#vendor-results").innerText();
        const want = VARIANT === "outage"
          ? "No CVEs from these vendors in this edition. The CVE List may not be fully read yet; see the data status notice above."
          : "No CVEs from these vendors in the last 7 days.";
        if (!text.includes(want)) return `selection-empty copy missing: ${text.slice(0, 200)}`;
        if (/no new cves/i.test(text)) return "an empty state says 'no new CVEs'";
        const raw = (await options()).find((o) => o.name === "zzz-unknown");
        await page.evaluate(() => {
          window.localStorage.removeItem("havadis:vendors:v1");
          window.localStorage.removeItem("havadis:advisory-filters:v1");
        });
        // The page holds the saved choices in memory, so reload to leave the next check a clean page.
        await page.reload({ waitUntil: "networkidle" });
        return raw !== undefined && raw.count === "0" ? null : "a saved key with no vendor is not listed by its raw key at 0";
      });
    }
    await check(label, "vendor-selection", async () => {
      if (width < 768) await page.getByText("Choose vendors", { exact: true }).click();
      const search = page.getByRole("searchbox");
      await search.fill("PANW");
      // The empty window lists no vendor (ADV-01 builds the list from the data), so nothing can be picked.
      if (VARIANT === "empty") {
        if (!(await page.getByText("No supported vendor matches.").isVisible())) return "PANW should match no vendor in the empty window";
        if (width < 768) await page.getByText("View results", { exact: true }).click();
        await page.getByRole("button", { name: /^My vendors/ }).click();
        return (await page.getByText("Choose a vendor to see its advisories.").isVisible())
          ? null : "My vendors without a selection should prompt for one";
      }
      await page.getByLabel("Palo Alto Networks").check();
      if (width < 768) await page.getByText("View results", { exact: true }).click();
      await page.reload({ waitUntil: "networkidle" });
      const mine = page.getByRole("button", { name: "My vendors (1)", pressed: true });
      if (!(await mine.isVisible())) return "saved vendor selection was lost after reload";
      if (width < 768) await page.getByText("Choose vendors", { exact: true }).click();
      await page.getByText("Clear selection", { exact: true }).click();
      if (!(await page.getByText("Choose a vendor to see its advisories.").isVisible())) return "clearing My vendors should prompt for a selection";
      // MAP-03: a browser that saved the nine legacy ids opens on them as vendor keys, with no prompt and no migration (D-11).
      const legacy = [["cisco", "Cisco"], ["fortinet", "Fortinet"], ["paloalto", "Palo Alto Networks"], ["ivanti", "Ivanti"], ["aws", "AWS"], ["jenkins", "Jenkins"], ["nodejs", "Node.js"], ["siemens", "Siemens"], ["splunk", "Splunk"]];
      await page.evaluate((ids) => window.localStorage.setItem("havadis:vendors:v1", JSON.stringify(ids)), legacy.map(([id]) => id));
      await page.reload({ waitUntil: "networkidle" });
      if (!(await page.getByRole("button", { name: "My vendors (9)", pressed: true }).isVisible())) return "the nine legacy vendor ids did not open on My vendors (9)";
      if (width < 768) await page.getByText("Choose vendors", { exact: true }).click();
      for (const [, name] of legacy) {
        // The label's name is the vendor name followed by its count.
        const labelRe = new RegExp(`^${RegExp.escape(name)}\\s*(\\d+)?$`);
        if (!(await page.getByLabel(labelRe).isChecked())) return `legacy vendor ${name} is not ticked`;
      }
      await page.evaluate(() => window.localStorage.removeItem("havadis:vendors:v1"));
      return null;
    });
    // Roadmap amendment: one CVE naming two vendors is one row under A, B or both, counted once under each, and the
    // secondary vendor's view says why it matched. The fixture's joint rows are CVE-2099-23000 (Microsoft, Palo Alto Networks)
    // and CVE-2099-23001 (the same pair the other way round).
    if (VARIANT === "") {
      await check(label, "joint-cve", async () => {
        const rowsFor = async (keys) => {
          await page.evaluate((ids) => window.localStorage.setItem("havadis:vendors:v1", JSON.stringify(ids)), keys);
          await page.reload({ waitUntil: "networkidle" });
          await page.getByText("Loading CVEs…").waitFor({ state: "detached", timeout: 15000 });
          return page.evaluate(() => ({
            ids: [...document.querySelectorAll("[data-cve-row]")].map((li) => li.getAttribute("data-cve-row")),
            reasons: [...document.querySelectorAll("[data-cve-row]")].filter((li) => li.querySelector("[data-match-reason]")).map((li) => li.getAttribute("data-cve-row")),
          }));
        };
        const J = ["CVE-2099-23000", "CVE-2099-23001"];
        const once = (r, id) => r.ids.filter((x) => x === id).length === 1;
        const a = await rowsFor(["microsoft"]);
        const b = await rowsFor(["paloalto"]);
        const both = await rowsFor(["microsoft", "paloalto"]);
        await page.evaluate(() => window.localStorage.removeItem("havadis:vendors:v1"));
        for (const [name, r] of [["Microsoft", a], ["Palo Alto Networks", b], ["both", both]]) {
          if (!J.every((id) => once(r, id))) return `a joint CVE is not listed exactly once under ${name}`;
        }
        // Each joint CVE gives a reason only under the vendor that is not its grouping vendor.
        if (!(a.reasons.length === 1 && a.reasons[0] === "CVE-2099-23001")) return `Microsoft view reasons: ${a.reasons.join(",")}`;
        if (!(b.reasons.length === 1 && b.reasons[0] === "CVE-2099-23000")) return `Palo Alto Networks view reasons: ${b.reasons.join(",")}`;
        return both.reasons.length === 0 ? null : `both selected still shows a match reason: ${both.reasons.join(",")}`;
      });
    }
  }
  if (shell.path === "/advisories") {
    if (VARIANT === "" && width === 360) await check(label, "cve-wrap", () => cveWrap(page, width));
    if (VARIANT === "" && width === 360) await check(label, "failed-cve-day", async () => {
      // An invalid day payload exercises the failure path without a synthetic HTTP error in the browser console.
      await page.route("**/advisories/cves/*", (route) => route.fulfill({ json: {} }), { times: 1 });
      await page.reload({ waitUntil: "networkidle" });
      const notice = page.locator('section[aria-label="Data status"] li').filter({ hasText: "could not be loaded" });
      return (await notice.count()) === 1 ? null : "a failed CVE day must appear once in Data status";
    });
    if (VARIANT === "patch-tuesday" && (width === 360 || width === 1280)) await check(label, "pt-groups", () => ptGroups(page, width));
  }
  if (shell.path === "/sources") {
    await check(label, "sources-row-layout", async () => {
      const r = await page.$eval("main li", (el) => {
        const cs = getComputedStyle(el);
        return { display: cs.display, tracks: cs.gridTemplateColumns.split(" ").filter(Boolean).length };
      });
      if (width >= 1024) {
        return r.display === "grid" && r.tracks === 5 ? null : `expected a five-column grid, got ${r.display} with ${r.tracks} tracks`;
      }
      return r.display !== "grid" ? null : "rows must stack below 1024px but display is grid";
    });
    await check(label, "sources-details-open-overflow", async () => {
      const summaries = page.locator("main details > summary");
      const count = await summaries.count();
      if (count !== 2) return `expected 2 details summaries, found ${count}`;
      for (let i = 0; i < count; i += 1) await summaries.nth(i).click();
      const r = await page.evaluate(() => ({
        open: [...document.querySelectorAll("main details")].filter((d) => d.open).length,
        sw: document.documentElement.scrollWidth,
      }));
      if (r.open !== 2) return `only ${r.open} of 2 details opened`;
      return r.sw <= width ? null : `scrollWidth ${r.sw} > device width ${width} with both details open`;
    });
  }
  await check(label, "shell-console-clean", async () => {
    let dropped = false;
    const left = problems.filter((p) => {
      if (
        !dropped &&
        shell.status === 404 &&
        status === 404 &&
        p.kind === "console.error" &&
        p.text.startsWith("Failed to load resource") &&
        p.text.includes("404")
      ) {
        dropped = true;
        return false;
      }
      return true;
    });
    return left.length ? left.map((p) => `${p.kind}: ${p.text}`).join(" | ") : null;
  });

  await context.close();
}

async function screenshots(browser, dir) {
  for (const cfg of CONFIGS.filter((c) => SCREENSHOT_CONFIGS.has(c.name))) {
    for (const scheme of ["light", "dark"]) {
      const context = await browser.newContext({
        viewport: { width: cfg.width, height: cfg.height },
        deviceScaleFactor: cfg.deviceScaleFactor ?? 1,
        isMobile: cfg.isMobile ?? false,
        hasTouch: cfg.hasTouch ?? false,
        colorScheme: scheme,
      });
      await context.route("**/_vercel/insights/**", (route) =>
        route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
      );
      const page = await context.newPage();
      await page.goto(BASE_URL, { waitUntil: "networkidle" });
      await page.screenshot({ path: path.join(dir, `${cfg.name}-${scheme}.png`), fullPage: true });
      await context.close();
    }
  }
}

/** A context for one of the UAT test 2 passes below: the viewport plus its own options, Vercel Insights stubbed. */
async function newPassContext(browser, options) {
  const context = await browser.newContext({ colorScheme: "dark", ...options });
  await context.route("**/_vercel/insights/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
  );
  return context;
}

/** The empty variant has no rows for the UAT passes: EmptyState renders and nothing overflows. */
async function emptyStateOk(page, width) {
  const r = await page.evaluate(() => ({
    boxes: document.querySelectorAll('section[aria-labelledby="empty-heading"]').length,
    sw: document.documentElement.scrollWidth,
  }));
  if (r.boxes !== 1) return `${r.boxes} empty-state containers, expected 1`;
  return r.sw <= width ? null : `scrollWidth ${r.sw} > ${width}`;
}

/** The story ids in the served HTML, in order: what a reader without scripts, or a 200 % zoom, must still get. */
async function storyIdsInHtml() {
  const html = await (await fetch(BASE_URL)).text();
  return [...html.matchAll(/<tbody\b[^>]*?\sdata-story="([^"]+)"/g)].map((m) => m[1]);
}

/**
 * UAT test 2, forced colours (R3-12): with `forcedColors: "active"`, a border or an outline of
 * non-zero width and a style other than none stays on every importance tag, one tag of each
 * chip-shaped signal kind (EPSS is plain text by design, its bar carries the border), the left edge
 * of a Critical and a High row, an EPSS bar, a pressed topic and a headline focused with the keyboard.
 */
async function runForcedColorsPass(browser, cfg) {
  const label = `${cfg.name}-forced`;
  const context = await newPassContext(browser, {
    viewport: { width: cfg.width, height: cfg.height },
    deviceScaleFactor: cfg.deviceScaleFactor ?? 1,
    isMobile: cfg.isMobile ?? false,
    hasTouch: cfg.hasTouch ?? false,
    forcedColors: "active",
  });
  try {
    const page = await context.newPage();
    await page.goto(BASE_URL, { waitUntil: "networkidle" });
    await check(label, "forced-colors", async () => {
      if (VARIANT === "empty") return emptyStateOk(page, cfg.width);
      if (!(await page.evaluate(() => matchMedia("(forced-colors: active)").matches))) return "forced colours are not active";
      const press = (locator) => (cfg.hasTouch ? locator.tap() : locator.click());
      // Signal chips and probability bars are part of the full table.
      await press(page.getByRole("group", { name: "Story layout" }).getByRole("button", { name: "Table" }));
      const topic = page.locator("button[data-topic]:not([data-topic=all]):not([disabled])").first();
      await press(topic);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.keyboard.press("j");
      return page.evaluate(() => {
        const shown = (el) => el.getClientRects().length > 0;
        const line = (cs, side) => parseFloat(cs[`border${side}Width`]) > 0 && cs[`border${side}Style`] !== "none";
        const edge = (el, sides = ["Top", "Right", "Bottom", "Left"]) => {
          const cs = getComputedStyle(el);
          return sides.some((side) => line(cs, side)) || (parseFloat(cs.outlineWidth) > 0 && cs.outlineStyle !== "none");
        };
        const bad = [];
        const need = (what, el, sides) => {
          if (!el) bad.push(`no ${what} to check`);
          else if (!edge(el, sides)) bad.push(`${what} has no border or outline`);
        };
        const tags = [...document.querySelectorAll("[data-importance-tag]")].filter(shown);
        if (tags.length === 0) bad.push("no importance tag to check");
        for (const t of tags) need(`importance tag ${t.getAttribute("data-importance-tag")}`, t);
        const kinds = new Map();
        for (const t of document.querySelectorAll("main tr[data-story-row] [data-signal-tag]")) {
          const signal = t.getAttribute("data-signal-tag");
          const kind = t.getAttribute("data-signal-kind");
          if (shown(t) && !(signal === "epss" && kind !== "unknown") && !kinds.has(`${signal}/${kind}`)) kinds.set(`${signal}/${kind}`, t);
        }
        if (kinds.size === 0) bad.push("no chip-shaped signal tag to check");
        for (const [k, t] of kinds) need(`signal tag ${k}`, t);
        for (const level of ["critical", "high"]) {
          need(`${level} row left edge`, document.querySelector(`tbody[data-importance="${level}"] tr[data-story-row]`), ["Left"]);
        }
        need("EPSS bar", [...document.querySelectorAll("[data-epss-bar]")].find(shown));
        need("pressed topic", document.querySelector('button[data-topic][aria-pressed="true"]'));
        const focused = document.activeElement;
        if (!focused?.matches("main tbody[data-story] h2 a")) bad.push("j did not focus a headline link");
        else if (!focused.matches(":focus-visible")) bad.push("the focused headline is not :focus-visible");
        else if (!edge(focused) && !edge(focused.closest("tr"))) bad.push("the focused headline and its row have no outline");
        return bad.length ? bad.join("; ") : null;
      });
    });
  } finally {
    await context.close();
  }
}

/**
 * UAT test 2, 200 % zoom: 320 x 640 CSS px at device scale 2. No sideways page scroll (the rail
 * scrolls inside its own box), no headline, row cell or count tile wider than its box, and every
 * story of the served HTML present and shown.
 */
async function runReflowPass(browser) {
  const label = "reflow-320";
  const context = await newPassContext(browser, { viewport: { width: 320, height: 640 }, deviceScaleFactor: 2 });
  try {
    const page = await context.newPage();
    await page.goto(BASE_URL, { waitUntil: "networkidle" });
    await check(label, "reflow-320", async () => {
      if (VARIANT === "empty") return emptyStateOk(page, 320);
      const wanted = (await storyIdsInHtml()).length;
      const r = await page.evaluate((sel) => {
        const shown = (el) => el.getClientRects().length > 0;
        const wide = [...document.querySelectorAll(`${sel} tr[data-story-row] h2 a, ${sel} tr[data-story-row] td, [data-count-strip] [data-count]`)]
          .filter(shown)
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => `${el.tagName.toLowerCase()} "${(el.textContent ?? "").trim().slice(0, 24)}" ${el.scrollWidth} > ${el.clientWidth}`);
        const bodies = [...document.querySelectorAll(sel)];
        return {
          iw: window.innerWidth,
          sw: document.documentElement.scrollWidth,
          wide,
          present: bodies.length,
          shown: bodies.filter(shown).length,
        };
      }, STORY_SEL);
      const bad = [];
      if (r.iw !== 320) bad.push(`layout viewport is ${r.iw}px wide`);
      if (r.sw > 320) bad.push(`scrollWidth ${r.sw} > 320`);
      if (r.wide.length) bad.push(`${r.wide.length} clipped box(es): ${r.wide.slice(0, 4).join(" | ")}`);
      if (wanted === 0 || r.present !== wanted || r.shown !== wanted) bad.push(`${r.present} story rows present and ${r.shown} shown, the HTML has ${wanted}`);
      return bad.length ? bad.join("; ") : null;
    });
  } finally {
    await context.close();
  }
}

/**
 * UAT test 2, no JavaScript: every story tbody of the served HTML is in the page in importance
 * order with one headline link each, none hidden, and every detail row stays collapsed.
 */
async function runNoJsPass(browser) {
  const label = "no-js";
  const context = await newPassContext(browser, { viewport: { width: 390, height: 844 }, javaScriptEnabled: false, ...MOBILE });
  try {
    const page = await context.newPage();
    await page.goto(BASE_URL, { waitUntil: "load" });
    await check(label, "no-js", async () => {
      if (VARIANT === "empty") return emptyStateOk(page, 390);
      const wanted = await storyIdsInHtml();
      const r = await page.evaluate((sel) => {
        const shown = (el) => el.getClientRects().length > 0;
        const bodies = [...document.querySelectorAll(sel)];
        const details = [...document.querySelectorAll("main tr[data-story-detail]")];
        return {
          ids: bodies.map((b) => b.getAttribute("data-story")),
          hidden: bodies.filter((b) => b.hasAttribute("hidden") || !shown(b)).length,
          links: bodies.map((b) => b.querySelectorAll("tr[data-story-row] h2 a[href]").length),
          times: bodies.map(b => Date.parse(b.querySelector("time").dateTime)),
          openDetails: details.filter((d) => !d.hasAttribute("hidden") || shown(d)).length,
          details: details.length,
        };
      }, STORY_SEL);
      const bad = [];
      if (wanted.length === 0 || r.ids.join() !== wanted.join()) bad.push(`${r.ids.length} story rows in the page, ${wanted.length} in the HTML, or a different order`);
      if (r.hidden) bad.push(`${r.hidden} story row(s) hidden`);
      if (r.links.some((n) => n !== 1)) bad.push("a story row does not hold exactly one headline link");
      if (r.times.some((t,i) => !Number.isFinite(t) || (i && t > r.times[i-1]))) bad.push("publication times out of order");
      if (r.details !== r.ids.length || r.openDetails) bad.push(`${r.openDetails} of ${r.details} detail rows are not collapsed`);
      return bad.length ? bad.join("; ") : null;
    });
  } finally {
    await context.close();
  }
}

/** D-21: a read mark saved under a member's legacy article id marks its whole story read. */
async function runLegacyMarkCheck(browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.route("**/_vercel/insights/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: "" }),
  );
  const marks = { [articleId(FIXTURE_CLUSTER_URLS[0])]: Date.now() };
  await context.addInitScript((m) => localStorage.setItem("havadis:read:v1", JSON.stringify(m)), marks);
  try {
    const page = await context.newPage();
    await check("desktop-1280", "reader-legacy-mark", async () => {
      await page.goto(BASE_URL, { waitUntil: "networkidle" });
      // data-read appears only after hydration; networkidle does not guarantee it has run.
      await page.waitForSelector("[data-read]", { timeout: 5_000 }).catch(() => {});
      return page.evaluate((title) => {
        const story = [...document.querySelectorAll("main tbody[data-story]")].find((t) =>
          t.querySelector("h2")?.textContent?.includes(title),
        );
        if (!story) return "fixture cluster story not found: run npm run build:fixture first";
        if (!story.hasAttribute("data-read"))
          return "a legacy member mark did not mark its story read (D-21)";
        const n = document.querySelectorAll("[data-read]").length;
        return n === 1 ? null : `${n} elements carry data-read, expected exactly 1`;
      }, FIXTURE_CLUSTER_TITLES[2]);
    });
  } finally {
    await context.close();
  }
}

/** Isolate reader decisions from the filtering, first-visit and legacy mark checks. */
async function runBriefReview(browser, width, colorScheme) {
  const context = await newPassContext(browser, { viewport: { width, height: 800 }, colorScheme });
  try {
    await context.addInitScript(() => {
      localStorage.setItem("havadis:vendors:v1", JSON.stringify(["microsoft", "oracle"]));
      Object.defineProperty(navigator, "clipboard", { value: {
        writeText: async (text) => {
          if (innerWidth === 360) throw new Error("clipboard disabled");
          window.copiedNote = text;
        },
      } });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const panel = page.locator("#briefing-content");
    const rows = panel.locator("#brief-matches > li");
    const button = (name) => page.getByRole("button", { name }).first();
    const open = async () => {
      await page.goto(BASE_URL, { waitUntil: "networkidle" });
      if (width === 360) {
        const first = await page.locator(HEADLINE_SEL).first().boundingBox();
        if (!first || first.y + first.height > 800) throw new Error(`first headline with followed vendors ends at ${first ? first.y + first.height : "unknown"}px`);
      }
      await button(/Morning Briefing/).press("Enter");
      await panel.waitFor();
    };
    await check(`brief-${width}-${colorScheme}`, "review-workflow", async () => {
      await open();
      await rows.nth(2).waitFor();
      if (await rows.count() !== 3 || !(await rows.filter({ hasText: "Record withdrawn" }).count())) return "missing vendor findings";
      const correction = rows.filter({ hasText: "Correction" });
      const copy = correction.getByRole("button", { name: "Copy review note" });
      await copy.press("Enter");
      await correction.getByRole("status").filter({ hasText: /copied|Clipboard unavailable/ }).waitFor();
      const note = width === 360 ? await correction.locator("textarea").inputValue() : await page.evaluate(() => window.copiedNote);
      if (!["Microsoft", "Oracle", "Correction", "https://", "UTC"].every(word => note.includes(word))) return "incomplete review note";
      if (!await copy.evaluate(el => el === document.activeElement)) return "copy lost focus";
      for (const name of [/^relevant$/i, /uncertain/i]) await correction.getByRole("button", { name }).press("Enter");
      const download = page.waitForEvent("download");
      await button("Export labels").press("Enter");
      const data = JSON.parse(await readFile(await (await download).path(), "utf8"));
      if (data.version !== 1 || data.counts.total !== 1 || data.counts.uncertain !== 1 || data.decisions.length !== 1) return "wrong label totals";
      if (await page.evaluate(() => localStorage.getItem("havadis:brief-review:v1"))) return "implicit review";
      await correction.getByRole("button", { name: "Mark reviewed" }).press("Enter");
      await open();
      if (await rows.count() !== 2 || await correction.count()) return "review did not survive reload";

      await page.route("**/brief/*", route => route.fulfill({ status: 503, body: "" }));
      await open();
      await panel.getByText(/Days unavailable/).waitFor();
      if (await button("Complete review").count()) return "incomplete day allowed completion";
      await page.unroute("**/brief/*");
      await button("Retry").press("Enter");
      await rows.nth(1).waitFor();
      await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error("storage disabled"); }; });
      await button(/^relevant$/i).press("Enter");
      await panel.getByRole("alert").waitFor();
      return await page.evaluate(() => document.documentElement.scrollWidth) > width ? "brief overflow" : null;
    });
  } finally {
    await context.close();
  }
}

let exitCode = 0;
try {
  await startServer();
  const browser = await chromium.launch();
  // Wrap newContext once so every context, whatever opens it, reports CSP violations.
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...args) => {
    const context = await newContext(...args);
    await context.exposeBinding("__cspViolation", (_source, text) => cspViolations.add(text));
    await context.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (e) => {
        window.__cspViolation(
          `${e.effectiveDirective} blocked=${e.blockedURI || "inline"} (${e.disposition}) at ${location.pathname}`
        );
      });
    });
    return context;
  };
  try {
    for (const cfg of CONFIGS) {
      console.log(`--- ${cfg.name} (${cfg.width}x${cfg.height}) ---`);
      await runConfig(browser, cfg);
    }
    if (VARIANT === "empty") {
      skip("all", "light-pass, reader-legacy-mark", "empty variant: no rows to mark or style");
    } else {
      for (const cfg of CONFIGS.filter((c) => c.name === "mobile-390" || c.name === "desktop-1280")) {
        await runLightPass(browser, cfg);
      }
      await runLegacyMarkCheck(browser);
    }
    for (const cfg of CONFIGS.filter((c) => c.name === "mobile-390" || c.name === "desktop-1280")) {
      await runForcedColorsPass(browser, cfg);
    }
    await runReflowPass(browser);
    if (VARIANT === "") {
      await runAdvisoryReflowPass(browser);
      await runBriefReview(browser, 360, "dark");
      await runBriefReview(browser, 1280, "light");
    }
    await runNoJsPass(browser);
    for (const cfg of CONFIGS) {
      for (const shell of SHELL_PAGES) await runShellPage(browser, cfg, shell);
    }
    const dir = await mkdtemp(path.join(tmpdir(), "havadis-viewports-"));
    await screenshots(browser, dir);
    console.log(`SCREENSHOTS ${dir}`);
    if (cspViolations.size > 0) fail("all", "csp-violations", [...cspViolations].join(" | "));
    else pass("all", "csp-violations");
  } finally {
    await browser.close();
  }
  if (failures === 0) {
    console.log("VIEWPORTS_OK");
  } else {
    console.log(`VIEWPORTS_FAILED ${failures}`);
    exitCode = 1;
  }
} catch (err) {
  console.error(err instanceof Error ? err.stack : String(err));
  exitCode = 1;
} finally {
  stopServer();
}
process.exit(exitCode);
