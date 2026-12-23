/** RED stub (32-05 Task 3). */
export type VendorCount = { id: string; name: string; count: number };
export type HomeSummary = { headline: string; detail: string | null; followed: boolean };

export function homeSummary(_input: { counts: VendorCount[]; followed: readonly string[]; vendorCount: number; available: boolean }): HomeSummary {
  return { headline: "", detail: null, followed: false };
}
