import { readCollector } from "../../src/lib/ingest/collectorReader.ts";
import { composeFrontPage } from "../../src/lib/pipeline/getFrontPage.ts";
import { SOURCES } from "../../src/lib/config/sources.ts";
import { groupKey, groupSources, GROUP_COUNT } from "../../src/lib/ingest/collectorGroups.ts";
import { fetchFeed } from "../../src/lib/pipeline/fetchSource.ts";
import { collect, type Bucket } from "./src/index.ts";

const sample = new Set(["cisa", "krebs", "hacker-news", "sans-isc", "aws-security-bulletins", "cert-eu", "cloudflare-security", "sentinellabs"]);
const feeds = SOURCES.filter(s => sample.has(s.id));
const objects = new Map<string, string>();
const bucket: Bucket = {
  async get() { return null; },
  async put(key, body) { objects.set(key, body); return {}; },
};
const start = Date.now();
for (let i = 0; i < GROUP_COUNT; i++) {
  const at = start - i * 60_000;
  const group = Math.floor(at / 60_000) % GROUP_COUNT;
  const cpu = process.cpuUsage();
  const result = await collect(bucket, at, feeds, async (source, validators, now) => {
    const outcome = await fetchFeed(source, validators, now);
    console.log(source.id, outcome.kind, outcome.status, outcome.kind === "ok" ? outcome.itemCount : "-", outcome.durationMs);
    return outcome;
  });
  const elapsed = process.cpuUsage(cpu);
  console.log({ group, sources: groupSources(feeds, group).length, ok: result?.ok, nodeCpuMs: (elapsed.user + elapsed.system) / 1000 });
}
const input = await readCollector(feeds, start, async group => objects.get(groupKey(group))!);
const edition = composeFrontPage(input.articles, start);
console.log({ sources: input.views.length, articles: input.articles.length, stories: edition.articles.length, archived: input.archive.length });
