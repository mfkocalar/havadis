import type { AcceptedMiss } from "./golden.ts";

/**
 * Accepted misses (DUP-07, D-05): a labelled true pair the strict rules do
 * not merge, accepted by name. An entry only ever permits `url` to sit
 * outside the predicted story that holds most of its truth group; nothing
 * here permits a merge across truth groups, so a wrong merge always fails the
 * set. Frozen with the truth files after the plan 25-01 label approval: a
 * later entry needs the user's approval of that exact entry (T-25-01).
 */
export const ACCEPTED_MISSES: readonly AcceptedMiss[] = [
  {
    case: "real-2026-12-05",
    url: "https://securityaffairs.com/204630/hacking/zimbra-flaws-let-attackers-hijack-mailboxes-and-bypass-password-resets.html",
    reason: "measured Jaccard 0.25 below the strict start value (D-05)",
  },
];
