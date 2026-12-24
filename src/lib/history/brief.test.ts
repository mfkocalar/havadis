import { test } from "node:test";
import assert from "node:assert/strict";
import { memoryStore } from "../../../test/fixtures/memoryStore.ts";
import { briefResponse } from "./brief.ts";
import { dayKey, eventId, parseChangeEvent, serializeMeta } from "./record.ts";
import { exportHistory } from "./export.ts";

const now = Date.parse("2026-12-24T12:00Z");
const day = dayKey(now);
const s = "CVE-2099-1234";
const f = "a".repeat(24);
const event = { id: eventId("correction", s, f), t: "correction", s, f, at: now,
  evidence: { version: 1, vendors: ["oracle"], source: "https://example.org/advisory", fields: ["title"] } };

test("brief rejects arbitrary keys before KV and reports missing or corrupt buckets without caching", async () => {
  const mem = memoryStore();
  const get = (d = day, search = "") => briefResponse(d, search, now, { store: mem.store, env: {} });
  assert.equal((await get(day, "?id=1")).status, 400);
  assert.equal((await get("20261220")).status, 404);
  assert.deepEqual(mem.calls, []);
  assert.equal((await get()).status, 503);
  mem.meta.value = serializeMeta(now - 1000);
  assert.equal((await get()).status, 503);
  const bucket = new Map([[event.id, JSON.stringify(event)]]);
  mem.events.set(day, bucket);
  const response = await get();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { day, events: [event] });
  for (const raw of ["bad", JSON.stringify({ ...event, at: now - 86400000 })]) {
    bucket.set("bad", raw);
    const failed = await get();
    assert.equal(failed.status, 503);
    assert.equal(failed.headers.get("Cache-Control"), "no-store");
  }
  bucket.delete("bad");
  mem.fail.read = true;
  assert.equal((await get()).status, 503);
});

test("fixture brief includes vendor-only records, corrections and withdrawals without storage", async () => {
  const env = { HAVADIS_FIXTURE_EDITION: "1", HAVADIS_FIXTURE_LOCAL: "1" };
  const res = await briefResponse(day, "", now, { env });
  const { events } = await res.json();
  for (const t of ["first", "correction", "withdrawn"]) {
    const row = events.find((e: typeof event) => e.t === t);
    assert.deepEqual(parseChangeEvent(JSON.stringify(row))?.evidence?.vendors, ["microsoft", "oracle"]);
  }
});

test("versioned evidence survives raw history export and rejects unsafe values", async () => {
  const { store } = memoryStore();
  const events = { [day]: { [event.id]: JSON.stringify(event) } };
  store.history.dump = async () => ({ meta: serializeMeta(now), events, stories: {}, cves: {} });
  const dump = JSON.parse((await exportHistory(store, now))!);
  assert.deepEqual(parseChangeEvent(dump.events[day][event.id]), event);
  for (const bad of [{ source: "javascript:alert(1)" }, { version: 2 }, { fields: [] }, { vendors: ["unknown-vendor"] }, { action: "x".repeat(401) }]) {
    assert.equal(parseChangeEvent(JSON.stringify({ ...event, evidence: { ...event.evidence, ...bad } })), null);
  }
});
