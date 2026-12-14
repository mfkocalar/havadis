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
  return null;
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

export const TARGETS: readonly { path: string; kind: TimestampSource }[] = [{ path: "/feed.json", kind: "json" }];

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

export async function checkFreshness(siteUrl: string, deps: CheckDeps): Promise<CheckRow[]> {
  const rows: CheckRow[] = [];
  for (const target of TARGETS) rows.push(await readOnce(siteUrl, target, 1, deps));
  return rows;
}
