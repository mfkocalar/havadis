import type { SourceTier } from "@/lib/types";

/**
 * The tier is a plain meta-strip word (D-14, D-41, D-43): lower-case ink-muted
 * text with no box, no hue and no breakpoint class, so it is visible at every
 * width. The string is transformed, never a CSS case utility; no tier value
 * holds an acronym.
 *
 * The tier describes the source, not the story, and one tier name ("Threat
 * Intelligence") is also a section name. The title and the visually hidden
 * prefix say which one this is.
 */
export function SourceTierBadge({ tier }: { tier: SourceTier }) {
  return (
    <span title={`Source category: ${tier}`}>
      <span className="sr-only">Source category: </span>
      {tier.toLowerCase()}
    </span>
  );
}
