import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { fetchFeed } from "./fetchSource.ts";
import { makeSource } from "../../../test/fixtures/makeArticle.ts";

/**
 * Hermetic outcome tests for `fetchFeed` (SRC-10, SRC-12, T-23-13 to T-23-16).
 * No network: a mocked global fetch serves every response.
 */

const NOW = Date.parse("2026-10-04T12:00:00.000Z");
const source = makeSource({ id: "fx", url: "https://fixture.test/feed.xml" });

const RSS = (items: string) =>
  `<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>${items}</channel></rss>`;
const ITEM = (n: number, pub: string) =>
  `<item><title>Item ${n}</title><link>https://fixture.test/a${n}</link><pubDate>${pub}</pubDate></item>`;
const TWO_ITEMS = RSS(
  ITEM(1, "Sun, 04 Oct 2026 10:00:00 GMT") + ITEM(2, "Sun, 04 Oct 2026 08:00:00 GMT")
);

type Seen = { headers: Record<string, string> };

async function withFetch<T>(
  respond: (init: RequestInit) => Response | Promise<Response>,
  run: (seen: Seen[]) => Promise<T>
): Promise<T> {
  const seen: Seen[] = [];
  const fetchMock = mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit = {}) => {
    seen.push({ headers: { ...(init.headers as Record<string, string>) } });
    return respond(init);
  });
  try {
    return await run(seen);
  } finally {
    fetchMock.mock.restore();
  }
}

const xml = (body: string, headers: Record<string, string> = {}) =>
  new Response(body, { status: 200, headers: { "content-type": "application/rss+xml", ...headers } });

test("a 200 feed with ETag and Last-Modified is ok and carries both validators", async () => {
  await withFetch(
    () => xml(TWO_ITEMS, { etag: 'W/"abc"', "last-modified": "Sun, 04 Oct 2026 10:00:00 GMT" }),
    async () => {
      const out = await fetchFeed(source, null, NOW);
      assert.equal(out.kind, "ok");
      if (out.kind !== "ok") return;
      assert.equal(out.status, 200);
      assert.equal(out.itemCount, 2);
      assert.equal(out.articles.length, 2);
      assert.equal(out.newestItemAt, Date.parse("2026-10-04T10:00:00.000Z"));
      assert.equal(out.etag, 'W/"abc"');
      assert.equal(out.lastModified, "Sun, 04 Oct 2026 10:00:00 GMT");
      assert.ok(Number.isInteger(out.durationMs));
    }
  );
});

test("a 200 feed with no items is ok with itemCount 0 and newestItemAt null", async () => {
  await withFetch(
    () => xml(RSS("")),
    async () => {
      const out = await fetchFeed(source, null, NOW);
      assert.equal(out.kind, "ok");
      if (out.kind !== "ok") return;
      assert.equal(out.itemCount, 0);
      assert.equal(out.newestItemAt, null);
    }
  );
});

const NO_LINK = (n: number) =>
  `<item><title>No link ${n}</title><pubDate>Sun, 04 Oct 2026 09:00:00 GMT</pubDate></item>`;

test("a 200 feed whose items all fail normalisation is invalid-feed with the 200 status (WR-02)", async () => {
  await withFetch(
    () => xml(RSS(NO_LINK(1) + NO_LINK(2))),
    async () => {
      const out = await fetchFeed(source, null, NOW);
      assert.equal(out.kind, "error");
      if (out.kind !== "error") return;
      assert.equal(out.reason, "invalid-feed");
      assert.equal(out.status, 200);
    }
  );
});

test("a 200 feed that drops some items but keeps one stays ok with that one article", async () => {
  await withFetch(
    () => xml(RSS(ITEM(1, "Sun, 04 Oct 2026 10:00:00 GMT") + NO_LINK(2))),
    async () => {
      const out = await fetchFeed(source, null, NOW);
      assert.equal(out.kind, "ok");
      if (out.kind !== "ok") return;
      assert.equal(out.articles.length, 1);
    }
  );
});

test("an empty body is invalid-feed", async () => {
  await withFetch(
    () => xml(""),
    async () => {
      const out = await fetchFeed(source, null, NOW);
      assert.equal(out.kind, "error");
      if (out.kind === "error") assert.equal(out.reason, "invalid-feed");
    }
  );
});

test("a 200 text/html challenge page is invalid-feed and plants no validator", async () => {
  await withFetch(
    () =>
      new Response("<html>Just a moment...</html>", {
        status: 200,
        headers: { "content-type": "text/html", etag: '"planted"' },
      }),
    async () => {
      const out = await fetchFeed(source, null, NOW);
      assert.equal(out.kind, "error");
      if (out.kind !== "error") return;
      assert.equal(out.reason, "invalid-feed");
      assert.equal(out.status, 200);
      assert.ok(!("etag" in out), "an error outcome carries no validator");
    }
  );
});

test("a valid RSS body labelled text/html is ok for allowContentType html (the Krebs path)", async () => {
  const htmlSource = makeSource({ id: "fx", url: "https://fixture.test/feed.xml", allowContentType: "html" });
  await withFetch(
    () => xml(TWO_ITEMS, { "content-type": "text/html; charset=utf-8" }),
    async () => {
      const out = await fetchFeed(htmlSource, null, NOW);
      assert.equal(out.kind, "ok");
      if (out.kind === "ok") assert.equal(out.articles.length, 2);
    }
  );
});

test("the same text/html body without an opt-in is invalid-feed", async () => {
  await withFetch(
    () => xml(TWO_ITEMS, { "content-type": "text/html; charset=utf-8" }),
    async () => {
      const out = await fetchFeed(source, null, NOW);
      assert.equal(out.kind, "error");
      if (out.kind === "error") assert.equal(out.reason, "invalid-feed");
    }
  );
});

const ATOM =
  '<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>t</title><entry><title>Entry 1</title>' +
  '<link href="https://fixture.test/a1"/><id>urn:a1</id><updated>2026-10-04T10:00:00Z</updated></entry></feed>';
const octetSource = makeSource({ id: "fx", url: "https://fixture.test/feed.xml", allowContentType: "octet-stream" });

test("a valid Atom body labelled binary/octet-stream is invalid-feed without an opt-in", async () => {
  await withFetch(
    () => xml(ATOM, { "content-type": "binary/octet-stream" }),
    async () => {
      const out = await fetchFeed(source, null, NOW);
      assert.equal(out.kind, "error");
      if (out.kind === "error") assert.equal(out.reason, "invalid-feed");
    }
  );
});

test("the same body is ok for allowContentType octet-stream (Siemens ProductCERT)", async () => {
  await withFetch(
    () => xml(ATOM, { "content-type": "binary/octet-stream" }),
    async () => {
      const out = await fetchFeed(octetSource, null, NOW);
      assert.equal(out.kind, "ok");
      if (out.kind === "ok") assert.equal(out.articles.length, 1);
    }
  );
});

test("application/octet-stream is ok for allowContentType octet-stream", async () => {
  await withFetch(
    () => xml(ATOM, { "content-type": "application/octet-stream" }),
    async () => {
      const out = await fetchFeed(octetSource, null, NOW);
      assert.equal(out.kind, "ok");
    }
  );
});

test("an HTML challenge body labelled binary/octet-stream is invalid-feed and plants no validator", async () => {
  await withFetch(
    () => xml("<html>Just a moment...</html>", { "content-type": "binary/octet-stream", etag: '"planted"' }),
    async () => {
      const out = await fetchFeed(octetSource, null, NOW);
      assert.equal(out.kind, "error");
      if (out.kind !== "error") return;
      assert.equal(out.reason, "invalid-feed");
      assert.equal(out.status, 200);
      assert.ok(!("etag" in out), "an error outcome carries no validator");
    }
  );
});

test("one value admits exactly one extra family: text/html is invalid-feed for octet-stream", async () => {
  await withFetch(
    () => xml(TWO_ITEMS, { "content-type": "text/html" }),
    async () => {
      const out = await fetchFeed(octetSource, null, NOW);
      assert.equal(out.kind, "error");
      if (out.kind === "error") assert.equal(out.reason, "invalid-feed");
    }
  );
});

test("an unparseable 200 xml body is invalid-feed and plants no validator", async () => {
  await withFetch(
    () => xml("<rss><channel><title>broken", { etag: '"planted"' }),
    async () => {
      const out = await fetchFeed(source, null, NOW);
      assert.equal(out.kind, "error");
      if (out.kind === "error") assert.equal(out.reason, "invalid-feed");
    }
  );
});

test("a validator that is not printable ASCII of at most 256 characters is dropped, the feed still succeeds", async () => {
  await withFetch(
    () => xml(TWO_ITEMS, { etag: `"${"a".repeat(260)}"` }),
    async () => {
      const out = await fetchFeed(source, null, NOW);
      assert.equal(out.kind, "ok");
      if (out.kind === "ok") {
        assert.equal(out.etag, null);
        assert.equal(out.lastModified, null);
      }
    }
  );
});

test("validators passed in go out verbatim as If-None-Match and If-Modified-Since", async () => {
  await withFetch(
    () => xml(TWO_ITEMS),
    async (seen) => {
      await fetchFeed(source, { etag: 'W/"abc"', lastModified: "Sun, 04 Oct 2026 10:00:00 GMT" }, NOW);
      assert.equal(seen[0].headers["If-None-Match"], 'W/"abc"');
      assert.equal(seen[0].headers["If-Modified-Since"], "Sun, 04 Oct 2026 10:00:00 GMT");
    }
  );
});

test("a missing validator sends no header, and no validators sends neither", async () => {
  await withFetch(
    () => xml(TWO_ITEMS),
    async (seen) => {
      await fetchFeed(source, { etag: null, lastModified: "Sun, 04 Oct 2026 10:00:00 GMT" }, NOW);
      await fetchFeed(source, null, NOW);
      assert.equal(seen[0].headers["If-None-Match"], undefined);
      assert.equal(seen[0].headers["If-Modified-Since"], "Sun, 04 Oct 2026 10:00:00 GMT");
      assert.equal(seen[1].headers["If-None-Match"], undefined);
      assert.equal(seen[1].headers["If-Modified-Since"], undefined);
    }
  );
});

test("a 304 is not-modified, makes one request and cancels its body", async () => {
  let cancelled = false;
  let calls = 0;
  const res = {
    status: 304,
    ok: false,
    headers: new Headers(),
    body: {
      cancel: () => {
        cancelled = true;
        return Promise.resolve();
      },
    },
  } as unknown as Response;
  await withFetch(
    () => {
      calls++;
      return res;
    },
    async () => {
      const out = await fetchFeed(source, { etag: '"v1"', lastModified: null }, NOW);
      assert.equal(out.kind, "not-modified");
      if (out.kind === "not-modified") {
        assert.equal(out.status, 304);
        assert.ok(Number.isInteger(out.durationMs));
      }
      assert.equal(calls, 1);
      assert.ok(cancelled, "the 304 body is cancelled");
    }
  );
});

test("429 with Retry-After 120 is rate-limited with retryAfterMs 120000", async () => {
  await withFetch(
    () => new Response("slow down", { status: 429, headers: { "retry-after": "120" } }),
    async () => {
      const out = await fetchFeed(source, null, NOW);
      assert.deepEqual(
        { ...out, durationMs: 0 },
        { kind: "error", reason: "rate-limited", status: 429, retryAfterMs: 120_000, durationMs: 0 }
      );
    }
  );
});

test("503 with an HTTP-date Retry-After is server-error with the ms measured against now", async () => {
  await withFetch(
    () =>
      new Response("down for maintenance at https://secret.test", {
        status: 503,
        headers: { "retry-after": new Date(NOW + 90_000).toUTCString() },
      }),
    async () => {
      const out = await fetchFeed(source, null, NOW);
      assert.equal(out.kind, "error");
      if (out.kind !== "error") return;
      assert.equal(out.reason, "server-error");
      assert.equal(out.retryAfterMs, 90_000);
      assert.ok(!JSON.stringify(out).includes("secret"), "no upstream text in an outcome");
    }
  );
});

test("410 is not-found and ignores Retry-After; 403 is other", async () => {
  await withFetch(
    () => new Response("gone", { status: 410, headers: { "retry-after": "60" } }),
    async () => {
      const out = await fetchFeed(source, null, NOW);
      assert.equal(out.kind, "error");
      if (out.kind === "error") {
        assert.equal(out.reason, "not-found");
        assert.equal(out.status, 410);
        assert.equal(out.retryAfterMs, null);
      }
    }
  );
  await withFetch(
    () => new Response("no", { status: 403 }),
    async () => {
      const out = await fetchFeed(source, null, NOW);
      assert.equal(out.kind === "error" && out.reason, "other");
    }
  );
});

test("a hostile Retry-After is clamped to 12 hours", async () => {
  await withFetch(
    () => new Response("", { status: 429, headers: { "retry-after": "99999999" } }),
    async () => {
      const out = await fetchFeed(source, null, NOW);
      assert.equal(out.kind === "error" && out.retryAfterMs, 12 * 60 * 60 * 1000);
    }
  );
});

test("a fetch aborted by the per-source budget is timeout with status null", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    await withFetch(
      (init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("aborted with upstream text")));
        }),
      async () => {
        const pending = fetchFeed(source, null, NOW);
        await new Promise((r) => setImmediate(r));
        mock.timers.tick(8_000);
        const out = await pending;
        assert.equal(out.kind, "error");
        if (out.kind !== "error") return;
        assert.equal(out.reason, "timeout");
        assert.equal(out.status, null);
        assert.equal(out.retryAfterMs, null);
        assert.deepEqual(Object.keys(out).sort(), ["durationMs", "kind", "reason", "retryAfterMs", "status"]);
      }
    );
  } finally {
    mock.timers.reset();
  }
});

test("any other throw (DNS, TLS, rejected redirect) is other with status null", async () => {
  await withFetch(
    () => {
      throw new Error("getaddrinfo ENOTFOUND fixture.test");
    },
    async () => {
      const out = await fetchFeed(source, null, NOW);
      assert.equal(out.kind, "error");
      if (out.kind === "error") {
        assert.equal(out.reason, "other");
        assert.equal(out.status, null);
        assert.ok(!JSON.stringify(out).includes("ENOTFOUND"));
      }
    }
  );
});
