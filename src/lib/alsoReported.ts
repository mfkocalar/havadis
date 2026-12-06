import type { StoryMember } from "./types.ts";

/** D-15: the "Also reported by" line prints at most this many outlet names before `+N`. */
export const ALSO_REPORTED_SHOWN = 3;

export type AlsoReportedPlan = { shown: StoryMember[]; more: StoryMember[]; count: number | null };

/**
 * Plans the "Also reported by" line (DUP-04, SRC-17). Every member is listed
 * (D-16, D-17: rewriters and repeat families get no marker), the first
 * `ALSO_REPORTED_SHOWN` in display order and the rest folded behind `+N`
 * (D-15). `count` is the independent-publisher figure, hidden below 2 so the
 * line never reads "1 independent publisher" (D-18). `null` when the story has
 * no other members, so the card renders no line.
 */
export function planAlsoReported(
  members: readonly StoryMember[],
  independentPublishers: number
): AlsoReportedPlan | null {
  if (members.length === 0) return null;
  return {
    shown: members.slice(0, ALSO_REPORTED_SHOWN),
    more: members.slice(ALSO_REPORTED_SHOWN),
    count: independentPublishers >= 2 ? independentPublishers : null,
  };
}
