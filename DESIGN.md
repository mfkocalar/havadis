---
name: Havadis
description: The day's security news in a framed obsidian bulletin, triaged by importance.
colors:
  ground: "#090D16"
  grid: "#0f1a2a"
  surface: "#111827"
  raised: "#1F2937"
  rule: "#1F2937"
  ink: "#e5e7eb"
  ink-muted: "#9ca3af"
  ink-subtle: "#8b95a5"
  edge: "#737d8f"
  identity: "#06B6D4"
  crit: "#F43F5E"
  crit-text: "#fb7185"
  crit-fill: "#331e2f"
  high: "#3B82F6"
  high-text: "#60a5fa"
  high-fill: "#172846"
colors-light:
  ground: "#e8edf3"
  grid: "#d9e1ea"
  surface: "#f8fafc"
  raised: "#e2e8f0"
  rule: "#cbd5e1"
  ink: "#0f172a"
  ink-muted: "#334155"
  ink-subtle: "#475569"
  edge: "#64748b"
  identity: "#0e7490"
  crit: "#be123c"
  crit-text: "#be123c"
  crit-fill: "#f2e3e9"
  high: "#1d4ed8"
  high-text: "#1d4ed8"
  high-fill: "#e2e9f8"
typography:
  meta:
    fontFamily: "Barlow, Arial, Helvetica, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: "1.25rem"
  body:
    fontFamily: "Barlow, Arial, Helvetica, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: "1.5rem"
  heading:
    fontFamily: "Barlow, Arial, Helvetica, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: "1.5rem"
  display:
    fontFamily: "Barlow, Arial, Helvetica, sans-serif"
    fontSize: "2rem"
    fontWeight: 600
    lineHeight: "2.5rem"
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: "1.25rem"
rounded:
  control: "4px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "32px"
  2xl: "48px"
  3xl: "64px"
---

# Design System: Havadis

## Overview

**Creative north star: the obsidian bulletin.** The front page is a news bulletin read on a dark instrument panel. A near-black blue ground, one thin cyan frame around the viewport, and one slate container per section. Inside each container, stories are two-line rows that a practitioner can scan in a morning pass: the headline, then a meta strip carrying importance, source, age and exploitation signals.

Dark is the default theme. The light theme is a faithful counterpart for readers whose system asks for it (`prefers-color-scheme: light`); a browser reporting no preference gets dark. Both themes are first-class and every token pair is contrast-gated by `npm test`.

**History.** The look rejected on 2026-11-10 (uppercase labels, a black masthead slab, boxed controls, a hue per section) is gone and its traits stay banned in CI. On 2026-12-08 one rule from that review was amended: the single-hue rule. Importance may now use two hues, coral for Critical and blue for High, and cyan marks identity. Everything else about that review stands.

**Key characteristics:**
- Decoration is allowed but never covers content: a viewport frame, four corner ticks and a margin grid that shows only beside the reading column.
- Colour means one thing each: coral is Critical, blue is High, cyan is identity. Nothing else is tinted.
- Sentence case, two font weights, one radius.
- Unavailable data never reads as safe (the honesty rule below).

## Colors

The palette is 16 roles, defined once in `src/app/globals.css` as custom properties (dark on `:root`, light in the single `prefers-color-scheme: light` block) and exposed to Tailwind as `bg-ground`, `bg-surface`, `text-ink`, `border-rule`, `border-edge`, `decoration-identity`, `border-crit`, `text-crit-text`, `bg-crit-fill` and so on. Components use the roles, never raw hex.

### Roles

- **Ground** (`#090D16` dark, `#e8edf3` light): the page, masthead, control bar, reading column and footer. About 60% of the screen.
- **Surface** (`#111827`, `#f8fafc`): section containers, the data-status notice, popover panels. About 30%.
- **Raised** (`#1F2937`, `#e2e8f0`): the keyboard-focused row and hover inside the popover.
- **Rule** (`#1F2937`, `#cbd5e1`): 1 px structural dividers and container borders. Decorative, so it is exempt from the 3:1 pair test and is never the only boundary of a control.
- **Grid** (`#0f1a2a`, `#d9e1ea`): the 1 px margin grid. Decorative.
- **Ink** (`#e5e7eb`, `#0f172a`): headlines, wordmark, section headings, the pressed control fill, the Exploited tag, the focus ring.
- **Ink-muted** (`#9ca3af`, `#334155`): the meta strip, nav links, read-row headlines, `::selection`.
- **Ink-subtle** (`#8b95a5`, `#475569`): separators, section counts, resting icon buttons, "Updated" text.
- **Edge** (`#737d8f`, `#64748b`): the 1 px border of every control, the CVSS tag, the unknown-signal dashes, kbd keys.
- **Identity** (`#06B6D4`, `#0e7490`): cyan, identity only: the frame hairline and its glow, the corner ticks, the wordmark mark, text-link underlines at rest.
- **Crit, Crit-text, Crit-fill** (`#F43F5E` / `#fb7185` / `#331e2f` dark): coral. The Critical tag keyline, its word and its fill, and the Critical marker in the bar.
- **High, High-text, High-fill** (`#3B82F6` / `#60a5fa` / `#172846` dark): blue. The High tag keyline, its word and its fill, and the High+ marker in the bar.

### Named rules

- **The reserved-hue rule.** Coral, blue and cyan never appear on link text, hover, focus, selection, buttons, headings, section names, source types, CVE ids, exploitation or severity tags, the flagged icon, container borders or the grid. Focus is never cyan.
- **The word-and-hue rule.** Importance never relies on hue alone: Critical and High always print their word, and the bar markers differ by shape (filled versus outlined).
- **The text-shade rule.** The base coral and blue fail 4.5:1 as text on their own tint in the dark theme, so the words use the `crit-text` and `high-text` shades. The base values stay as keylines and markers.
- **The ink-inversion rule.** Control state is ink inversion (`bg-ink text-ground`), never a hue.
- **The contrast gate.** `test/designTokens.test.ts` measures every text pair at 4.5:1 and every non-text pair at 3:1 on the real values in both themes.

## Typography

Two families loaded through `next/font`: **Barlow** (weights 400 and 600) for headlines, meta, controls and copy, and **JetBrains Mono** (400 and 600) for CVE ids, scores, percentages, counts and kbd keys. Numerals are tabular.

| Role | Size and line | Weight | Used for |
|------|---------------|--------|----------|
| Meta | 14 / 20 | 400 (600 for tags and the pressed state) | Meta strip, tags, bar controls, popover text, footer, nav links |
| Body | 16 / 24 | 600 for row headlines, 400 elsewhere | Row headline, empty-state body |
| Heading | 20 / 24 | 600 | Wordmark, section headings, `/about` and `/feeds` `h2` |
| Display | 32 / 40 | 600 | `h1` on `/about`, `/feeds` and `/sources` only |

### Named rules

- **Sentence case everywhere.** No uppercase, no letter-spacing, no italics, no `font-display`; CI asserts it.
- **Two weights.** 400 and 600. No bold, extra-bold or medium.
- **Mixed fonts in a tag.** Words in Barlow, the number (`9.8`, `12%`) in JetBrains Mono at the same size and weight.
- **Headlines** use `text-pretty break-words`; the front page's `h1` is screen-reader only ("Latest").

## Layout

One top bar at every width; there is no side rail.

- **Frame.** A fixed, 8 px opaque gutter in the ground colour with a 1 px cyan hairline and a soft outer glow. Scrolled content slides under it. It is `pointer-events: none` and takes no layout space.
- **Corner ticks.** Four 14 px cyan ticks at the corners of the hairline, shown from 640 px up.
- **Margin grid.** A 24 px grid on `body`, visible only beside the reading column and below the footer, never behind text. Below 640 px the ticks and grid are dropped and the thin frame stays.
- **Masthead.** 48 px, one line, scrolls away: the "Havadis" wordmark with the cyan mark, and the nav (Sources, Feeds, About).
- **Control bar.** The one sticky element, at `top-2` under the frame gutter: section pills, then the importance selector, Unread, Flagged, "Updated" and the View disclosure. Below 768 px most controls fold into View; below 1024 px Unread and Flagged do too. The pill group is the only part that scrolls sideways.
- **Reading column.** Centred, `max-w-3xl`, opaque ground. Headline and meta use the full container width.
- **Section container.** A slate `bg-surface` box with a 1 px rule border and 4 px radius from 640 px; a full-bleed band below 640 px. Rows run edge to edge inside it.
- **Spacing scale.** 4, 8, 16, 24, 32, 48, 64 px (Tailwind 1, 2, 4, 6, 8, 12, 16). Targets are at least 24 px at every width.

### Named rules

- **The two-line row rule.** A collapsed Normal row stays under 120 px at 360, 390, 768, 1024, 1280 and 1440 px, checked by the viewport script.
- **The nothing-under-the-frame rule.** Content stays at least 16 px from the left and right edges, so the gutter and ticks never touch text or controls.

## Elevation & Depth

Flat. There are no shadows, gradients or hover lifts. The only exceptions are decoration: the frame hairline glow and the wordmark-mark glow (cyan at 35%, outer only) and the margin grid. Depth comes from the three tonal steps ground, surface and raised, plus 1 px borders. Nothing animates or pulses; transitions are 150 ms colour only, and none under `prefers-reduced-motion`.

## Shapes

One radius: **4 px** (`rounded-control`) for controls, tags, containers and panels. Containers lose their radius and side borders below 640 px. Importance markers are axis-aligned 8 px squares and the wordmark mark is an axis-aligned square; nothing is rotated.

## Components

### The two-line row

A single `article` per story: the headline (Body 16/24, 600, Ink, clamped to two lines with the full text in the DOM), then the **meta strip**, then, on Critical and High rows only, a one-sentence **reason**. Strip order: importance tag, source, source category, source type, time, the strongest subject CVE id (a link to NVD), its signal tags, then the expander triggers. An item that does not apply is omitted, never shown empty. A read row dims its headline to Ink-muted. The Flag and Read buttons sit at the right of the headline.

### The four signal shapes

Four signals, four shapes, one meaning each. Only importance carries a hue.

- **Importance:** a tinted fill with a 1 px keyline and the word, "Critical" in coral or "High" in blue. Normal shows nothing.
- **Exploitation:** a filled Ink tag, the brightest tag on the row, reading "Exploited · KEV Dec 1", "Exploited · CISA SSVC" or "PoC public · CISA SSVC".
- **Probability:** plain text, "EPSS 12%" (floored, "<1%" below one percent), in Ink 600 at 10% and above and Ink-muted 400 below.
- **Severity:** an outlined tag with an Edge border, "CVSS 9.8".

### The two row expanders

Two independent disclosure buttons at the end of the strip, each shown only when its count is above zero: "+N publishers" (the outlets that also reported the story) and "+N CVEs" (the other CVEs in the story). Each opens its own panel in place, makes no request and no navigation, and keeps its content in the server HTML behind `hidden`.

### Flag and Read

Two unboxed 32 px icon buttons. Flag is an outline flag that fills Ink when flagged; Read is a bare check that becomes a check in a filled Ink circle when read, so the state differs in shape and not only tone. Both are always visible at rest in Ink-subtle. Flags and read marks live only in the reader's browser storage.

### The bar and the View disclosure

One sticky row. Section pills are `aria-pressed` buttons with a count, pressed state ink-filled. The importance selector is one segmented control (All, High+, Critical) with a filled coral and an outlined blue marker, each gaining a 1 px ground ring on the pressed segment. View is a disclosure, not a dialog: it opens a panel with the controls hidden at this width, the "Showing n of m stories" summary, "Mark shown as read", "Reset filters" and the keys (`j`, `k`, `f`, `r`, with a "Turn shortcuts off" toggle). When a hidden filter is on, the button reads "View · 2" and its accessible name says "View, 2 filters on".

### The section expander

"Show all N" and "Show fewer" in the last strip of a container: sections of nine or more stories show six and the rest sit behind it. Sentence case, Edge border, Surface fill.

### Navigation

"Sources", "Feeds" and "About" in Ink-muted Meta with a cyan underline at rest and an Ink underline on hover and focus-visible. The footer repeats the feed links.

### The honesty rule

**Unavailable never reads as safe.** When KEV or EPSS data is unavailable, stale-and-not-listed or partial, the row shows a dashed `KEV ?` or `EPSS ?` token where the tag would have been, and the page puts a Data status notice at the top of the main column naming each affected source. A CVE not in KEV shows nothing, which is a genuine "not listed"; an unknown shows a token, so the two never look alike. No signal wording may say "not exploited", "safe", "clean" or "no known" for data that is missing; CI asserts it for every signal and state. CVSS and SSVC show nothing on the row when unavailable and rely on the notice.

## Do's and Don'ts

### Do:
- **Do** read colour from the 16 roles and keep text on a pair the contrast gate measures.
- **Do** print the importance word with its hue, every time.
- **Do** keep Ink-inverted controls (`bg-ink text-ground`) for the pressed state.
- **Do** keep every outline that carries meaning a real border or outline, so it survives forced colours.
- **Do** keep the frame, ticks and grid out of the way of content, and static.
- **Do** show unavailable data as unavailable.

### Don't:
- **Don't** put coral, blue or cyan on link text, buttons, headings, section names, CVE ids or exploitation tags. Cyan is identity only, and focus is Ink.
- **Don't** use uppercase, letter-spacing, italics, weights other than 400 and 600, or a second display face.
- **Don't** add a hue per section, a black masthead slab, boxed button grids or rotated shapes: the look rejected on 2026-11-10 stays rejected.
- **Don't** add shadows, gradients, hover lifts or animation beyond the two glows and the grid.
- **Don't** tint a row, and don't dim a whole row for read; dim the headline only.
- **Don't** hide a count or a signal behind a clamp.
