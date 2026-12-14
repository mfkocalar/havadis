import { withBudgetLine } from "../budgetLine.ts";
import { CVE_ID_SHAPE } from "../cveChips.ts";
import { boundedFetchJson } from "../pipeline/boundedFetch.ts";
import type { fetchWithValidatedRedirect } from "../pipeline/fetchWithValidatedRedirect.ts";
import { KV_CVE_CHECK_KEY, kvCveKey } from "../state/kv.ts";
import { parseCheckRecord, serializeCheckRecord } from "../state/store.ts";
import type { CacheableSsvcState, CvssState, EnrichmentHealth, SsvcState } from "../types.ts";
import {
  CISA_ADP_ORG_ID,
  CVE_BREAKER_PAUSE_MS,
  CVE_RECORD_MAX_AGE_MS,
  CVE_RECORD_TTL_MS,
  SSVC_CONCURRENCY,
  SSVC_MAX_BYTES,
  SSVC_MAX_LOOKUPS,
  SSVC_RECORD_URL_BASE,
  SSVC_TIMEOUT_MS,
  SSVC_TOTAL_BUDGET_MS,
} from "./config.ts";
import { cveRecordUrl, isCacheableSsvc, isDneBody, parseSsvcRecord } from "./ssvc.ts";

/**
 * One CVE Program record per subject CVE answers both SSVC and CVSS (ENR-12,
 * D-05, D-32); the answers live in KV, one key per CVE (ENR-13). No second
 * CVSS source is asked. Plain TypeScript, never reads the clock (`now` is the
 * caller's), never throws out of `loadCveRecords`.
 *
 * Upstream text is untrusted: `parseSsvcRecord` is the single trust boundary
 * for SSVC and `parseCvss` reads only own properties into a fresh literal.
 */

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Own-property read, so an inherited or polluted key can never answer. */
const own = (o: Record<string, unknown>, key: string): unknown =>
  Object.hasOwn(o, key) ? o[key] : undefined;

/** Newest first; the version string inside a metric must equal the one its key names. */
const CVSS_KEYS = [
  ["cvssV4_0", "4.0"],
  ["cvssV3_1", "3.1"],
  ["cvssV3_0", "3.0"],
  ["cvssV2_0", "2.0"],
] as const;

type Scored = Extract<CvssState, { state: "scored" }>;
type StoredCvss = Scored | { state: "unscored" };

/** The newest accepted score among a container's `metrics`, or null. */
function fromContainer(container: Record<string, unknown>, source: Scored["source"]): Scored | null {
  const metrics = own(container, "metrics");
  if (!Array.isArray(metrics)) return null;
  for (const [key, version] of CVSS_KEYS) {
    for (const m of metrics) {
      if (!isObj(m)) continue;
      const metric = own(m, key);
      if (!isObj(metric)) continue;
      const score = own(metric, "baseScore");
      if (typeof score !== "number" || !Number.isFinite(score) || score < 0 || score > 10) continue;
      if (own(metric, "version") !== version) continue;
      return { state: "scored", score, source, version };
    }
  }
  return null;
}

/**
 * The CVSS base score of a CVE record (ENR-12, D-05): the CNA container first,
 * then the CISA-ADP container (by org id, never by name); no other ADP
 * container counts. Inside a container the newest of v4.0, v3.1, v3.0, v2.0
 * with a valid score wins. A record with no such score is `unscored`.
 */
export function parseCvss(json: unknown): StoredCvss {
  if (isObj(json)) {
    const containers = own(json, "containers");
    if (isObj(containers)) {
      const cna = own(containers, "cna");
      const fromCna = isObj(cna) ? fromContainer(cna, "CNA") : null;
      if (fromCna !== null) return fromCna;
      const adp = own(containers, "adp");
      if (Array.isArray(adp)) {
        for (const c of adp) {
          if (!isObj(c)) continue;
          const pm = own(c, "providerMetadata");
          if (!isObj(pm) || own(pm, "orgId") !== CISA_ADP_ORG_ID) continue;
          const fromAdp = fromContainer(c, "CISA-ADP");
          if (fromAdp !== null) return fromAdp;
        }
      }
    }
  }
  return { state: "unscored" };
}

export type CveAnswer = { ssvc: CacheableSsvcState; cvss: StoredCvss };

/** SSVC and CVSS of one record, or null when its SSVC block is neither assessed nor not-assessed. */
export function parseCveRecord(json: unknown, id: string): CveAnswer | null {
  const ssvc = parseSsvcRecord(json, id);
  if (ssvc.state !== "assessed" && ssvc.state !== "not-assessed") return null;
  return { ssvc, cvss: parseCvss(json) };
}

export type CveRecordDeps = {
  url?: string;
  fetcher?: typeof fetchWithValidatedRedirect;
  timeoutMs?: number;
  maxBytes?: number;
};

export type CveFetch = { ok: true; answer: CveAnswer } | { ok: false; breaker: boolean };

/** `boundedFetchJson` reports a failed status as exactly "status N", never body text. */
const BREAKER_REASON = /^status (429|5\d\d)$/;

/**
 * One request for one record. A nonexistent id (the exact `CVE_RECORD_DNE`
 * 404 body) is a positively observed "not assessed, not scored"; any other 404
 * is drift and a failure. A 429 or 5xx is a failure that also trips the
 * breaker. The id is checked against `CVE_ID_SHAPE` before any request, so it
 * can never alter the URL path (SSRF).
 */
export async function fetchCveRecord(id: string, deps: CveRecordDeps = {}): Promise<CveFetch> {
  if (typeof id !== "string" || !CVE_ID_SHAPE.test(id)) return { ok: false, breaker: false };
  const res = await boundedFetchJson(
    cveRecordUrl(id, deps.url ?? SSVC_RECORD_URL_BASE),
    {
      maxBytes: deps.maxBytes ?? SSVC_MAX_BYTES,
      timeoutMs: deps.timeoutMs ?? SSVC_TIMEOUT_MS,
      acceptStatuses: [404],
    },
    { fetcher: deps.fetcher }
  );
  if (!res.ok) return { ok: false, breaker: BREAKER_REASON.test(res.reason) };
  if (res.status === 404) {
    if (isDneBody(res.json)) return { ok: true, answer: { ssvc: { state: "not-assessed" }, cvss: { state: "unscored" } } };
    return { ok: false, breaker: false };
  }
  const answer = parseCveRecord(res.json, id);
  return answer === null ? { ok: false, breaker: false } : { ok: true, answer };
}

/** What lives at `prod:v1:cve:<ID>` (ENR-13). */
export type StoredCveRecord = { v: 1; fetchedAt: number; ssvc: CacheableSsvcState; cvss: StoredCvss };

/** A stored record is a few hundred bytes; anything near this is not one. */
const STORED_MAX_BYTES = 4096;

/** A stored record, or null for anything that is not exactly one. Fresh literals only. */
export function parseStoredCveRecord(raw: string | null): StoredCveRecord | null {
  if (raw === null || Buffer.byteLength(raw, "utf-8") > STORED_MAX_BYTES) return null;
  let o: unknown;
  try {
    o = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(o) || own(o, "v") !== 1) return null;
  const fetchedAt = own(o, "fetchedAt");
  if (typeof fetchedAt !== "number" || !Number.isInteger(fetchedAt)) return null;
  const ssvc = own(o, "ssvc");
  if (!isCacheableSsvc(ssvc)) return null;
  const cvss = own(o, "cvss");
  if (!isObj(cvss)) return null;
  const state = own(cvss, "state");
  let out: StoredCvss;
  if (state === "unscored") {
    out = { state: "unscored" };
  } else if (state === "scored") {
    const score = own(cvss, "score");
    const source = own(cvss, "source");
    const version = own(cvss, "version");
    if (typeof score !== "number" || !Number.isFinite(score) || score < 0 || score > 10) return null;
    if (source !== "CNA" && source !== "CISA-ADP") return null;
    if (version !== "4.0" && version !== "3.1" && version !== "3.0" && version !== "2.0") return null;
    out = { state: "scored", score, source, version };
  } else {
    return null;
  }
  return {
    v: 1,
    fetchedAt,
    ssvc:
      ssvc.state === "assessed"
        ? { state: "assessed", exploitation: ssvc.exploitation, automatable: ssvc.automatable, technicalImpact: ssvc.technicalImpact }
        : { state: "not-assessed" },
    cvss: out,
  };
}

export type CveLoadDeps = CveRecordDeps & {
  concurrency?: number;
  maxLookups?: number;
  /** Deadline for the whole lookup phase, in milliseconds; defaults to `SSVC_TOTAL_BUDGET_MS`. */
  totalBudgetMs?: number;
  emit?: (line: string) => void;
};

export type CveLoad = {
  states: Record<string, { ssvc: SsvcState; cvss: CvssState }>;
  health: EnrichmentHealth["ssvc"];
  writes: Record<string, string>;
};

const DOWN = (): { ssvc: SsvcState; cvss: CvssState } => ({
  ssvc: { state: "unavailable" },
  cvss: { state: "unavailable" },
});

/**
 * SSVC and CVSS for `ids` (unique, in lookup-priority order from `orderCvesForLookup`) from their
 * stored records and, where one is missing or older than `CVE_RECORD_TTL_MS`,
 * one record request each (ENR-12, ENR-13). `stored.records[i]` is the raw KV
 * value of `ids[i]`'s key. Only the first `SSVC_MAX_LOOKUPS` ids are served;
 * the rest read unavailable. A refresh runs on a pool of `SSVC_CONCURRENCY`
 * workers under one `SSVC_TOTAL_BUDGET_MS` deadline; an answer after the
 * deadline is dropped. A failed or dropped refresh falls back to the stored
 * record while it is at most `CVE_RECORD_MAX_AGE_MS` old, else unavailable. A
 * 429 or 5xx stops new lookups and pauses the network for
 * `CVE_BREAKER_PAUSE_MS` through the check record (A11). Never throws; the
 * caller writes `writes` with one `setMany`. One `cve` budget line when any
 * lookup ran.
 */
export async function loadCveRecords(
  stored: { records: readonly (string | null)[]; chk: string | null },
  ids: readonly string[],
  now: number,
  deps: CveLoadDeps = {}
): Promise<CveLoad> {
  const served = ids
    .filter((id) => typeof id === "string" && CVE_ID_SHAPE.test(id))
    .slice(0, deps.maxLookups ?? SSVC_MAX_LOOKUPS);
  const states: CveLoad["states"] = {};
  const writes: Record<string, string> = {};
  try {
    const known = new Map<string, StoredCveRecord>();
    const due: string[] = [];
    served.forEach((id, i) => {
      const rec = parseStoredCveRecord(stored.records[i] ?? null);
      if (rec !== null) known.set(id, rec);
      if (rec === null || now - rec.fetchedAt > CVE_RECORD_TTL_MS) due.push(id);
    });

    const chk = parseCheckRecord(stored.chk);
    const paused = chk !== null && now < chk.nextAt;
    const answers = new Map<string, CveAnswer>();
    if (due.length > 0 && !paused) {
      let lookups = 0;
      let failed = 0;
      let bytes = 0;
      let tripped = false;
      let closed = false;
      let next = 0;
      const worker = async (): Promise<void> => {
        for (;;) {
          if (closed || tripped) return;
          const i = next++;
          if (i >= due.length) return;
          lookups++;
          const id = due[i];
          let res: CveFetch;
          try {
            res = await fetchCveRecord(id, deps);
          } catch {
            res = { ok: false, breaker: false };
          }
          if (closed) return;
          if (res.ok) {
            answers.set(id, res.answer);
          } else {
            failed++;
            if (res.breaker) tripped = true;
          }
        }
      };
      const width = Math.max(1, Math.min(deps.concurrency ?? SSVC_CONCURRENCY, due.length));
      await withBudgetLine(
        "cve",
        async () => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          const deadline = new Promise<void>((resolve) => {
            timer = setTimeout(resolve, deps.totalBudgetMs ?? SSVC_TOTAL_BUDGET_MS);
            timer.unref();
          });
          try {
            await Promise.race([Promise.all(Array.from({ length: width }, worker)), deadline]);
          } finally {
            closed = true;
            clearTimeout(timer);
          }
          for (const [id, answer] of answers) {
            const rec: StoredCveRecord = { v: 1, fetchedAt: now, ssvc: answer.ssvc, cvss: answer.cvss };
            const text = JSON.stringify(rec);
            writes[kvCveKey(id)] = text;
            bytes += Buffer.byteLength(text, "utf-8");
          }
          if (tripped) {
            writes[KV_CVE_CHECK_KEY] = serializeCheckRecord({ v: 1, checkedAt: chk?.checkedAt ?? null, nextAt: now + CVE_BREAKER_PAUSE_MS });
          }
        },
        () => ({ n: lookups, bytes, rcW: 0, kvCmd: 0, ok: failed === 0 ? 1 : 0 }),
        deps.emit
      );
    }

    let unavailable = 0;
    for (const id of ids) {
      if (typeof id !== "string" || !CVE_ID_SHAPE.test(id) || Object.hasOwn(states, id)) continue;
      const fresh = answers.get(id);
      const old = known.get(id);
      const usable: CveAnswer | null =
        fresh ?? (old !== undefined && now - old.fetchedAt <= CVE_RECORD_MAX_AGE_MS ? old : null);
      if (usable === null) {
        states[id] = DOWN();
        unavailable++;
      } else {
        states[id] = { ssvc: { ...usable.ssvc }, cvss: { ...usable.cvss } };
      }
    }
    const requested = Object.keys(states).length;
    const status = unavailable === 0 ? "ok" : unavailable === requested ? "unavailable" : "partial";
    return { states, health: { status, requested, unavailable }, writes };
  } catch {
    const all: CveLoad["states"] = {};
    for (const id of ids) if (typeof id === "string" && CVE_ID_SHAPE.test(id)) all[id] = DOWN();
    const n = Object.keys(all).length;
    return { states: all, health: { status: "unavailable", requested: n, unavailable: n }, writes: {} };
  }
}
