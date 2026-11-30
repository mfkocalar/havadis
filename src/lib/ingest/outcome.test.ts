import { test } from "node:test";
import assert from "node:assert/strict";
import {
  RETRY_AFTER_CAP_MS,
  classifyStatus,
  cleanValidator,
  formatIngestLine,
  parseRetryAfter,
} from "./outcome.ts";

/** Table tests for the pure outcome helpers (SRC-10, SRC-12, T-23-13, T-23-15, T-23-16). */

const NOW = Date.parse("2026-09-23T12:00:00.000Z");

test("classifyStatus: one step either side of every boundary", () => {
  const table: Array<[number, string]> = [
    [429, "rate-limited"],
    [428, "other"],
    [430, "other"],
    [404, "not-found"],
    [410, "not-found"],
    [403, "other"],
    [405, "other"],
    [409, "other"],
    [411, "other"],
    [499, "other"],
    [500, "server-error"],
    [503, "server-error"],
    [599, "server-error"],
    [600, "other"],
    [399, "other"],
    [400, "other"],
    [401, "other"],
  ];
  for (const [status, reason] of table) assert.equal(classifyStatus(status), reason, String(status));
});

test("parseRetryAfter: delta-seconds convert to milliseconds exactly", () => {
  assert.equal(parseRetryAfter("120", NOW), 120_000);
  assert.equal(parseRetryAfter("0", NOW), 0);
  assert.equal(parseRetryAfter("1", NOW), 1_000);
});

test("parseRetryAfter: negative, unparseable, empty and missing values are ignored", () => {
  for (const bad of ["-5", "abc", "", "1.5", "12abc", null]) {
    assert.equal(parseRetryAfter(bad, NOW), null, String(bad));
  }
});

test("parseRetryAfter: an HTTP-date is measured against the injected now; a past date is ignored", () => {
  assert.equal(parseRetryAfter(new Date(NOW + 90_000).toUTCString(), NOW), 90_000);
  assert.equal(parseRetryAfter(new Date(NOW - 90_000).toUTCString(), NOW), null);
});

test("parseRetryAfter: clamps to 12 h", () => {
  assert.equal(RETRY_AFTER_CAP_MS, 12 * 60 * 60 * 1000);
  assert.equal(parseRetryAfter("100000", NOW), RETRY_AFTER_CAP_MS);
  assert.equal(parseRetryAfter(new Date(NOW + 48 * 60 * 60 * 1000).toUTCString(), NOW), RETRY_AFTER_CAP_MS);
  assert.equal(parseRetryAfter("43200", NOW), RETRY_AFTER_CAP_MS);
  assert.equal(parseRetryAfter("43199", NOW), 43_199_000);
});

test("cleanValidator: printable ASCII of 1 to 256 characters is kept verbatim", () => {
  assert.equal(cleanValidator('W/"abc"'), 'W/"abc"');
  assert.equal(cleanValidator("a".repeat(256)), "a".repeat(256));
  assert.equal(cleanValidator(" "), " ");
});

test("cleanValidator: empty, over-long, control and non-ASCII values are rejected", () => {
  assert.equal(cleanValidator(null), null);
  assert.equal(cleanValidator(""), null);
  assert.equal(cleanValidator("a".repeat(257)), null);
  assert.equal(cleanValidator("ab\u0000c"), null);
  assert.equal(cleanValidator("ab\u001fc"), null);
  assert.equal(cleanValidator("ab\u007fc"), null);
  assert.equal(cleanValidator("abéc"), null);
  assert.equal(cleanValidator("ab c"), null);
});

test("formatIngestLine: fixed prefix, exact key order, integers only", () => {
  assert.equal(
    formatIngestLine({ ok: 12, notModified: 3, skipped: 0, error: 1 }),
    'ingest {"ok":12,"notModified":3,"skipped":0,"error":1}'
  );
});
