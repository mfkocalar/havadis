import { test } from "node:test";
import assert from "node:assert/strict";
import { runIngest } from "./runIngest.ts";
import type { FetchOutcome } from "./outcome.ts";
import { makeArticle, makeSource } from "../../../test/fixtures/makeArticle.ts";
import type { SourceConfig } from "../types.ts";

/**
 * runIngest records one structured outcome per enabled source and composes
 * the windowed articles, one Unknown view per source and one integer-only
 * `ingest` line (SRC-10, SRC-14, D-12). Hermetic: fetchFeed is injected.
 */

const NOW = Date.parse("2026-09-23T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const hoursAgo = (h: number) => new Date(NOW - h * HOUR).toISOString();

function okOutcome(articles: ReturnType<typeof makeArticle>[]): FetchOutcome {
  return {
    kind: "ok",
    status: 200,
    articles,
    itemCount: articles.length,
    newestItemAt: null,
    etag: null,
    lastModified: null,
    durationMs: 1,
  };
}

test("one ok, one not-modified, one error and one rejection: windowed articles only, Unknown views in input order, one integer-only line", async () => {
  const sources: SourceConfig[] = ["ok", "same", "bad", "throws"].map((id) =>
    makeSource({ id, sourceType: "news" })
  );
  const fresh = makeArticle({ title: "fresh one", url: "https://fixture.test/fresh-1", publishedAt: hoursAgo(1) });
  const fresh2 = makeArticle({ title: "fresh two", url: "https://fixture.test/fresh-2", publishedAt: hoursAgo(2) });
  const old = makeArticle({ title: "too old", url: "https://fixture.test/old", publishedAt: hoursAgo(500) });
  const error: FetchOutcome = {
    kind: "error",
    reason: "server-error",
    status: 503,
    retryAfterMs: null,
    durationMs: 2,
  };
  const fetchFeed = async (source: SourceConfig): Promise<FetchOutcome> => {
    if (source.id === "ok") return okOutcome([fresh, old, fresh2]);
    if (source.id === "same") return { kind: "not-modified", status: 304, durationMs: 1 };
    if (source.id === "bad") return error;
    throw new Error("simulated rejection with upstream text https://secret.test/x");
  };
  const lines: string[] = [];

  const result = await runIngest(sources, NOW, { fetchFeed, emit: (l) => lines.push(l) });

  assert.deepEqual(result.articles.map((a) => a.title).sort(), ["fresh one", "fresh two"]);
  assert.deepEqual(
    result.views.map((v) => [v.id, v.status]),
    sources.map((s) => [s.id, "unknown"])
  );
  assert.deepEqual(result.counts, { ok: 1, notModified: 1, skipped: 0, error: 2 });
  assert.deepEqual(lines, ['ingest {"ok":1,"notModified":1,"skipped":0,"error":2}']);
  assert.deepEqual(Object.keys(error).sort(), ["durationMs", "kind", "reason", "retryAfterMs", "status"]);
});

test("an emit that throws does not change the result", async () => {
  const sources = [makeSource({ id: "a" })];
  const fetchFeed = async (): Promise<FetchOutcome> => okOutcome([]);
  const result = await runIngest(sources, NOW, {
    fetchFeed,
    emit: () => {
      throw new Error("log sink down");
    },
  });
  assert.deepEqual(result.counts, { ok: 1, notModified: 0, skipped: 0, error: 0 });
  assert.equal(result.views.length, 1);
});
