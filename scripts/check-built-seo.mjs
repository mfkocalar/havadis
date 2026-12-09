/**
 * Post-build check of the built robots.txt and sitemap.xml (UX-05; D-30, D-36).
 *
 * Runs inside the package.json `build` script, right after `next build`. CI
 * cannot build a production artifact (MOB-01 forbids a fixture build with
 * VERCEL_ENV production, and a live build needs live upstreams), so the
 * production check runs on Vercel's own production build: a bad robots.txt or
 * sitemap.xml fails that deploy before it ships. CI runs the same script on its
 * non-production builds through the same `npm run build`.
 *
 * Usage: node --experimental-strip-types scripts/check-built-seo.mjs [dir]
 * dir defaults to .next/server/app, or .next/output/static on Vercel. Exits 1 and prints one SEO_ARTIFACT_FAIL
 * line per problem; otherwise prints SEO_ARTIFACT_OK <VERCEL_ENV or local>.
 * Also fails when VERCEL is set but VERCEL_ENV is not.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { builtSeoProblems } from "../src/lib/seo.ts";

// Production is told from VERCEL_ENV, the variable the generators also used, so
// on Vercel without it a production build would pass as a preview.
if (process.env.VERCEL && !process.env.VERCEL_ENV) {
  console.log("SEO_ARTIFACT_FAIL VERCEL is set but VERCEL_ENV is not exposed, so production cannot be told from a preview");
  process.exit(1);
}

// Locally Next writes `<name>.body` under .next/server/app; on Vercel the build
// adapter writes the served files to .next/output/static/<name> instead.
const builtFile = (name) =>
  process.argv[2]
    ? path.join(process.argv[2], `${name}.body`)
    : [path.join(".next/server/app", `${name}.body`), path.join(".next/output/static", name)].find((f) => existsSync(f)) ??
      path.join(".next/server/app", `${name}.body`);
const files = ["robots.txt", "sitemap.xml"].map(builtFile);
const missing = files.filter((file) => !existsSync(file));

const problems = missing.length
  ? missing.map((file) => `missing built file ${file}`)
  : builtSeoProblems(readFileSync(files[0], "utf8"), readFileSync(files[1], "utf8"), process.env);

if (problems.length > 0) {
  for (const problem of problems) console.log(`SEO_ARTIFACT_FAIL ${problem}`);
  // Where the built files went instead (the Vercel adapter may relocate them).
  for (const root of [".next", ".vercel/output"].filter((r) => existsSync(r))) {
    const found = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => /(?:^|\/)(?:robots\.txt|sitemap\.xml)/.test(f));
    console.log(`SEO_ARTIFACT_FOUND ${root}: ${found.join(", ") || "(none)"}`);
  }
  process.exit(1);
}
console.log(`SEO_ARTIFACT_OK ${process.env.VERCEL_ENV ?? "local"}`);
