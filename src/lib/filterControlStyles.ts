/**
 * Complete Tailwind class strings shared by the front-page console controls (D-08).
 *
 * Every constant is a whole literal, never concatenated fragments, because
 * Tailwind only emits classes it sees whole in source. Controls use the
 * Obsidian-bulletin token roles only (no palette steps, no theme variants):
 * the roles switch with the theme in globals.css, and
 * `test/designTokens.test.ts` owns their contrast. Focus is a 2 px outline,
 * not a box-shadow ring, so it survives forced colours. Hue is reserved for
 * importance and identity, never a control's own state. The console has no
 * pills and no control bar; the rail, header, table bar and table build their
 * own classes around these two.
 */

/** Visible keyboard focus shared by every console control. */
export const CONTROL_FOCUS_CLASSES =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";

/** Muted text: the "Updated" text beside the search box. */
export const MUTED_CONTROL_TEXT_CLASSES = "text-ink-subtle";
