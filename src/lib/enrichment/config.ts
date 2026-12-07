/**
 * Enrichment tunables, in one place (Phase 7). Starting values are sized
 * against the live CISA KEV feed on 2026-10-09: 1,739 entries, 1,777,558 raw
 * bytes, about 102 KB once slimmed to added, due and ransomware (RESEARCH
 * Pattern 1). No file here reads the clock.
 */

/** CISA's official KEV JSON feed (CC0). */
export const KEV_URL =
  "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json";

/** A KEV map older than this many hours is `stale` (still used, never dropped; D-10). */
export const KEV_MAX_AGE_HOURS = 72;

/** Fewer valid entries than this means the feed collapsed or drifted (today 1,739). */
export const KEV_MIN_ENTRIES = 1500;

/** Raw feed byte cap: 4 MiB, about 2.2x today's 1,777,558 bytes. */
export const KEV_MAX_RAW_BYTES = 4 * 1024 * 1024;

/** Slim map byte cap: 256 KiB, about 2.5x today's roughly 102 KB. */
export const KEV_MAX_SLIM_BYTES = 256 * 1024;

/** More skipped (invalid) entries than this share of the array means schema drift. */
export const KEV_MAX_SKIPPED_RATIO = 0.01;

/** The oldest KEV `dateAdded` in the live data; anything earlier is rejected. */
export const KEV_EARLIEST_DATE_ADDED = "2021-11-03";

/** KEV is checked by conditional GET when the stored check record is older than this (D-06): 1 hour. */
export const KEV_CHECK_INTERVAL_MS = 60 * 60 * 1000;

/** A failed signal check retries no sooner than this (A11): about the regeneration cadence. */
export const SIGNAL_RETRY_MS = 15 * 60 * 1000;

/** KEV fetch budget in milliseconds, spanning connect, redirects and the body read. */
export const KEV_TIMEOUT_MS = 10_000;

/** FIRST's daily EPSS bulk file (gzipped CSV); the host answers with a same-host redirect to the dated file (D-05, ENR-11). */
export const EPSS_FILE_URL = "https://epss.empiricalsecurity.com/epss_scores-current.csv.gz";

/** Fewer rows than this means a truncated or drifted file: 71% of today's 419,895 (A1). */
export const EPSS_MIN_ROWS = 300_000;

/** More rows than this means drift or a bomb (A1). */
export const EPSS_MAX_ROWS = 1_500_000;

/** Compressed byte cap: 8 MiB, about 2.8x today's 2.9 MB. */
export const EPSS_MAX_COMPRESSED_BYTES = 8 * 1024 * 1024;

/** Decompressed character cap: 32 MiB, about 2.5x today's roughly 13 MB. */
export const EPSS_MAX_DECOMPRESSED_BYTES = 32 * 1024 * 1024;

/** A stored score date older than this triggers a download (A2): 26 hours. */
export const EPSS_REFRESH_AGE_MS = 26 * 3600 * 1000;

/** A score date older than this reads EPSS unavailable (ENR-11): 36 hours. */
export const EPSS_MAX_AGE_MS = 36 * 3600 * 1000;

/** At most one EPSS download attempt per this interval (A2): 1 hour. */
export const EPSS_CHECK_INTERVAL_MS = 3600 * 1000;

/** One abort budget over the EPSS request and the whole scan, in milliseconds. */
export const EPSS_FILE_TIMEOUT_MS = 15_000;

/** An EPSS score at or above this gets the strong chip tone (D-06, consumed by Plan 07-03). */
export const EPSS_EMPHASIS_THRESHOLD = 0.1;

/** CVE Program API base for one CVE record; Phase 10 CVE-03 builds the same URL (ENR-06). */
export const SSVC_RECORD_URL_BASE = "https://cveawg.mitre.org/api/cve";

/** Per-edition ceiling on CVE record lookups, counted whether the answer is stored or fetched (D-06, D-08); confirmed by the 07.2-01 spike. */
export const SSVC_MAX_LOOKUPS = 100;

/** Parallel CVE record lookups in flight at once (RESEARCH A7). */
export const SSVC_CONCURRENCY = 12;

/** Per-lookup CVE record budget in milliseconds, spanning connect, redirects and the body read. */
export const SSVC_TIMEOUT_MS = 5_000;

/** Whole CVE record phase budget in milliseconds per regeneration, enforced by `loadCveRecords` (D-13, T-07.2-16). */
export const SSVC_TOTAL_BUDGET_MS = 6_000;

/** Per-record CVE body cap: 512 KiB (observed p95 12 KB, max 44 KB). */
export const SSVC_MAX_BYTES = 512 * 1024;

/** Window of one cached SSVC result, in seconds; deleted with the last SSVC Runtime Cache user in plan 26-10 Task 3. */
export const SSVC_REVALIDATE_SECONDS = 21_600;

/** A stored CVE record younger than this is used without a request (A3): 6 hours. */
export const CVE_RECORD_TTL_MS = 6 * 3600 * 1000;

/** A stored CVE record is still used after a failed refresh until it is this old (A3): 72 hours. */
export const CVE_RECORD_MAX_AGE_MS = 72 * 3600 * 1000;

/** A 429 or 5xx from the CVE Program API pauses new record lookups for this long (A11): 1 hour. */
export const CVE_BREAKER_PAUSE_MS = 3600 * 1000;

/** The CVE Program organisation id of the CISA-ADP container; the id is compared, never the display name. */
export const CISA_ADP_ORG_ID = "134c704f-9b21-4f2e-91b3-4a467353bcc0";
