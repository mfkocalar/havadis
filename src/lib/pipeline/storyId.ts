import { createHash } from "node:crypto";
import { canonicalizeUrl } from "./canonicalizeUrl.ts";

/**
 * A short, stable key for a story's client-side read/flag state. Hashing keeps
 * the feed-supplied URL itself out of client component props (T-01-07) and
 * out of the reader's localStorage. Dedupe already guarantees one card per
 * URL, so the key is unique on the page.
 */
export function articleId(url: string): string {
  return createHash("sha256").update(url).digest("base64url").slice(0, 12);
}

/**
 * The identity of a story (D-07): the hash of the canonical URL of its earliest
 * member. It is the React key, the reader-state key and the feed guid. The
 * derivation is one-way once feeds publish it: feed readers dedupe on the guid,
 * so changing it later re-posts every live item.
 */
export function storyId(url: string): string {
  return articleId(canonicalizeUrl(url));
}
