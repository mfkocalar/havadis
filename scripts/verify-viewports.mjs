/**
 * UI-05 tier 2: emulated real-width verification of the production build.
 *
 * Runs the Verification Contract from 04-UI-SPEC.md against `next start` in
 * Chromium at six widths (360, 390, 768, 1024, 1280, 1440) and prints one
 * PASS / FAIL / SKIP line per check. Checks: no sideways scroll, row-grid (each
 * row a two-column grid), the two-line title-clamp, source-cap (the worst-case
 * Normal row's source name is capped below 768 px, uncapped from it, full name kept),
 * expander-inplace (the every-part row's "+n publishers" and "+k CVEs" open and close their
 * own panel in place: aria-expanded flips, the row's top stays, no request; type and time
 * sit in the strip from 768 px and in the panel's first line below it, D-43),
 * first-headline (at scroll 0 the first headline's bottom edge is inside the first viewport, D-17),
 * normal-row-height (every visible collapsed Normal row, and the worst-case row, is at most
 * 140 px tall below 768 px and 120 px from 768 px, D-43; never loosened to pass),
 * containers (every visible section is one slate container: the Surface background, 1 px Rule top
 * and bottom borders, and from 640 px 1 px side borders and a 4 px radius; below 640 px no side
 * borders and its edges meet the viewport; the h2 carries no border),
 * frame (the fixed viewport frame is aria-hidden, pointer-events none, an 8 px Ground gutter with an
 * Identity hairline, four 14 px ticks from 640 px, the margin grid off below it, and never meets text
 * or controls, in dark at six widths and in light at 390 and 1280), hue-allow-list (every colour is a
 * token of the active scheme or transparent; coral, blue and cyan only on their owners; box-shadow only
 * on the frame line and the mark), no-placards (no uppercase, Condensed face, letter-spacing or 2 px Ink
 * border; the mark is not rotated),
 * the self-contained pill scroller at every width (pill-scroller, D-27), tap-target
 * sizes (pills and the section expander 40 px below 768 px, 32 px from it), the one-row control bar (bar-height:
 * at most 56 px below 768 px, 48 px from it, scroll padding clear of it), its pinning at
 * 8 px (sticky), focus never hidden under the bar (WCAG 2.2 SC 2.4.11), relative "Updated" text after hydration (D-13), zero network
 * requests while filtering and expanding (FILTER-01), the View popover (view-popover, D-25 / D-27:
 * opens inside the viewport at least 16 px from each side, Esc closes it and returns focus to
 * View, a second press closes it, no request, the importance selector and the Unread / Flagged
 * toggles sit in the bar from 768 / 1024 px and in the popover below, the View count names
 * exactly the filters the bar hides at that width, and from 768 px the importance selector's coral and
 * blue markers show, the pressed one outlined), and a clean console.
 * Every interactive element is also held to 24 px (TAP_TARGET_SEL, D-07), and
 * /about, /feeds, /sources and an unknown URL (404) get a shorter pass at the same widths.
 * Every one of those shell pages also checks the header: header-links (exactly the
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
 * Flags: --allow-no-expander downgrades "no section had 9 or more articles, so
 * the expander was never exercised" from a failure to an explicit SKIP (use it
 * on a quiet day when the build genuinely has no expandable section).
 *
 * Exit codes: 0 everything passed AND the checks were actually performed
 * (prints VIEWPORTS_OK), 1 at least one check failed (prints VIEWPORTS_FAILED
 * <count>), 2 Playwright is missing from node_modules. A build that renders the empty
 * state is a failure, not a pass: no layout check can run against it, and a
 * green result would be a false green. The same holds for an expander that was
 * never exercised, unless --allow-no-expander is given.
 *
 * focus-not-obscured moves focus with the locator's focus() method (the
 * programmatic path was reliable in Chromium 153; no Shift+Tab fallback
 * was needed).
 *
 * A failing check is a defect in the page: fix the page, never the check.
 */

import { spawn } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  FIXTURE_CLUSTER_TITLES,
  FIXTURE_CLUSTER_URLS,
  FIXTURE_CVSS_UNAVAILABLE_TITLE,
  FIXTURE_EVERY_PART_TITLE,
  FIXTURE_WORST_CASE_TITLE,
} from "../src/lib/fixture/edition.ts";
import { articleId } from "../src/lib/pipeline/storyId.ts";
import { LOOKBACK_HOURS } from "../src/lib/config/sourceTypes.ts";
import { FIXTURE_OUTAGE_EPSS_DOWN, FIXTURE_OUTAGE_RECORD_DOWN } from "../src/lib/fixture/enrichment.ts";

const PORT = Number(process.env.VIEWPORT_PORT ?? 3200);
const BASE_URL = `http://127.0.0.1:${PORT}/`;
const READY_TIMEOUT_MS = 30_000;
const SECTION_SEL = "section[data-section]";
const BAR_SEL = "[data-filter-bar]";
const PILL_SEL = "button[data-filter-pill]";
const EXPANDER_SEL = "button[data-expander]";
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

const ALLOW_NO_EXPANDER = process.argv.includes("--allow-no-expander");
// HAVADIS_FIXTURE_VARIANT selects the committed fixture the build was made from (D-37):
// "empty" has no articles, so the empty-state check replaces the page checks.
const VARIANT = process.env.HAVADIS_FIXTURE_VARIANT ?? "";

let failures = 0;
let expanderExercised = 0;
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

/** Per-section wrapper hidden flags, in document order. */
const wrapperHiddenFlags = (page) =>
  page.$$eval(SECTION_SEL, (els) => els.map((el) => el.parentElement.hasAttribute("hidden")));

const pillPressedFlags = (page) =>
  page.$$eval(PILL_SEL, (els) => els.map((el) => el.getAttribute("aria-pressed")));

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

/**
 * D-43: where a row's source type and time sit. `strip` reads the meta strip's own type
 * and time; `panelId` reads the details line that opens a panel (null when there is none).
 */
function rowTypeTime(el, panelId) {
  const shown = (n) => n !== null && n !== undefined && n.getClientRects().length > 0 && getComputedStyle(n).visibility !== "hidden";
  const typeIn = (root) =>
    [...root.querySelectorAll("span.whitespace-nowrap")].find((x) => x.querySelector(".sr-only")?.textContent?.startsWith("Source type"));
  const strip = el.querySelector("div.flex-wrap");
  const line = panelId === null ? null : document.getElementById(panelId)?.querySelector("p.md\\:hidden");
  return {
    stripType: shown(typeIn(strip)),
    stripTime: shown(strip.querySelector("time")),
    lineShown: line ? shown(line) : null,
    lineType: line ? shown(typeIn(line)) : null,
    lineTime: line ? shown(line.querySelector("time")) : null,
  };
}

/** The 16 colour roles in src/app/globals.css (UI-SPEC section 1). */
const TOKEN_NAMES = [
  "background", "grid", "surface", "raised", "rule", "foreground", "ink-muted", "ink-subtle", "edge",
  "identity", "crit", "crit-text", "crit-fill", "high", "high-text", "high-fill",
];

/**
 * UI-SPEC section 0 (D-07 amended): the viewport frame is decoration only. `name` labels the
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
        ({ where, width }) => {
          const GUTTER = 8;
          const vw = document.documentElement.clientWidth;
          const vh = document.documentElement.clientHeight;
          const rgb = (s) => (s.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
          const near = (a, b) => a.length === 3 && a.every((v, i) => Math.abs(v - b[i]) <= 1);
          const css = (el, p) => getComputedStyle(el)[p];
          const problems = [];
          const frame = document.querySelector("[data-frame]");
          const line = document.querySelector("[data-frame-line]");
          if (!frame || !line) return ["no [data-frame] / [data-frame-line] element"];
          const fs = getComputedStyle(frame);
          if (fs.position !== "fixed") problems.push(`frame position ${fs.position}`);
          if (fs.pointerEvents !== "none") problems.push(`frame pointer-events ${fs.pointerEvents}`);
          if (frame.getAttribute("aria-hidden") !== "true") problems.push("frame is not aria-hidden");
          const ground = [rgb(getComputedStyle(document.documentElement).getPropertyValue("--background").trim().replace(/^#(..)(..)(..)$/, (_, r, g, b) => `${parseInt(r, 16)} ${parseInt(g, 16)} ${parseInt(b, 16)}`))][0];
          for (const side of ["Top", "Right", "Bottom", "Left"]) {
            if (css(frame, `border${side}Width`) !== "8px") problems.push(`frame border-${side} ${css(frame, `border${side}Width`)}`);
            if (!near(rgb(css(frame, `border${side}Color`)), ground)) problems.push(`frame border-${side} colour ${css(frame, `border${side}Color`)} is not Ground`);
          }
          const identity = rgb(getComputedStyle(document.documentElement).getPropertyValue("--identity").trim().replace(/^#(..)(..)(..)$/, (_, r, g, b) => `${parseInt(r, 16)} ${parseInt(g, 16)} ${parseInt(b, 16)}`));
          if (!near(rgb(css(line, "borderTopColor")), identity)) problems.push(`frame line colour ${css(line, "borderTopColor")} is not Identity`);
          const lr = line.getBoundingClientRect();
          if (lr.left > GUTTER || lr.top > GUTTER || lr.right < vw - GUTTER || lr.bottom < vh - GUTTER) {
            problems.push(`frame line rect ${Math.round(lr.left)},${Math.round(lr.top)},${Math.round(lr.right)},${Math.round(lr.bottom)} is not within ${GUTTER}px of the viewport edges`);
          }
          const ticks = [...document.querySelectorAll("[data-tick]")];
          const shown = ticks.filter((t) => t.getClientRects().length > 0);
          if (width >= 640) {
            if (shown.length !== 4) problems.push(`${shown.length} visible ticks, expected 4`);
            for (const t of shown) {
              const r = t.getBoundingClientRect();
              if (Math.abs(r.width - 14) > 0.01 || Math.abs(r.height - 14) > 0.01) problems.push(`tick ${r.width}x${r.height}, expected 14x14`);
            }
            if (css(document.body, "backgroundImage") === "none") problems.push("margin grid is off from 640 px");
          } else {
            if (shown.length !== 0) problems.push(`${shown.length} ticks visible below 640 px`);
            if (css(document.body, "backgroundImage") !== "none") problems.push("margin grid is on below 640 px");
          }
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
            for (const t of shown) {
              const b = t.getBoundingClientRect();
              if (r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top) hits.push(`${what} intersects a corner tick`);
            }
          }
          if (hits.length) problems.push(`${hits.length} intersection(s): ${[...new Set(hits)].slice(0, 4).join(" | ")}`);
          const frameHit = (el) => {
            if (!el) return;
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, Math.min(Math.max(r.top + r.height / 2, 1), vh - 1));
            if (hit?.closest("[data-frame]")) problems.push(`elementFromPoint at the centre of ${el.tagName.toLowerCase()} returned a frame node`);
          };
          frameHit(document.querySelector("[data-filter-bar]"));
          frameHit([...document.querySelectorAll("article h3")].find((h) => h.getClientRects().length > 0));
          frameHit(document.querySelector("[data-filter-bar] button[aria-controls]"));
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
          if (hit.every((t) => crit.has(t)) && !el.closest('[data-importance-tag="critical"], [data-importance-marker="critical"]')) {
            bad.push(`${path(el)} ${p} uses ${hit[0]} outside a critical tag or marker`);
          } else if (hit.every((t) => high.has(t)) && !el.closest('[data-importance-tag="high"], [data-importance-marker="high"]')) {
            bad.push(`${path(el)} ${p} uses ${hit[0]} outside a high tag or marker`);
          } else if (hit.every((t) => t === "identity")) {
            const owner = el.matches("[data-frame-line], [data-tick], [data-mark]");
            const underline = p === "textDecorationColor" && el.matches("a, button[data-row-expander]");
            if (!owner && !underline) bad.push(`${path(el)} ${p} uses identity (cyan) off the frame, ticks, mark and underlines`);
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
 * D-29: the zero-article page is one slate container with the heading, a lookback sentence whose
 * numbers are the min and max of LOOKBACK_HOURS, and a link to /sources; no bar, no sections.
 */
async function emptyStateChecks(page, name, width, problems) {
  await check(name, "empty-state", async () => {
    const hours = Object.values(LOOKBACK_HOURS);
    const min = Math.min(...hours);
    const max = Math.max(...hours);
    const r = await page.evaluate(() => {
      const box = document.querySelector('section[aria-labelledby="empty-heading"]');
      return {
        bars: document.querySelectorAll("[data-filter-bar]").length,
        sections: document.querySelectorAll("section[data-section]").length,
        boxes: document.querySelectorAll('section[aria-labelledby="empty-heading"]').length,
        heading: box?.querySelector("h2#empty-heading")?.textContent?.trim() ?? null,
        text: box?.textContent ?? "",
        link: box?.querySelector('a[href="/sources"]')?.textContent?.trim() ?? null,
      };
    });
    const bad = [];
    if (r.bars !== 0) bad.push(`${r.bars} filter bar(s)`);
    if (r.sections !== 0) bad.push(`${r.sections} data-section(s)`);
    if (r.boxes !== 1) bad.push(`${r.boxes} empty-state containers, expected 1`);
    if (r.heading !== "No stories in the lookback window") bad.push(`heading ${JSON.stringify(r.heading)}`);
    for (const h of new Set([min, max])) if (!r.text.includes(`${h} hours`)) bad.push(`no "${h} hours" in the container`);
    if (r.link !== "See source status") bad.push(`/sources link text ${JSON.stringify(r.link)}`);
    return bad.length ? bad.join("; ") : null;
  });
  await check(name, "no-horizontal-overflow", async () => {
    const r = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
    if (r.iw !== width) return `layout viewport widened to ${r.iw} (device width ${width})`;
    return r.sw <= width ? null : `scrollWidth ${r.sw} > device width ${width}`;
  });
  skip(name, "page-checks", "empty variant: no rows, bar or expander to measure");
  await check(name, "console-clean", async () => (problems.length ? problems.join(" | ") : null));
}

/**
 * D-20, D-21 over D-24, D-24 on the HAVADIS_FIXTURE_VARIANT=outage build: the Data status section
 * lists KEV stale, EPSS, SSVC and CVSS partial in that order; a CVE whose EPSS and KEV are
 * unavailable shows "KEV ?" and "EPSS ?" and never "Exploited"; a CVE whose record is down shows no
 * PoC or CVSS tag and no "none" or "low"; KEV-listed rows keep "Exploited · KEV"; and the worst-case
 * Normal row (D-43) carries its "KEV ?" token beside its CVE link. Overflow regions are unhidden for
 * the reads and re-hidden afterwards; the CVEs panel is opened and closed around the read.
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
      if (!n.nodeValue.trim() || el.closest(".sr-only") || (skipHeading && el.closest("h3")) || !shown(el)) continue;
      parts.push(n.nodeValue.trim());
    }
    return parts.join(" ");
  };
  const articles = [...document.querySelectorAll("article")];
  const row = title
    ? articles.find((a) => a.querySelector("h3")?.textContent?.trim().startsWith(title))
    : articles.find((a) => [...a.querySelectorAll("a")].some((l) => l.textContent.trim() === cveId));
  if (!row) return { error: "row not found: run the outage fixture build first" };
  const link = [...row.querySelectorAll("a")].find((l) => l.textContent.trim() === cveId);
  const tags = [];
  for (let n = link?.nextElementSibling; n && n.tagName !== "A" && n.tagName !== "BUTTON"; n = n.nextElementSibling) {
    if (n.hasAttribute("data-signal-tag")) {
      tags.push({ signal: n.getAttribute("data-signal-tag"), kind: n.getAttribute("data-signal-kind"), text: visText(n, false), shown: shown(n) });
    }
  }
  return { linkFound: !!link, tags, text: visText(row, true) };
}

async function outageChecks(page, name, press) {
  await check(name, "outage-tokens", async () => {
    const bad = [];
    const lines = await page.$$eval('section[aria-label="Data status"] li', (els) => els.map((e) => e.textContent.trim()));
    OUTAGE_NOTICE_STARTS.forEach((start, i) => {
      if (!lines[i]?.startsWith(start)) bad.push(`Data status line ${i + 1} is ${JSON.stringify(lines[i] ?? null)}, expected it to start "${start}"`);
    });
    await page.evaluate(() => {
      window.__outageOverflow = [...document.querySelectorAll("[data-overflow][hidden]")];
      window.__outageOverflow.forEach((el) => el.removeAttribute("hidden"));
    });
    const tagOf = (r, signal, kind) => r.tags.find((t) => t.signal === signal && t.kind === kind && t.shown);
    try {
      const epssDown = FIXTURE_OUTAGE_EPSS_DOWN[0];
      const recordDown = FIXTURE_OUTAGE_RECORD_DOWN[0];
      const down = await page.evaluate(readOutageRow, { title: FIXTURE_CVSS_UNAVAILABLE_TITLE, cveId: epssDown });
      if (down.error) bad.push(`${epssDown}: ${down.error}`);
      else {
        if (!tagOf(down, "kev", "unknown")?.text.includes("KEV ?")) bad.push(`${epssDown} shows no visible "KEV ?"`);
        if (!tagOf(down, "epss", "unknown")?.text.includes("EPSS ?")) bad.push(`${epssDown} shows no visible "EPSS ?"`);
        if (/Exploited/.test(down.text)) bad.push(`${epssDown} row shows "Exploited" while KEV is unavailable`);
      }

      // The record-down CVE sits in its row's CVEs panel; open it, read, and close it again.
      const trigger = page
        .locator("article", { has: page.locator("a", { hasText: new RegExp(`^${recordDown}$`) }) })
        .locator('button[data-row-expander="cves"]');
      const needsPanel = (await trigger.count()) === 1;
      if (needsPanel) await press(trigger);
      try {
        const rec = await page.evaluate(readOutageRow, { title: null, cveId: recordDown });
        if (rec.error) bad.push(`${recordDown}: ${rec.error}`);
        else {
          for (const kind of ["poc", "severity"]) {
            if (rec.tags.some((t) => t.kind === kind)) bad.push(`${recordDown} shows a ${kind} tag while its record is unavailable`);
          }
          const word = rec.text.match(/\bnone\b|\blow\b/i);
          if (word) bad.push(`${recordDown} row shows the visible word "${word[0]}"`);
        }
      } finally {
        if (needsPanel && (await trigger.getAttribute("aria-expanded")) === "true") await press(trigger);
      }

      const exploited = await page.$$eval('[data-signal-kind="exploited"]', (els) =>
        els.filter((e) => e.textContent.trim().startsWith("Exploited · KEV")).length,
      );
      if (exploited === 0) bad.push('no row shows "Exploited · KEV"');

      const worst = await page.evaluate(readOutageRow, { title: FIXTURE_WORST_CASE_TITLE, cveId: "CVE-2099-10401" });
      if (worst.error) bad.push(`worst-case row: ${worst.error}`);
      else if (!worst.linkFound) bad.push("worst-case row has no CVE-2099-10401 link in its strip");
      else if (!tagOf(worst, "kev", "unknown")?.text.includes("KEV ?")) bad.push('worst-case row shows no visible "KEV ?" next to CVE-2099-10401');
    } finally {
      await page.evaluate(() => (window.__outageOverflow ?? []).forEach((el) => el.setAttribute("hidden", "")));
    }
    return bad.length ? bad.join("; ") : null;
  });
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

  const sectionCount = await page.locator(SECTION_SEL).count();
  if (VARIANT === "empty") {
    await emptyStateChecks(page, name, width, problems);
    await context.close();
    return;
  }
  if (sectionCount === 0) {
    console.log(`NOTE ${name}: EMPTY STATE on this build (no section[data-section])`);
    // The layout checks below cannot run against the empty state. Verifying
    // nothing is a failure, never a pass (review WR-02).
    fail(
      name,
      "page-has-sections",
      "empty state rendered: filter bar, grid, sticky and expander checks could not run",
    );
    await check(name, "empty-state-no-bar", async () =>
      (await page.locator(BAR_SEL).count()) === 0 ? null : "filter bar rendered in the empty state",
    );
    for (const c of [
      "no-horizontal-overflow", "frame", "hue-allow-list", "no-placards", "row-grid", "source-cap", "first-headline", "normal-row-height", "containers", "pill-scroller", "tap-targets", "title-clamp", "bar-height",
      "sticky", "focus-not-obscured", "hydrated-updated", "filter-zero-network", "view-popover",
      "expander-zero-network", "expander-inplace",
    ]) {
      skip(name, c, "empty state on this build");
    }
    await check(name, "console-clean", async () => (problems.length ? problems.join(" | ") : null));
    await context.close();
    return;
  }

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

  // a2. card text stays inside its card (an unbreakable token, such as a URL
  // in a title, must wrap instead of being clipped by line-clamp's overflow).
  await check(name, "card-text-contained", async () => {
    const bad = await page.$$eval("article h3, article p", (els) =>
      els
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => `${el.tagName} ${el.scrollWidth}>${el.clientWidth}: ${el.textContent.slice(0, 50)}`),
    );
    return bad.length ? `${bad.length} clipped: ${bad.slice(0, 3).join(" | ")}` : null;
  });

  // b. row grid: every story row is a two-column grid (content and actions) at
  // every width (ArticleCard, D-05).
  await check(name, "row-grid", async () => {
    const cols = await page.$$eval(`${SECTION_SEL} article`, (els) =>
      els
        .filter((el) => el.getClientRects().length > 0)
        .map((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length),
    );
    if (cols.length === 0) return "no visible article rows";
    return cols.some((c) => c !== 2) ? `expected 2 columns, got [${[...new Set(cols)].join(",")}]` : null;
  });

  // b2. source cap (D-43): on the worst-case Normal row the source name keeps its full
  // text in a title and an sr-only twin, is capped at 10rem with an ellipsis below
  // 768 px and is uncapped from 768 px. A collapsed section's overflow is unhidden for
  // the measurement and re-hidden straight after, in one synchronous evaluate.
  await check(name, "source-cap", async () => {
    const r = await page.evaluate((title) => {
      const hiddenBefore = [...document.querySelectorAll("[data-overflow][hidden]")];
      hiddenBefore.forEach((el) => el.removeAttribute("hidden"));
      try {
        const row = [...document.querySelectorAll("article")].find((a) =>
          a.querySelector("h3")?.textContent?.trim().startsWith(title),
        );
        if (!row) return { error: "worst-case row not found: run npm run build:fixture first" };
        const span = row.querySelector('span[title][aria-hidden="true"]');
        if (!span) return { error: "no source span with a title in the worst-case row" };
        return {
          name: span.getAttribute("title"),
          text: span.textContent,
          twin: span.nextElementSibling?.className.includes("sr-only") ? span.nextElementSibling.textContent : null,
          width: span.getBoundingClientRect().width,
          sw: span.scrollWidth,
          cw: span.clientWidth,
        };
      } finally {
        hiddenBefore.forEach((el) => el.setAttribute("hidden", ""));
      }
    }, FIXTURE_WORST_CASE_TITLE);
    if (r.error) return r.error;
    if (!r.name || r.text !== r.name) return `title ${JSON.stringify(r.name)} differs from the visible name ${JSON.stringify(r.text)}`;
    if (r.twin !== r.name) return `sr-only twin ${JSON.stringify(r.twin)} differs from the name`;
    if (width < 768) {
      if (r.width > 161) return `source span ${r.width}px wide, cap is 160px`;
      return r.sw > r.cw ? null : "the source name is not truncated below 768 px, so the cap was not exercised";
    }
    return r.sw <= r.cw ? null : `source name truncated at ${width}px (scrollWidth ${r.sw} > ${r.cw})`;
  });

  // b3. first headline (D-17): at scroll 0 the first visible headline ends inside the first viewport.
  await check(name, "first-headline", async () => {
    await page.evaluate(() => window.scrollTo(0, 0));
    const r = await page.evaluate(() => {
      const a = [...document.querySelectorAll("main article h3 a")].find((el) => el.getClientRects().length > 0);
      return a ? { bottom: a.getBoundingClientRect().bottom, ih: window.innerHeight } : null;
    });
    if (!r) return "no visible headline";
    return r.bottom <= r.ih ? null : `first headline ends at ${Math.round(r.bottom)}px, below the ${r.ih}px viewport`;
  });

  // b4. normal-row-height (D-43): collapsed Normal rows (overflow regions stay hidden) and then
  // the worst-case row (its overflow region unhidden and re-hidden in the same synchronous
  // evaluate) are at most 140 px below 768 px and 120 px from 768 px. Evidence is printed, never asserted.
  await check(name, "normal-row-height", async () => {
    const r = await page.evaluate((title) => {
      const h = (a) => a.getBoundingClientRect().height;
      const label = (a) => (a.querySelector("h3")?.textContent ?? "").trim().slice(0, 40);
      const rows = [...document.querySelectorAll('article[data-importance="normal"]')]
        .filter((a) => a.getClientRects().length > 0)
        .map((a) => ({ label: label(a), h: h(a), bottom: a.getBoundingClientRect().bottom }));
      const hiddenBefore = [...document.querySelectorAll("[data-overflow][hidden]")];
      hiddenBefore.forEach((el) => el.removeAttribute("hidden"));
      let worst;
      try {
        const row = [...document.querySelectorAll("article")].find((a) =>
          a.querySelector("h3")?.textContent?.trim().startsWith(title),
        );
        if (row) {
          worst = {
            h: h(row),
            normal: row.getAttribute("data-importance") === "normal",
            publishers: !!row.querySelector('button[data-row-expander="publishers"]'),
            cves: !!row.querySelector('button[data-row-expander="cves"]'),
          };
        }
      } finally {
        hiddenBefore.forEach((el) => el.setAttribute("hidden", ""));
      }
      return { rows, worst, ih: window.innerHeight };
    }, FIXTURE_WORST_CASE_TITLE);
    if (r.rows.length === 0) return "no visible Normal rows";
    if (!r.worst) return "worst-case row not found: run npm run build:fixture first";
    console.log(`WORST_CASE_ROW ${name} ${Math.round(r.worst.h)}`);
    if (name === "mobile-390") {
      const hs = r.rows.map((x) => x.h).sort((a, b) => a - b);
      console.log(`NORMAL_ROW_MEDIAN ${name} ${Math.round(hs[Math.floor(hs.length / 2)])}`);
      console.log(`NORMAL_ROWS_FIRST_VIEWPORT ${name} ${r.rows.filter((x) => x.bottom <= r.ih).length}`);
    }
    if (!r.worst.normal || !r.worst.publishers || !r.worst.cves) {
      return `worst-case row must be Normal with both triggers (normal ${r.worst.normal}, publishers ${r.worst.publishers}, cves ${r.worst.cves})`;
    }
    const limit = width < 768 ? 140 : 120;
    const over = [...r.rows, { label: "worst-case row", h: r.worst.h }].filter((x) => x.h > limit + 0.5);
    if (over.length === 0) return null;
    const top = over.sort((a, b) => b.h - a.h).slice(0, 3);
    return `${over.length} row(s) over ${limit}px: ${top.map((x) => `${Math.round(x.h)}px "${x.label}"`).join(" | ")}`;
  });

  // c0. section containers (D-07 amended): one slate container per visible section, boxed from
  // 640 px and full-bleed below it. The expected colours come from the :root tokens, resolved
  // through a probe element so the comparison is rgb to rgb.
  await check(name, "containers", async () => {
    const r = await page.evaluate((sel) => {
      const root = getComputedStyle(document.documentElement);
      const probe = document.createElement("i");
      document.body.append(probe);
      const resolve = (token) => {
        probe.style.color = root.getPropertyValue(token).trim();
        return getComputedStyle(probe).color;
      };
      const want = { surface: resolve("--surface"), rule: resolve("--rule") };
      probe.remove();
      const rows = [...document.querySelectorAll(sel)]
        .filter((el) => el.getClientRects().length > 0)
        .map((el) => {
          const cs = getComputedStyle(el);
          const b = el.getBoundingClientRect();
          return {
            name: el.dataset.section,
            bg: cs.backgroundColor,
            bt: cs.borderTopWidth, bb: cs.borderBottomWidth, bl: cs.borderLeftWidth, br: cs.borderRightWidth,
            btc: cs.borderTopColor, bbc: cs.borderBottomColor,
            radius: cs.borderTopLeftRadius,
            left: b.left, right: b.right,
            h2: getComputedStyle(el.querySelector("h2")).borderTopWidth,
          };
        });
      return { want, rows, iw: innerWidth };
    }, SECTION_SEL);
    if (r.rows.length === 0) return "no visible section";
    const boxed = width >= 640;
    const bad = [];
    for (const c of r.rows) {
      if (c.bg !== r.want.surface) bad.push(`${c.name} background ${c.bg} is not Surface ${r.want.surface}`);
      if (c.bt !== "1px" || c.bb !== "1px") bad.push(`${c.name} top/bottom borders ${c.bt}/${c.bb}`);
      if (c.btc !== r.want.rule || c.bbc !== r.want.rule) bad.push(`${c.name} border colour ${c.btc} is not Rule ${r.want.rule}`);
      if (c.h2 !== "0px") bad.push(`${c.name} h2 border-top ${c.h2}`);
      if (boxed) {
        if (c.bl !== "1px" || c.br !== "1px") bad.push(`${c.name} side borders ${c.bl}/${c.br}, expected 1px`);
        if (c.radius !== "4px") bad.push(`${c.name} radius ${c.radius}, expected 4px`);
      } else {
        if (c.bl !== "0px" || c.br !== "0px") bad.push(`${c.name} side borders ${c.bl}/${c.br}, expected 0px`);
        if (Math.abs(c.left) > 0.5 || Math.abs(c.right - r.iw) > 0.5) bad.push(`${c.name} edges ${c.left}..${c.right}, expected 0..${r.iw}`);
      }
    }
    return bad.length ? bad.slice(0, 4).join(" | ") : null;
  });

  // c. pill scroller (D-27): the pill group is one nowrap row that scrolls sideways in its
  // own box at every width; there is no rail.
  await check(name, "pill-scroller", async () => {
    const s = await page.$eval('[role="group"][aria-label="Filter by section"]', (el) => {
      const cs = getComputedStyle(el);
      return { wrap: cs.flexWrap, ox: cs.overflowX, dir: cs.flexDirection };
    });
    return s.wrap === "nowrap" && s.ox === "auto" && s.dir === "row"
      ? null
      : `expected nowrap/auto/row, got ${s.wrap}/${s.ox}/${s.dir}`;
  });

  // d. tap targets
  await check(name, "tap-targets", async () => {
    const pillMin = width < 768 ? 40 : 32;
    const pills = await page.$$eval(PILL_SEL, (els) =>
      els.map((el) => el.getBoundingClientRect().height),
    );
    const exps = await page.$$eval(EXPANDER_SEL, (els) =>
      els.map((el) => el.getBoundingClientRect().height),
    );
    const badPills = pills.filter((h) => h < pillMin - 0.01);
    const expMin = width < 768 ? 40 : 32;
    const badExps = exps.filter((h) => h < expMin - 0.01);
    if (badPills.length) return `pill heights [${pills.join(",")}] below ${pillMin}`;
    if (badExps.length) return `expander heights [${exps.join(",")}] below ${expMin}`;
    return smallTargets(page);
  });

  // d2. title clamp: the element carrying the two-line clamp must not be
  // taller than two of its own line heights (the headline is locked at two, D-42).
  await check(name, "title-clamp", async () => {
    const r = await page.evaluate(() => {
      const titles = [...document.querySelectorAll("article h3")].filter(
        (h) => h.getClientRects().length > 0,
      );
      const bad = [];
      let checked = 0;
      for (const h of titles) {
        const clamp = [h, ...h.querySelectorAll("a")].find(
          (el) => getComputedStyle(el).webkitLineClamp === "2",
        );
        if (!clamp) {
          bad.push(`no element with line-clamp 2: ${h.textContent.slice(0, 30)}`);
          continue;
        }
        checked += 1;
        const cs = getComputedStyle(clamp);
        const lh = parseFloat(cs.lineHeight);
        if (clamp.clientHeight > 2 * lh + 1) {
          bad.push(`${clamp.clientHeight}px > 2 x ${lh}px: ${h.textContent.slice(0, 30)}`);
        }
      }
      return { bad, checked, n: titles.length };
    });
    if (r.n === 0) return "no visible article titles";
    return r.bad.length ? `${r.bad.length} unclamped: ${r.bad.slice(0, 3).join(" | ")}` : null;
  });

  // e. bar-height (D-27): one row (every pill's top within 2 px), at most 56 px below 768 px and
  // 48 px from it, and the page's scroll padding clears the bar (8 px gutter + bar + 8 px).
  await check(name, "bar-height", async () => {
    const r = await page.evaluate((barSel) => {
      const bar = document.querySelector(barSel);
      const tops = [...bar.querySelectorAll("button[data-filter-pill]")].map((el) => el.getBoundingClientRect().top);
      const cs = getComputedStyle(document.documentElement);
      return {
        h: bar.getBoundingClientRect().height,
        spread: tops.length ? Math.max(...tops) - Math.min(...tops) : 0,
        padTop: parseFloat(cs.scrollPaddingTop),
        padBottom: parseFloat(cs.scrollPaddingBottom),
      };
    }, BAR_SEL);
    const cap = width < 768 ? 56 : 48;
    if (r.spread > 2) return `pills span ${r.spread}px vertically, the bar must be one row`;
    if (r.h > cap + 0.5) return `bar height ${r.h} > ${cap}`;
    if (!(r.padTop >= 8 + r.h + 8)) return `scroll-padding-top ${r.padTop} < 8 + ${r.h} + 8`;
    return r.padBottom >= 16 ? null : `scroll-padding-bottom ${r.padBottom} < 16`;
  });

  const long = await page.evaluate(
    () => document.documentElement.scrollHeight - window.innerHeight > 400,
  );

  // f. sticky
  if (long) {
    await check(name, "sticky", async () => {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight / 2));
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
      const top = await page.$eval(BAR_SEL, (el) => el.getBoundingClientRect().top);
      return Math.abs(top - 8) <= 1 ? null : `bar top ${top} after scrolling to mid-page, expected 8`;
    });
  } else {
    skip(name, "sticky", "page not taller than viewport + 400px");
  }

  // g. focus not obscured
  if (long && sectionCount >= 2) {
    await check(name, "focus-not-obscured", async () => {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
      const link = page.locator(SECTION_SEL).nth(1).locator("article a").first();
      await link.focus();
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
      const r = await page.evaluate(
        ([barSel]) => ({
          linkTop: document.activeElement?.getBoundingClientRect().top ?? NaN,
          barBottom: document.querySelector(barSel).getBoundingClientRect().bottom,
        }),
        [BAR_SEL],
      );
      return r.linkTop >= r.barBottom - 1
        ? null
        : `focused link top ${r.linkTop} is under the bar (bottom ${r.barBottom})`;
    });
  } else {
    skip(name, "focus-not-obscured", "page too short or fewer than two sections");
  }

  // h. hydrated Updated text
  await check(name, "hydrated-updated", async () => {
    try {
      await page.waitForFunction(
        (re) => {
          const t = document.querySelector("time[data-last-updated]")?.textContent?.trim() ?? "";
          return new RegExp(re).test(t);
        },
        UPDATED_RE.source,
        { timeout: 5_000 },
      );
      return null;
    } catch {
      const t = await page.$eval("time[data-last-updated]", (el) => el.textContent);
      return `text after 5s was "${t}"`;
    }
  });

  // i. filter, zero network
  let requests = 0;
  page.on("request", () => {
    requests += 1;
  });
  await check(name, "filter-zero-network", async () => {
    requests = 0;
    const pills = page.locator(PILL_SEL);
    const n = await pills.count();
    await page.evaluate(() => window.scrollTo(0, 0));

    await press(pills.nth(0));
    if ((await pills.nth(0).getAttribute("aria-pressed")) !== "true") {
      return "first pill did not become aria-pressed=true";
    }
    let hidden = await wrapperHiddenFlags(page);
    if (hidden[0] !== false || hidden.slice(1).some((h) => h !== true)) {
      return `after first pill, hidden flags were [${hidden.join(",")}]`;
    }
    if (n >= 2) {
      await press(pills.nth(1));
      hidden = await wrapperHiddenFlags(page);
      if (hidden[0] !== false || hidden[1] !== false || hidden.slice(2).some((h) => h !== true)) {
        return `after second pill, hidden flags were [${hidden.join(",")}]`;
      }
      await press(pills.nth(1));
    }
    await press(pills.nth(0));
    hidden = await wrapperHiddenFlags(page);
    if (hidden.some((h) => h)) return `after deselecting all, hidden flags were [${hidden.join(",")}]`;
    const pressed = await pillPressedFlags(page);
    if (pressed.some((p) => p !== "false")) return `pills still pressed [${pressed.join(",")}]`;
    return requests === 0 ? null : `${requests} network request(s) while filtering`;
  });

  // i2. View popover (D-25, D-27). Filters are restored before the check returns.
  await check(name, "view-popover", async () => {
    requests = 0;
    await page.evaluate(() => window.scrollTo(0, 0));
    const view = page.locator(`${BAR_SEL} button[aria-controls]`);
    const expanded = () => view.getAttribute("aria-expanded");
    const panelId = await view.getAttribute("aria-controls");
    const panelState = () =>
      page.evaluate((id) => {
        const el = document.getElementById(id);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: innerWidth, h: innerHeight };
      }, panelId);
    const focusOnView = () => page.evaluate((id) => document.activeElement === document.querySelector(`[aria-controls="${id}"]`), panelId);
    // A copy hidden by its width tier is display:none, so only visible copies count.
    const visibleIn = (scope, selector, text) =>
      page.evaluate(
        ([sc, id, sel, t]) => {
          const panel = document.getElementById(id);
          const base = sc === "panel" ? panel : document.querySelector("[data-filter-bar]");
          return [...base.querySelectorAll(sel)].some(
            (el) =>
              (sc === "panel" || !panel.contains(el)) && el.getClientRects().length > 0 && (t === null || (el.textContent ?? "").trim().startsWith(t)),
          );
        },
        [scope, panelId, selector, text],
      );
    const countText = () =>
      view.evaluate((el) =>
        [...el.querySelectorAll('span[aria-hidden="true"]')]
          .filter((sp) => sp.getClientRects().length > 0)
          .map((sp) => sp.textContent.trim())
          .join(""),
      );

    if ((await expanded()) !== "false") return "View is not closed on load";
    await press(view);
    if ((await expanded()) !== "true") return "View press did not set aria-expanded=true";
    const r = await panelState();
    if (!r) return "controlled panel is not in the page after the press";
    if (r.left < 16 - 0.01 || r.w - r.right < 16 - 0.01 || r.top < 0 || r.bottom > r.h + 0.01) {
      return `panel rect l${r.left} r${r.w - r.right} t${r.top} b${r.h - r.bottom} is not 16 px inside a ${r.w}x${r.h} viewport`;
    }

    // Where each control lives at this width: the importance selector moves into the
    // bar at 768 px, Unread and Flagged at 1024 px, and the popover keeps the rest.
    const GROUP = '[role="group"][aria-label="Minimum importance"]';
    const TOGGLE = "button[aria-pressed]:not([aria-controls])";
    const want = {
      popImportance: width < 768,
      barImportance: width >= 768,
      popUnread: width < 1024,
      barUnread: width >= 1024,
      popFlagged: width < 1024,
      barFlagged: width >= 1024,
    };
    const got = {
      popImportance: await visibleIn("panel", GROUP, null),
      barImportance: await visibleIn("bar", GROUP, null),
      popUnread: await visibleIn("panel", TOGGLE, "Unread"),
      barUnread: await visibleIn("bar", TOGGLE, "Unread"),
      popFlagged: await visibleIn("panel", TOGGLE, "Flagged"),
      barFlagged: await visibleIn("bar", TOGGLE, "Flagged"),
    };
    for (const k of Object.keys(want)) {
      if (got[k] !== want[k]) return `${k} visible=${got[k]} at ${width}px, expected ${want[k]}`;
    }

    // The count names exactly what the bar hides: below 768 px press Critical in the popover,
    // from 768 to 1023 px press Unread in it; from 1024 px nothing is hidden, so the bar's
    // Unread must not add a count.
    const panelSel = `[id="${panelId}"]`;
    const target =
      width < 768
        ? page.locator(`${panelSel} ${GROUP} button`).filter({ hasText: "Critical" })
        : page.locator(`${width < 1024 ? panelSel : BAR_SEL} ${TOGGLE}`).filter({ hasText: /^Unread/ }).filter({ visible: true });
    const wantCount = width < 1024 ? "· 1" : "";
    try {
      await press(target);
      const c = await countText();
      if (c !== wantCount) return `View count "${c}" after one filter, expected "${wantCount}"`;
    } finally {
      if (width < 768) await press(page.locator(`${panelSel} ${GROUP} button`).filter({ hasText: "All" }));
      else await press(target);
    }
    if ((await countText()) !== "") return "View count did not clear after the filter was undone";

    // Importance markers (D-09 amended): from 768 px the bar's selector shows one coral and one
    // blue marker; the pressed segment's marker gains a ground outline. Filters are restored.
    if (width >= 768) {
      await page.keyboard.press("Escape");
      const markers = (kind) =>
        page.evaluate(
          (k) => [...document.querySelectorAll(`[data-importance-marker="${k}"]`)].filter((m) => m.getClientRects().length > 0).length,
          kind,
        );
      const crit = await markers("critical");
      const high = await markers("high");
      if (crit !== 1 || high !== 1) return `expected one critical and one high marker in the bar, got ${crit} and ${high}`;
      const outline = () =>
        page.$eval('[data-importance-marker="critical"]', (m) => getComputedStyle(m).outlineStyle);
      if ((await outline()) !== "none") return "unpressed Critical marker already has an outline";
      const critical = page.locator(`${BAR_SEL} ${GROUP} button`).filter({ hasText: "Critical" }).filter({ visible: true });
      try {
        await press(critical);
        if ((await outline()) === "none") return "pressed Critical marker has no ground outline";
      } finally {
        await press(page.locator(`${BAR_SEL} ${GROUP} button`).filter({ hasText: "All" }).filter({ visible: true }));
      }
      await press(view);
    }

    await page.keyboard.press("Escape");
    if ((await panelState()) !== null || (await expanded()) !== "false") return "Esc did not close the panel";
    if (!(await focusOnView())) return "focus did not return to View after Esc";
    await press(view);
    if ((await expanded()) !== "true") return "second open failed";
    // Focus leaving the panel closes it, so it never covers a focused row (WCAG 2.4.11).
    await page.locator(`${panelSel} button:not([disabled])`).last().focus();
    await page.keyboard.press("Tab");
    if ((await panelState()) !== null || (await expanded()) !== "false") return "Tab out of the panel did not close it";
    await press(view);
    if ((await expanded()) !== "true") return "third open failed";
    await press(view);
    if ((await panelState()) !== null || (await expanded()) !== "false") return "a second press on View did not close it";
    return requests === 0 ? null : `${requests} network request(s) while opening and closing View`;
  });

  // j. expander, zero network
  const expanders = page.locator(EXPANDER_SEL);
  if ((await expanders.count()) > 0) {
    await check(name, "expander-zero-network", async () => {
      const before = requests;
      const btn = expanders.first();
      const total = await page.$eval(EXPANDER_SEL, (el) => el.textContent);
      await press(btn);
      if ((await btn.getAttribute("aria-expanded")) !== "true") return "aria-expanded did not become true";
      const regionId = await btn.getAttribute("aria-controls");
      const regionHidden = () =>
        page.evaluate((id) => document.getElementById(id).hasAttribute("hidden"), regionId);
      if (await regionHidden()) return "region still hidden after expanding";
      if ((await btn.textContent())?.trim() !== "Show fewer") {
        return `label after expand was "${await btn.textContent()}"`;
      }
      await press(btn);
      if (!(await regionHidden())) return "region not hidden after collapsing";
      const label = (await btn.textContent())?.trim() ?? "";
      if (!label.startsWith("Show all")) return `label after collapse was "${label}" (was "${total}")`;
      return requests === before ? null : `${requests - before} network request(s) while expanding`;
    });
    expanderExercised += 1;
    console.log("EXPANDER_EXERCISED yes");
  } else {
    skip(name, "expander-zero-network", "no section had 9 or more articles on this build");
    console.log("EXPANDER_EXERCISED no (no section had 9 or more articles on this build)");
  }

  if (VARIANT === "outage" && (name === "mobile-360" || name === "desktop-1280")) {
    await outageChecks(page, name, press);
  }

  // l. row expanders (D-02, D-13): the every-part story has both triggers. Each opens
  // and closes its own panel in place (aria-expanded flips, the panel's hidden attribute
  // follows, the row's top never moves) with no request. A collapsed section's overflow
  // is unhidden for the check and re-hidden after it.
  await check(name, "expander-inplace", async () => {
    const row = page.locator("article", { has: page.locator("h3", { hasText: FIXTURE_EVERY_PART_TITLE }) });
    if ((await row.count()) !== 1) return "every-part row not found: run npm run build:fixture first";
    const wasHidden = await row.evaluate((el) => {
      const overflow = el.closest("[data-overflow][hidden]");
      overflow?.removeAttribute("hidden");
      return overflow !== null;
    });
    try {
      const topOf = () => row.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
      for (const key of ["publishers", "cves"]) {
        const trigger = row.locator(`button[data-row-expander="${key}"]`);
        if ((await trigger.count()) !== 1) return `the every-part row has no ${key} trigger`;
        const id = await trigger.getAttribute("aria-controls");
        const panelHidden = () => page.evaluate((i) => document.getElementById(i).hasAttribute("hidden"), id);
        if (!(await panelHidden())) return `${key} panel is open before the press`;
        const top = await topOf();
        const before = requests;
        const narrow = width < 768;
        const inStrip = await row.evaluate(rowTypeTime, null);
        if (inStrip.stripType === narrow || inStrip.stripTime === narrow) {
          return `${key}: at ${width}px the strip shows type ${inStrip.stripType} and time ${inStrip.stripTime}, expected both ${!narrow}`;
        }
        await press(trigger);
        if ((await trigger.getAttribute("aria-expanded")) !== "true") return `${key} aria-expanded did not become true`;
        if (await panelHidden()) return `${key} panel still hidden after expanding`;
        const open = await row.evaluate(rowTypeTime, id);
        if (narrow ? !(open.lineShown && open.lineType && open.lineTime) : open.lineShown !== false) {
          return `${key}: at ${width}px the panel's details line shown ${open.lineShown}, type ${open.lineType}, time ${open.lineTime}`;
        }
        if (Math.abs((await topOf()) - top) > 1) return `${key} expanding moved the row's top`;
        await press(trigger);
        if (!(await panelHidden())) return `${key} panel not hidden after collapsing`;
        if (requests !== before) return `${requests - before} network request(s) while expanding ${key}`;
      }
      const bare = page
        .locator("article:visible")
        .filter({ hasNot: page.locator("button[data-row-expander]") })
        .first();
      if ((await bare.count()) === 0) return "every visible row has a trigger: the collapsed majority row is gone";
      const plain = await bare.evaluate(rowTypeTime, null);
      return plain.stripType && plain.stripTime
        ? null
        : `a row with no trigger hides its type (${plain.stripType}) or time (${plain.stripTime}) at ${width}px`;
    } finally {
      if (wasHidden) await row.evaluate((el) => el.closest("[data-overflow]")?.setAttribute("hidden", ""));
    }
  });

  // m. hue discipline and no placards, in the dark scheme (the light pass runs at 390 and 1280).
  await hueChecks(page, name);
  await placardChecks(page, name);

  // Title clamp evidence (reported, never asserted). Overflow regions are
  // unhidden so every card is measured.
  if (name === "desktop-1024" || name === "desktop-1280") {
    const r = await page.evaluate(() => {
      document.querySelectorAll("[data-overflow]").forEach((el) => el.removeAttribute("hidden"));
      const titles = [...document.querySelectorAll("article h3")];
      const clampEl = (h) =>
        [h, ...h.querySelectorAll("a")].find((el) => getComputedStyle(el).webkitLineClamp === "2") ?? h;
      const clamped = titles.filter((h) => {
        const el = clampEl(h);
        return el.scrollHeight - el.clientHeight > 1;
      }).length;
      return { clamped, n: titles.length };
    });
    console.log(`TITLE_CLAMP_RATE ${name} ${r.clamped}/${r.n}`);
  }

  // k. console clean
  await check(name, "console-clean", async () => (problems.length ? problems.join(" | ") : null));

  await context.close();
}

/**
 * Shell-page pass (D-07, UI-SPEC "Tap targets"): /about, /feeds and one
 * unknown URL at every width. The unknown URL must answer 404; only its own
 * document-404 console line is tolerated, never any other console error.
 */
const SHELL_PAGES = [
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
    if (r.height > 48) return `header is ${r.height}px tall, the cap is 48`;
    return r.spread <= 4 ? null : `wordmark and nav links are not on one row (centres differ by ${r.spread}px)`;
  });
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
        const card = [...document.querySelectorAll("article")].find((a) =>
          a.querySelector("h3")?.textContent?.includes(title),
        );
        if (!card) return "fixture cluster card not found: run npm run build:fixture first";
        if (!card.parentElement?.hasAttribute("data-read"))
          return "a legacy member mark did not mark its story read (D-21)";
        const n = document.querySelectorAll("[data-read]").length;
        return n === 1 ? null : `${n} elements carry data-read, expected exactly 1`;
      }, FIXTURE_CLUSTER_TITLES[2]);
    });
  } finally {
    await context.close();
  }
}

let exitCode = 0;
try {
  await startServer();
  const browser = await chromium.launch();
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
    for (const cfg of CONFIGS) {
      for (const shell of SHELL_PAGES) await runShellPage(browser, cfg, shell);
    }
    const dir = await mkdtemp(path.join(tmpdir(), "havadis-viewports-"));
    await screenshots(browser, dir);
    console.log(`SCREENSHOTS ${dir}`);
  } finally {
    await browser.close();
  }
  if (expanderExercised === 0 && VARIANT === "empty") {
    skip("all", "expander-exercised", "empty variant");
  } else if (expanderExercised === 0) {
    if (ALLOW_NO_EXPANDER) {
      console.log("EXPANDER_NEVER_EXERCISED allowed by --allow-no-expander");
    } else {
      fail(
        "all",
        "expander-exercised",
        "no config exercised the expander (no section had 9 or more articles); pass --allow-no-expander to accept this",
      );
    }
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
