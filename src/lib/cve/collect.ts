import { withBudgetLine } from "../budgetLine.ts";
import type { fetchWithValidatedRedirect } from "../pipeline/fetchWithValidatedRedirect.ts";
import type { Store } from "../state/store.ts";
import { expectedHourTags, parseTag, readRelease, type ReleaseFailure, type ReleaseRead, type ZipCaps } from "./release.ts";

/**
 * The cvelistV5 collector for one edition regeneration (CVE-06). This plan
 * only reads and measures the newest hourly zip; rows and the cursor come
 * later. It logs one budget line and one closed-value `vcve` line, never a
 * URL or error text (the signed asset URL carries `sig` and `jwt`), and holds
 * no module-level mutable state, so concurrent regenerations cannot interfere.
 */

/** Preview-only (D-06): names one release to read instead of the newest hours. */
export const CVE_PROBE_TAG_ENV = "HAVADIS_CVE_PROBE_TAG";

export type CollectDeps = {
  fetcher?: typeof fetchWithValidatedRedirect;
  caps?: Partial<ZipCaps>;
  emit?: (line: string) => void;
  env?: Record<string, string | undefined>;
};

export type CollectorDiag = {
  kind: "hour" | "eod" | "none";
  hour: number;
  ageMin: number;
  http: "ok" | "404" | "other" | "none";
  fail: "none" | ReleaseFailure;
  entries: number;
  bytes: number;
};

/** Built from a fresh object in key order, so no other field can ride along. */
export function formatCollectorLine(d: CollectorDiag): string {
  return "vcve " + JSON.stringify({
    kind: d.kind,
    hour: d.hour,
    ageMin: d.ageMin,
    http: d.http,
    fail: d.fail,
    entries: d.entries,
    bytes: d.bytes,
  });
}

/**
 * Reads the newest expected hourly release, or the one before it when the
 * newest is not published yet (404), then stops. Runs only where the store is
 * writable (production) or on a preview deployment; local, development, CI and
 * fixture builds make no request. Never throws.
 */
export async function collectCves(store: Store, now: number, deps: CollectDeps = {}): Promise<void> {
  const env = deps.env ?? process.env;
  if (!store.writable && env.VERCEL_ENV !== "preview") return;
  const emit = deps.emit ?? ((line: string) => console.info(line));
  const diag: CollectorDiag = { kind: "none", hour: -1, ageMin: 0, http: "none", fail: "none", entries: 0, bytes: 0 };
  try {
    await withBudgetLine(
      "vcve",
      async () => {
        let read: ReleaseRead = { status: "missing" };
        // The raw value never reaches a URL: only a tag that parseTag accepts is used.
        const probe = env.VERCEL_ENV === "preview" ? parseTag(env[CVE_PROBE_TAG_ENV] ?? "") : null;
        for (const t of probe ? [probe] : expectedHourTags(now)) {
          diag.kind = t.kind;
          diag.hour = t.kind === "eod" ? -1 : new Date(t.cut).getUTCHours();
          diag.ageMin = Math.floor((now - t.cut) / 60_000);
          read = await readRelease(t, deps);
          if (read.status !== "missing") break;
        }
        if (read.status === "ok") {
          diag.http = "ok";
          diag.entries = read.entries;
          diag.bytes = read.bytes;
        } else if (read.status === "missing") {
          diag.http = diag.kind === "none" ? "none" : "404";
        } else {
          diag.fail = read.kind;
          diag.http = read.kind === "http" ? "other" : "none";
        }
        return read;
      },
      (read) => ({ n: diag.entries, bytes: diag.bytes, rcW: 0, kvCmd: 0, ok: read.status === "failed" ? 0 : 1 }),
      emit
    );
  } catch {
    diag.fail = "http";
  }
  try {
    emit(formatCollectorLine(diag));
  } catch {
    // logging must never change the regeneration
  }
}
