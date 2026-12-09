import { test } from "node:test";
import assert from "node:assert/strict";
import { LOOKBACK_HOURS } from "./config/sourceTypes.ts";
import { lookbackSentence } from "./lookback.ts";

const all = (n: number) => ({ cert: n, government: n, vendor: n, news: n, research: n, advisory: n });

test("today's config reads as two windows, news and research short, the rest long", () => {
  assert.equal(
    lookbackSentence(),
    "Havadis shows news and research from the last 24 hours, and advisories and notices from CERTs, governments and vendors from the last 72 hours.",
  );
});

test("one shared value collapses to a single window", () => {
  assert.equal(lookbackSentence(all(48)), "Havadis shows stories from the last 48 hours.");
});

test("the two numbers come from the config, not the copy", () => {
  assert.equal(
    lookbackSentence({ ...all(96), news: 12, research: 12 }),
    "Havadis shows news and research from the last 12 hours, and advisories and notices from CERTs, governments and vendors from the last 96 hours.",
  );
});

// Pins the grouping the sentence assumes; a config change that breaks it must fail here, not ship wrong copy (D-29).
test("news and research share the minimum, the other four types share the maximum", () => {
  const values = Object.values(LOOKBACK_HOURS);
  const [min, max] = [Math.min(...values), Math.max(...values)];
  assert.equal(LOOKBACK_HOURS.news, min);
  assert.equal(LOOKBACK_HOURS.research, min);
  for (const t of ["cert", "government", "vendor", "advisory"] as const) assert.equal(LOOKBACK_HOURS[t], max);
});
