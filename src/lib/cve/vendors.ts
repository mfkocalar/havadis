import { VENDOR_NAMES } from "./vendorNames.data.ts";

/**
 * Browser-safe vendor identity (MAP-01): one key per vendor, spelling variants
 * joined by exact equality of the normalised string, never by substring.
 * Every lookup map is a `Map` keyed by strings, so a vendor string such as
 * "__proto__" or "constructor" can never reach a prototype member.
 */

export const UNMAPPED = "unmapped";

const SUFFIX_WORDS = new Set([
  "inc", "corp", "corporation", "co", "company", "llc", "ltd", "limited", "gmbh", "ag", "sa", "plc",
]);

/** NFKD, no combining marks, lowercase, runs outside a-z0-9 become one space, trailing corporate words dropped (never the last word). */
export function normVendor(s: string): string {
  const words = s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  while (words.length > 1 && SUFFIX_WORDS.has(words[words.length - 1])) words.pop();
  return words.join(" ");
}

const PLACEHOLDERS = new Set(["", "n a", "unknown", "none", "not applicable"]);

/** True for a missing, empty or placeholder vendor ("n/a", "unknown", "none", "not applicable", "-"). */
export function isNotStated(s: string | undefined): boolean {
  return s === undefined || PLACEHOLDERS.has(normVendor(s));
}

const ENTRIES = new Map(VENDOR_NAMES.map(([key, name, aliases]) => [key, { name, aliases }] as const));
const ALIASES = new Map(VENDOR_NAMES.flatMap(([key, , aliases]) => aliases.map((a) => [a, key] as const)));

export const VENDOR_KEYS: ReadonlySet<string> = new Set(ENTRIES.keys());

export function vendorName(key: string): string {
  if (key === UNMAPPED) return "Unmapped vendors";
  return ENTRIES.get(key)?.name ?? key;
}

/** The key whose alias list holds this already-normalised string, or null. */
export function aliasKey(norm: string): string | null {
  return ALIASES.get(norm) ?? null;
}

/** Selector search only (never mapping): normalised substring on the key, the name and the aliases. */
export function matchesVendorQuery(key: string, query: string): boolean {
  const q = normVendor(query);
  if (q === "") return true;
  const aliases = ENTRIES.get(key)?.aliases ?? [];
  return [key, vendorName(key), ...aliases].some((h) => normVendor(h).includes(q));
}
