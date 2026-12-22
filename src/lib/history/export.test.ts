import { test } from "node:test";
import assert from "node:assert/strict";
import { EXPORT_DAYS, exportHistory } from "./export.ts";
import { dayKey } from "./record.ts";
import { NULL_STORE, type HistoryDump, type Store } from "../state/store.ts";

const NOW = Date.parse("2026-12-21T12:00:00.000Z");
const DAY_MS = 86_400_000;
const DUMP: HistoryDump = {
  meta: '{"v":1,"baselineAt":"2026-12-01T00:00:00.000Z"}',
  stories: { AAAAAAAAAAAA: "s1" },
  cves: { "CVE-2099-0001": "c1" },
  events: { "20261221": { id1: "e1" } },
};

function storeWith(dump: (days: readonly string[]) => Promise<HistoryDump | null>): Store {
  return { ...NULL_STORE, history: { ...NULL_STORE.history, dump } };
}

test("exportHistory writes the dump as JSON with the raw stored strings unchanged (HIST-04)", async () => {
  const json = await exportHistory(storeWith(async () => DUMP), NOW);
  assert.deepEqual(JSON.parse(json!), { exportedAt: "2026-12-21T12:00:00.000Z", ...DUMP });
});

test("exportHistory asks for EXPORT_DAYS day keys once, newest first, covering the 91-day TTL", async () => {
  assert.equal(EXPORT_DAYS, 92);
  const asked: (readonly string[])[] = [];
  await exportHistory(storeWith(async (days) => (asked.push(days), DUMP)), NOW);
  assert.equal(asked.length, 1);
  const days = asked[0];
  assert.equal(days.length, EXPORT_DAYS);
  assert.equal(days[0], dayKey(NOW));
  assert.equal(days[EXPORT_DAYS - 1], dayKey(NOW - 91 * DAY_MS));
  assert.equal(new Set(days).size, EXPORT_DAYS);
  assert.deepEqual(days, [...days].sort().reverse());
});

test("exportHistory resolves null when the dump is null, so a caller never writes a partial file (HIST-04)", async () => {
  assert.equal(await exportHistory(storeWith(async () => null), NOW), null);
  assert.equal(await exportHistory(NULL_STORE, NOW), null);
});
