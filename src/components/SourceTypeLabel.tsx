import { SOURCE_TYPE_LABEL } from "@/lib/config/sourceTypes";
import type { SourceType } from "@/lib/types";

/**
 * The plain-text source-type word in an article's meta strip (SRC-01): no box
 * and no hue, inheriting the strip's ink-muted colour. An all-caps label
 * ("CERT") stays as is and the others are lower-cased in the string, not with a
 * CSS case utility. `whitespace-nowrap` keeps the word from splitting; the strip
 * is `flex-wrap`, so it wraps as a unit.
 *
 * The visible word is a plain JSX text node from the typed
 * `SOURCE_TYPE_LABEL` map, never from feed text (threat T-05-06). The sr-only
 * prefix tells screen-reader users what the word means.
 */
export function SourceTypeLabel({ type }: { type: SourceType }) {
  const label = SOURCE_TYPE_LABEL[type];
  return (
    <span className="whitespace-nowrap">
      <span className="sr-only">Source type: </span>
      {label === label.toUpperCase() ? label : label.toLowerCase()}
    </span>
  );
}
