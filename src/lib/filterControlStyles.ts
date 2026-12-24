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

/** Link-underlined text button (Reset filters, Mark all read, the shortcut toggle). */
export const TEXT_BUTTON_CLASSES =
  "inline-flex min-h-6 items-center rounded-control font-semibold text-ink underline decoration-identity underline-offset-4 hover:decoration-ink disabled:cursor-default disabled:text-ink-subtle disabled:no-underline";

/** The tray around a segmented button group. */
export const SEGMENT_GROUP_CLASSES = "inline-flex shrink-0 self-start rounded-control bg-surface p-1";

/** The part every segmented button shares, in the order the console always rendered it. */
export const SEGMENT_BASE_CLASSES =
  "inline-flex h-8 items-center gap-2 px-3 text-meta font-semibold whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink rounded-md";
export const SEGMENT_PRESSED_CLASSES = "bg-raised font-semibold text-ink outline outline-1 -outline-offset-1 outline-edge";
export const SEGMENT_IDLE_CLASSES = "text-ink-muted hover:text-ink";

/** The segmented-button classes shared by the importance selector, the Sort by group and the advisories filters. */
export function segmentClasses(pressed: boolean): string {
  return `${SEGMENT_BASE_CLASSES} ${pressed ? SEGMENT_PRESSED_CLASSES : SEGMENT_IDLE_CLASSES}`;
}
