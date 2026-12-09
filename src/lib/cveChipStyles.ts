/**
 * Complete Tailwind class strings for the four signal tag shapes (D-18, D-09
 * amended): Exploited and PoC filled ink, CVSS outlined, EPSS plain text,
 * unknown a dashed token.
 *
 * Every constant is a whole literal, never concatenated fragments, because
 * Tailwind only emits classes it sees whole in source. Token roles only: no
 * palette colour, no `dark:` variant, no ring. Hue is importance (crit, high)
 * and the CVE link's identity underline; no signal tag carries one. Contrast
 * is owned by test/designTokens.test.ts, which measures the roles in both
 * themes; `cveChipStyles.test.ts` guards the class shape and hue ownership.
 */

/** The Critical and High importance tags: tinted fill, keyline, words in the text role. */
export const IMPORTANCE_TAG_CLASSES = {
  critical:
    "inline-flex h-5 items-center rounded-control border border-crit bg-crit-fill px-1 text-meta font-semibold whitespace-nowrap text-crit-text",
  high: "inline-flex h-5 items-center rounded-control border border-high bg-high-fill px-1 text-meta font-semibold whitespace-nowrap text-high-text",
} as const;

/** Exploited and PoC public tags: filled ink. */
export const EXPLOITED_TAG_CLASSES =
  "inline-flex h-5 items-center gap-1 rounded-control border border-transparent bg-ink px-1 text-meta font-semibold whitespace-nowrap text-ground";

/** CVSS tag: outlined. */
export const SEVERITY_TAG_CLASSES =
  "inline-flex h-5 items-center gap-1 rounded-control border border-edge px-1 text-meta whitespace-nowrap text-ink";

/** EPSS at or above the emphasis threshold: plain text, heavier. */
export const EPSS_STRONG_CLASSES = "whitespace-nowrap text-meta font-semibold text-ink";

/** EPSS below the emphasis threshold: plain text. */
export const EPSS_CLASSES = "whitespace-nowrap text-meta text-ink-muted";

/** "EPSS not yet scored": plain, quieter. */
export const EPSS_NOT_SCORED_CLASSES = "whitespace-nowrap text-meta text-ink-subtle";

/** "KEV ?" and "EPSS ?": dashed token for an unknown state. */
export const UNKNOWN_TOKEN_CLASSES =
  "inline-flex h-5 items-center rounded-control px-1 text-meta whitespace-nowrap text-ink-muted outline-1 -outline-offset-1 outline-dashed outline-edge";

/** A CVE id link: mono, muted ink, cyan identity underline. */
export const CVE_LINK_CLASSES =
  "inline-flex min-h-6 items-center rounded-control font-mono text-ink-muted underline decoration-identity underline-offset-4 hover:decoration-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";
