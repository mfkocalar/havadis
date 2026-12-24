/**
 * The copy of the home "My vendors" aside (ADV-01, Q10). The counts are the edition's CVE status for the
 * last 24 hours (a CVE naming two vendors counts for each), so the aside no longer reads the vendor feeds.
 * Pure and browser-safe: the component only chooses classes.
 */

export type VendorCount = { id: string; name: string; count: number };
export type HomeSummary = { headline: string; detail: string | null; followed: boolean };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function homeSummary(input: { counts: VendorCount[]; followed: readonly string[]; vendorCount: number; available: boolean; incomplete?: boolean; joint24h?: string[][] }): HomeSummary {
  const followed = input.followed.length > 0;
  // Unavailable data is never a count: "0 CVEs" would say the day was quiet.
  if (!input.available) return { headline: "CVE data is unavailable in this edition.", detail: null, followed };
  if (!followed) {
    const vendors = input.vendorCount > 0 ? `for ${plural(input.vendorCount, "vendor", "vendors")}` : "for vendors";
    return {
      headline: `Follow CVE records ${vendors}${input.vendorCount > 0 ? "," : ""} including Cisco, Fortinet and AWS.`,
      detail: "Saved only in this browser.",
      followed: false,
    };
  }
  if (input.incomplete) return { headline: "CVE data may be incomplete.", detail: null, followed };
  const mine = input.counts.filter((c) => input.followed.includes(c.id) && c.count > 0);
  let total = mine.reduce((sum, c) => sum + c.count, 0);
  for (const keys of input.joint24h ?? []) {
    const matches = keys.filter((key) => input.followed.includes(key)).length;
    if (matches > 1) total -= matches - 1;
  }
  return {
    headline: `${plural(total, "CVE", "CVEs")} in the last 24 hours`,
    detail: mine.length > 0 ? mine.map((c) => `${c.name} (${c.count})`).join(" · ") : null,
    followed: true,
  };
}
