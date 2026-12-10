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

**Creative north star: the obsidian bulletin as an analyst console.** The front page is a news bulletin read on a dark instrument panel. A near-black blue ground, one thin cyan frame around the viewport, a topic rail on the left, a count strip of four numbers and one sortable story table. Each story is one row that a practitioner can scan in a morning pass: importance, the headline, topic, KEV, EPSS, CVSS and age, with the reason and the other CVEs in a detail row that opens in place.

Dark is the default theme. The light theme is a faithful counterpart for readers whose system asks for it (`prefers-color-scheme: light`); a browser reporting no preference gets dark. Both themes are first-class and every token pair is contrast-gated by `npm test`.

**History.** The look rejected on 2026-11-10 (uppercase labels, a black masthead slab, boxed controls, a hue per section) is gone and its traits stay banned in CI. On 2026-12-08 one rule from that review was amended: the single-hue rule. Importance may now use two hues, coral for Critical and blue for High, and cyan marks identity. Everything else about that review stands. On 2026-12-09 the stacked section layout (a pinned filter row, one box per section, two-line rows) was replaced by the analyst console.

**Key characteristics:**
- Decoration is allowed but never covers content: a viewport frame, four corner ticks and a margin grid that shows only beside the console.
- Colour means one thing each: coral is Critical, blue is High, cyan is identity. Nothing else is tinted.
- Sentence case, two font weights, one radius.
- Unavailable data never reads as safe (the honesty rule below).

## Colors

The palette is 16 roles, defined once in `src/app/globals.css` as custom properties (dark on `:root`, light in the single `prefers-color-scheme: light` block) and exposed to Tailwind as `bg-ground`, `bg-surface`, `text-ink`, `border-rule`, `border-edge`, `decoration-identity`, `border-crit`, `text-crit-text`, `bg-crit-fill` and so on. Components use the roles, never raw hex.

### Roles

- **Ground** (`#090D16` dark, `#e8edf3` light): the page, masthead, console and footer. About 60% of the screen.
- **Surface** (`#111827`, `#f8fafc`): the topic rail, count tiles, the story table, the search box and the data-status notice. About 30%.
- **Raised** (`#1F2937`, `#e2e8f0`): the keyboard-focused row, the pressed topic and hover on a topic.
- **Rule** (`#1F2937`, `#cbd5e1`): 1 px structural dividers, table and tile borders. Decorative, so it is exempt from the 3:1 pair test and is never the only boundary of a control.
- **Grid** (`#0f1a2a`, `#d9e1ea`): the 1 px margin grid. Decorative.
- **Ink** (`#e5e7eb`, `#0f172a`): headlines, wordmark, count values, the pressed control fill, the Exploited tag, the focus ring.
- **Ink-muted** (`#9ca3af`, `#334155`): the sub line under a headline, table headers, nav links, read-row headlines, `::selection`.
- **Ink-subtle** (`#8b95a5`, `#475569`): separators, topic counts, resting icon buttons, "Updated" text.
- **Edge** (`#737d8f`, `#64748b`): the 1 px border of every control, the CVSS tag, the unknown-signal dashes, kbd keys.
- **Identity** (`#06B6D4`, `#0e7490`): cyan, identity only: the frame hairline and its glow, the corner ticks, the wordmark mark, text-link underlines at rest and the left edge of a pressed topic.
- **Crit, Crit-text, Crit-fill** (`#F43F5E` / `#fb7185` / `#331e2f` dark): coral. The Critical tag keyline, its word and its fill, the Critical marker in the importance selector, the Critical count value and the left edge of a Critical row.
- **High, High-text, High-fill** (`#3B82F6` / `#60a5fa` / `#172846` dark): blue. The High tag keyline, its word and its fill, the High marker in the importance selector, the High count value and the left edge of a High row.

### Named rules

- **The reserved-hue rule.** Coral, blue and cyan never appear on link text, hover, focus, selection, buttons, headings, topic names, source types, CVE ids, exploitation or severity tags, the flagged icon, table borders or the grid. The owners are listed in the cyan rule under Do's and Don'ts. Focus is never cyan.
- **The word-and-hue rule.** Importance never relies on hue alone: Critical and High always print their word, and the importance selector markers differ by shape (filled versus outlined), and a row edge always sits beside the word.
- **The text-shade rule.** The base coral and blue fail 4.5:1 as text on their own tint in the dark theme, so the words use the `crit-text` and `high-text` shades. The base values stay as keylines and markers.
- **The ink-inversion rule.** Control state is ink inversion (`bg-ink text-ground`), never a hue.
- **The contrast gate.** `test/designTokens.test.ts` measures every text pair at 4.5:1 and every non-text pair at 3:1 on the real values in both themes.

## Typography

Two families loaded through `next/font`: **Barlow** (weights 400 and 600) for headlines, meta, controls and copy, and **JetBrains Mono** (400 and 600) for CVE ids, scores, percentages, counts and kbd keys. Numerals are tabular.

| Role | Size and line | Weight | Used for |
|------|---------------|--------|----------|
| Meta | 14 / 20 | 400 (600 for tags, table headers and the pressed state) | Sub line, tags, table headers, rail and table bar controls, keys line, footer, nav links |
| Body | 16 / 24 | 600 for row headlines, 400 elsewhere | Row headline, search text, empty-state body |
| Heading | 20 / 24 | 600 | Wordmark, `/about` and `/feeds` `h2` |
| Display | 32 / 40 | 600 | `h1` on `/about`, `/feeds` and `/sources`, and the four count values (mono) |

### Named rules

- **Sentence case everywhere.** No uppercase, no letter-spacing, no italics, no `font-display`; CI asserts it.
- **Two weights.** 400 and 600. No bold, extra-bold or medium.
- **Mixed fonts in a tag.** Words in Barlow, the number (`9.8`, `12%`) in JetBrains Mono at the same size and weight.
- **Headlines** are `h2` links clamped to two lines with `[overflow-wrap:anywhere]`; the front page's `h1` is screen-reader only ("Latest").

## Layout

One console at every width; the masthead and footer share its width.

- **Frame.** A fixed, 8 px opaque gutter in the ground colour with a 1 px cyan hairline and a soft outer glow. Scrolled content slides under it. It is `pointer-events: none` and takes no layout space.
- **Corner ticks.** Four 14 px cyan ticks at the corners of the hairline, shown from 640 px up.
- **Margin grid.** A 24 px grid on `body`, visible only beside the console and below the footer, never behind text. Below 640 px the ticks and grid are dropped and the thin frame stays.
- **Masthead.** 48 px, one line, scrolls away: the "Havadis" wordmark with the cyan mark, and the nav (Sources, Feeds, About). Masthead and footer use `max-w-7xl`, the same width as the console.
- **Console.** `max-w-7xl`, opaque ground. From 1024 px it is two columns, a 13 rem rail and the main column; below that the rail sits above the main column.
- **Topic rail.** From 1024 px a vertical list pinned at 8 px under the frame gutter. Below 1024 px it is one row that scrolls sideways on its own. It is the only pinned element on the page.
- **Console header.** The search box (with the `/` hint) and, at the trailing edge, "Updated" and the source count. A non-empty query can be saved. Saved searches are shown below the box when present, use the same search matching, and stay in the browser without automatically applying on load.
- **Count strip.** Four tiles: Critical, High, New KEV entries (last 7 days) and Stories (last 24 hours). Two columns below 768 px, four from 768 px.
- **Story table.** One table in a bordered Surface box. Columns by width: below 768 px Story and Actions; from 768 px Importance, KEV and EPSS join; from 1280 px Topic, CVSS and Age join. Columns hide by width, content never does.
- **Spacing scale.** 4, 8, 16, 24, 32, 48, 64 px (Tailwind 1, 2, 4, 6, 8, 12, 16). Targets are at least 24 px at every width.

### Named rules

- **One row per story.** The headline is clamped to two lines with the full text in the DOM, every story is listed (no cap, no "show all"), and the viewport script checks the clamp at 360, 390, 768, 1024, 1280 and 1440 px.
- **The nothing-pinned rule.** Nothing but the rail is pinned, so a focused headline is never covered.
- **The nothing-under-the-frame rule.** Content stays at least 16 px from the left and right edges, so the gutter and ticks never touch text or controls.

## Elevation & Depth

Flat. There are no shadows, gradients or hover lifts. The only exceptions are decoration: the frame hairline glow and the wordmark-mark glow (cyan at 35%, outer only) and the margin grid. Depth comes from the three tonal steps ground, surface and raised, plus 1 px borders. Nothing animates or pulses; transitions are 150 ms colour only, and none under `prefers-reduced-motion`.

## Shapes

One radius: **4 px** (`rounded-control`) for controls, tags, tiles and the table box. Importance markers are axis-aligned 8 px squares and the wordmark mark is an axis-aligned square; nothing is rotated.

## Components

### The story row

One `tbody` per story, holding a main row and a detail row. The main row has an importance edge (4 px, coral for Critical, blue for High, none for Normal) and these cells: Importance tag, Story, Topic, KEV, EPSS, CVSS, Age and Actions. The Story cell is the headline link (Body 16/24, 600, Ink, two-line clamp), then a sub line in Ink-muted Meta: source, the tier as a word, the strongest CVE id (a link to NVD) and "+N sources" when other outlets reported it. Below 768 px the sub line also carries the importance tag and a second line shows the KEV and EPSS signals. The tier stays a word, never a dot or a colour. An item that does not apply is omitted, never shown empty. A read row dims its headline to Ink-muted. Flag and Read sit in the Actions cell.

### The row detail

The detail row opens in place from the toggle button or a click on the row (not on a link or button), makes no request and keeps its content in the server HTML behind `hidden`. In order, each only when present: the reason (Critical and High), the summary, "CVEs in this story:" with every subject CVE as an NVD link and its tags (SSVC included) and "and N more", "Also mentions", "Also reported by" with the independent publisher count, and the source line with "Open article".

### The four signal shapes

Four signals, four shapes, one meaning each. Only importance carries a hue. The strongest subject CVE fills the KEV, EPSS and CVSS columns.

- **Importance:** a tinted fill with a 1 px keyline and the word, "Critical" in coral or "High" in blue. Normal shows nothing.
- **Exploitation:** a filled Ink tag, the brightest tag on the row, reading "Exploited · KEV Dec 1", "Exploited · CISA SSVC" or "PoC public · CISA SSVC".
- **Probability:** a small Ink bar (Ink at 10% and above, Ink-muted below, width the floored percent) and the text "EPSS 12%" ("<1%" below one percent).
- **Severity:** an outlined tag with an Edge border, "CVSS 9.8".

### Flag and Read

Two unboxed 32 px icon buttons. Flag is an outline flag that fills Ink when flagged; Read is a bare check that becomes a check in a filled Ink circle when read, so the state differs in shape and not only tone. Both are always visible at rest in Ink-subtle. Flags and read marks live only in the reader's browser storage.

### The topic rail

A `nav` of `aria-pressed` buttons: "All stories" and the seven topics, each with an icon, its count and a screen-reader count label, then a "Reading list" group with Flagged and Unread. A pressed topic is Raised with a cyan left edge and 600 weight. Choosing a topic shows only its stories, makes no request, and a topic with no story today is disabled. Counts follow the importance, Unread and Flagged filters.

### The table bar and keys line

Above the table: the importance selector (All, High, Critical), a "Sort by" group (Importance, EPSS, CVSS) below 1280 px, the "Showing n of m stories" summary, "Mark shown as read" and "Reset filters". High and Critical each filter to exactly their own band, with an outlined blue marker for High and a filled coral marker for Critical. Below the table, the keys line lists `/ search`, `j`, `k`, `f`, `r` and the "Turn shortcuts off" toggle.

### The count strip

Four tiles, counts only, covering the whole edition whatever the reader filters. When KEV data is not healthy the KEV tile shows a visible "?" with a screen-reader explanation instead of a number. There is no trend line: the site stores no daily history.

### Search and sort

Search matches a trimmed, case-insensitive substring of a story's row text and its CVE ids; `/` focuses it and Esc clears it. Sorting by importance (default), EPSS or CVSS is client-only and not persisted, with unscored stories last. Without JavaScript every story stays listed in importance order.

### Navigation

"Sources", "Feeds" and "About" in Ink-muted Meta with a cyan underline at rest and an Ink underline on hover and focus-visible. The footer repeats the feed links.

### The honesty rule

**Unavailable never reads as safe.** When KEV or EPSS data is unavailable, stale-and-not-listed or partial, the KEV or EPSS column shows a dashed `KEV ?` or `EPSS ?` token where the tag would have been, the KEV count tile shows "?", and the page puts a Data status notice at the top of the main column naming each affected source. A CVE not in KEV shows nothing, which is a genuine "not listed"; an unknown shows a token, so the two never look alike. No signal wording may say "not exploited", "safe", "clean" or "no known" for data that is missing; CI asserts it for every signal and state. CVSS and SSVC show nothing on the row when unavailable and rely on the notice.

## Do's and Don'ts

### Do:
- **Do** read colour from the 16 roles and keep text on a pair the contrast gate measures.
- **Do** print the importance word with its hue, every time.
- **Do** keep Ink-inverted controls (`bg-ink text-ground`) for the pressed state.
- **Do** keep every outline that carries meaning a real border or outline, so it survives forced colours.
- **Do** keep the frame, ticks and grid out of the way of content, and static.
- **Do** show unavailable data as unavailable.
- **Do** list the deliberate deviations from the original console sketch (below) before changing the console toward it.

### Don't:
- **Don't** put coral, blue or cyan on link text, buttons, headings, topic names, CVE ids or exploitation tags. Coral and blue belong to importance only (its tag, its marker, its count value and its row edge). Cyan is identity only: the frame, ticks, mark, link underlines and a pressed topic's edge. Focus is Ink.
- **Don't** use uppercase, letter-spacing, italics, weights other than 400 and 600, or a second display face.
- **Don't** add a hue per section, a black masthead slab, boxed button grids or rotated shapes: the look rejected on 2026-11-10 stays rejected.
- **Don't** add shadows, gradients, hover lifts or animation beyond the two glows and the grid.
- **Don't** draw a trend line or sparkline without stored history.
- **Don't** tint a row, and don't dim a whole row for read; dim the headline only.
- **Don't** hide a count or a signal behind a clamp.

### Deliberate deviations from the original console sketch

- The tier is a word in the sub line, not a coloured dot (colour must not be the only cue).
- No green "live" dot (an off-token hue).
- Sentence case, not uppercase, for "Topics" and the reading-list label.
- No sparklines in the count strip (no stored history).
- No gradient logo or gradient EPSS bar (flat tokens only).
- Link text stays Ink or Ink-muted, never cyan, and fills are solid.
- No hover lifts or shadows.
- The headline stays the link, so `j`, `k` and no-JavaScript reading work.
- "Flagged" replaces the sketch's "Saved", so one name runs through the rail, the button and the docs.
- A Read button stays beside Flag for `r` triage.
