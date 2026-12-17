import { SOURCES } from "./config/sources.ts";
import type { Article, SourceView } from "./types.ts";

// First-party security feeds only. General release notes and third-party disclosures stay in News.
const publishers = [
  ["aws-security-bulletins", "aws", "AWS"],
  ["cisco-psirt", "cisco", "Cisco Systems"],
  ["fortinet-psirt", "fortinet", "FortiGuard"],
  ["ivanti-security", "ivanti", ""],
  ["jenkins-advisories", "jenkins", ""],
  ["nodejs-security", "nodejs", "NodeJS"],
  ["paloalto-psirt", "paloalto", "PANW"],
  ["siemens-productcert", "siemens", "ProductCERT"],
  ["splunk-security", "splunk", ""],
] as const;

export const vendors = publishers.flatMap(([sourceId, id, alias]) => {
  const source = SOURCES.find((s) => s.id === sourceId && s.enabled && s.sourceType === "advisory");
  return source ? [{ id, alias, name: source.publisher, sourceId, source: source.name }] : [];
});

export function vendorBulletins(articles: readonly Article[]) {
  const seen = new Set<string>();
  return articles.flatMap(({ source, sourceType, title, url, publishedAt }) => {
    const vendor = vendors.find((v) => v.source === source);
    if (!vendor || sourceType !== "advisory") return [];
    const key = vendor.id + ":" + url;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ vendorId: vendor.id, title, url, publishedAt }];
  }).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
}

export function vendorOverview(sources: readonly SourceView[], bulletins: readonly { vendorId: string }[]) {
  return vendors.map(({ id, name, alias, sourceId }) => ({
    id, name, alias,
    status: sources.find((s) => s.id === sourceId)?.status ?? "unknown",
    count: bulletins.filter((b) => b.vendorId === id).length,
  }));
}
