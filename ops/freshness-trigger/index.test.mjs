import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "./src/index.mjs";

const TOKEN = "test-token-should-not-leak";
const env = { GITHUB_TOKEN: TOKEN, GITHUB_REPO: "mfkocalar/havadis", WORKFLOW_FILE: "check-freshness.yml" };

function stubFetch(t, status) {
  const mock = t.mock.method(globalThis, "fetch", async () => new Response(null, { status }));
  return mock;
}

test("scheduled makes exactly one POST to the workflow dispatches endpoint with the pinned headers and body", async (t) => {
  const mock = stubFetch(t, 204);
  await worker.scheduled({}, env);
  assert.equal(mock.mock.callCount(), 1);
  const [url, init] = mock.mock.calls[0].arguments;
  assert.equal(url, "https://api.github.com/repos/mfkocalar/havadis/actions/workflows/check-freshness.yml/dispatches");
  assert.equal(init.method, "POST");
  assert.deepEqual(init.headers, {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${TOKEN}`,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "havadis-freshness-trigger",
    "Content-Type": "application/json",
  });
  assert.equal(init.body, '{"ref":"main"}');
});

for (const status of [200, 204]) {
  test(`a ${status} response resolves`, async (t) => {
    stubFetch(t, status);
    await assert.doesNotReject(worker.scheduled({}, env));
  });
}

for (const status of [401, 404, 422, 500]) {
  test(`a ${status} response rejects with the status only, never the token`, async (t) => {
    stubFetch(t, status);
    await assert.rejects(worker.scheduled({}, env), (error) => {
      assert.equal(error.message, `workflow_dispatch failed: ${status}`);
      assert.ok(!error.message.includes(TOKEN));
      return true;
    });
  });
}

test("the worker has a scheduled handler and no fetch handler", () => {
  assert.equal(typeof worker.scheduled, "function");
  assert.equal("fetch" in worker, false);
});
