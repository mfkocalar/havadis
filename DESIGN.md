---
name: Havadis
description: A security newspaper with a priority lead and a chronological feed.
colors:
  ground: "#0d1017"
  grid: "#0f1a2a"
  surface: "#151a24"
  raised: "#242b39"
  rule: "#242b39"
  ink: "#f1f4fa"
  ink-muted: "#adb8ca"
  ink-subtle: "#9ba9be"
  edge: "#808ea6"
  identity: "#75a1ff"
  crit: "#F43F5E"
  crit-text: "#fb7185"
  crit-fill: "#331e2f"
  high: "#3B82F6"
  high-text: "#60a5fa"
  high-fill: "#172846"
colors-light:
  ground: "#ffffff"
  grid: "#d9e1ea"
  surface: "#f5f7fb"
  raised: "#eaf0fb"
  rule: "#dce2ed"
  ink: "#0f172a"
  ink-muted: "#334155"
  ink-subtle: "#475569"
  edge: "#64748b"
  identity: "#2356cd"
  crit: "#be123c"
  crit-text: "#be123c"
  crit-fill: "#f2e3e9"
  high: "#1d4ed8"
  high-text: "#1d4ed8"
  high-fill: "#e2e9f8"
typography:
  meta:
    fontFamily: "Geist, Arial, Helvetica, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: "1.25rem"
  body:
    fontFamily: "Geist, Arial, Helvetica, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: "1.5rem"
  heading:
    fontFamily: "Geist, Arial, Helvetica, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: "1.5rem"
  display:
    fontFamily: "Geist, Arial, Helvetica, sans-serif"
    fontSize: "2rem"
    fontWeight: 600
    lineHeight: "2.5rem"
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: "1.25rem"
rounded:
  control: "8px"
  panel: "16px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "32px"
  2xl: "48px"
  3xl: "64px"
---

# Havadis design system

## Identity

Use the Havadis mark and wordmark together in the masthead. The blue and mint strokes belong to the mark. The globe sits behind the lead story and page introductions, fading toward the text. Keep the headline legible without the artwork.

| Asset | File |
| --- | --- |
| App mark | [icon.svg](src/app/icon.svg) |
| Wordmark | [wordmark.svg](public/wordmark.svg) |
| Globe | [signal.svg](public/signal.svg) |
| Repository banner | [banner.png](docs/images/banner.png) |

Run `node scripts/render-brand-art.mjs icons` after changing the mark. Use `node scripts/render-brand-art.mjs og` to refresh the social card. Review the [light](docs/images/screenshot-light.png) and [dark](docs/images/screenshot-dark.png) captures together.

## Color and typography

The tokens above mirror [globals.css](src/app/globals.css). Dark is the base palette. The system light preference switches the palette. Ground carries the page, Surface groups related content and Rule separates rows. Use Ink for headlines and strong controls, muted ink for sources and dates, and identity blue for navigation accents. Critical and High have distinct labels and shapes in addition to color.

Geist carries headlines, navigation, controls and prose. JetBrains Mono carries technical values, timestamps and keyboard hints. Use 14/20 px for metadata, 16/24 px for body text, 20/24 px for section headings and 32/40 px for page titles. News headlines have more room than compact Table headlines. Lead headlines scale up on wide screens.

Use the 4 px spacing scale, 8 px control corners and 16 px corners on the lead and page introductions. Use borders and surface changes to separate reading areas.

## Edition layout

The masthead links home, Sources, Feeds and About. The channel navigation below it switches between Security News and Vendor Advisories. Use `aria-current` for the active channel.

The [home page](src/app/page.tsx) has one visually hidden “Security News” heading. Morning Briefing and What Changed sit above the lead and share a collapsible region. Opening either control closes the other. The first comparison explains that the baseline has been saved. When storage is unavailable, show the limitation explicitly.

| Width | Layout |
| --- | --- |
| Below 768 px | Compact My vendors link, horizontally scrolling topics and stacked News rows. Table keeps Story and Actions. |
| From 768 px | Lead and vendor summary side by side. Table adds Importance, KEV and EPSS. |
| From 1024 px | The 15 rem topic rail sits beside the feed and stays visible while scrolling. The page width tops out at 90 rem. |
| From 1280 px | Table also shows Topic, CVSS and Published. |

The archive reuses [NewsFeed](src/components/NewsFeed.tsx) with a date range heading and coverage note. Sources, Feeds, About and Vendor Advisories share [PageIntro](src/components/PageIntro.tsx). On mobile, Choose vendors reveals the selector at `#vendor-selection` and View results returns to the list. On larger screens the selector stays beside the results.

## Reading controls

- **Topics and reading list.** All stories and the seven topics show counts. Flagged and Unread narrow the list. Reflect button selection with `aria-pressed`.
- **Search.** Place search beside Updated and the source count where space allows. Show saved queries below the field. Reapply them only on request.
- **Counts.** Critical, High, New KEV (seven days) and Stories (24 hours) describe the whole edition. Show a question mark with an accessible explanation when KEV coverage is unknown.
- **Filters.** All, High and Critical are mutually exclusive. High selects just the High band. Mark shown as read acts on the visible results.
- **Sort.** Latest is the default. Priority, EPSS and CVSS offer alternate orders. Keep the active sort and the News or Table preference across visits. Expose `aria-sort` on one active header.
- **Time range.** Current edition, 1h, 6h, 12h and 24h use the edition timestamp. The 3d and 7d choices open archive routes. Use absolute UTC before hydration, then local times with relative ages, Yesterday or a short date.
- **Story rows.** Both layouts share the same story IDs, actions and detail rows. Clamp headlines to two lines while retaining the full link text. The headline opens the publisher. Expanding the row shows available evidence, summary, CVEs, source information and other outlets.
- **Keyboard.** Support `/` for search, `j` and `k` for navigation, `f` for flag and `r` for read. Keep focus visible, respect the shortcut toggle and avoid intercepting typing in form fields.

### The four signal shapes

Four signals, four shapes, one meaning each. Only importance carries a hue. The strongest subject CVE fills the KEV, EPSS and CVSS columns.

- **Importance** uses a tinted fill with a 1 px keyline and the word, "Critical" in coral or "High" in blue. Normal shows nothing.
- **Exploitation** uses a filled Ink tag, the brightest tag on the row, reading "Exploited · KEV Dec 1", "Exploited · CISA SSVC" or "PoC public · CISA SSVC".
- **Probability** uses a small Ink bar (Ink at 10% and above, Ink-muted below, width the floored percent) and the text "EPSS 12%" ("<1%" below one percent).
- **Severity** uses an outlined tag with an Edge border, "CVSS 9.8".

### Flag and Read

Use two unboxed icon buttons. The flag fills when selected. The check gains a filled circle when read. Both are always visible at rest in Ink-subtle. Flags and read marks live only in the reader's browser storage.

## Review checklist

1. Check both system themes and forced colors. Keep text contrast at least 4.5:1 and control boundaries at least 3:1 where needed for identification.
2. Check narrow widths, long unbroken headlines and keyboard focus. Only the topic rail should scroll horizontally. Keep interactive targets at least 24 px.
3. Exercise the first visit, an empty result, missing scores and a failed source. Missing evidence must stay distinguishable from a zero probability.
4. Verify the newest-first reading order without JavaScript and the saved sort after hydration. Run the [viewport checks](docs/operations.md#testing).
