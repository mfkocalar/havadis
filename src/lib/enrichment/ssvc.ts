import type { CacheableSsvcState, SsvcState } from "../types.ts";
import { CISA_ADP_ORG_ID, SSVC_RECORD_URL_BASE } from "./config.ts";

/**
 * The CISA SSVC reader for one CVE Program record (ENR-06, ENR-07). Plain
 * TypeScript, no React import, never reads the clock. The request, the pool and
 * the KV records live in `cveRecord.ts`, which reuses this parser unchanged.
 *
 * The dangerous part of this file is the meaning of absence. Only a record that
 * passes every rule in `parseSsvcRecord` becomes `assessed`; a record with no
 * CISA-ADP container is `not-assessed`; every other shape is `unavailable`.
 * No code path yields exploitation `none` except the literal validated value
 * `none`.
 */

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Own-property read, so an inherited or polluted key can never answer. */
const own = (o: Record<string, unknown>, key: string): unknown =>
  Object.hasOwn(o, key) ? o[key] : undefined;

const SSVC_VERSION = /^2\.\d+\.\d+$/;

/**
 * The URL of one CVE Program record: base, a slash and the ID, byte-identical
 * across regenerations. Phase 10 CVE-03 builds the same URL from this helper.
 */
export function cveRecordUrl(id: string, base: string = SSVC_RECORD_URL_BASE): string {
  return `${base}/${id}`;
}

/**
 * The entire trust boundary for upstream text. `cveMetadata.cveId` and the SSVC
 * `content.id` must equal the requested `id`; exactly one CISA-ADP container
 * (by org id), exactly one `ssvc` metric of version major 2, and exactly the
 * three options Exploitation, Automatable and Technical Impact, each once with
 * an allowed value. No `adp` array, or no CISA container in it, is
 * `not-assessed`. Every other shape is `unavailable`. The result is a fresh
 * object literal of copied scalars; upstream objects are never spread or
 * indexed by an upstream key. The timestamp is neither parsed nor compared.
 */
export function parseSsvcRecord(json: unknown, id: string): SsvcState {
  const unavailable = (): SsvcState => ({ state: "unavailable" });
  if (!isObj(json)) return unavailable();
  const meta = own(json, "cveMetadata");
  if (!isObj(meta) || own(meta, "cveId") !== id) return unavailable();
  const containers = own(json, "containers");
  if (!isObj(containers)) return unavailable();
  const adp = own(containers, "adp");
  if (adp === undefined) return { state: "not-assessed" };
  if (!Array.isArray(adp)) return unavailable();

  const cisa = adp.filter((c: unknown) => {
    if (!isObj(c)) return false;
    const pm = own(c, "providerMetadata");
    return isObj(pm) && own(pm, "orgId") === CISA_ADP_ORG_ID;
  });
  if (cisa.length === 0) return { state: "not-assessed" };
  if (cisa.length !== 1) return unavailable();
  const container = cisa[0] as Record<string, unknown>;
  const metrics = own(container, "metrics");
  if (!Array.isArray(metrics)) return unavailable();

  const ssvcContents: unknown[] = [];
  for (const m of metrics) {
    if (!isObj(m)) continue;
    const other = own(m, "other");
    if (isObj(other) && own(other, "type") === "ssvc") ssvcContents.push(own(other, "content"));
  }
  if (ssvcContents.length !== 1) return unavailable();
  const content = ssvcContents[0];
  if (!isObj(content)) return unavailable();
  if (own(content, "id") !== id) return unavailable();
  const version = own(content, "version");
  if (typeof version !== "string" || !SSVC_VERSION.test(version)) return unavailable();
  const options = own(content, "options");
  if (!Array.isArray(options)) return unavailable();

  // Null-prototype accumulator: an upstream "__proto__" key becomes a plain
  // own property here and can never reach Object.prototype.
  const seen: Record<string, string> = Object.create(null);
  for (const o of options) {
    if (!isObj(o)) return unavailable();
    const keys = Object.keys(o);
    if (keys.length !== 1) return unavailable();
    const key = keys[0];
    const value = o[key];
    if (typeof value !== "string") return unavailable();
    if (Object.hasOwn(seen, key)) return unavailable();
    seen[key] = value;
  }
  if (Object.keys(seen).length !== 3) return unavailable();
  const exploitation = Object.hasOwn(seen, "Exploitation") ? seen["Exploitation"] : undefined;
  const automatable = Object.hasOwn(seen, "Automatable") ? seen["Automatable"] : undefined;
  const impact = Object.hasOwn(seen, "Technical Impact") ? seen["Technical Impact"] : undefined;
  if (!(exploitation === "none" || exploitation === "poc" || exploitation === "active")) {
    return unavailable();
  }
  if (!(automatable === "yes" || automatable === "no")) return unavailable();
  if (!(impact === "partial" || impact === "total")) return unavailable();
  return {
    state: "assessed",
    exploitation,
    automatable,
    technicalImpact: impact,
  };
}

/**
 * True only for a state that may live in the shared cache: `not-assessed`, or an
 * `assessed` object whose three fields hold allowed values. Applied to every
 * value read back from the cache, since cached values pass a JSON round trip.
 */
export function isCacheableSsvc(v: unknown): v is CacheableSsvcState {
  if (!isObj(v)) return false;
  const state = own(v, "state");
  if (state === "not-assessed") return true;
  if (state !== "assessed") return false;
  const e = own(v, "exploitation");
  const a = own(v, "automatable");
  const t = own(v, "technicalImpact");
  return (
    (e === "none" || e === "poc" || e === "active") &&
    (a === "yes" || a === "no") &&
    (t === "partial" || t === "total")
  );
}

/**
 * True for the CVE Program API's answer for a nonexistent ID: a non-array
 * object whose own `error` field is exactly `CVE_RECORD_DNE`. Any other 404
 * body (a proxy page, a path or API-version drift) is not this.
 */
export function isDneBody(json: unknown): boolean {
  return isObj(json) && own(json, "error") === "CVE_RECORD_DNE";
}
