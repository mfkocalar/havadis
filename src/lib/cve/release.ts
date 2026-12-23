import { unzipSync } from "fflate";
import { USER_AGENT } from "../config/crawler.ts";
import { readBytesWithCap } from "../pipeline/boundedFetch.ts";
import { fetchWithValidatedRedirect } from "../pipeline/fetchWithValidatedRedirect.ts";

/**
 * One cvelistV5 delta release: how to name it, when it should exist, and how
 * to download and unzip it under hard caps (CVE-06, D-01). The signed asset
 * URL carries `sig` and `jwt`, so nothing in here logs a URL or error text;
 * every failure comes back as one closed kind. No module-level mutable state.
 */

export const RELEASE_BASE = "https://github.com/CVEProject/cvelistV5/releases/download";
/** The one host the release redirect may leave github.com for (exact match only). */
export const RELEASE_ASSET_HOST = "release-assets.githubusercontent.com";
/** An hourly release is published 18 to 53 minutes after its hour; 20 minutes is the first moment worth asking. */
export const RELEASE_GRACE_MS = 1_200_000;

export const ZIP_MAX_BYTES = 25_165_824;
export const ZIP_BUDGET_MS = 20_000;
export const ZIP_MAX_ENTRIES = 20_000;
export const ZIP_MAX_TOTAL_BYTES = 268_435_456;
export const ZIP_MAX_FILE_BYTES = 1_048_576;

/** Collector lag alarm: 3 h default because no preview ageMin was measured (D-06 skipped); never below 9_000_000 (2.5 h). */
export const CVE_LAG_THRESHOLD_MS = 10_800_000;

export type ZipCaps = {
  maxBytes: number;
  budgetMs: number;
  maxEntries: number;
  maxTotalBytes: number;
  maxFileBytes: number;
};

const DEFAULT_CAPS: ZipCaps = {
  maxBytes: ZIP_MAX_BYTES,
  budgetMs: ZIP_BUDGET_MS,
  maxEntries: ZIP_MAX_ENTRIES,
  maxTotalBytes: ZIP_MAX_TOTAL_BYTES,
  maxFileBytes: ZIP_MAX_FILE_BYTES,
};

/** `day` is YYYYMMDD; `cut` is the epoch ms the release covers up to. */
export type ReleaseTag = { tag: string; asset: string; kind: "hour" | "eod"; day: string; cut: number };

const HOUR_MS = 3_600_000;
const two = (n: number) => String(n).padStart(2, "0");

export function hourTag(hourStartMs: number): ReleaseTag {
  const d = new Date(hourStartMs);
  const date = `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`;
  const hh = two(d.getUTCHours());
  return {
    tag: `cve_${date}_${hh}00Z`,
    asset: `${date}_delta_CVEs_at_${hh}00Z.zip`,
    kind: "hour",
    day: date.replaceAll("-", ""),
    cut: hourStartMs,
  };
}

export function eodTag(day: string): ReleaseTag {
  const y = Number(day.slice(0, 4));
  const m = Number(day.slice(4, 6));
  const d = Number(day.slice(6, 8));
  const date = `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`;
  return {
    tag: `cve_${date}_at_end_of_day`,
    asset: `${date}_delta_CVEs_at_end_of_day.zip`,
    kind: "eod",
    day,
    cut: Date.UTC(y, m - 1, d, 23, 59, 59),
  };
}

const TAG = /^cve_(\d{4})-(\d{2})-(\d{2})_(?:(\d{2})00Z|at_end_of_day)$/;

/** Parses a release tag back into its ReleaseTag; null for anything that is not a real date and hour. */
export function parseTag(tag: string): ReleaseTag | null {
  const m = TAG.exec(tag);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const start = new Date(Date.UTC(y, mo - 1, d));
  if (start.getUTCFullYear() !== y || start.getUTCMonth() !== mo - 1 || start.getUTCDate() !== d) return null;
  if (m[4] === undefined) return eodTag(`${m[1]}${m[2]}${m[3]}`);
  const h = Number(m[4]);
  return h > 23 ? null : hourTag(start.getTime() + h * HOUR_MS);
}

/**
 * The hourly tags that should exist at `now`, newest first: the newest hour H
 * with now at or after H plus the grace, and the hour before it. The 00:00Z
 * tag is dropped because that release is always empty.
 */
export function expectedHourTags(now: number): ReleaseTag[] {
  const newest = Math.floor((now - RELEASE_GRACE_MS) / HOUR_MS) * HOUR_MS;
  return [newest, newest - HOUR_MS].filter((h) => new Date(h).getUTCHours() !== 0).map(hourTag);
}

export function releaseUrl(t: ReleaseTag): string {
  return `${RELEASE_BASE}/${t.tag}/${t.asset}`;
}

export type ReleaseFailure = "http" | "redirect" | "network" | "timeout" | "cap" | "zip";

export type ReleaseRead =
  | { status: "ok"; files: Map<string, Uint8Array>; bytes: number; entries: number }
  | { status: "missing" }
  | { status: "failed"; kind: ReleaseFailure };

class CapError extends Error {}

const ENTRY_NAME = /^deltaCves\/(CVE-\d{4}-\d{4,7})\.json$/;

/**
 * Downloads one release zip through the SSRF-safe fetch (redirect allowlisted
 * to the asset host), under one 20 s budget spanning headers and body, and
 * unzips it keeping only the delta record files. Never throws.
 */
export async function readRelease(
  t: ReleaseTag,
  deps: { fetcher?: typeof fetchWithValidatedRedirect; caps?: Partial<ZipCaps> } = {}
): Promise<ReleaseRead> {
  const caps = { ...DEFAULT_CAPS, ...deps.caps };
  const controller = new AbortController();
  const { signal } = controller;
  const timer = setTimeout(() => controller.abort(new DOMException("release budget", "TimeoutError")), caps.budgetMs);
  // A stalled body does not always observe the abort (a plain stream ignores it), so every await races this.
  const aborted = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  aborted.catch(() => {});
  let step: "fetch" | "read" | "unzip" = "fetch";
  try {
    const res = await Promise.race([
      (deps.fetcher ?? fetchWithValidatedRedirect)(
        releaseUrl(t),
        { headers: { "User-Agent": USER_AGENT }, cache: "no-store", signal },
        { allowedRedirectHosts: [RELEASE_ASSET_HOST] }
      ),
      aborted,
    ]);
    if (res.status === 404) {
      await res.body?.cancel().catch(() => {});
      return { status: "missing" };
    }
    if (!res.ok || res.body === null) {
      await res.body?.cancel().catch(() => {});
      return { status: "failed", kind: "http" };
    }
    if (Number(res.headers.get("content-length")) > caps.maxBytes) {
      await res.body.cancel().catch(() => {});
      return { status: "failed", kind: "cap" };
    }
    step = "read";
    const bytes = await Promise.race([readBytesWithCap(res, caps.maxBytes, signal), aborted]);
    step = "unzip";
    let entries = 0;
    let declared = 0;
    const unzipped = unzipSync(bytes, {
      filter: (f) => {
        if (++entries > caps.maxEntries) throw new CapError("entries");
        declared += f.originalSize;
        if (declared > caps.maxTotalBytes) throw new CapError("total");
        return ENTRY_NAME.test(f.name) && f.compression === 8 && f.originalSize <= caps.maxFileBytes;
      },
    });
    const files = new Map<string, Uint8Array>();
    for (const [name, data] of Object.entries(unzipped)) {
      const id = ENTRY_NAME.exec(name)?.[1];
      if (id !== undefined && data.length <= caps.maxFileBytes) files.set(id, data);
    }
    return { status: "ok", files, bytes: bytes.byteLength, entries };
  } catch (err) {
    return { status: "failed", kind: classify(err, signal.aborted, step) };
  } finally {
    clearTimeout(timer);
  }
}

function classify(err: unknown, timedOut: boolean, step: "fetch" | "read" | "unzip"): ReleaseFailure {
  if (timedOut || (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError"))) return "timeout";
  if (err instanceof CapError) return "cap";
  if (step === "unzip") return "zip";
  if (step === "read" && err instanceof Error && err.message.includes("byte cap")) return "cap";
  if (err instanceof TypeError) return "network";
  if (err instanceof Error && err.message.startsWith("Rejected redirect")) return "redirect";
  return "http";
}
