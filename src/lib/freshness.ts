/**
 * Edition freshness check (FRESH-02, FRESH-03; D-01, D-02, D-03, D-08).
 *
 * A pure verdict over edition age, extractors for the timestamp each public
 * URL carries, and an injectable check loop. The module imports nothing and
 * reads no clock (`now` and the network arrive through `CheckDeps`), so a host
 * move changes no check logic (D-08). Only erasable TypeScript syntax is used
 * because scripts/check-freshness.mjs runs it through
 * `node --experimental-strip-types`.
 */

/** D-01: an edition up to and including 1 h old is fresh. */
export const FRESH_MAX_AGE_MS = 3_600_000;
/** D-01: up to and including 3 h is stale; anything older is failed. */
export const STALE_MAX_AGE_MS = 10_800_000;

export type Verdict = "fresh" | "stale" | "failed" | "unknown";

/**
 * Verdict for one edition timestamp. A missing, non-string, unparseable or
 * future-dated (age below 0) value is unknown, never fresh. D-01 is kept
 * literal: no clock-skew allowance (flagged assumption A3).
 */
export function editionVerdict(generatedAt: unknown, now: number): Verdict {
  if (typeof generatedAt !== "string") return "unknown";
  const parsed = Date.parse(generatedAt);
  if (!Number.isFinite(parsed)) return "unknown";
  const age = now - parsed;
  if (age < 0) return "unknown";
  if (age <= FRESH_MAX_AGE_MS) return "fresh";
  return age <= STALE_MAX_AGE_MS ? "stale" : "failed";
}

export type TimestampSource = "json" | "rss" | "html";

/** The edition timestamp text a response body carries, or null when it has none. */
export function extractEditionTimestamp(kind: TimestampSource, body: string): string | null {
  if (kind === "json") {
    try {
      const generated = (JSON.parse(body) as { _havadis?: { generated_at?: unknown } } | null)?._havadis?.generated_at;
      return typeof generated === "string" ? generated : null;
    } catch {
      return null;
    }
  }
  if (kind === "rss") return /<lastBuildDate>([^<]*)<\/lastBuildDate>/.exec(body)?.[1].trim() || null;
  // The time tag first, in any attribute order; React emits `dateTime`, so the name is matched case-insensitively.
  const tag = /<time\b[^>]*\bdata-last-updated\b[^>]*>/i.exec(body)?.[0];
  return (tag && /\bdatetime="([^"]*)"/i.exec(tag)?.[1]) || null;
}

export type CheckRow = {
  path: string;
  attempt: number;
  verdict: Verdict;
  edition: string | null;
  editionAgeS: number | null;
  http: number | null;
  cache: string | null;
  ageHeader: string | null;
  reason: string | null;
  at: string;
};

export type CheckDeps = {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
};

export const TARGETS: readonly { path: string; kind: TimestampSource }[] = [
  { path: "/feed.json", kind: "json" },
  { path: "/feed.xml", kind: "rss" },
  { path: "/", kind: "html" },
];

/** Wait before the one re-read of a non-fresh URL, so a background regeneration can land (A4). */
export const RETRY_DELAY_MS = 60_000;
/** A body longer than this is unknown, not parsed (T-28-02). */
export const MAX_BODY_CHARS = 5_000_000;
export const FETCH_TIMEOUT_MS = 30_000;
export const USER_AGENT = "HavadisFreshness/1.0 (freshness check)";

async function readOnce(
  siteUrl: string,
  target: { path: string; kind: TimestampSource },
  attempt: number,
  deps: CheckDeps,
): Promise<CheckRow> {
  const row: CheckRow = {
    path: target.path,
    attempt,
    verdict: "unknown",
    edition: null,
    editionAgeS: null,
    http: null,
    cache: null,
    ageHeader: null,
    reason: null,
    at: new Date(deps.now()).toISOString(),
  };
  let res: Response;
  try {
    res = await deps.fetch(siteUrl.replace(/\/+$/, "") + target.path, {
      headers: { "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch {
    row.reason = "fetch failed";
    return row;
  }
  row.http = res.status;
  row.cache = res.headers.get("x-vercel-cache");
  row.ageHeader = res.headers.get("age");
  if (res.status !== 200) {
    row.reason = `http ${res.status}`;
    return row;
  }
  let body: string;
  try {
    body = await res.text();
  } catch {
    row.reason = "fetch failed";
    return row;
  }
  if (body.length > MAX_BODY_CHARS) {
    row.reason = "body too large";
    return row;
  }
  const edition = extractEditionTimestamp(target.kind, body);
  if (edition === null) {
    row.reason = "no timestamp";
    return row;
  }
  const now = deps.now();
  row.verdict = editionVerdict(edition, now);
  const parsed = Date.parse(edition);
  if (Number.isFinite(parsed)) {
    row.edition = new Date(parsed).toISOString();
    row.editionAgeS = Math.round((now - parsed) / 1000);
  }
  return row;
}

/** Each target is read once; a non-fresh one is re-read exactly once after RETRY_DELAY_MS, and that reading is final (D-03). */
export async function checkFreshness(siteUrl: string, deps: CheckDeps): Promise<CheckRow[]> {
  const perTarget = await Promise.all(
    TARGETS.map(async (target) => {
      const first = await readOnce(siteUrl, target, 1, deps);
      if (first.verdict === "fresh") return [first];
      await deps.sleep(RETRY_DELAY_MS);
      return [first, await readOnce(siteUrl, target, 2, deps)];
    }),
  );
  return perTarget.flat();
}
