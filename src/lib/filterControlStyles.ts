/**
 * Complete Tailwind class strings for the front-page filter controls (D-08).
 *
 * Every constant is a whole literal, never concatenated fragments, because
 * Tailwind only emits classes it sees whole in source. Controls use the
 * Obsidian-bulletin token roles only (no palette steps, no theme variants):
 * the roles switch with the theme in globals.css, and
 * `test/designTokens.test.ts` owns their contrast. Focus is a 2 px outline,
 * not a box-shadow ring, so it survives forced colours. Hue is reserved for
 * importance and identity, never a control's own state.
 */

/** Visible keyboard focus shared by every filter control. */
export const CONTROL_FOCUS_CLASSES =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";

/**
 * Unpressed outline + text + hover, shared by the unpressed pill and by the
 * "Show all N" expander button (plan 04-02).
 */
export const NEUTRAL_CONTROL_CLASSES = "border border-edge text-ink hover:bg-surface";

/**
 * Pill geometry: 44px tall below 768px, 32px from 768px up; never wraps or
 * squashes its label (long-text row of the UI-SPEC UI Considerations).
 */
export const PILL_BASE_CLASSES =
  "inline-flex min-h-11 shrink-0 items-center gap-2 rounded-control px-3 text-meta font-semibold whitespace-nowrap md:min-h-8";

export const PILL_UNPRESSED_CLASSES = "bg-ground";

/** Pressed state: ink inversion, no hue. */
export const PILL_PRESSED_CLASSES = "border border-transparent bg-ink text-ground";

/** Muted text: unpressed pill count, and 04-02's "Updated" text. */
export const MUTED_CONTROL_TEXT_CLASSES = "text-ink-subtle";

/** Count text on the pressed (inverted) pill fill. */
export const PRESSED_COUNT_TEXT_CLASSES = "text-ground";

/**
 * A section pill whose filtered count is zero: muted ink instead of opacity
 * dimming, so its label still reaches 4.5:1. The first-child grayscale drains
 * the section mark until plan 27-11 deletes that mark.
 */
export const ZERO_COUNT_CONTROL_CLASSES =
  "border border-edge text-ink-subtle [&>span:first-child]:grayscale";

/** A row the reader has marked read: its headline drops to muted ink (D-16). */
export const READ_ROW_CLASSES = "[&_h3_a]:text-ink-muted";
