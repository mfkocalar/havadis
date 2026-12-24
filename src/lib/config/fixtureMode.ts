/**
 * The one fail-closed switch that puts the build's data behind committed
 * fixtures (Phase 22, D-01, D-02, D-04). With `HAVADIS_FIXTURE_EDITION=1` the
 * edition, KEV, EPSS and SSVC producers read `src/lib/fixture/` instead of the
 * network, so a CI build needs no upstream and the viewport check measures
 * stable content.
 *
 * Allow-list first. The switch is honoured only when
 * `GITHUB_ACTIONS` is exactly "true" (the CI runner) or `HAVADIS_FIXTURE_LOCAL`
 * is exactly "1" (set only by the `build:fixture` npm script). Every other
 * environment that carries the switch throws `FIXTURE_GUARD_MESSAGE`. There is
 * no broad deny-list because none is reliable: Vercel sets `CI=1`, its `VERCEL_*`
 * system variables are optional, and developer shells export unrelated
 * `VERCEL_*` names. So this file never reads `CI` or `NODE_ENV` and never
 * matches a variable name by prefix. The one extra fail-closed rule (MOB-01,
 * Phase 27): `VERCEL_ENV` exactly "production" throws even when an opt-in is
 * set, so a production build can never carry the fixture edition, even on a
 * runner that also sets an opt-in. It is an exact match on one name.
 *
 * The switch must only ever be set on a build step or the viewport job, never
 * for the whole `npm test` process: the unit tests rely on the guard staying
 * off.
 *
 * `HAVADIS_FIXTURE_VARIANT` (Phase 27, D-37) picks one of three extra fixture
 * cases, `empty` (an edition with no articles), `outage` (stale and partial
 * enrichment) or `patch-tuesday` (Phase 32, the recorded 2026-12-08 CVE day as
 * today's rows). It rides the same allow-list through `fixtureEditionEnabled`, and
 * like the switch it is set only on a variant build step and its viewport step,
 * never for `npm test`.
 *
 * Imports nothing, so it loads under `node --test`, in `next.config.ts` and in
 * server code alike.
 */

/** The environment variable that turns the fixture edition on. */
export const FIXTURE_SWITCH = "HAVADIS_FIXTURE_EDITION";

/** The local opt-in; only the `build:fixture` npm script sets it. */
export const FIXTURE_LOCAL_OPT_IN = "HAVADIS_FIXTURE_LOCAL";

/** Appended to every cache key in fixture mode, so a fixture entry never sits under a live key. */
export const FIXTURE_KEY_SUFFIX = "-fixture";

/** Fixed text of the guard error; never an environment value. */
export const FIXTURE_GUARD_MESSAGE =
  "HAVADIS_FIXTURE_EDITION=1 is honoured only in GitHub Actions or with HAVADIS_FIXTURE_LOCAL=1 from the local npm scripts";

/**
 * False unless `HAVADIS_FIXTURE_EDITION` is exactly "1". When it is, true only
 * in an allowed environment; otherwise throws `FIXTURE_GUARD_MESSAGE`.
 */
export function fixtureEditionEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (env[FIXTURE_SWITCH] !== "1") return false;
  if (env.VERCEL_ENV === "production") throw new Error(FIXTURE_GUARD_MESSAGE);
  if (env.GITHUB_ACTIONS === "true" || env[FIXTURE_LOCAL_OPT_IN] === "1") return true;
  throw new Error(FIXTURE_GUARD_MESSAGE);
}

/**
 * `key` plus `FIXTURE_KEY_SUFFIX` (and `-<variant>` for a non-default variant) in
 * fixture mode, `key` unchanged otherwise, so no variant can be served another
 * variant's cached edition. A disallowed switch throws here too, through
 * `fixtureEditionEnabled`.
 */
export function fixtureCacheKey(key: string, env: Record<string, string | undefined> = process.env): string {
  if (!fixtureEditionEnabled(env)) return key;
  const variant = fixtureVariant(env);
  return key + FIXTURE_KEY_SUFFIX + (variant === "default" ? "" : `-${variant}`);
}

/** The environment variable that picks a fixture variant. */
export const FIXTURE_VARIANT = "HAVADIS_FIXTURE_VARIANT";

export type FixtureVariant = "default" | "empty" | "outage" | "patch-tuesday";

/** Fixed text of the variant error; never an environment value. */
export const FIXTURE_VARIANT_MESSAGE =
  "HAVADIS_FIXTURE_VARIANT must be empty, outage or patch-tuesday, and is honoured only with the fixture edition";

/**
 * "default" when the variable is unset or empty. Otherwise the value must be
 * exactly "empty", "outage" or "patch-tuesday" and the fixture edition must be allowed:
 * `fixtureEditionEnabled` throws the guard message in a disallowed environment,
 * and every other miss throws `FIXTURE_VARIANT_MESSAGE`.
 */
export function fixtureVariant(env: Record<string, string | undefined> = process.env): FixtureVariant {
  const value = env[FIXTURE_VARIANT];
  if (value === undefined || value === "") return "default";
  if (!fixtureEditionEnabled(env)) throw new Error(FIXTURE_VARIANT_MESSAGE);
  if (value !== "empty" && value !== "outage" && value !== "patch-tuesday") throw new Error(FIXTURE_VARIANT_MESSAGE);
  return value;
}
