import Parser from "rss-parser";
import type { ErrorReason, SourceConfig, FrontPageResult } from "../types.ts";
import {
  classifyStatus,
  cleanValidator,
  parseRetryAfter,
  type FetchOutcome,
  type Validators,
} from "../ingest/outcome.ts";
import { fetchWithValidatedRedirect } from "./fetchWithValidatedRedirect.ts";
import { readBodyWithCap } from "./boundedFetch.ts";
import { normalize } from "./normalize.ts";
import { USER_AGENT } from "../config/crawler.ts";

// The User-Agent sent on every source fetch (the crawler's public identity and
// contact URL) lives in config/crawler.ts so the host and contact channel are
// a one-line edit in one module.

const ACCEPT_HEADER =
  "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9, */*;q=0.1";

/**
 * Matches Next's Data Cache 2MB per-entry item size cap (Vercel documents the
 * same 2 MB item limit). A source may raise its own cap with
 * `maxBodyBytes`, at the cost of an uncached download on every crawl.
 */
const MAX_BODY_BYTES = 2 * 1024 * 1024;

/**
 * The per-source time budget (INGEST-03's "~8s per-source timeout"),
 * spanning connect, header arrival, every redirect hop, and the full body
 * read as one continuous window. Armed once at `fetchSource` entry and
 * composed into `fetchWithValidatedRedirect`'s per-hop signal (see that
 * file's own comment on why its own per-hop timer alone is not enough).
 */
const SOURCE_TIMEOUT_MS = 8_000;

const parser = new Parser();

/**
 * Fetches and parses one source into a structured outcome (SRC-10). NEVER
 * throws: every failure path (the continuous per-source timeout described
 * above `SOURCE_TIMEOUT_MS`, rejected redirect, non-2xx status, a content-type
 * that could not possibly be a feed, oversized body, empty body, parse
 * failure) returns an error outcome whose reason is the fixed `ErrorReason`
 * enum, so the caller can always render the page's full layout (CONTEXT.md
 * D-03) and no upstream text or error message ever leaves this function.
 * Articles come back normalized but not windowed.
 */
export async function fetchFeed(
  source: SourceConfig,
  validators: Validators | null,
  now: number = Date.now()
): Promise<FetchOutcome> {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  const fail = (
    reason: ErrorReason,
    status: number | null = null,
    retryAfterMs: number | null = null
  ): FetchOutcome => ({ kind: "error", reason, status, retryAfterMs, durationMs: elapsed() });

  // One controller for the whole source fetch: connect, headers, every
  // redirect hop, and the full body read all share this single signal, so
  // there is no window between fetch() resolving and the body being
  // drained in which nothing is armed.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("per-source timeout")), SOURCE_TIMEOUT_MS);
  try {
    // Stored validators go back verbatim; a missing one sends no header.
    const headers: Record<string, string> = { "User-Agent": USER_AGENT, Accept: ACCEPT_HEADER };
    if (validators?.etag) headers["If-None-Match"] = validators.etag;
    if (validators?.lastModified) headers["If-Modified-Since"] = validators.lastModified;
    const res = await fetchWithValidatedRedirect(source.url, {
      next: { revalidate: 900 },
      headers,
      signal: controller.signal,
    });

    if (res.status === 304) {
      await res.body?.cancel().catch(() => {});
      return { kind: "not-modified", status: 304, durationMs: elapsed() };
    }

    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      const reason = classifyStatus(res.status);
      const retryable = reason === "rate-limited" || reason === "server-error";
      return fail(
        reason,
        res.status,
        retryable ? parseRetryAfter(res.headers.get("retry-after"), now) : null
      );
    }

    // Some publishers mislabel a genuinely valid RSS/Atom response as
    // text/html (observed live on Krebs on Security's bare /feed path,
    // pre-redirect). With a single source that global exception was
    // low-risk; across 13 origins, an HTML WAF challenge, cookie wall, or
    // error page from any non-opted-in source would otherwise burn the full
    // body-download and XML-parse cost before failing, inside a shared 8s
    // budget. So one extra family ("html" or "octet-stream") is only accepted for a source
    // that opted in via `allowContentType` on live-probe evidence — the XML parse step
    // below remains the real authority on whether the body is a usable
    // feed for that source; this check only fast-fails content-types that
    // could never be one (images, JSON, binary payloads) for everyone else.
    const lowerContentType = (res.headers.get("content-type") ?? "").toLowerCase();
    const optIn = source.allowContentType;
    if (!lowerContentType.includes("xml") && !(optIn !== undefined && lowerContentType.includes(optIn))) {
      await res.body?.cancel().catch(() => {});
      return fail("invalid-feed", res.status);
    }

    let xmlText: string;
    try {
      xmlText = await readBodyWithCap(res, source.maxBodyBytes ?? MAX_BODY_BYTES, controller.signal);
    } catch {
      return controller.signal.aborted ? fail("timeout") : fail("invalid-feed", res.status);
    }

    let feed: Parser.Output<Record<string, unknown>>;
    try {
      // Always parse text we fetched ourselves via `fetch` + `next.revalidate`
      // — never rss-parser's own parseURL(), which uses Node's raw http
      // client and is invisible to Next.js's Data Cache.
      feed = await parser.parseString(xmlText);
    } catch {
      return fail("invalid-feed", res.status);
    }

    const items = feed.items ?? [];
    const articles = items
      .map((item) => normalize(item, source))
      .filter((article) => article !== null);
    // The feed delivered items and none normalised: format drift, not an empty feed (WR-02).
    if (items.length > 0 && articles.length === 0) return fail("invalid-feed", res.status);
    const times = articles.map((a) => Date.parse(a.publishedAt)).filter((t) => Number.isFinite(t));

    return {
      kind: "ok",
      status: res.status,
      articles,
      itemCount: items.length,
      newestItemAt: times.length > 0 ? Math.max(...times) : null,
      // Captured only here, after the content-type gate and the parse both
      // succeeded, so a WAF or challenge page cannot plant a validator.
      etag: cleanValidator(res.headers.get("etag")),
      lastModified: cleanValidator(res.headers.get("last-modified")),
      durationMs: elapsed(),
    };
  } catch {
    return controller.signal.aborted ? fail("timeout") : fail("other");
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The per-source result shape `fetchSource` has always had, kept as a thin
 * wrapper over `fetchFeed` so the SSRF, crawler and EU CERT tests keep their
 * entry point. The reason is a short tag, never upstream text.
 */
export async function fetchSource(source: SourceConfig): Promise<FrontPageResult> {
  const outcome = await fetchFeed(source, null);
  if (outcome.kind === "ok") return { status: "ok", articles: outcome.articles };
  const tag =
    outcome.kind === "error"
      ? outcome.reason === "timeout"
        ? "per-source timeout exceeded"
        : outcome.reason
      : outcome.kind;
  return { status: "error", reason: `${source.id}: ${tag}` };
}
