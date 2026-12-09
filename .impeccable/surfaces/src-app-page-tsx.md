---
version: 1
slug: "src-app-page-tsx"
primary_target: "src/app/page.tsx"
related_targets: ["src/app/layout.tsx"]
---

# Front page (src/app/page.tsx)

Scope: the public front page and its shell (masthead, sticky control bar with View popover, data-status notice, section headings, article rows, footer). Visitor mode: Operate. Audience: security practitioners doing a daily morning triage pass. Job: find what is critical or exploited today, flag or mark read, move on. Constraints: static ISR route, client islands get only ids/enums/counts/timestamps, keyboard triage and reader state unchanged; row anatomy, signal tags, honesty matrix, bar tiers and CI gates follow .planning/phases/27-front-page-redesign-signal-clarity-docs/27-UI-SPEC.md except where this contract replaces colour, surface and decoration.

Status: direction chosen 2026-12-08 (exploration only; not built). Chosen sketch: .impeccable/mocks/decision/hud-literal.html.

## Direction contract

THESIS: A threat-intelligence bulletin on an obsidian console page: dark, framed, sectioned into slate containers, with severity badges that glow. Refuses the plain light news-aggregator list (the category default) and the rejected Hazard Manifest placards.

OWN-WORLD: Obsidian ground #090D16 with a faint 24 px grid (#0f1a2a) visible in the margins; the viewport framed by a 1 px cyan #06B6D4 hairline with a soft glow and 14 px HUD corner ticks. Sections are #111827 containers with #1F2937 borders. Ink #e5e7eb, muted #9ca3af. Severity badges: Critical neon coral #F43F5E (tinted fill + coral keyline), High electric blue #3B82F6 (tinted fill + blue keyline). Exploited tag is a light-ink filled tag; CVSS outlined; EPSS plain text. Barlow + JetBrains Mono, sentence case, no caps labels. A matching light theme follows the system setting (to be designed).

STORY: The reader lands inside the frame, reads the sticky bar (sections, importance, unread/flagged, updated), scans each slate container's coral and blue badges first, reads the why-sentence on urgent rows, flags or marks read, and leaves sure nothing critical was missed.

FIRST VIEWPORT: Cyan-framed viewport. Top: one-line masthead (wordmark with a small cyan glowing square, Sources/Feeds/About right). Sticky bar below it: section pills, importance segmented control (blue marker High+, coral Critical), Unread, Flagged, Updated, View. Main: centred max-w-3xl column; first slate container "Vulnerabilities 14" with Critical/High rows (badge, source · tier · type · time · CVE, signal tags, expanders) and the why-sentence, then Normal rows; the primary action is the row's flag/read icons and the bar filters.

FORM: User-pinned direction ("Obsidian bulletin, literal") chosen after two re-rolls; ordered-list position: n/a. seed: none (pinned) — "a modern cybersecurity threat intelligence bulletin page. Set the background to deep obsidian (#090D16) framed by a thin, glowing cyan (#06B6D4) hairline border with technical HUD-style corner ticks and a faint grid overlay in the margins. Use dark slate (#111827) content containers separated by borders (#1F2937), incorporating severity-coded status badges in neon coral (#F43F5E) and electric blue (#3B82F6)".

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Resolved

- D-07 and D-09 overrides: amended by the user on 2026-12-08 (27-CONTEXT.md; 27-UI-SPEC.md revision 2).
- Light theme (D-10 kept: follow system): designed in 27-UI-SPEC.md, Color.
- Contrast of the coral and blue badge text on tinted fills and of the cyan frame against the ground: measured and gated by test/designTokens.test.ts (T1 to T13, N1 to N15).
