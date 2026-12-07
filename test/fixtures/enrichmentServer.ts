import http from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { CISA_ADP_ORG_ID } from "../../src/lib/enrichment/config.ts";

/**
 * A hermetic, local-only HTTP fixture used exclusively by the test suite to
 * prove the enrichment fetchers' failure isolation against real sockets
 * (Phase 7, ROADMAP SC2): EPSS bulk-file routes and the KEV routes (Plan 07-04).
 * A sibling of `hostileRedirectServer.ts`, which is deliberately not grown.
 *
 * Binds to `127.0.0.1` only, on an OS-assigned ephemeral port (`0`), so it can
 * never be reached off-host and never collides with another process's port.
 * No file under `src/app`, `src/components`, or non-test `src/lib` may import
 * this module — it exists only for the test process (threat T-01-12
 * convention).
 *
 * Every route returns a REAL HTTP response over a real socket. Routes that
 * repeat (`/slow-body`, `/oversize`) use a timer; every such timer is tracked
 * in `activeTimers`, `unref()`-ed so it can never by itself keep the event
 * loop alive, cleared from the response's own `close` event, and cleared again
 * (for any survivor) inside the exported `close()` handle before
 * `closeAllConnections()` runs.
 *
 * Every request's path plus query is appended to `requests`, so a test can
 * assert the request count and shape.
 *
 * EPSS routes (Phase 26) serve FIRST's daily bulk file: `/epss-current.csv.gz`
 * answers 302 with a relative Location to `/epss_scores-<date>.csv.gz`, query
 * kept, which serves `epssBulkFile` gzipped. The query sets `rows` (total row
 * count), `row=<id>:<score>:<percentile>` (explicit rows, repeatable) and
 * `variant` (`no-comment`, `bad-header`, `truncated`, `bad-row`).
 *
 * KEV routes answer JSON with the real CISA field names (title, catalogVersion,
 * dateReleased, count, vulnerabilities and, per entry, cveID, vendorProject,
 * product, vulnerabilityName, dateAdded, shortDescription, requiredAction,
 * dueDate, knownRansomwareCampaignUse, notes, cwes). They are small on purpose:
 * a test lowers the production floors (`minEntries`, `maxSlimBytes`) through
 * `parseKev` and the loader deps, so the same rejection rules run over a tiny feed.
 *
 * SSVC routes (Phase 7.2) are prefix routes of the shape `/ssvc-MODE/ID`, the
 * ID being the last path segment, as the CVE Program API takes it:
 *   ok         by ID set: SSVC_ACTIVE_IDS, SSVC_POC_IDS and SSVC_NONE_IDS answer a
 *              record with a CISA-ADP container, SSVC_DNE_IDS answer the 404
 *              CVE_RECORD_DNE body, any other ID a published record with no
 *              CISA-ADP container
 *   active     every ID is assessed active (a forced build in Plan 07.2-03)
 *   no-adp     a published record with a CNA container only
 *   dne        404 with the exact CVE_RECORD_DNE body
 *   wrong-404  404 with any other body
 *   hostile    one hostile record variant per ID, chosen by its last digit
 *   malformed  200 with truncated JSON
 *   html       200 text/html
 *   status-500 and 429 (with a retry-after header)
 *   slow       the ok answer after a 30 ms delay (the in-flight bound test)
 *   hang       never answers
 *   drip       headers, then one byte every 50 ms (only a time budget stops it)
 *   oversize   a stream past any byte cap
 *   partial    500 for SSVC_FAIL_IDS, the ok answer for every other ID
 * Every /ssvc- request counts as in flight from its arrival to the close of its
 * response, and `maxInFlight()` reports the peak (Phase 7.2, ENR-06).
 */

export type EpssFileOptions = {
  /** Total data rows; explicit `lines` come first, generated filler (CVE-2000-1000 and up) fills the rest. */
  rows?: number;
  scoreDate?: string;
  /** The comment line; `null` leaves it out. */
  comment?: string | null;
  header?: string;
  /** Explicit data rows, e.g. "CVE-2024-10001,0.91,0.99". */
  lines?: string[];
  /** Drops the gzip trailer, as an interrupted download would. */
  truncate?: boolean;
};

/** FIRST's bulk file shape: a comment line, `cve,epss,percentile`, then rows; gzipped. */
export function epssBulkFile(o: EpssFileOptions = {}): Uint8Array<ArrayBuffer> {
  const date = o.scoreDate ?? "2026-12-06T12:55:00Z";
  const comment = o.comment === undefined ? `#model_version:v2025.03.14,score_date:${date}` : o.comment;
  const lines = o.lines ?? [];
  const filler = Math.max((o.rows ?? 10) - lines.length, 0);
  const out: string[] = [];
  if (comment !== null) out.push(comment);
  out.push(o.header ?? "cve,epss,percentile", ...lines);
  for (let i = 0; i < filler; i++) out.push(`CVE-2000-${1000 + i},0.${String(i % 99_999).padStart(5, "0")},0.1`);
  const gz = gzipSync(Buffer.from(out.join("\n") + "\n"));
  return new Uint8Array(o.truncate ? gz.subarray(0, gz.length - 10) : gz);
}

/** The five CVE IDs `/kev-ok` lists, all valid, in answer order. */
export const KEV_FIXTURE_IDS: readonly string[] = [
  "CVE-2024-20001",
  "CVE-2024-20002",
  "CVE-2024-20003",
  "CVE-2024-20004",
  "CVE-2024-20005",
];

/** The valid-shaped ID that `/kev-hostile` dates in 2099, so `parseKev` must skip it. */
export const KEV_HOSTILE_FUTURE_ID = "CVE-2024-29999";

/** A KEV `dateAdded` between 2024-01-01 and 2026-06-19, derived from the index. */
function kevDate(i: number): string {
  return new Date(Date.UTC(2024, 0, 1) + ((i * 7) % 900) * 86_400_000).toISOString().slice(0, 10);
}

function kevEntry(cveID: string, dateAdded: string, i: number) {
  return {
    cveID,
    vendorProject: "Fixture Vendor",
    product: "Fixture Product",
    vulnerabilityName: "Fixture Product Remote Code Execution Vulnerability",
    dateAdded,
    shortDescription: "A fixture entry that exists only in the test suite.",
    requiredAction: "Apply mitigations per vendor instructions.",
    dueDate: new Date(Date.parse(dateAdded) + 21 * 86_400_000).toISOString().slice(0, 10),
    knownRansomwareCampaignUse: i % 2 === 0 ? "Known" : "Unknown",
    notes: "",
    cwes: ["CWE-79"],
  };
}

/** `n` valid entries with IDs CVE-2024-30000 and up (disjoint from KEV_FIXTURE_IDS and the EPSS fixture IDs). */
function kevGenerated(n: number): unknown[] {
  return Array.from({ length: n }, (_, i) => kevEntry(`CVE-2024-${30_000 + i}`, kevDate(i), i));
}

function kevBody(entries: unknown[], count: number = entries.length): string {
  return JSON.stringify({
    title: "CISA Catalog of Known Exploited Vulnerabilities",
    catalogVersion: "2026.06.30",
    dateReleased: "2026-06-30T15:00:00.000Z",
    count,
    vulnerabilities: entries,
  });
}

/** CVE IDs the `/ssvc-ok` route answers as assessed active, poc and none, and as nonexistent. Disjoint from every other fixture ID set. */
export const SSVC_ACTIVE_IDS: readonly string[] = ["CVE-2024-40001", "CVE-2024-40002", "CVE-2024-40003"];
export const SSVC_POC_IDS: readonly string[] = ["CVE-2024-41001", "CVE-2024-41002", "CVE-2024-41003"];
export const SSVC_NONE_IDS: readonly string[] = ["CVE-2024-42001", "CVE-2024-42002", "CVE-2024-42003"];
export const SSVC_DNE_IDS: readonly string[] = ["CVE-2024-43001", "CVE-2024-43002"];
/** IDs whose `/ssvc-partial` request answers 500; every other ID gets the ok answer. */
export const SSVC_FAIL_IDS: readonly string[] = ["CVE-2024-46001", "CVE-2024-46002"];

/** The CVE Program's own ADP container, present on every real record. */
const CVE_PROGRAM_ADP = {
  providerMetadata: { shortName: "CVE", orgId: "af854a3a-2127-422b-91ae-364da2661108" },
};

type SsvcOptions = unknown[];

function ssvcOptions(exploitation: string): SsvcOptions {
  return [{ Exploitation: exploitation }, { Automatable: "yes" }, { "Technical Impact": "total" }];
}

/** The CISA-ADP container with one ssvc metric, using the real field names. */
function cisaContainer(
  id: string,
  options: SsvcOptions,
  over: { version?: unknown; contentId?: unknown; extraMetrics?: unknown[] } = {}
) {
  return {
    providerMetadata: { orgId: CISA_ADP_ORG_ID, shortName: "CISA-ADP" },
    metrics: [
      {
        other: {
          type: "ssvc",
          content: {
            id: over.contentId ?? id,
            role: "CISA Coordinator",
            version: over.version ?? "2.0.3",
            timestamp: "2024-04-17T04:00:13.543064Z",
            options,
          },
        },
      },
      ...(over.extraMetrics ?? []),
    ],
  };
}

function recordOf(cveId: string, adp: unknown[] | undefined, cnaMetrics?: unknown[]) {
  return {
    dataType: "CVE_RECORD",
    dataVersion: "5.1",
    cveMetadata: { cveId, state: "PUBLISHED" },
    containers: {
      cna: cnaMetrics === undefined ? {} : { metrics: cnaMetrics },
      ...(adp === undefined ? {} : { adp }),
    },
  };
}

/** A CVSS metric entry in the CVE JSON 5.1 shape, e.g. `cvssMetric("cvssV3_1", "3.1", 9.8)`. */
export const cvssMetric = (key: string, version: string, baseScore: unknown): unknown => ({
  format: "CVSS",
  [key]: { version, baseScore, vectorString: "x", baseSeverity: "X" },
});

/** Where a record carries CVSS metrics: the CNA container, the CISA-ADP container, another ADP container. */
export type CvssPlacement = { cna?: unknown[]; cisa?: unknown[]; otherAdp?: unknown[] };

/**
 * A CVE JSON 5.1 record with the real field names: `containers.cna`, and, when
 * `exploitation` is given, an `adp` array holding the CISA-ADP container with
 * one ssvc metric (version 2.0.3, the three options) plus the CVE Program's own
 * ADP container. With `null` the record is a published CVE CISA has not assessed.
 */
export function ssvcRecord(
  id: string,
  exploitation: "none" | "poc" | "active" | null,
  cvss: CvssPlacement = {}
): unknown {
  const other = cvss.otherAdp === undefined ? [] : [{ providerMetadata: { orgId: "other-org" }, metrics: cvss.otherAdp }];
  if (exploitation === null) return recordOf(id, other.length === 0 ? undefined : other, cvss.cna);
  return recordOf(
    id,
    [cisaContainer(id, ssvcOptions(exploitation), { extraMetrics: cvss.cisa }), CVE_PROGRAM_ADP, ...other],
    cvss.cna
  );
}

/** The ten hostile variants of `/ssvc-hostile`, picked by the ID's last digit. Each must be read as unavailable. */
function hostileBody(id: string): string {
  const variant = Number(id.slice(-1));
  const ok = ssvcOptions("active");
  switch (variant) {
    case 0:
      return JSON.stringify(recordOf("CVE-2099-0001", [cisaContainer(id, ok), CVE_PROGRAM_ADP]));
    case 1:
      return JSON.stringify(recordOf(id, [cisaContainer(id, ok), cisaContainer(id, ok)]));
    case 2:
      return JSON.stringify(recordOf(id, [cisaContainer(id, ssvcOptions("widespread"))]));
    case 3: {
      // JSON.parse makes "__proto__" an own property, which JSON.stringify then emits.
      const proto: unknown = JSON.parse('{"__proto__":"none"}');
      return JSON.stringify(recordOf(id, [cisaContainer(id, [...ok, proto])]));
    }
    case 4:
      return JSON.stringify(recordOf(id, [cisaContainer(id, ok, { version: "3.0.0" })]));
    case 5:
      return JSON.stringify(recordOf(id, [cisaContainer(id, [...ok, { Exploitation: "none" }])]));
    case 6:
      return JSON.stringify(recordOf(id, [cisaContainer(id, [...ok, { Extra: "x" }])]));
    case 7:
      return JSON.stringify(
        recordOf(id, [cisaContainer(id, [{ Exploitation: 1 }, { Automatable: "yes" }, { "Technical Impact": "total" }])])
      );
    case 8:
      return JSON.stringify(recordOf(id, [cisaContainer(id, ok, { contentId: "CVE-2099-0002" })]));
    default: {
      const container = cisaContainer(id, ok);
      container.metrics = [];
      return JSON.stringify(recordOf(id, [container]));
    }
  }
}

const SSVC_DNE_BODY = '{"error":"CVE_RECORD_DNE","message":"The cve record for the cve id does not exist."}';

/** The answer of one `/ssvc-MODE/ID` request, or null for an unknown mode. */
function ssvcAnswer(
  mode: string,
  id: string
): { status: number; body: string; contentType?: string; headers?: Record<string, string> } | null {
  const json = (v: unknown) => ({ status: 200, body: JSON.stringify(v) });
  switch (mode) {
    case "ok":
      if (SSVC_ACTIVE_IDS.includes(id)) return json(ssvcRecord(id, "active"));
      if (SSVC_POC_IDS.includes(id)) return json(ssvcRecord(id, "poc"));
      if (SSVC_NONE_IDS.includes(id)) return json(ssvcRecord(id, "none"));
      if (SSVC_DNE_IDS.includes(id)) return { status: 404, body: SSVC_DNE_BODY };
      return json(ssvcRecord(id, null));
    case "active":
      return json(ssvcRecord(id, "active"));
    case "no-adp":
      return json(ssvcRecord(id, null));
    case "dne":
      return { status: 404, body: SSVC_DNE_BODY };
    case "wrong-404":
      return { status: 404, body: '{"error":"NOT_FOUND"}' };
    case "hostile":
      return { status: 200, body: hostileBody(id) };
    case "malformed":
      return { status: 200, body: '{"dataType":"CVE_RECORD","cveMetadata":{"cveId":' };
    case "html":
      return {
        status: 200,
        body: "<!doctype html><html><body><h1>Service notice</h1></body></html>",
        contentType: "text/html; charset=utf-8",
      };
    case "status-500":
      return { status: 500, body: '{"error":"INTERNAL_SERVER_ERROR"}' };
    case "429":
      return { status: 429, body: '{"error":"RATE_LIMITED"}', headers: { "retry-after": "30" } };
    default:
      return null;
  }
}

export type EnrichmentServer = {
  /** e.g. "http://127.0.0.1:54321" — no trailing slash. */
  baseUrl: string;
  /** Every request's path plus query, in arrival order. */
  requests: string[];
  /** The most /ssvc- requests that were in flight at once since the server started. */
  maxInFlight: () => number;
  /** Closes the server and force-drops any still-open sockets. */
  close: () => Promise<void>;
};

function sendJson(res: http.ServerResponse, status: number, body: string): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(body);
}

export async function startEnrichmentServer(): Promise<EnrichmentServer> {
  const activeTimers = new Set<NodeJS.Timeout>();
  const requests: string[] = [];
  let inFlight = 0;
  let peakInFlight = 0;

  const track = (res: http.ServerResponse, timer: NodeJS.Timeout) => {
    timer.unref();
    activeTimers.add(timer);
    res.on("close", () => {
      clearInterval(timer);
      activeTimers.delete(timer);
    });
  };

  const server = http.createServer((req, res) => {
    requests.push(req.url ?? "/");
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "placeholder"}`);

    const ssvcRoute = url.pathname.match(/^\/ssvc-([a-z0-9-]+)\/([^/]+)$/);
    if (ssvcRoute !== null) {
      inFlight++;
      peakInFlight = Math.max(peakInFlight, inFlight);
      res.on("close", () => {
        inFlight--;
      });
      const mode = ssvcRoute[1];
      const id = ssvcRoute[2];
      const send = (answer: NonNullable<ReturnType<typeof ssvcAnswer>>) => {
        res.writeHead(answer.status, {
          "Content-Type": answer.contentType ?? "application/json; charset=utf-8",
          ...(answer.headers ?? {}),
        });
        res.end(answer.body);
      };
      switch (mode) {
        case "slow": {
          const ok = ssvcAnswer("ok", id);
          if (ok === null) return;
          track(
            res,
            setTimeout(() => send(ok), 30)
          );
          return;
        }
        case "hang":
          // Never answers: only the lookup's own timeout or the total budget ends the wait.
          return;
        case "drip":
          res.writeHead(200, { "Content-Type": "application/json" });
          res.write('{"dataType":');
          track(
            res,
            setInterval(() => {
              res.write(" ");
            }, 50)
          );
          return;
        case "oversize": {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.write('{"dataType":"CVE_RECORD","x":[');
          const chunk = `"${"x".repeat(65_534)}",`;
          let sent = 0;
          track(
            res,
            setInterval(() => {
              res.write(chunk);
              sent += chunk.length;
              if (sent > 8 * 1024 * 1024) res.end();
            }, 2)
          );
          return;
        }
        case "partial": {
          const answer = SSVC_FAIL_IDS.includes(id)
            ? ssvcAnswer("status-500", id)
            : ssvcAnswer("ok", id);
          if (answer !== null) send(answer);
          return;
        }
        default: {
          const answer = ssvcAnswer(mode, id);
          if (answer === null) {
            res.writeHead(404);
            res.end();
            return;
          }
          send(answer);
          return;
        }
      }
    }

    const epssFile = url.pathname.match(/^\/epss_scores-(\d{4}-\d{2}-\d{2})\.csv\.gz$/);
    if (epssFile !== null) {
      const variant = url.searchParams.get("variant");
      const rows = url.searchParams.get("rows");
      const gz = epssBulkFile({
        scoreDate: `${epssFile[1]}T12:55:00Z`,
        rows: rows === null ? undefined : Number(rows),
        comment: variant === "no-comment" ? null : undefined,
        header: variant === "bad-header" ? "cve,score,percentile" : undefined,
        truncate: variant === "truncated",
        lines: [
          ...url.searchParams.getAll("row").map((r) => r.split(":").join(",")),
          ...(variant === "bad-row" ? ["CVE-2000-1,0.5"] : []),
        ],
      });
      res.writeHead(200, { "Content-Type": "application/gzip" });
      res.end(gz);
      return;
    }

    switch (url.pathname) {
      case "/epss-current.csv.gz": {
        res.writeHead(302, { Location: `/epss_scores-2026-12-06.csv.gz${url.search}` });
        res.end();
        return;
      }

      case "/kev-ok": {
        const entries = KEV_FIXTURE_IDS.map((id, i) => kevEntry(id, kevDate(i), i));
        sendJson(res, 200, kevBody(entries));
        return;
      }

      case "/kev-collapse": {
        // A feed that shrank to 3 valid entries: below any sane floor.
        sendJson(res, 200, kevBody(kevGenerated(3)));
        return;
      }

      case "/kev-drift": {
        // 100 entries, 5 with a malformed cveID: schema drift past the 1 percent limit.
        const entries = kevGenerated(100).map((e, i) =>
          i % 20 === 0 ? { ...(e as object), cveID: `NOT-A-CVE-${i}` } : e
        );
        sendJson(res, 200, kevBody(entries));
        return;
      }

      case "/kev-count-mismatch": {
        // `count` claims one more entry than the array carries.
        const entries = kevGenerated(50);
        sendJson(res, 200, kevBody(entries, entries.length + 1));
        return;
      }

      case "/kev-big": {
        // 200 valid entries: fine for the default cap, over a tiny slim-map cap.
        sendJson(res, 200, kevBody(kevGenerated(200)));
        return;
      }

      case "/kev-hostile": {
        // 199 valid entries among 201: a "__proto__" cveID and a valid-shaped ID
        // dated 2099 are the only bad ones (2 of 201, under the 1 percent limit).
        const entries = kevGenerated(199);
        entries.push(kevEntry("__proto__", "2025-01-01", 0));
        entries.push(kevEntry(KEV_HOSTILE_FUTURE_ID, "2099-01-01", 1));
        sendJson(res, 200, kevBody(entries, 201));
        return;
      }

      case "/hang": {
        // Never responds and never ends the connection: proves the per-batch
        // time budget fires.
        return;
      }

      case "/slow-body": {
        // Headers arrive instantly, then one byte drips every ~50 ms forever:
        // the size cap can never rescue this case, only the time budget can.
        res.writeHead(200, { "Content-Type": "application/json" });
        res.write('{"status":');
        track(
          res,
          setInterval(() => {
            res.write(" ");
          }, 50)
        );
        return;
      }

      case "/oversize": {
        // A JSON-looking stream far past 1 MiB (it stops itself at 8 MiB), so
        // only the byte cap can stop it.
        res.writeHead(200, { "Content-Type": "application/json" });
        res.write('{"status":"OK","data":[');
        const chunk = `"${"x".repeat(65_534)}",`;
        let sent = 0;
        track(
          res,
          setInterval(() => {
            res.write(chunk);
            sent += chunk.length;
            if (sent > 8 * 1024 * 1024) res.end();
          }, 2)
        );
        return;
      }

      case "/status-500": {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end('{"status":"error"}');
        return;
      }

      case "/malformed": {
        // A 200 whose body is not JSON.
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end('{"status":"OK","total":');
        return;
      }

      case "/html": {
        // A 200 HTML page, as a captive portal or an error page would send.
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end("<!doctype html><html><body><h1>Service notice</h1></body></html>");
        return;
      }

      default: {
        res.writeHead(404);
        res.end();
        return;
      }
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    requests,
    maxInFlight: () => peakInFlight,
    close: () =>
      new Promise<void>((resolve) => {
        for (const timer of activeTimers) {
          clearInterval(timer);
        }
        activeTimers.clear();
        // Forcibly drops the /hang, /slow-body and /oversize sockets, so
        // teardown can never block on a connection designed to never end.
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
