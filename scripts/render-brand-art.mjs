/**
 * One-off, off-line renderer for Havadis brand art (22-UI-SPEC "Share image").
 *
 * Renders hand-authored HTML with the Playwright devDependency and writes the
 * result into the repo, where it is committed. Builds and CI never run this
 * script and never render or fetch anything for these images: the committed
 * PNG is a static asset served through the Next.js file convention.
 *
 * Usage (on a developer machine with network access, once):
 *
 *     node scripts/render-brand-art.mjs og
 *
 * Targets:
 *   og     src/app/opengraph-image.png, the 1200x630 share image.
 *   icons  src/app/apple-icon.png (180x180), public/icon-192.png, public/icon-512.png
 *          and src/app/favicon.ico (16, 32 and 48 px frames of the light icon.svg art).
 *
 * Re-render after editing the icon, wordmark, signal graphic or hostname.
 * All artwork is local. The share image uses the system sans-serif face.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OG_OUT = path.join(REPO_ROOT, "src/app/opengraph-image.png");

const icon = await readFile(path.join(REPO_ROOT, "src/app/icon.svg"), "utf8");
const wordmark = await readFile(path.join(REPO_ROOT, "public/wordmark.svg"), "utf8");
const signal = await readFile(path.join(REPO_ROOT, "public/signal.svg"), "utf8");

function brandSvg(size) {
  const sized = icon.replace('width="32" height="32"', `width="${size}" height="${size}"`);
  if (sized === icon) throw new Error('icon.svg no longer has width="32" height="32"');
  const tile = sized.replace('rx="8"', 'rx="0"');
  if (tile === sized) throw new Error('icon.svg no longer has rx="8"');
  return tile;
}

const APPLE_ICON_OUT = path.join(REPO_ROOT, "src/app/apple-icon.png");
const ICON_192_OUT = path.join(REPO_ROOT, "public/icon-192.png");
const ICON_512_OUT = path.join(REPO_ROOT, "public/icon-512.png");
const FAVICON_OUT = path.join(REPO_ROOT, "src/app/favicon.ico");
const FAVICON_SIZES = [16, 32, 48];

function ogHtml() {
  return `<!doctype html><html lang="en"><meta charset="utf-8">
  <style>
    body { margin: 0; background: #101933; color: #fff; font: 38px/1.3 Arial, sans-serif; }
    main { padding: 125px 80px; position: relative; }
    header { display: flex; align-items: center; gap: 25px; }
    header svg:last-child { width: 410px; height: auto; }
    aside { position: absolute; right: -180px; top: 0; }
    aside svg { width: 1000px; height: auto; }
    p { width: 575px; margin: 52px 0 86px; }
    small { color: #a7bde9; font-size: 25px; }
  </style>
  <aside>${signal}</aside>
  <main><header>${brandSvg(120)}${wordmark}</header>
  <p>A source-independent security newspaper for practitioners.</p>
  <small>havadis-news.vercel.app</small></main></html>`;
}

async function loadChromium() {
  let playwright;
  try {
    playwright = await import("playwright");
  } catch {
    console.error(
      "Playwright is not installed: run npm ci (playwright is a pinned devDependency), " +
        "then npx playwright install --only-shell chromium.",
    );
    process.exit(2);
  }
  return playwright.chromium ?? playwright.default?.chromium;
}

async function renderOg() {
  const chromium = await loadChromium();
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport: { width: 1200, height: 630 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    await page.setContent(ogHtml(), { waitUntil: "networkidle" });
    const png = await page.screenshot({ type: "png", clip: { x: 0, y: 0, width: 1200, height: 630 } });
    await mkdir(path.dirname(OG_OUT), { recursive: true });
    await writeFile(OG_OUT, png);
    console.log(`WROTE ${path.relative(REPO_ROOT, OG_OUT)} ${png.length}`);
  } finally {
    await browser.close();
  }
}

/** Screenshot an SVG at size x size (CSS px, scale 1, light scheme) to a PNG buffer. */
async function svgToPng(browser, svg, size, { transparent = false } = {}) {
  const context = await browser.newContext({
    viewport: { width: size, height: size },
    deviceScaleFactor: 1,
    colorScheme: "light",
  });
  try {
    const page = await context.newPage();
    await page.setContent(
      `<!doctype html><html><head><style>html,body{margin:0;padding:0}svg{display:block}</style></head><body>${svg}</body></html>`,
    );
    return await page.screenshot({
      type: "png",
      clip: { x: 0, y: 0, width: size, height: size },
      omitBackground: transparent,
    });
  } finally {
    await context.close();
  }
}

async function writeOut(file, buffer) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, buffer);
  console.log(`WROTE ${path.relative(REPO_ROOT, file)} ${buffer.length}`);
}

/**
 * ICO container with PNG-compressed frames: 6-byte header (reserved 0, type 1,
 * count), one 16-byte entry per frame (width, height, colour count 0, reserved
 * 0, planes 1, bit count 32, data size, data offset), then the PNG data.
 */
function buildIco(frames) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  let offset = 6 + 16 * frames.length;
  const entries = frames.map(({ size, png }) => {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size, 0);
    entry.writeUInt8(size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += png.length;
    return entry;
  });
  return Buffer.concat([header, ...entries, ...frames.map((f) => f.png)]);
}

async function renderIcons() {
  const chromium = await loadChromium();
  const browser = await chromium.launch();
  try {
    await writeOut(APPLE_ICON_OUT, await svgToPng(browser, brandSvg(180), 180));
    await writeOut(ICON_192_OUT, await svgToPng(browser, brandSvg(192), 192));
    await writeOut(ICON_512_OUT, await svgToPng(browser, brandSvg(512), 512));

    // Favicon frames reuse the committed 32-grid art (light scheme, no dot),
    // transparent outside the rounded tile.

    const frames = [];
    for (const size of FAVICON_SIZES) {
      const sized = icon.replace('width="32" height="32"', `width="${size}" height="${size}"`);
      frames.push({ size, png: await svgToPng(browser, sized, size, { transparent: true }) });
    }
    await writeOut(FAVICON_OUT, buildIco(frames));
  } finally {
    await browser.close();
  }
}

const TARGETS = { og: renderOg, icons: renderIcons };
const target = process.argv[2];
if (!target || !Object.hasOwn(TARGETS, target)) {
  console.error(`Usage: node scripts/render-brand-art.mjs <${Object.keys(TARGETS).join("|")}>`);
  process.exit(2);
}
await TARGETS[target]();
